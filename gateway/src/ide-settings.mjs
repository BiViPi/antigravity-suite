import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const url = 'http://127.0.0.1:24181';
const dummyKey = 'agy-gpt-local';
const cloudKey = 'jetski.cloudCodeUrl';
const envKey = 'codeiumDev.languageServerEnv';
const baseKey = 'GOOGLE_GEMINI_BASE_URL';
const apiKey = 'GEMINI_API_KEY';

function jsoncTokens(source) {
  return source.replace(/^\uFEFF/, ' ')
    .replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      token => token[0] === '"' ? token : token.replace(/[^\r\n]/g, ' '));
}

export function stripJsonc(source) {
  return jsoncTokens(source).replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g,
    token => token === ',' ? ' ' : token);
}

function objectMembers(source, start) {
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]|[^\s{}\[\]:,]+/gy;
  function next() {
    while (/\s/.test(source[tokens.lastIndex] ?? '')) tokens.lastIndex++;
    return tokens.exec(source);
  }
  tokens.lastIndex = start;
  next();
  let token = next();
  const members = new Map();
  while (token[0] !== '}') {
    const name = JSON.parse(token[0]);
    const keyStart = token.index;
    next(); // colon
    token = next();
    const valueStart = token.index;
    let depth = 0;
    do {
      if (token[0] === '{' || token[0] === '[') depth++;
      if (token[0] === '}' || token[0] === ']') depth--;
      if (depth > 0) token = next();
    } while (depth > 0);
    const valueEnd = tokens.lastIndex;
    token = next();
    const comma = token[0] === ',' ? token.index : undefined;
    if (members.has(name)) throw new Error('Antigravity IDE settings contains duplicate keys');
    members.set(name, { keyStart, valueStart, valueEnd, comma });
    if (comma !== undefined) token = next();
  }
  return { members, close: token.index };
}

function edit(source, parent, key, value) {
  const cleaned = jsoncTokens(source);
  const root = objectMembers(cleaned, cleaned.indexOf('{'));
  const target = parent ? objectMembers(cleaned, root.members.get(parent).valueStart) : root;
  const member = target.members.get(key);
  if (member) {
    if (value !== undefined) {
      return source.slice(0, member.valueStart) + JSON.stringify(value) + source.slice(member.valueEnd);
    }
    const rest = member.comma === undefined ? source.slice(member.valueEnd)
      : source.slice(member.valueEnd, member.comma) + source.slice(member.comma + 1);
    return source.slice(0, member.keyStart) + rest;
  }
  const last = [...target.members.values()].at(-1);
  const entry = JSON.stringify(key) + ': ' + JSON.stringify(value);
  const offset = last ? (last.comma ?? last.valueEnd - 1) + 1 : target.close;
  const prefix = last && last.comma === undefined ? ', ' : ' ';
  return source.slice(0, offset) + prefix + entry + source.slice(offset);
}

function isLoopbackUrl(value) {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function planIdeSettings(source, { remove = false } = {}) {
  let settings;
  try {
    settings = JSON.parse(stripJsonc(source));
    if (!isObject(settings)) throw new Error();
  } catch {
    throw new Error('Antigravity IDE settings.json is invalid JSONC');
  }
  const changes = [];
  let output = source;
  function change(parent, key, value) {
    output = edit(output, parent, key, value);
    changes.push((value === undefined ? 'Remove ' : 'Set ') + (parent ? parent + '.' : '') + key +
      (value === undefined ? '' : ' = ' + JSON.stringify(value)));
  }
  const env = settings[envKey];
  if (env !== undefined && !isObject(env)) throw new Error(envKey + ' must be a JSON object');
  if (remove) {
    if (settings[cloudKey] === url) change(null, cloudKey, undefined);
    if (env?.[baseKey] === url) change(envKey, baseKey, undefined);
    if (env?.[apiKey] === dummyKey) change(envKey, apiKey, undefined);
  } else {
    if (settings[cloudKey] !== url) change(null, cloudKey, url);
    if (!env) change(null, envKey, { [baseKey]: url, [apiKey]: dummyKey });
    else {
      if (!Object.hasOwn(env, baseKey) || (env[baseKey] !== url && isLoopbackUrl(env[baseKey]))) {
        change(envKey, baseKey, url);
      }
      if (!Object.hasOwn(env, apiKey) || env[apiKey] === '') change(envKey, apiKey, dummyKey);
    }
  }
  JSON.parse(stripJsonc(output));
  return { output, changes };
}

export async function syncIde({ dryRun = false, remove = false } = {}) {
  if (!process.env.APPDATA) throw new Error('APPDATA is missing');
  const folder = join(process.env.APPDATA, 'Antigravity IDE', 'User');
  const file = join(folder, 'settings.json');
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Unable to read Antigravity IDE settings.json');
  }
  const { output, changes } = planIdeSettings(source ?? '{}\n', { remove });
  if (dryRun || !changes.length) return changes;
  const temp = join(folder, '.agy-settings-' + randomUUID() + '.tmp');
  try {
    await writeFile(temp, output, { flag: 'wx', mode: 0o600 });
    if (source !== undefined) {
      await writeFile(file + '.agy-gpt-gateway.bak', source, { flag: 'wx', mode: 0o600 }).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
    const latest = await readFile(file, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (latest !== source) throw new Error('IDE settings changed during sync. Retry with the IDE closed.');
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return changes;
}
