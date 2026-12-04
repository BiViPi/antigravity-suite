import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAuth } from '../src/auth.mjs';
import { injectCatalog, injectExperiments } from '../src/cloudcode.mjs';
import { validateConfig } from '../src/config.mjs';
import { planIdeSettings, stripJsonc } from '../src/ide-settings.mjs';
import { PLACEHOLDER_THOUGHT_SIGNATURE, ReplayCache } from '../src/replay-cache.mjs';
import { buildResponsesRequest, estimateTokens, readSse, replayTurnId, translateResponse } from '../src/responses.mjs';
import { startGateway, stopGateway } from '../src/server.mjs';

const cfg = JSON.parse(await readFile(new URL('../config.example.json', import.meta.url), 'utf8'));
const mockReasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque-from-provider', summary: [{ type: 'summary_text', text: 'Think' }] };
const mockCall = { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '{"city":"Hanoi"}' };
const weather = {
  systemInstruction: { parts: [{ text: 'Use the weather tool.' }, { text: 'Be concise.' }] },
  contents: [{ role: 'user', parts: [{ text: 'Weather in Hanoi?' }] }],
  tools: [{ functionDeclarations: [{
    name: 'get_weather', description: 'Get the weather',
    parameters: {
      $schema: 'https://example.invalid/schema',
      properties: { cities: { type: 'ARRAY', minItems: '1', maxItems: '3', items: { type: 'STRING', minLength: '2', maxLength: '9' } } },
      minProperties: '1', maxProperties: '2',
    },
  }] }],
};

function fixtureEvents() {
  return [
    { type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: 'Think' },
    { type: 'response.output_item.done', item: mockReasoning },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: 'Checking ' },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: 'Hanoi' },
    { type: 'response.output_item.done', item: mockCall },
    { type: 'response.completed', response: {
      output: [
        mockReasoning,
        { type: 'message', content: [{ type: 'output_text', text: 'Checking Hanoi' }] },
        mockCall,
      ],
      usage: { input_tokens: 18, output_tokens: 7, total_tokens: 25, input_tokens_details: { cached_tokens: 10 } },
    } },
  ];
}

function sseText(events = fixtureEvents()) {
  return ': example\r\n\r\n' + events.map(event => 'data: ' + JSON.stringify(event) + '\r\n\r\n').join('');
}

