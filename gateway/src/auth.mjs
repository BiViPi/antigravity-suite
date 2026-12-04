import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const refreshUrl = 'https://auth.openai.com/oauth/token';
const defaultClientId = 'app_EMoamEEZ73f0CkXaXp7hrann';

function expandHome(file) {
  const home = process.env.USERPROFILE || homedir();
  return file.replace(/^%USERPROFILE%|^~(?=[/\\]|$)/i, () => home);
}

function expiresSoon(token) {
  try {
    const exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).exp;
    return Number.isFinite(exp) && exp <= Date.now() / 1000 + 120;
  } catch {
    return false;
  }
}

function fingerprint(info) {
  return [info.mtimeNs, info.ctimeNs, info.size, info.ino].join(':');
}

export function createAuth(cfg, { fetchImpl = fetch } = {}) {
  let cached;
  let inFlight;
  const authFile = cfg.authMode === 'codex-local' ? expandHome(cfg.codex.authFile) : undefined;

  async function load() {
    try {
      const before = await stat(authFile, { bigint: true });
      const version = fingerprint(before);
      if (cached?.version === version) return cached;
      const source = await readFile(authFile, 'utf8');
      const doc = JSON.parse(source);
      if (!doc.tokens?.access_token) throw new Error();
      const after = await stat(authFile, { bigint: true });
      if (fingerprint(after) !== version) throw new Error();
      cached = { version, source, doc };
      return cached;
    } catch {
      throw new Error('Unable to read Codex auth.json or its access token');
    }
  }

  async function refresh(current) {
    const tokens = current.doc.tokens;
    if (!tokens.refresh_token) throw new Error('Codex auth.json has no refresh token');
    try {
      const response = await fetchImpl(refreshUrl, {
        method: 'POST',
        redirect: 'error',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: tokens.oauth_provenance?.client_id || defaultClientId,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      const updated = await response.json();
      if (typeof updated.access_token !== 'string' || !updated.access_token) throw new Error();

      const doc = { ...current.doc, tokens: {
        ...tokens,
        access_token: updated.access_token,
        refresh_token: updated.refresh_token || tokens.refresh_token,
        ...(updated.id_token ? { id_token: updated.id_token } : {}),
        ...(updated.account_id ? { account_id: updated.account_id } : {}),
      } };
      const temp = join(dirname(authFile), '.agy-auth-' + randomUUID() + '.tmp');
      try {
        const source = JSON.stringify(doc, null, 2) + '\n';
        const info = await stat(authFile, { bigint: true });
        if (fingerprint(info) !== current.version) return load();
        await writeFile(temp, source, { flag: 'wx', mode: 0o600 });
        const temporaryVersion = await stat(temp, { bigint: true });
        if (fingerprint(await stat(authFile, { bigint: true })) !== current.version ||
            await readFile(authFile, 'utf8') !== current.source) return load();
        await rename(temp, authFile);
        const saved = await stat(authFile, { bigint: true });
        if (saved.ino !== temporaryVersion.ino || saved.mtimeNs !== temporaryVersion.mtimeNs) {
          return load();
        }
        cached = { version: fingerprint(saved), source, doc };
        return cached;
      } finally {
        await unlink(temp).catch(() => {});
      }
    } catch {
      throw new Error('Unable to refresh or save Codex credentials');
    }
  }

  return async function getAuth({ forceRefresh = false, rejectedAuthorization } = {}) {
    if (cfg.authMode === 'openai-api') {
      const key = process.env[cfg.openai.apiKeyEnv] || cfg.openai.apiKey;
      if (!key) throw new Error('OpenAI API key missing from the configured environment variable and config');
      return {
        endpoint: cfg.openai.baseUrl.replace(/\/+$/, '') + '/responses',
        headers: { Authorization: 'Bearer ' + key },
        isCodexBackend: false,
      };
    }

    let current = inFlight ? await inFlight : await load();
    const rejectedCurrent = !rejectedAuthorization ||
      rejectedAuthorization === 'Bearer ' + current.doc.tokens.access_token;
    if ((forceRefresh && rejectedCurrent) || expiresSoon(current.doc.tokens.access_token)) {
      inFlight ??= refresh(current).finally(() => { inFlight = undefined; });
      current = await inFlight;
    }

    const { access_token, account_id } = current.doc.tokens;
    const { baseUrl, originator, version } = cfg.codex;
    return {
      endpoint: baseUrl.replace(/\/+$/, '') + '/responses',
      headers: {
        Authorization: 'Bearer ' + access_token,
        originator,
        'User-Agent': originator + '/' + version,
        version,
        ...(account_id ? { 'ChatGPT-Account-ID': account_id } : {}),
      },
      isCodexBackend: true,
    };
  };
}
