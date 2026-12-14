import { request } from 'node:https';
import { pipeline } from 'node:stream/promises';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { configuredModels, effortInfo } from './config.mjs';
import { HttpError } from './http.mjs';

export const cloudCodeUpstreams = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
];
export const aiCodeUpstream = 'https://aicode.googleapis.com';

function injectModel(doc, model, slots, grouped) {
  const base = 'byom/' + model.alias;
  const keys = model.efforts.map(effort => base + '-' + effort);
  if (slots.length < keys.length || keys.some(key => Object.hasOwn(doc.models, key)) ||
      (grouped && Object.hasOwn(doc.groupedModels, base))) return [];

  const modelSlots = slots.splice(0, keys.length);
  for (const [i, effort] of model.efforts.entries()) {
    const [label, thinkingLevel] = effortInfo[effort];
    doc.models[keys[i]] = {
      model: modelSlots[i],
      displayName: model.displayName + ' (' + label + ')',
      modelUrl: 'gemini-api://' + model.id + '@' + effort,
      maxTokens: model.contextWindow + Math.max(model.maxOutputTokens, 40000),
      maxOutputTokens: model.maxOutputTokens,
      recommended: true,
      supportsThinking: model.reasoning,
      supportsThoughtCirculation: true,
      supportsImages: true,
      supportsVideo: false,
      supportsPdf: false,
      supportedMimeTypes: { 'text/plain': true, 'image/png': true, 'image/jpeg': true, 'image/webp': true },
      apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
      modelProvider: 'MODEL_PROVIDER_GOOGLE',
      toolFormatterType: 'TOOL_FORMATTER_TYPE_NONE',
      quotaInfo: { remainingFraction: 1.0 },
      thinkingLevel,
    };
    // Desktop 2.40 defaults to 256k even when the catalog advertises more.
    if (model.id.startsWith('gpt-') && model.contextWindow > 256000) {
      doc.models[keys[i]].modelExperiments = {
        experiments: {
          CASCADE_USE_EXPERIMENT_CHECKPOINTER: {
            stringValue: JSON.stringify({ max_token_limit: model.contextWindow }),
          },
        },
      };
    }
  }
  const defaultModelId = base + '-' + model.defaultEffort;
  if (grouped) {
    doc.groupedModels[base] = {
      displayName: model.displayName,
      defaultThinkingSuffix: model.defaultEffort,
      supportedThinkingLevels: model.efforts.map(effort => ({
        thinkingSuffix: effort,
        thinkingDisplayName: effortInfo[effort][0],
      })),
    };
  }
  return [defaultModelId, ...keys].filter((key, index, list) =>
    keys.includes(key) && list.indexOf(key) === index);
}

export function injectCatalog(doc, cfg) {
  if (!doc?.models || Array.isArray(doc.models) || typeof doc.models !== 'object') return doc;
  const grouped = doc.groupedModels && Object.keys(doc.groupedModels).length > 0;
  const inUse = new Set(Object.entries(doc.models).flatMap(([key, entry]) => [key, entry?.model]));
  const slots = Array.from({ length: 32 }, (_, i) => 'MODEL_PLACEHOLDER_M' + (334 + i))
    .filter(slot => !inUse.has(slot));
  const ordered = configuredModels(cfg).flatMap(model => injectModel(doc, model, slots, grouped));
  if (ordered.length === 0) return doc;
  doc.agentModelSorts ??= [];
  const sorts = doc.agentModelSorts;
  const recommended = entry => (entry?.name ?? entry?.displayName) === 'Recommended';
  const sort = sorts.find(recommended);
  const group = sort?.groups?.find(recommended) ??
    sort?.groups?.find(entry => Array.isArray(entry?.modelIds)) ??
    (sort && !Array.isArray(sort.groups) ? sort : undefined) ??
    sorts.flatMap(entry => entry?.groups ?? []).find(recommended);
  if (group) {
    group.modelIds = [...new Set([...(group.modelIds ?? []), ...ordered])];
  } else if (Array.isArray(sort?.groups)) {
    sort.groups.push({ displayName: 'Recommended', modelIds: ordered });
  } else {
    sorts.push({ displayName: 'Recommended', groups: [{ displayName: 'Recommended', modelIds: ordered }] });
  }
  return doc;
}

function addRoles(flags, cfg) {
  if (!Array.isArray(flags)) return;
  let flag = flags.find(item => item?.name === 'orchestrator-model-roles');
  if (!flag) flags.push(flag = { name: 'orchestrator-model-roles', stringValue: '' });
  const payload = flag.stringValue || flag.value || undefined;
  let roles;
  try {
    roles = typeof payload === 'string' ? JSON.parse(payload) : payload ?? {
      orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
    };
  } catch {
    return;
  }
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) return;
  roles = { ...roles };
  const models = configuredModels(cfg);
  roles.executors = [...new Set([...(roles.executors ?? []), ...models.map(model => 'byom/' + model.alias)])];
  const orchestrators = models.filter(model => model.roles.includes('orchestrator'));
  if (orchestrators.length) {
    roles.orchestrators = [...new Set([...(roles.orchestrators ?? []),
      ...orchestrators.map(model => 'byom/' + model.alias)])];
  }
  flag.stringValue = JSON.stringify(roles);
}

