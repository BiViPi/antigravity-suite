import { once } from 'node:events';
import { configuredModels } from './config.mjs';
import { HttpError, readJson, sendJson } from './http.mjs';
import { PLACEHOLDER_THOUGHT_SIGNATURE, stableHash } from './replay-cache.mjs';

const intKeywords = new Set(['minItems', 'maxItems', 'minLength', 'maxLength', 'minProperties', 'maxProperties']);
const schemaMaps = new Set(['properties', 'patternProperties', '$defs', 'definitions']);
const schemaChildren = new Set([
  'items', 'prefixItems', 'additionalItems', 'additionalProperties', 'unevaluatedProperties',
  'unevaluatedItems', 'contains', 'propertyNames', 'if', 'then', 'else',
  'not', 'allOf', 'anyOf', 'oneOf',
]);

function normalizeSchema(schema) {
  if (Array.isArray(schema)) return schema.map(normalizeSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const entries = Object.entries(schema).filter(([key]) => key !== '$schema').map(([key, value]) => {
    if (intKeywords.has(key) && typeof value === 'string' && /^\d+$/.test(value) &&
        Number.isSafeInteger(Number(value))) value = Number(value);
    if (schemaMaps.has(key) && value && typeof value === 'object') {
      value = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalizeSchema(child)]));
    }
    if (schemaChildren.has(key)) value = normalizeSchema(value);
    if (key === 'type') value = Array.isArray(value)
      ? value.map(type => typeof type === 'string' ? type.toLowerCase() : type)
      : typeof value === 'string' ? value.toLowerCase() : value;
    return [key, value];
  });
  return Object.fromEntries(entries);
}

export function estimateTokens(body) {
  return Math.ceil(Buffer.byteLength(JSON.stringify(body), 'utf8') / 4);
}

function media(part) {
  return part.inlineData ?? part.inline_data ?? part.fileData ?? part.file_data ?? part.videoMetadata;
}

function systemText(body) {
  const system = body.systemInstruction;
  if (typeof system === 'string') return system;
  return (system?.parts ?? []).filter(part => !part.thought)
    .map(part => part.text).filter(text => typeof text === 'string').join('\n');
}

export function replayTurnId(body, modelId) {
  const turn = [body.sessionId ?? null, systemText(body),
    body.contents?.find(content => content.role === 'user' || !content.role)?.parts ?? []];
  if (modelId !== undefined) turn.push(modelId);
  return stableHash(turn);
}

