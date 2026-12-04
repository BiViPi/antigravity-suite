import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const effortInfo = {
  low: ['Low', 1], medium: ['Medium', 2], high: ['High', 3], xhigh: ['Extra', 4],
};

export function configuredModels(cfg) {
  return cfg.models ?? [cfg.model];
}

function validateModels(cfg) {
  if (!Object.hasOwn(cfg, 'models')) return;
  if (!Array.isArray(cfg.models) || cfg.models.length === 0) {
    throw new Error('Gateway models must be a non-empty array');
  }
  const ids = new Set();
  const aliases = new Set();
  const routeSegment = /^[a-z0-9][a-z0-9._-]*$/i;
  for (const [index, model] of cfg.models.entries()) {
    const field = 'models[' + index + ']';
    if (typeof model?.id !== 'string' || !routeSegment.test(model.id) || ids.has(model.id) ||
        typeof model.alias !== 'string' || !routeSegment.test(model.alias) || aliases.has(model.alias)) {
      throw new Error(field + ' requires a unique id and alias using letters, digits, dots, underscores or hyphens');
    }
    if (!Array.isArray(model.efforts) ||
        model.efforts.some(effort => typeof effort !== 'string' || !Object.hasOwn(effortInfo, effort)) ||
        new Set(model.efforts).size !== model.efforts.length || !model.efforts.includes(model.defaultEffort)) {
      throw new Error(field + ' requires distinct supported efforts and a defaultEffort from that list');
    }
    if (typeof model.displayName !== 'string' || !model.displayName.trim() ||
        !Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0 ||
        !Number.isSafeInteger(model.maxOutputTokens) || model.maxOutputTokens <= 0 ||
        typeof model.reasoning !== 'boolean' || !Array.isArray(model.roles) ||
        model.roles.some(role => role !== 'executor' && role !== 'orchestrator')) {
      throw new Error(field + ' requires displayName, positive token limits, reasoning and roles');
    }
    ids.add(model.id);
    aliases.add(model.alias);
  }
}

export function validateConfig(cfg) {
  if (!['127.0.0.1', 'localhost', '::1'].includes(cfg.host)) {
    throw new Error('Gateway host must be loopback');
  }
  if (!['codex-local', 'openai-api'].includes(cfg.authMode)) {
    throw new Error('Unsupported authMode');
  }
  validateModels(cfg);
  return cfg;
}

export async function loadConfig() {
  const file = process.env.AGY_GPT_GATEWAY_CONFIG ||
    fileURLToPath(new URL('../config.json', import.meta.url));
  let cfg;
  try {
    cfg = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new Error('Unable to load gateway config JSON');
  }
  return validateConfig(cfg);
}
