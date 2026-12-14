import assert from 'node:assert/strict';
import { test } from 'node:test';
import { injectCatalog } from '../src/cloudcode.mjs';

const sol = {
  id: 'gpt-6.2-sol', alias: 'gpt-6.2', displayName: 'GPT-6.2',
  defaultEffort: 'high', efforts: ['low', 'medium', 'high', 'xhigh'],
  contextWindow: 500000, maxOutputTokens: 65536,
};
const astra = {
  ...sol, id: 'gpt-6.3-astra', alias: 'gpt-6.3-astra', defaultEffort: 'low',
  contextWindow: 872000, maxOutputTokens: 128000,
};

test('all GPT efforts inherit their own checkpoint limit without changing native profiles', () => {
  const native = { model: 'MODEL_PLACEHOLDER_M334', modelExperiments: { experiments: { existing: { boolValue: true } } } };
  const cfg = { models: [sol, astra] };
  const doc = injectCatalog({ models: { native: structuredClone(native) } }, cfg);
  assert.deepEqual(doc.models.native, native);
  assert.equal(Object.keys(doc.models).length, 9);
  for (const model of cfg.models) {
    for (const effort of model.efforts) {
      const entry = doc.models['byom/' + model.alias + '-' + effort];
      assert.equal(entry.modelUrl, 'gemini-api://' + model.id + '@' + effort);
      assert.equal(entry.maxTokens, model.contextWindow + model.maxOutputTokens);
      assert.deepEqual(entry.modelExperiments, { experiments: {
        CASCADE_USE_EXPERIMENT_CHECKPOINTER: { stringValue: JSON.stringify({ max_token_limit: model.contextWindow }) },
      } });
    }
  }
  assert.deepEqual(injectCatalog(structuredClone(doc), cfg), doc);
});

test('preserve existing entries, non-GPT profiles and budgets up to 256k', () => {
  const key = 'byom/gpt-6.2-medium';
  const reserved = { models: { [key]: { displayName: 'reserved' } } };
  assert.deepEqual(injectCatalog(structuredClone(reserved), { models: [sol] }), reserved);
  for (const model of [{ ...sol, contextWindow: 256000 }, { ...sol, contextWindow: 128000 }, { ...sol, id: 'other' }]) {
    const doc = injectCatalog({ models: {} }, { models: [model] });
    assert.equal(doc.models[key].modelExperiments, undefined);
  }
});
