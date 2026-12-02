// One handler for every endpoint. The endpoint files in api/ are thin wrappers around createHandler(feature, module).
import { originAllowed, header, readJson, rateLimit, clientKey, authenticate, errorBody } from './guard.js';
import { getProvider } from './provider.js';
import { reserveAiCall, recordAiCall, LIMIT_NOTE } from './usage.js';

const SECURITY = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

/** @param {any} res @param {number} status @param {any} body @param {Record<string, string>} [extra] */
function send(res, status, body, extra = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries({ ...SECURITY, ...extra })) res.setHeader(k, v);
  if (body === null) { res.end(); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/**
 * @param {string} feature
 * @param {{normalize: Function, mock: Function, buildPrompt: Function, parseOutput: Function}} mod
 * @param {{env?: Record<string, string|undefined>, fetch?: typeof fetch, now?: () => Date}} [deps] injected in tests
 */
export function createHandler(feature, mod, deps = {}) {
  return async function handler(/** @type {any} */ req, /** @type {any} */ res) {
    const env = deps.env ?? process.env;
    const fetchImpl = deps.fetch ?? globalThis.fetch;
    const origin = header(req, 'origin');
    /** @type {Record<string, string>} */ const cors = {};
    if (origin) {
      if (!originAllowed(origin, env, req)) return send(res, 403, errorBody('origin_not_allowed'));
      Object.assign(cors, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
    }
    if (req.method === 'OPTIONS') return send(res, 204, null, cors);
    if (req.method !== 'POST') return send(res, 405, errorBody('method_not_allowed'), { ...cors, Allow: 'POST, OPTIONS' });

    const perMin = Math.max(1, Math.min(600, Number(env.RATE_LIMIT_PER_MIN) || 20));
    if (!rateLimit(`${feature}|${clientKey(req)}`, { max: perMin })) return send(res, 429, errorBody('too_many_requests'), { ...cors, 'Retry-After': '60' });

    const auth = await authenticate(req, env, fetchImpl);
    if (!auth.ok) return send(res, auth.status, errorBody(auth.code), cors);

    const body = await readJson(req);
    if (!body.ok) return send(res, body.status, errorBody(body.code), cors);

    const today = (deps.now ? deps.now() : new Date()).toISOString().slice(0, 10);
    const norm = mod.normalize(body.value, { today });
    if (!norm.ok) return send(res, 400, errorBody('bad_input', norm.errors), cors);

    // A paid call needs a key and a signed-in user. Before it: a per-user rate limit and the daily caps (in the database, shared by all
    // instances). If the caps cannot be checked the call is NOT made: the mock answers instead.
    const paid = !auth.mockOnly && !!(env.ANTHROPIC_API_KEY ?? '').trim();
    let mockOnly = auth.mockOnly; let capped = false;
    if (paid) {
      if (!rateLimit(`${feature}|u:${auth.userId}`, { max: perMin })) return send(res, 429, errorBody('too_many_requests'), { ...cors, 'Retry-After': '60' });
      const r = await reserveAiCall(env, fetchImpl, auth.userId);
      if (r !== 'ok') { mockOnly = true; capped = r === 'capped'; }
    }
    const provider = getProvider(env, { fetchImpl, mockOnly });
    const result = await provider.run({ feature, mod, input: norm.value });
    if (!result.ok) return send(res, result.status, errorBody(result.code, result.details), cors);
    send(res, 200, {
      ok: true, feature, demo: result.demo, model: result.model,
      ...(capped ? { capped: true, limit: LIMIT_NOTE } : {}),
      ...(result.demo ? { label: 'Demo data', notice: 'Demo data: made from your request with no AI model. It is a sample, not advice.' } : {}),
      data: result.data,
    }, cors);
    await recordAiCall(env, fetchImpl, auth.userId, feature, result.demo); // after the answer has been sent; never fails the request
  };
}