test('Codex and OpenAI API requests use the right instruction and output-limit fields', () => {
  const codex = buildResponsesRequest(weather, 'gpt-6.2-sol@xhigh', cfg);
  assert.equal(codex.model, 'gpt-6.2-sol');
  assert.equal(codex.stream, true);
  assert.equal(codex.store, false);
  assert.ok(codex.instructions);
  assert.ok(!Object.hasOwn(codex, 'max_output_tokens'));
  assert.deepEqual(codex.input.map(item => [item.type, item.role]), [['message', 'developer'], ['message', 'user']]);
  assert.equal(codex.input[0].content[0].text, 'Use the weather tool.\nBe concise.');
  assert.deepEqual(codex.reasoning, { effort: 'xhigh', summary: 'auto' });
  assert.deepEqual(codex.include, ['reasoning.encrypted_content']);
  assert.equal(codex.parallel_tool_calls, true);
  assert.deepEqual(codex.tools[0].parameters, {
    type: 'object',
    properties: { cities: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', minLength: 2, maxLength: 9 } } },
    minProperties: 1, maxProperties: 2,
  });

  const input = structuredClone(weather);
  input.tools[0].functionDeclarations[0].parametersJsonSchema = '{"type":"object","maxProperties":"5","properties":{"$schema":{"type":"string"}}}';
  const api = buildResponsesRequest(input, 'gpt-6.2-sol', { ...cfg, authMode: 'openai-api' });
  assert.deepEqual(api.input, codex.input.slice(1));
  assert.equal(api.instructions, codex.input[0].content[0].text);
  assert.equal(api.reasoning.effort, 'high');
  assert.equal(api.max_output_tokens, cfg.model.maxOutputTokens);
  assert.equal(api.prompt_cache_key, codex.prompt_cache_key);
  assert.deepEqual(api.tools[0].parameters, { type: 'object', maxProperties: 5, properties: { $schema: { type: 'string' } } });
});

test('background guard only downgrades small requests without tools or media', () => {
  const input = structuredClone(weather);
  delete input.tools;
  assert.equal(buildResponsesRequest(input, 'gpt-6.2-sol@xhigh', cfg).reasoning.effort, 'low');
  const image = { inlineData: { mimeType: 'image/png', data: 'AA==' } };
  input.contents[0].parts.push(image);
  const imageRequest = buildResponsesRequest(input, 'gpt-6.2-sol@xhigh', cfg);
  assert.equal(imageRequest.reasoning.effort, 'xhigh');
  assert.equal(imageRequest.input[1].content[1].image_url, 'data:image/png;base64,AA==');
  input.contents[0].parts = [{ text: 'x'.repeat(17000) }];
  assert.equal(buildResponsesRequest(input, 'gpt-6.2-sol@xhigh', cfg).reasoning.effort, 'xhigh');
});

test('tool loops replay encrypted reasoning before the matching call and ignore Gemini thoughts', () => {
  const cache = new ReplayCache();
  const key = replayTurnId(weather);
  cache.set(key, 'call_1', [mockReasoning]);
  cache.set(key, 'call_2', [mockReasoning]);
  const next = structuredClone(weather);
  next.contents.push({ role: 'model', parts: [
    { text: 'Thinking', thought: true },
    { functionCall: { id: 'call_1', name: 'get_weather', args: { city: 'Hanoi' } }, thoughtSignature: 'ignored' },
    { functionCall: { id: 'call_2', name: 'get_weather', args: { city: 'Hue' } } },
  ] }, { role: 'user', parts: [
    { functionResponse: { id: 'call_2', name: 'get_weather', response: { degrees: 30 } } },
    { functionResponse: { name: 'get_weather', response: { degrees: 24 } } },
  ] });
  const payload = buildResponsesRequest(next, 'gpt-6.2-sol', cfg, cache);
  assert.deepEqual(payload.input.slice(2).map(item => item.type),
    ['reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output']);
  assert.deepEqual(payload.input[2], mockReasoning);
  assert.deepEqual(payload.input.slice(-2).map(item => item.call_id), ['call_2', 'call_1']);
  assert.ok(!JSON.stringify(payload).includes('Thinking'));
  assert.ok(!JSON.stringify(payload).includes('ignored'));
  assert.deepEqual(cache.get('other-turn', 'call_1'), []);
});

test('replay cache expires entries and evicts the least recently used', () => {
  let now = 0;
  const cache = new ReplayCache({ maxEntries: 2, ttlMs: 10, now: () => now });
  cache.set('turn', 'a', [mockReasoning]);
  cache.set('turn', 'b', [mockReasoning]);
  assert.deepEqual(cache.get('turn', 'a'), [mockReasoning]);
  cache.set('turn', 'c', [mockReasoning]);
  assert.deepEqual(cache.get('turn', 'b'), []);
  now = 10;
  assert.deepEqual(cache.get('turn', 'a'), []);
});

test('streams and collects SSE with the identical base64 signature and opaque replay cache', async () => {
  const data = Buffer.from(sseText());
  const chunks = Array.from(data, byte => Buffer.from([byte]));
  const cache = new ReplayCache();
  const stream = [];
  await translateResponse(chunks, { cache, turnId: 'turn', emit: e => stream.push(e) });
  const unary = await translateResponse(chunks, { cache, turnId: 'turn' });
  const wireParts = stream.flatMap(e => e.candidates[0].content.parts);
  const unaryParts = unary.candidates[0].content.parts;
  assert.deepEqual(wireParts.slice(0, 3), [{ text: 'Think', thought: true }, { text: 'Checking ' }, { text: 'Hanoi' }]);
  assert.deepEqual(unaryParts.slice(0, 2), [{ text: 'Think', thought: true }, { text: 'Checking Hanoi' }]);
  for (const part of [wireParts.at(-1), unaryParts.at(-1)]) {
    assert.equal(part.functionCall.name, 'get_weather');
    assert.equal(part.thoughtSignature, PLACEHOLDER_THOUGHT_SIGNATURE);
    assert.match(part.thoughtSignature, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.equal(Buffer.from(part.thoughtSignature, 'base64').toString('base64'), part.thoughtSignature);
  }
  assert.deepEqual(cache.get('turn', 'call_1'), [mockReasoning]);
  assert.ok(!JSON.stringify([unary, stream]).includes(mockReasoning.encrypted_content));
  assert.equal(unary.candidates[0].finishReason, 'STOP');
  assert.equal(unary.usageMetadata.cachedContentTokenCount, 10);
  assert.deepEqual(stream.at(-1).usageMetadata, unary.usageMetadata);
});

test('Gemini HTTP endpoints support count, unary and streaming with aggregate stats', async t => {
  let upstreamHits = 0;
  const server = await startGateway({ ...cfg, authMode: 'openai-api', openai: {
    ...cfg.openai, apiKeyEnv: 'AGY_FIXTURE_UNUSED_KEY', apiKey: 'fake-key',
  } }, { port: 0, fetchImpl: async (url, options) => {
    upstreamHits++;
    assert.equal(url, cfg.openai.baseUrl + '/responses');
    assert.equal(JSON.parse(options.body).stream, true);
    return new Response(sseText(), { headers: { 'content-type': 'text/event-stream' } });
  } });
  t.after(() => stopGateway(server));
  const local = 'http://127.0.0.1:' + server.address().port;
  const post = path => fetch(local + path, { method: 'POST', body: JSON.stringify(weather) });
  assert.deepEqual(await (await post('/models/gpt:countTokens')).json(), { totalTokens: estimateTokens(weather) });
  assert.equal(upstreamHits, 0);
  const unary = await (await post('/v1/models/gpt:generateContent')).json();
  assert.equal(unary.candidates[0].content.parts.at(-1).thoughtSignature, PLACEHOLDER_THOUGHT_SIGNATURE);
  const stream = await post('/v1beta/models/gpt%40high:streamGenerateContent?alt=sse');
  assert.equal(stream.headers.get('cache-control'), 'no-cache');
  const events = [];
  for await (const data of readSse(stream.body)) events.push(JSON.parse(data));
  assert.ok(events.some(event => event.candidates[0].content.parts.some(part =>
    part.thoughtSignature === PLACEHOLDER_THOUGHT_SIGNATURE)));
  const stats = await (await fetch(local + '/stats')).json();
  assert.equal(upstreamHits, 2);
  assert.equal(stats.requests, 4);
  assert.equal(stats.errors, 0);
  assert.equal(stats.inputTokens, 36);
  assert.equal(stats.outputTokens, 14);
  assert.equal(stats.cachedTokens, 20);
});

test('catalog model choices route to their configured upstream IDs and efforts', async t => {
  const second = {
    ...cfg.model, id: 'fixture-second', alias: 'second', displayName: 'Fixture Second',
    efforts: ['medium', 'high'], defaultEffort: 'medium', maxOutputTokens: 2048, roles: ['executor'],
  };
  const multi = {
    ...cfg, models: [cfg.model, second], authMode: 'openai-api',
    openai: { ...cfg.openai, apiKeyEnv: 'AGY_FIXTURE_UNUSED_KEY', apiKey: 'fake-key' },
  };
  assert.throws(() => validateConfig({ ...multi, models: [cfg.model, { ...second, alias: cfg.model.alias }] }),
    /requires a unique id and alias/);
  const catalog = injectCatalog({ models: {}, groupedModels: { native: {} } }, multi);
  assert.deepEqual(Object.keys(catalog.groupedModels), ['native', 'byom/gpt-6.2', 'byom/second']);
  assert.equal(new Set(Object.values(catalog.models).map(entry => entry.model)).size, 6);
  const flag = injectExperiments({ flags: [] }, multi).flags[0];
  const roles = JSON.parse(flag.stringValue);
  assert.ok(roles.executors.includes('byom/second'));
  assert.ok(!roles.orchestrators.includes('byom/second'));

  const forwarded = [];
  const server = await startGateway(multi, { port: 0, fetchImpl: async (_url, options) => {
    forwarded.push(JSON.parse(options.body));
    return new Response(sseText(), { headers: { 'content-type': 'text/event-stream' } });
  } });
  t.after(() => stopGateway(server));
  const base = 'http://127.0.0.1:' + server.address().port + '/v1beta/models/';
  const post = async (model, body) => {
    const response = await fetch(base + encodeURIComponent(model) + ':generateContent',
      { method: 'POST', body: JSON.stringify(body) });
    await response.json();
    return response.status;
  };
  const modelFromCatalog = key => catalog.models[key].modelUrl.slice('gemini-api://'.length);
  assert.equal(await post(modelFromCatalog('byom/gpt-6.2-xhigh'), weather), 200);
  const followUp = structuredClone(weather);
  followUp.contents.push({ role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'get_weather' } }] });
  assert.equal(await post(modelFromCatalog('byom/second-high'), followUp), 200);
  assert.ok(!forwarded[1].input.some(item => item.type === 'reasoning'));
  const short = { contents: weather.contents };
  assert.equal(await post(second.id + '@low', short), 200);
  assert.equal(await post('unconfigured@high', weather), 404);
  assert.deepEqual(forwarded.map(payload => [payload.model, payload.reasoning.effort, payload.max_output_tokens]), [
    [cfg.model.id, 'xhigh', cfg.model.maxOutputTokens],
    [second.id, 'high', second.maxOutputTokens],
    [second.id, 'medium', second.maxOutputTokens],
  ]);
});

