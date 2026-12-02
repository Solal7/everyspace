import test from 'node:test';
import assert from 'node:assert/strict';
import { modelFor, modelForTier, TIER_DEFAULTS, FEATURE_TIER } from '../_lib/models.js';
import { readFileSync, readdirSync } from 'node:fs';

test('defaults per tier', () => {
  assert.deepEqual({ ...TIER_DEFAULTS }, { EXTRACT: 'claude-haiku-5-5', WRITE: 'claude-sonnet-5-5', REASON: 'claude-opus-5-5', MAX: 'claude-fable-5-2' });
  assert.equal(modelFor('receipt-extract', {}), 'claude-haiku-5-5');
  for (const f of ['listing-optimizer', 'competitors', 'gap-explain']) assert.equal(modelFor(f, {}), 'claude-sonnet-5-5');
  assert.equal(modelFor('recommend', {}), 'claude-opus-5-5');
  assert.equal(modelForTier('MAX', {}), 'claude-fable-5-2');
});

test('models are read from the environment', () => {
  const env = { EVERYSPACE_MODEL_EXTRACT: 'claude-test-a', EVERYSPACE_MODEL_WRITE: 'claude-test-b', EVERYSPACE_MODEL_REASON: 'claude-test-c', EVERYSPACE_MODEL_MAX: 'claude-test-d' };
  assert.equal(modelFor('receipt-extract', env), 'claude-test-a');
  assert.equal(modelFor('competitors', env), 'claude-test-b');
  assert.equal(modelFor('recommend', env), 'claude-test-c');
  assert.equal(modelForTier('MAX', env), 'claude-test-d');
});

test('a malformed model name in the environment falls back to the default', () => {
  assert.equal(modelFor('recommend', { EVERYSPACE_MODEL_REASON: 'gpt-4; drop table' }), 'claude-opus-5-5');
  assert.equal(modelFor('recommend', { EVERYSPACE_MODEL_REASON: '  ' }), 'claude-opus-5-5');
});

test('unknown feature or tier throws; every endpoint has a tier', () => {
  assert.throws(() => modelFor('nope', {}));
  assert.throws(() => modelForTier('NOPE', {}));
  assert.equal(Object.keys(FEATURE_TIER).length, 5);
});

test('no model name is hard-coded in feature code', () => {
  const dir = new URL('../_lib/', import.meta.url);
  for (const f of readdirSync(dir)) {
    if (f === 'models.js') continue;
    assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /claude-(haiku|sonnet|opus|fable|mythos)-\d/, f);
  }
});