export function injectExperiments(doc, cfg) {
  if (doc && typeof doc === 'object' && !Array.isArray(doc)) addRoles(doc.flags ??= [], cfg);
  return doc;
}

export function injectAICodeConfig(doc, cfg) {
  if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
    doc.experimentConfig ??= {};
    addRoles(doc.experimentConfig.experimentFlags ??= [], cfg);
  }
  return doc;
}

const metadata = new Map([
  ['POST /v1internal:fetchAvailableModels', injectCatalog],
  ['POST /v1internal:listExperiments', injectExperiments],
]);
const metadataDecoders = new Map([
  ['identity', buffer => buffer],
  ['gzip', gunzipSync],
  ['br', brotliDecompressSync],
  ['deflate', inflateSync],
]);
const hopHeaders = [
  'host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive',
  'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'upgrade',
];

function forwardHeaders(headers) {
  const omit = new Set([...hopHeaders, ...String(headers.connection ?? '').toLowerCase()
    .split(',').map(name => name.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !omit.has(name)));
}

async function bytes(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function upstreamRequest(url, options, body) {
  return new Promise((resolve, reject) => {
    const headers = { ...options.headers };
    if (body.length) headers['content-length'] = String(body.length);
    const upstream = request(url, { ...options, headers }, resolve);
    upstream.on('error', reject);
    upstream.end(body.length ? body : undefined);
  });
}

export function createCloudCodeProxy(cfg, { send = upstreamRequest } = {}) {
  let preferred = 0;
  let lastLimits;
  return async function proxy(req, res, url, signal) {
    const body = await bytes(req);
    const headers = forwardHeaders(req.headers);
    const targets = /^\/v1internal[:/]/.test(url.pathname)
      ? [cloudCodeUpstreams[preferred], cloudCodeUpstreams[1 - preferred]]
      : [aiCodeUpstream];
    const mutate = req.method === 'GET' && url.pathname.endsWith(':fetchConfig')
      ? injectAICodeConfig
      : metadata.get(req.method + ' ' + url.pathname);
    if (mutate) delete headers['accept-encoding'];
    let upstream;
    for (const [i, target] of targets.entries()) {
      const destination = new URL(target);
      destination.pathname = url.pathname;
      destination.search = url.search;
      try {
        upstream = await send(destination, { method: req.method, headers, signal }, body);
      } catch {
        if (i < targets.length - 1 && !signal.aborted) continue;
        throw new HttpError(502, 'Cloud Code upstream unavailable');
      }
      const retryable = [401, 403, 404].includes(upstream.statusCode) || upstream.statusCode >= 500;
      if (retryable && i < targets.length - 1) {
        upstream.destroy();
        continue;
      }
      if (!retryable && targets.length > 1) {
        preferred = cloudCodeUpstreams.indexOf(target);
      }
      break;
    }
    const responseHeaders = forwardHeaders(upstream.headers);
    if (mutate && upstream.statusCode >= 200 && upstream.statusCode < 300) {
      const original = await bytes(upstream);
      let output = original;
      try {
        const encoding = String(upstream.headers['content-encoding'] ?? 'identity').toLowerCase();
        const decode = metadataDecoders.get(encoding);
        if (!decode) throw new Error('Unsupported metadata encoding');
        const doc = JSON.parse(decode(original));
        const before = JSON.stringify(doc);
        const after = JSON.stringify(mutate(doc, cfg));
        if (mutate === injectCatalog) {
          const limits = JSON.stringify(configuredModels(cfg).map(({ alias, efforts, contextWindow }) => {
            const variants = efforts.map(level => {
              const entry = doc?.models?.[`byom/${alias}-${level}`];
              if (!Number.isSafeInteger(entry?.maxTokens) || !Number.isSafeInteger(entry?.maxOutputTokens)) return 'missing';
              const checkpoint = entry.modelExperiments?.experiments?.CASCADE_USE_EXPERIMENT_CHECKPOINTER;
              const limit = checkpoint?.stringValue === JSON.stringify({ max_token_limit: contextWindow })
                ? contextWindow : 'unconfirmed';
              return `${entry.maxTokens}/${entry.maxOutputTokens}/${limit}`;
            });
            return [alias, ...new Set(variants)];
          }));
          if (limits !== lastLimits) {
            console.log('[cloudcode] catalog total/output/checkpoint ' + limits);
          }
          lastLimits = limits;
        }
        if (after !== before) {
          output = Buffer.from(after);
          delete responseHeaders['content-encoding'];
          delete responseHeaders.etag;
          delete responseHeaders['content-md5'];
          console.log(`[cloudcode] mutated ${req.method} ${url.pathname}`);
        }
      } catch {
        // Preserve unrecognized or invalid metadata responses.
      }
      res.writeHead(upstream.statusCode, responseHeaders);
      res.end(output);
      return;
    }
    res.writeHead(upstream.statusCode, responseHeaders);
    res.flushHeaders();
    await pipeline(upstream, res, { signal });
  };
}
