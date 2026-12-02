// Model names for every AI feature. Nothing in feature code names a model: it asks modelFor(feature).
// Each tier can be changed with an environment variable, with no code change.

export const TIER_ENV = Object.freeze({
  EXTRACT: 'EVERYSPACE_MODEL_EXTRACT',
  WRITE: 'EVERYSPACE_MODEL_WRITE',
  REASON: 'EVERYSPACE_MODEL_REASON',
  MAX: 'EVERYSPACE_MODEL_MAX',
});

export const TIER_DEFAULTS = Object.freeze({
  EXTRACT: 'claude-haiku-5-5', // receipt extraction, categorising, cleaning, tagging
  WRITE: 'claude-sonnet-5-5', // photo and description optimizer, competitor analysis, gap pricing explanations
  REASON: 'claude-opus-5-5', // multi-step recommendations
  MAX: 'claude-fable-5-2', // unused; reserved
});

export const FEATURE_TIER = Object.freeze({
  'receipt-extract': 'EXTRACT',
  'listing-optimizer': 'WRITE',
  competitors: 'WRITE',
  'gap-explain': 'WRITE',
  recommend: 'REASON',
});

const MODEL_ID = /^claude-[a-z0-9][a-z0-9.-]{0,60}$/;

/** @param {string} tier @param {Record<string, string|undefined>} [env] */
export function modelForTier(tier, env = process.env) {
  const name = TIER_ENV[/** @type {keyof typeof TIER_ENV} */ (tier)];
  if (!name) throw new Error(`Unknown model tier: ${tier}`);
  const v = (env?.[name] ?? '').trim();
  return MODEL_ID.test(v) ? v : TIER_DEFAULTS[/** @type {keyof typeof TIER_DEFAULTS} */ (tier)];
}

/** @param {string} feature @param {Record<string, string|undefined>} [env] */
export function modelFor(feature, env = process.env) {
  const tier = Object.prototype.hasOwnProperty.call(FEATURE_TIER, feature) ? FEATURE_TIER[/** @type {keyof typeof FEATURE_TIER} */ (feature)] : null;
  if (!tier) throw new Error(`Unknown feature: ${feature}`);
  return modelForTier(tier, env);
}
