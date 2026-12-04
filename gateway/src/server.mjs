import { createServer } from 'node:http';
import { createAuth } from './auth.mjs';
import { createCloudCodeProxy } from './cloudcode.mjs';
import { validateConfig } from './config.mjs';
import { HttpError, sendJson } from './http.mjs';
import { ReplayCache } from './replay-cache.mjs';
import { createResponsesHandler, parseGeminiRoute } from './responses.mjs';

const loopbackHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;

export function createGateway(cfg, { fetchImpl, proxySend } = {}) {
  validateConfig(cfg);
  const started = Date.now();
  const stats = {
    requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
    authMode: cfg.authMode, startedAt: new Date(started).toISOString(),
  };
  const cache = new ReplayCache();
  const getAuth = createAuth(cfg, { fetchImpl });
  const gemini = createResponsesHandler(cfg, { cache, getAuth, fetchImpl });
  const cloudCode = createCloudCodeProxy(cfg, { send: proxySend });
  const recordUsage = usage => {
    stats.inputTokens += usage.promptTokenCount;
    stats.outputTokens += usage.candidatesTokenCount;
    stats.cachedTokens += usage.cachedContentTokenCount;
  };

  const server = createServer(async (req, res) => {
    stats.requests++;
    let failed = false;
    function countError() {
      if (!failed) stats.errors++;
      failed = true;
    }
    res.once('finish', () => { if (res.statusCode >= 400) countError(); });
    const abort = new AbortController();
    res.once('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      if (!loopbackHost.test(req.headers.host ?? '') ||
          String(req.headers['sec-fetch-site']).toLowerCase() === 'cross-site') {
        throw new HttpError(403, 'Forbidden');
      }
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw new HttpError(400, 'Invalid path');
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/healthz') return sendJson(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/stats') {
        return sendJson(res, 200, { ...stats, uptimeSec: Math.floor((Date.now() - started) / 1000) });
      }
      if (req.method === 'POST' && url.pathname === '/__shutdown') {
        sendJson(res, 200, { ok: true, stopping: true });
        setImmediate(() => {
          if (server.listening) server.close();
        });
        return;
      }
      const route = req.method === 'POST' ? parseGeminiRoute(url.pathname) : null;
      if (route) return await gemini(req, res, route, abort.signal, recordUsage);
      if (/^\/v1(?:internal|alpha|beta|main)[:/]/.test(url.pathname)) {
        return await cloudCode(req, res, url, abort.signal);
      }
      throw new HttpError(404, 'Not found');
    } catch (error) {
      if (abort.signal.aborted) return;
      countError();
      if (res.headersSent) {
        if (!res.writableEnded && String(res.getHeader('content-type')).startsWith('text/event-stream')) {
          res.end('data: ' + JSON.stringify({ error: { code: 502, message: 'Upstream stream failed' } }) + '\n\n');
        } else if (!res.writableEnded) res.destroy();
      } else {
        const status = error instanceof HttpError ? error.status : 502;
        sendJson(res, status, { error: { code: status, message: error instanceof HttpError ? error.message : 'Gateway request failed' } });
      }
    }
  });
  return server;
}

export async function startGateway(cfg, { port = cfg.port, ...options } = {}) {
  const server = createGateway(cfg, options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

export async function stopGateway(server) {
  const force = setTimeout(() => server.closeAllConnections(), 5000).unref();
  try {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } finally {
    clearTimeout(force);
  }
}