test('Codex HTTP 401 forces one refresh; failed refresh preserves the auth file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'agy-gpt-gateway-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const authFile = join(folder, 'auth.json');
  const auth = { extra: true, tokens: {
    access_token: 'test-old', refresh_token: 'test-refresh', account_id: 'test-account',
    oauth_provenance: { client_id: 'test-client', issuer: 'https://auth.openai.com' },
  } };
  await writeFile(authFile, JSON.stringify(auth));
  const codex = { ...cfg, codex: { ...cfg.codex, authFile } };
  const authRequests = [];
  const server = await startGateway(codex, { port: 0, fetchImpl: async (url, options) => {
    if (url.endsWith('/oauth/token')) {
      assert.equal(options.body.get('client_id'), 'test-client');
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      authRequests.push('refresh');
      return Response.json({ access_token: 'test-new', refresh_token: 'test-rotated' });
    }
    assert.equal(options.headers['ChatGPT-Account-ID'], 'test-account');
    const header = options.headers.Authorization;
    authRequests.push(header);
    return header === 'Bearer test-old' ? new Response(null, { status: 401 }) : new Response(sseText());
  } });
  t.after(() => stopGateway(server));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/models/gpt:generateContent', {
    method: 'POST', body: JSON.stringify(weather),
  });
  assert.equal(response.status, 200);
  await response.json();
  assert.deepEqual(authRequests, ['Bearer test-old', 'refresh', 'Bearer test-new']);
  const saved = await readFile(authFile, 'utf8');
  assert.deepEqual(JSON.parse(saved), { ...auth, tokens: { ...auth.tokens, access_token: 'test-new', refresh_token: 'test-rotated' } });
  const failingAuth = createAuth(codex, { fetchImpl: async () => new Response(null, { status: 500 }) });
  await assert.rejects(failingAuth({ forceRefresh: true }), /Unable to refresh/);
  assert.equal(await readFile(authFile, 'utf8'), saved);
});

test('JSONC sync preserves comments, unrelated settings, and real Gemini values', () => {
  const source = '// test\n{"other":"https://some.test/*path*/,}", "codeiumDev.languageServerEnv": {\n' +
    '  /* keep */ "GEMINI_API_KEY":"real", "GOOGLE_GEMINI_BASE_URL":"https://example.test", "EXTRA":"value",\n},\n}\n';
  const planned = planIdeSettings(source);
  assert.match(planned.output, /\/\* keep \*\//);
  assert.equal(planned.changes.length, 1);
  const parse = text => JSON.parse(stripJsonc(text));
  const original = parse(source);
  assert.deepEqual(parse(planned.output), { ...original, 'jetski.cloudCodeUrl': 'http://127.0.0.1:24181' });
  assert.deepEqual(parse(planIdeSettings(planned.output, { remove: true }).output), original);

  const applied = planIdeSettings('{"other": [true, false,], "codeiumDev.languageServerEnv":{"EXTRA": "stay"}}\n');
  assert.equal(applied.changes.length, 3);
  const removed = planIdeSettings(applied.output, { remove: true });
  assert.deepEqual(parse(removed.output), { other: [true, false], 'codeiumDev.languageServerEnv': { EXTRA: 'stay' } });
});
