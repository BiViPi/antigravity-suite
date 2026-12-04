import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const clean = (value) => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, '');

// Windows npm installations expose Codex as a .cmd shim. Only a fixed
// command runs through the shell; RPC parameters are sent over stdin.
const server = spawn('codex app-server --stdio', {
  shell: true,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'ignore'],
});
const lines = createInterface({ input: server.stdout, crlfDelay: Infinity });
let nextId = 0;
let pending;
let terminalError;

function fail(error) {
  terminalError ??= error;
  pending?.reject(terminalError);
}

server.on('error', () => fail(new Error('Khong khoi dong duoc Codex CLI.')));
server.on('exit', () => fail(new Error('Codex App Server da thoat truoc khi tra loi.')));
server.stdin.on('error', () => fail(new Error('Mat ket noi voi Codex App Server.')));
lines.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (!pending || message?.id !== pending.id || message.method !== undefined) return;
  if (message.error) {
    pending.reject(new Error(`Codex tu choi ${pending.method} (ma ${clean(message.error.code)}).`));
  } else {
    pending.resolve(message.result);
  }
});

function send(message) {
  if (terminalError) throw terminalError;
  server.stdin.write(`${JSON.stringify(message)}\n`);
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending = { id, method, resolve, reject };
    send({ id, method, params });
  }).finally(() => { pending = undefined; });
}

const timeout = setTimeout(() => fail(new Error('Codex App Server khong tra loi trong 30 giay.')), 30_000);
try {
  await request('initialize', { clientInfo: { name: 'antigravity-suite', version: '0.1.0' } });
  send({ method: 'initialized' });
  const { account } = await request('account/read', { refreshToken: false });
  if (account?.type !== 'chatgpt') {
    throw new Error('Codex chua dung tai khoan ChatGPT. Hay dang nhap bang muc [7].');
  }

  const models = [];
  const cursors = new Set();
  let cursor = null;
  do {
    const page = await request('model/list', { includeHidden: false, cursor });
    if (!Array.isArray(page?.data)) throw new Error('Codex tra ve danh sach model khong hop le.');
    models.push(...page.data);
    cursor = page.nextCursor ?? null;
    if (cursor !== null && (typeof cursor !== 'string' || cursors.has(cursor))) {
      throw new Error('Codex tra ve con tro phan trang khong hop le.');
    }
    cursors.add(cursor);
  } while (cursor !== null);

  console.log(`\nCodex tra ve ${models.length} model (khong thay doi bo chon Antigravity):`);
  for (const model of models) {
    const id = clean(model.model || model.id);
    const name = clean(model.displayName) || id;
    console.log(`  - ${name}${name !== id && id ? ` [${id}]` : ''}${model.isDefault ? ' (mac dinh)' : ''}`);
  }
} catch (error) {
  console.error(`[Loi] ${clean(error.message)}`);
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  lines.close();
  server.stdin.end();
  // EOF normally shuts down the stdio server. Bound the wait if it stalls.
  const shutdown = setTimeout(() => {
    server.stdout.destroy();
    server.kill();
  }, 2_000);
  shutdown.unref();
  server.once('close', () => clearTimeout(shutdown));
}
