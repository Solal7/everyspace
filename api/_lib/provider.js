// The provider: the real Anthropic Messages API when ANTHROPIC_API_KEY is set and the caller is allowed to spend it,
// otherwise a deterministic mock. Every result carries demo (true for the mock) and model.
import { modelFor, FEATURE_TIER } from './models.js';
import { dataBlock } from './text.js';

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2026-10-21';
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const UPSTREAM_TIMEOUT_MS = 55_000;

/** effort and max_tokens per feature (output_config.effort and max_tokens are Messages API fields). */
export const FEATURE_CALL = Object.freeze({
  'receipt-extract': { effort: 'low', maxTokens: 3000 },
  'listing-optimizer': { effort: 'medium', maxTokens: 12000 },
  competitors: { effort: 'medium', maxTokens: 6000 },
  'gap-explain': { effort: 'low', maxTokens: 3000 },
  recommend: { effort: 'high', maxTokens: 10000 },
});

/** @param {string} model */
const supportsFallback = (model) => /^claude-(sonnet-5-5|opus-5-5|fable-)/.test(model);

/**
 * @typedef {{ok: true, demo: boolean, model: string, data: any} | {ok: false, status: number, code: string, details?: string[]}} RunResult
 * @param {Record<string, string|undefined>} env
 * @param {{fetchImpl?: typeof fetch, mockOnly?: boolean}} [opts]
 */
export function getProvider(env, { fetchImpl = globalThis.fetch, mockOnly = false } = {}) {
  const key = (env.ANTHROPIC_API_KEY ?? '').trim();
  if (!key || mockOnly) return mockProvider();
  return anthropicProvider(env, key, fetchImpl);
}

export function mockProvider() {
  return {
    demo: true,
    name: 'mock',
    /** @param {{feature: string, mod: any, input: any}} a @returns {Promise<RunResult>} */
    async run({ feature, mod, input }) {
      return { ok: true, demo: true, model: 'mock', data: mod.mock(input) };
    },
  };
}

/** @param {Record<string, string|undefined>} env @param {string} key @param {typeof fetch} fetchImpl */
function anthropicProvider(env, key, fetchImpl) {
  return {
    demo: false,
    name: 'anthropic',
    /** @param {{feature: string, mod: any, input: any}} a @returns {Promise<RunResult>} */
    async run({ feature, mod, input }) {
      const model = modelFor(feature, env);
      const call = /** @type {any} */ (FEATURE_CALL)[feature];
      const { system, user, attachments = [] } = mod.buildPrompt(input);
      const content = [
        ...attachments.map((/** @type {any} */ a) => ({ type: a.type, source: { type: 'base64', media_type: a.mediaType, data: a.data } })),
        { type: 'text', text: user },
      ];
      /** @type {Record<string, any>} */
      const body = { model, max_tokens: call.maxTokens, system, messages: [{ role: 'user', content }], output_config: { effort: call.effort } };
      /** @type {Record<string, string>} */
      const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION };
      if (supportsFallback(model) && env.EVERYSPACE_FALLBACKS !== 'off') { body.fallbacks = 'default'; headers['anthropic-beta'] = FALLBACK_BETA; }

      let r;
      try { r = await fetchImpl(ANTHROPIC_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) }); }
      catch { return { ok: false, status: 502, code: 'upstream_error' }; }
      if (!r.ok) return { ok: false, status: r.status === 429 ? 503 : 502, code: 'upstream_error' }; // upstream text is never passed on
      let msg;
      try { msg = await r.json(); } catch { return { ok: false, status: 502, code: 'upstream_error' }; }
      if (msg?.stop_reason === 'refusal') return { ok: false, status: 422, code: 'declined' };
      if (msg?.stop_reason === 'max_tokens') return { ok: false, status: 502, code: 'bad_model_output' };
      const text = Array.isArray(msg?.content) ? msg.content.filter((/** @type {any} */ b) => b?.type === 'text' && typeof b.text === 'string').map((/** @type {any} */ b) => b.text).join('') : '';
      const parsed = mod.parseOutput(text, input);
      if (!parsed.ok) return { ok: false, status: 502, code: 'bad_model_output', details: parsed.errors };
      return { ok: true, demo: false, model: typeof msg.model === 'string' ? msg.model.slice(0, 80) : model, data: parsed.data };
    },
  };
}

export { dataBlock, FEATURE_TIER };