export function buildResponsesRequest(body, modelPath, cfg, replayCache) {
  const suffix = /@([^@]+)$/.exec(modelPath);
  const modelId = suffix ? modelPath.slice(0, suffix.index) : modelPath;
  const model = cfg.models ? configuredModels(cfg).find(entry => entry.id === modelId) : cfg.model;
  if (!model) throw new HttpError(404, 'Model is not configured');

  const input = [];
  const pending = new Map();
  const replayed = new Set();
  const isCodex = cfg.authMode === 'codex-local';
  const system = systemText(body);
  const turnId = replayTurnId(body);
  const replayId = cfg.models ? replayTurnId(body, model.id) : turnId;
  if (isCodex && system) {
    input.push({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: system }] });
  }

  for (const [index, content] of (body.contents ?? []).entries()) {
    const assistant = content.role === 'model';
    let parts = [];
    function flush() {
      if (parts.length) input.push({ type: 'message', role: assistant ? 'assistant' : 'user', content: parts });
      parts = [];
    }
    for (const [partIndex, part] of (content.parts ?? []).entries()) {
      if (part.thought) continue;
      if (part.functionCall) {
        flush();
        const call = part.functionCall;
        const callId = call.id || 'call_' + stableHash([turnId, index, partIndex, call.name]).slice(0, 32);
        for (const item of replayCache?.get(replayId, callId) ?? []) {
          const id = item.id || item.encrypted_content;
          if (!replayed.has(id)) {
            input.push(item);
            replayed.add(id);
          }
        }
        if (!pending.has(call.name)) pending.set(call.name, []);
        pending.get(call.name).push(callId);
        input.push({ type: 'function_call', call_id: callId, name: call.name, arguments: JSON.stringify(call.args ?? {}) });
      } else if (part.functionResponse) {
        flush();
        const reply = part.functionResponse;
        const matching = pending.get(reply.name) ?? [];
        const callId = reply.id || matching[0];
        if (!callId) throw new HttpError(400, 'Function response is missing its matching call ID');
        const match = matching.indexOf(callId);
        if (match !== -1) matching.splice(match, 1);
        input.push({ type: 'function_call_output', call_id: callId, output: JSON.stringify(reply.response ?? {}) });
      } else if (typeof part.text === 'string') {
        parts.push(assistant ? { type: 'output_text', text: part.text, annotations: [] }
          : { type: 'input_text', text: part.text });
      } else if (media(part)) {
        const image = part.inlineData ?? part.inline_data;
        const mime = image?.mimeType ?? image?.mime_type;
        if (assistant || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime) ||
            typeof image?.data !== 'string') throw new HttpError(400, 'Unsupported media part');
        parts.push({ type: 'input_image', image_url: 'data:' + mime + ';base64,' + image.data, detail: 'auto' });
      }
    }
    flush();
  }

  const tools = (body.tools ?? []).flatMap(tool => tool.functionDeclarations ?? []).map(tool => {
    const raw = tool.parametersJsonSchema ?? tool.parameters;
    const schema = normalizeSchema(typeof raw === 'string' ? JSON.parse(raw) : raw);
    return {
      type: 'function', name: tool.name, description: tool.description,
      parameters: { ...schema, type: 'object' }, strict: false,
    };
  });
  const requested = suffix?.[1];
  let effort = model.efforts.includes(requested) ? requested : model.defaultEffort;
  const hasMedia = [...(body.contents ?? []), body.systemInstruction].some(content => content?.parts?.some(media));
  if (cfg.backgroundGuard.enabled && model.efforts.includes(cfg.backgroundGuard.effort) &&
      !(body.tools?.length) && !hasMedia &&
      estimateTokens(body) <= cfg.backgroundGuard.maxApproxTokens) effort = cfg.backgroundGuard.effort;
  const firstUser = body.contents?.find(content => content.role === 'user' || !content.role);
  return {
    model: model.id,
    instructions: isCodex ? 'Follow the conversation instructions.' : system || undefined,
    input,
    ...(isCodex ? {} : { max_output_tokens: model.maxOutputTokens }),
    ...(tools.length ? { tools, parallel_tool_calls: true } : {}),
    ...(model.reasoning ? { reasoning: { effort, summary: 'auto' }, include: ['reasoning.encrypted_content'] } : {}),
    ...(firstUser ? { prompt_cache_key: stableHash([system, firstUser]) } : {}),
    store: false,
    stream: true,
  };
}

