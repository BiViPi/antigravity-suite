import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { injectCatalog, injectExperiments, injectAICodeConfig, cloudCodeUpstreams, aiCodeUpstream } from '../src/cloudcode.mjs';
import { startGateway, stopGateway } from '../src/server.mjs';

const cfg = JSON.parse(await readFile(new URL('../config.example.json', import.meta.url), 'utf8'));
const base = 'byom/gpt-6.2';

test('catalog assigns distinct unused placeholders and creates a High-default family', () => {
  const doc = {
    models: {
      native: { model: 'MODEL_PLACEHOLDER_M334' },
      MODEL_PLACEHOLDER_M335: { model: 'NATIVE' },
    },
    groupedModels: { native: { displayName: 'Native' } },
    agentModelSorts: [{ displayName: 'Agent', groups: [
      { displayName: 'Other', modelIds: ['other'] }, { displayName: 'Recommended', modelIds: ['native'] },
    ] }],
  };
  assert.equal(injectCatalog(doc, cfg), doc);
  const variants = cfg.model.efforts.map(effort => base + '-' + effort);
  assert.deepEqual(doc.groupedModels[base], {
    displayName: 'GPT-6.2',
    defaultThinkingSuffix: 'high',
    supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'xhigh', thinkingDisplayName: 'Extra' },
    ],
  });
  assert.deepEqual(variants.map(key => doc.models[key].model),
    [336, 337, 338, 339].map(id => 'MODEL_PLACEHOLDER_M' + id));
  assert.deepEqual(variants.map(key => doc.models[key].displayName),
    ['Low', 'Medium', 'High', 'Extra'].map(label => 'GPT-6.2 (' + label + ')'));
  assert.deepEqual(variants.map(key => doc.models[key].thinkingLevel), [1, 2, 3, 4]);
  assert.deepEqual(doc.agentModelSorts[0].groups[1].modelIds, ['native', base + '-high', base + '-low', base + '-medium', base + '-xhigh']);
  assert.deepEqual(doc.agentModelSorts[0].groups[0].modelIds, ['other']);
  assert.equal(doc.models[base + '-high'].maxTokens, 321536);
  assert.equal(doc.models[base + '-high'].maxOutputTokens, 65536);
  assert.equal(doc.models[base + '-high'].modelUrl, 'gemini-api://gpt-6.2-sol@high');
  const once = structuredClone(doc);
  injectCatalog(doc, cfg);
  assert.deepEqual(doc, once);
});

test('catalog adds standalone variants with a 40k token floor or leaves a full catalog intact', () => {
  for (const group of [undefined, {}]) {
    const doc = { models: {}, groupedModels: group };
    injectCatalog(doc, { ...cfg, model: { ...cfg.model, maxOutputTokens: 100 } });
    assert.deepEqual(doc.groupedModels, group);
    assert.equal(doc.models[base + '-low'].maxTokens, 296000);
    assert.equal(doc.models[base + '-low'].maxOutputTokens, 100);
    assert.equal(doc.agentModelSorts[0].groups[0].modelIds[0], base + '-high');
  }
  const doc = { models: Object.fromEntries(Array.from({ length: 30 }, (_, i) =>
    ['native-' + i, { model: 'MODEL_PLACEHOLDER_M' + (334 + i) }])) };
  assert.deepEqual(injectCatalog(structuredClone(doc), cfg), doc);
});

test('experiment roles preserve flags, avoid duplicates, and respect model roles', () => {
  const name = 'orchestrator-model-roles';
  const roles = { executors: ['native', base], orchestrators: ['native'], other: true };
  const updated = { ...roles, orchestrators: ['native', base] };
  const googleFlag = { name, stringValue: JSON.stringify(roles), value: '{"legacy":true}' };
  const experiments = { flags: [{ name: 'unrelated', value: 'keep' }, googleFlag] };
  injectExperiments(experiments, cfg);
  injectExperiments(experiments, cfg);
  assert.deepEqual(experiments.flags[0], { name: 'unrelated', value: 'keep' });
  assert.deepEqual(JSON.parse(googleFlag.stringValue), updated);
  assert.equal(googleFlag.value, '{"legacy":true}');

  for (const legacy of [{ name, value: JSON.stringify(roles) }, { name, stringValue: '', value: roles }]) {
    const ai = { experimentConfig: { experimentFlags: [legacy] } };
    injectAICodeConfig(ai, cfg);
    assert.deepEqual(JSON.parse(legacy.stringValue), updated);
  }
  assert.deepEqual(roles.orchestrators, ['native']);

  const empty = {};
  injectAICodeConfig(empty, { ...cfg, model: { ...cfg.model, roles: ['executor'] } });
  const [created] = empty.experimentConfig.experimentFlags;
  assert.deepEqual(Object.keys(created).sort(), ['name', 'stringValue']);
  assert.equal(created.name, name);
  assert.deepEqual(JSON.parse(created.stringValue), {
    orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
    executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5', base],
  });
});

