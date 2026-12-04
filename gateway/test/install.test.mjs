import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import test from 'node:test';
import { detectInstallTargets, removeProfileMarker, upsertProfileMarker } from '../src/install.mjs';
import { startGateway, stopGateway } from '../src/server.mjs';

const env = {
  LOCALAPPDATA: 'C:\\Users\\Example\\AppData\\Local',
  APPDATA: 'C:\\Users\\Example\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\Example',
  ProgramFiles: 'C:\\Program Files',
};
const primaryApp = env.LOCALAPPDATA + '\\Programs\\Antigravity\\Antigravity.exe';
const alternateApp = env.LOCALAPPDATA + '\\Antigravity\\Antigravity.exe';
const systemApp = env.ProgramFiles + '\\Antigravity\\Antigravity.exe';
const ideUserDir = env.APPDATA + '\\Antigravity IDE\\User';
const settings = ideUserDir + '\\settings.json';
const startupDir = env.APPDATA + '\\Microsoft\\Windows\\Start Menu\\Programs\\Startup';
const desktopDir = env.USERPROFILE + '\\Desktop';
const documents = env.USERPROFILE + '\\Documents';

for (const { name, paths, appExe, ide } of [
  { name: 'both Desktop App and IDE', paths: [primaryApp, alternateApp, systemApp, settings], appExe: primaryApp, ide: true },
  { name: 'IDE directory only', paths: [ideUserDir], appExe: null, ide: true },
  { name: 'Desktop App only', paths: [alternateApp, systemApp], appExe: alternateApp, ide: false },
  { name: 'neither Desktop App nor IDE', paths: [], appExe: null, ide: false },
]) {
  test('detects ' + name, () => {
    const present = new Set([...paths, startupDir, desktopDir, documents]);
    const targets = detectInstallTargets({ env, existsSync: path => present.has(path) });
    assert.deepEqual(targets, {
      appExe, ideSettingsPath: ide ? settings : null, ideUserDir: ide ? ideUserDir : null,
      startupDir, desktopDir,
      psProfiles: [
        documents + '\\WindowsPowerShell\\Microsoft.PowerShell_profile.ps1',
        documents + '\\PowerShell\\Microsoft.PowerShell_profile.ps1',
      ],
    });
  });
}

test('detects the Program Files fallback and omits missing folders', () => {
  assert.deepEqual(detectInstallTargets({ env, existsSync: path => path === systemApp }), {
    appExe: systemApp, ideSettingsPath: null, ideUserDir: null,
    startupDir: null, desktopDir: null, psProfiles: [],
  });
  assert.equal(detectInstallTargets({ env: {}, existsSync: () => true }).appExe, null);
});

const snippet = "& 'C:\\gateway\\windows\\scrub-env.ps1'";
const block = '# >>> agy-gpt-gateway >>>\r\n' + snippet + '\r\n# <<< agy-gpt-gateway <<<\r\n';

test('upserts a managed block in an empty or missing profile and is idempotent', () => {
  for (const content of ['', null, undefined]) {
    const installed = upsertProfileMarker(content, snippet);
    assert.equal(installed, block);
    assert.equal(upsertProfileMarker(installed, snippet), installed);
    assert.equal(removeProfileMarker(installed), '');
  }
  assert.equal(upsertProfileMarker('\uFEFF', snippet), '\uFEFF' + block);
  assert.equal(removeProfileMarker('\uFEFF' + block), '\uFEFF');
});

test('upserts in place and preserves unrelated profile lines', () => {
  const before = '# before\n\n';
  const after = 'Write-Output "after"';
  const existing = block.replaceAll('\r\n', '\n');
  const output = upsertProfileMarker(before + existing + after, 'Write-Output "replacement"');
  assert.equal(output, before + existing.replace(snippet, 'Write-Output "replacement"') + after);
  assert.equal(upsertProfileMarker(before + existing + existing + after, snippet), before + existing + after);
  assert.equal(upsertProfileMarker(after, snippet), after + '\r\n' + block);
  assert.equal(removeProfileMarker(output), before + after);
});

test('removes only complete marker blocks', () => {
  const unrelated = '# >>> agy-gpt-gateway >>>\r\n# Unrelated lines\r\n';
  assert.equal(removeProfileMarker(unrelated + block + '# end\r\n'), unrelated + '# end\r\n');
  assert.equal(removeProfileMarker(block.trimEnd()), '');
  assert.equal(removeProfileMarker(null), '');
});

test('shutdown rejects cross-site and non-loopback Host requests and closes on loopback POST',
  { timeout: 5000 }, async t => {
    const cfg = JSON.parse(await readFile(new URL('../config.example.json', import.meta.url), 'utf8'));
    const server = await startGateway(cfg, { port: 0 });
    t.after(async () => { if (server.listening) await stopGateway(server); });
    const port = server.address().port;
    const send = (method, headers) => new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/__shutdown', method, headers, agent: false }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal((await send('GET')).status, 404);
    assert.equal((await send('POST', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await send('POST', { Host: 'example.invalid' })).status, 403);
    assert.equal(server.listening, true);
    const closed = once(server, 'close');
    const result = await send('POST');
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true, stopping: true });
    await closed;
    assert.equal(server.listening, false);
  });