export async function* readSse(stream) {
  if (!stream) return;
  const decoder = new TextDecoder();
  let pending = '';
  let data = [];
  function* readLines(end = false) {
    if (end) pending += '\n\n';
    while (true) {
      const index = pending.search(/[\r\n]/);
      if (index === -1 || (!end && pending[index] === '\r' && index === pending.length - 1)) return;
      const line = pending.slice(0, index);
      pending = pending.slice(index + (pending.slice(index, index + 2) === '\r\n' ? 2 : 1));
      if (line === '') {
        if (data.length) {
          yield data.join('\n');
          data = [];
        }
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
  }
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    yield* readLines();
  }
  pending += decoder.decode();
  yield* readLines(true);
}

function candidate(parts, finishReason) {
  return { index: 0, content: { role: 'model', parts }, ...(finishReason ? { finishReason } : {}) };
}

function usageMetadata(usage) {
  return {
    promptTokenCount: usage?.input_tokens ?? 0,
    candidatesTokenCount: usage?.output_tokens ?? 0,
    totalTokenCount: usage?.total_tokens ?? ((usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0)),
    cachedContentTokenCount: usage?.input_tokens_details?.cached_tokens ?? 0,
    thoughtsTokenCount: usage?.output_tokens_details?.reasoning_tokens ?? 0,
  };
}

export async function translateResponse(stream, { cache, turnId, emit, onUsage } = {}) {
  const parts = [];
  const reasoning = new Map();
  const calls = new Set();
  const deltas = new Set();
  const accept = async (part, combineWithPrevious = false) => {
    const previous = parts.at(-1);
    if (emit) await emit({ candidates: [candidate([part])] });
    else if (combineWithPrevious && previous?.text !== undefined && !!previous.thought === !!part.thought) {
      previous.text += part.text;
    } else parts.push(part);
  };

  async function acceptItem(item) {
    if (item.type === 'reasoning') {
      if (item.encrypted_content) reasoning.set(item.id ?? item.encrypted_content, item);
    } else if (item.type === 'function_call' && !calls.has(item.call_id)) {
      if (!item.call_id) throw new HttpError(502, 'Upstream tool call is missing its ID');
      let args;
      try {
        args = JSON.parse(item.arguments || '{}');
      } catch {
        throw new HttpError(502, 'Upstream tool arguments are invalid JSON');
      }
      calls.add(item.call_id);
      cache?.set(turnId, item.call_id, [...reasoning.values()]);
      await accept({
        functionCall: { id: item.call_id, name: item.name, args },
        thoughtSignature: PLACEHOLDER_THOUGHT_SIGNATURE,
      });
    }
  }

  function deltaKey(type, index, subIndex) {
    return [type, index ?? 0, subIndex ?? 0].join(':');
  }

  for await (const raw of readSse(stream)) {
    if (raw === '[DONE]') break;
    const event = JSON.parse(raw);
    if (event.type === 'response.reasoning_summary_text.delta' || event.type === 'response.output_text.delta') {
      const thought = event.type === 'response.reasoning_summary_text.delta';
      const key = deltaKey(thought ? 'thought' : 'text', event.output_index,
        thought ? event.summary_index : event.content_index);
      deltas.add(key);
      await accept({ text: event.delta, ...(thought ? { thought: true } : {}) }, true);
    } else if (event.type === 'response.output_item.done') {
      await acceptItem(event.item);
    } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
      const response = event.response;
      const output = response.output ?? [];
      const orderedReasoning = [];
      for (const [i, item] of output.entries()) {
        const thought = item.type === 'reasoning';
        if (thought && item.encrypted_content) orderedReasoning.push(item);
        for (const [j, content] of (thought ? item.summary ?? [] : item.content ?? []).entries()) {
          if (typeof content.text === 'string' && !deltas.has(deltaKey(thought ? 'thought' : 'text', i, j))) {
            await accept({ text: content.text, ...(thought ? { thought: true } : {}) }, true);
          }
        }
        await acceptItem(item);
        if (item.type === 'function_call') cache?.set(turnId, item.call_id, orderedReasoning);
      }
      const usage = usageMetadata(response.usage);
      onUsage?.(usage);
      const reason = response.incomplete_details?.reason;
      const finishReason = reason === 'max_output_tokens' ? 'MAX_TOKENS'
        : reason === 'content_filter' ? 'SAFETY' : 'STOP';
      const result = { candidates: [candidate(parts, finishReason)], usageMetadata: usage };
      if (emit) await emit(result);
      return result;
    } else if (['response.failed', 'error'].includes(event.type)) {
      throw new HttpError(502, 'Responses upstream generation failed');
    }
  }
  throw new HttpError(502, 'Responses upstream stream ended before completion');
}

export function parseGeminiRoute(pathname) {
  const match = /^\/(?:v1beta\/|v1\/)?models\/(.+):(streamGenerateContent|generateContent|countTokens)$/.exec(pathname);
  if (!match) return null;
  try {
    return { model: decodeURIComponent(match[1]), action: match[2] };
  } catch {
    throw new HttpError(400, 'Invalid model path');
  }
}

export function createResponsesHandler(cfg, { cache, getAuth, fetchImpl = fetch }) {
  return async function handle(req, res, route, signal, onUsage) {
    const body = await readJson(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object');
    if (route.action === 'countTokens') return sendJson(res, 200, { totalTokens: estimateTokens(body) });

    const request = buildResponsesRequest(body, route.model, cfg, cache);
    const payload = JSON.stringify(request);
    const send = auth => fetchImpl(auth.endpoint, {
      method: 'POST', headers: { ...auth.headers, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: payload, signal, redirect: 'error',
    });
    async function authorize(options) {
      try {
        return await getAuth(options);
      } catch (error) {
        throw new HttpError(502, error.message);
      }
    }
    const auth = await authorize();
    let upstream = await send(auth);
    if (upstream.status === 401 && auth.isCodexBackend) {
      await upstream.body?.cancel();
      upstream = await send(await authorize({ forceRefresh: true, rejectedAuthorization: auth.headers.Authorization }));
    }
    if (!upstream.ok) {
      await upstream.body?.cancel();
      throw new HttpError(502, 'Responses upstream returned HTTP ' + upstream.status);
    }

    const options = { cache, turnId: replayTurnId(body, cfg.models ? request.model : undefined), onUsage };
    if (route.action === 'generateContent') {
      return sendJson(res, 200, await translateResponse(upstream.body, options));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
    res.flushHeaders();
    await translateResponse(upstream.body, {
      ...options,
      async emit(event) {
        if (!res.write('data: ' + JSON.stringify(event) + '\n\n')) await once(res, 'drain', { signal });
      },
    });
    res.end();
  };
}