function localRequest(port, path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, ...options }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) });
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('gateway rejects non-loopback configuration and cross-site requests', async t => {
  await assert.rejects(startGateway({ ...cfg, host: '0.0.0.0' }, { port: 0 }), /loopback/);
  const server = await startGateway({ ...cfg, host: '::1' }, { port: 0 });
  t.after(() => stopGateway(server));
  assert.equal(server.address().address, '127.0.0.1');
  const port = server.address().port;
  for (const path of ['/healthz', '/stats']) {
    assert.equal((await localRequest(port, path, { headers: { host: 'attacker.invalid' } })).status, 403);
    assert.equal((await localRequest(port, path, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    for (const host of ['localhost', '127.0.0.1:24181', '[::1]:24181']) {
      assert.equal((await localRequest(port, path, { headers: { host } })).status, 200);
    }
  }
});

test('proxy fails over, mutates gzipped metadata, and forwards other response bytes unchanged', async t => {
  const hits = [];
  const original = Buffer.from([0, 223, 1, 255]);
  const server = await startGateway(cfg, { port: 0, proxySend: async (url, options, body) => {
    hits.push(url.origin);
    if (hits.length === 1) throw new Error('offline');
    if (url.pathname === '/v1internal:fetchAvailableModels') {
      assert.equal(options.headers['accept-encoding'], undefined);
      const compressed = gzipSync(JSON.stringify({ models: {} }));
      return Object.assign(Readable.from([compressed]), {
        statusCode: 200,
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': compressed.length },
      });
    }
    assert.deepEqual(body, original);
    assert.equal(options.headers['x-fixture'], 'retained');
    assert.equal(options.headers['accept-encoding'], 'gzip, br');
    assert.equal(options.headers['x-local'], undefined);
    assert.equal(options.headers.host, undefined);
    return Object.assign(Readable.from([original]), {
      statusCode: 200,
      headers: { 'x-fixture': 'retained', 'content-type': 'application/octet-stream', connection: 'x-local', 'x-local': 'hidden' },
    });
  } });
  t.after(() => stopGateway(server));
  const port = server.address().port;
  const metadata = await localRequest(port, '/v1internal:fetchAvailableModels', {
    method: 'POST', headers: { 'accept-encoding': 'gzip, br' },
  });
  assert.equal(metadata.status, 200);
  assert.equal(metadata.headers['content-encoding'], undefined);
  assert.ok(JSON.parse(metadata.bytes).models[base + '-high']);
  for (const route of [
    '/v1internal:generateContent', '/v1internal/other',
    '/v1alpha:other', '/v1alpha/other', '/v1beta:other', '/v1main:other',
  ]) {
    const passthrough = await localRequest(port, route, {
      method: 'POST', body: original,
      headers: {
        'x-fixture': 'retained', connection: 'x-local', 'x-local': 'hidden',
        'content-length': original.length, 'accept-encoding': 'gzip, br',
      },
    });
    assert.equal(passthrough.status, 200);
    assert.equal(passthrough.headers['x-fixture'], 'retained');
    assert.equal(passthrough.headers['x-local'], undefined);
    assert.deepEqual(passthrough.bytes, original);
  }
  assert.deepEqual(hits, [
    ...cloudCodeUpstreams, cloudCodeUpstreams[1], cloudCodeUpstreams[1], ...Array(4).fill(aiCodeUpstream),
  ]);
});

test('proxy mutates experiment and config metadata with Brotli, deflate, or identity encoding', async t => {
  const routes = new Map([
    ['/v1internal:listExperiments', ['POST', 'br', brotliCompressSync]],
    ['/v1alpha/config:fetchConfig', ['GET', 'deflate', deflateSync]],
    ['/v1beta:fetchConfig', ['GET', 'identity', buffer => buffer]],
  ]);
  const server = await startGateway(cfg, { port: 0, proxySend: async (url, options) => {
    const [method, encoding, compress] = routes.get(url.pathname);
    assert.equal(options.method, method);
    assert.equal(options.headers['accept-encoding'], undefined);
    return Object.assign(Readable.from([compress(Buffer.from('{}'))]), {
      statusCode: 200,
      headers: { 'content-type': 'application/json', 'content-encoding': encoding, etag: 'original' },
    });
  } });
  t.after(() => stopGateway(server));
  for (const [route, [method]] of routes) {
    const res = await localRequest(server.address().port, route, {
      method, headers: { 'accept-encoding': 'gzip, br, deflate' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.equal(res.headers.etag, undefined);
    const doc = JSON.parse(res.bytes);
    const [flag] = doc.flags ?? doc.experimentConfig.experimentFlags;
    assert.equal(flag.name, 'orchestrator-model-roles');
    assert.ok(JSON.parse(flag.stringValue).executors.includes(base));
  }
});

test('Cloud Code retries slash-delimited routes on authorization, not found, and server errors', async t => {
  for (const code of [401, 403, 404, 500, 501, 502, 503, 504, 599]) {
    await t.test(String(code), async t => {
      const attempt = [];
      const path = '/v1internal/metadata?client=ide';
      const server = await startGateway(cfg, { port: 0, proxySend: async url => {
        attempt.push(url.href);
        const primary = url.origin === cloudCodeUpstreams[0];
        return Object.assign(Readable.from([Buffer.from(primary ? 'retry' : 'ok')]), {
          statusCode: primary ? code : 200, headers: {},
        });
      } });
      t.after(() => stopGateway(server));
      const res = await localRequest(server.address().port, path);
      assert.equal(res.status, 200);
      assert.equal(res.bytes.toString(), 'ok');
      assert.deepEqual(attempt, cloudCodeUpstreams.map(origin => origin + path));
    });
  }
});
