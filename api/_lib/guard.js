// Request guards: method, CORS, body size, rate limit, sign-in. Nothing here logs a body, a key or a token.

export const MAX_BODY_BYTES = 6 * 1024 * 1024;
export const IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
export const PDF_TYPES = Object.freeze(['application/pdf']);
export const DEFAULT_ORIGINS = Object.freeze(['https://everyspace-redesign.vercel.app']);
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

// Vercel system variables (https://vercel.com/docs/environment-variables/system-environment-variables): each is a host name WITHOUT https://.
export const DEPLOYMENT_HOST_VARS = Object.freeze(['VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL']);
/** The host names of this deployment, from the environment only. @param {Record<string, string|undefined>} env */
function deploymentHosts(env) {
  return DEPLOYMENT_HOST_VARS.map((k) => (env[k] ?? '').trim().toLowerCase()).filter((h) => /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/.test(h));
}

/**
 * Always allowed: this deployment's own origins (so a same-origin POST works on any domain Vercel serves it from).
 * ALLOWED_ORIGINS adds more; when it is set the built-in alias and localhost are no longer assumed.
 * @param {Record<string, string|undefined>} env
 */
export function allowedOrigins(env) {
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const own = deploymentHosts(env).map((h) => `https://${h}`);
  return list.length ? { exact: [...list, ...own], local: false } : { exact: [...DEFAULT_ORIGINS, ...own], local: true };
}

/**
 * @param {string|undefined} origin @param {Record<string, string|undefined>} env
 * @param {any} [req] when given, an origin equal to https://<x-forwarded-host> also passes, but ONLY if that host is one of this deployment's own
 *   hosts from the environment: the header alone is never trusted.
 */
export function originAllowed(origin, env, req) {
  if (!origin) return true; // not a browser: sign-in and the mock-only rule still apply
  const a = allowedOrigins(env);
  if (a.exact.includes(origin) || (a.local && LOCAL_ORIGIN.test(origin))) return true;
  const fwd = String(header(req, 'x-forwarded-host') ?? '').split(',')[0].trim().toLowerCase();
  return !!fwd && deploymentHosts(env).includes(fwd) && origin === `https://${fwd}`;
}

/** @param {any} req @param {string} name */
export const header = (req, name) => {
  const v = req?.headers?.[name] ?? req?.headers?.[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

/** Reads and checks the body. Returns {ok, value} or {ok:false, status, code}. @param {any} req */
export async function readJson(req, limit = MAX_BODY_BYTES) {
  const len = Number(header(req, 'content-length'));
  if (Number.isFinite(len) && len > limit) return { ok: false, status: 413, code: 'too_large' };
  let body;
  try { body = req.body; } catch { return { ok: false, status: 400, code: 'bad_json' }; }
  if (body === undefined && typeof req.on === 'function') {
    const chunks = []; let size = 0;
    try {
      for await (const c of req) { size += c.length; if (size > limit) return { ok: false, status: 413, code: 'too_large' }; chunks.push(c); }
    } catch { return { ok: false, status: 400, code: 'bad_json' }; }
    body = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > limit) return { ok: false, status: 413, code: 'too_large' };
    try { body = JSON.parse(body); } catch { return { ok: false, status: 400, code: 'bad_json' }; }
  } else if (body && typeof body === 'object') {
    if (Buffer.byteLength(JSON.stringify(body)) > limit) return { ok: false, status: 413, code: 'too_large' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, code: 'bad_json' };
  return { ok: true, value: body };
}

// Per-instance only: a serverless instance forgets on restart and instances do not share it. A speed bump, not a quota.
const hits = new Map();
/** @param {string} key @param {{max: number, windowMs?: number, now?: number}} o */
export function rateLimit(key, { max, windowMs = 60_000, now = Date.now() }) {
  const row = hits.get(key);
  if (!row || now - row.start >= windowMs) { hits.set(key, { start: now, n: 1 }); if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k); return true; }
  row.n += 1;
  return row.n <= max;
}
export const resetRateLimit = () => hits.clear();

/** @param {any} req */
export function clientKey(req) {
  const f = header(req, 'x-forwarded-for');
  return (typeof f === 'string' && f.split(',')[0].trim()) || req?.socket?.remoteAddress || 'unknown';
}

/**
 * Sign-in. With SUPABASE_URL and SUPABASE_ANON_KEY set, a valid Supabase access token is required (checked at /auth/v1/user).
 * Without them nobody is signed in, so only the mock provider may run: the endpoint can never be an open proxy to the paid API.
 * @param {any} req @param {Record<string, string|undefined>} env @param {typeof fetch} fetchImpl
 * @returns {Promise<{ok: true, mockOnly: boolean, userId: string|null} | {ok: false, status: number, code: string}>}
 */
export async function authenticate(req, env, fetchImpl) {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/$/, '');
  const anon = (env.SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !anon) return { ok: true, mockOnly: true, userId: null };
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{10,4096})$/.exec(String(header(req, 'authorization') ?? ''));
  if (!m) return { ok: false, status: 401, code: 'sign_in_required' };
  let r;
  try {
    r = await fetchImpl(`${url}/auth/v1/user`, { headers: { Authorization: `Bearer ${m[1]}`, apikey: anon }, signal: AbortSignal.timeout(5000) });
  } catch { return { ok: false, status: 503, code: 'sign_in_unavailable' }; }
  if (r.status === 401 || r.status === 403) return { ok: false, status: 401, code: 'sign_in_required' };
  if (!r.ok) return { ok: false, status: 503, code: 'sign_in_unavailable' };
  let user = null;
  try { user = await r.json(); } catch { /* fall through */ }
  const id = user && typeof user.id === 'string' ? user.id.slice(0, 80) : null;
  if (!id) return { ok: false, status: 401, code: 'sign_in_required' };
  return { ok: true, mockOnly: false, userId: id };
}

const MESSAGES = {
  method_not_allowed: 'Use POST.',
  origin_not_allowed: 'This site is not allowed to use this service.',
  too_many_requests: 'Too many requests. Try again in a minute.',
  sign_in_required: 'Sign in to use this.',
  sign_in_unavailable: 'Sign-in could not be checked. Try again soon.',
  too_large: 'That request is too large.',
  bad_json: 'The request must be a JSON object.',
  bad_input: 'Some of the request could not be used.',
  declined: 'The assistant could not help with that request.',
  upstream_error: 'The assistant is not available right now. Try again soon.',
  bad_model_output: 'The assistant gave an answer that could not be used. Nothing was changed. Try again.',
  not_found: 'Not found.',
};

/** A fixed, safe error body: never the upstream text, a key or a token. @param {string} code @param {string[]} [details] */
export function errorBody(code, details) {
  const body = /** @type {any} */ ({ ok: false, error: { code, message: /** @type {any} */ (MESSAGES)[code] ?? 'Something went wrong.' } });
  if (details?.length) body.error.details = details.slice(0, 8);
  return body;
}

/** Check a base64 file block: {mediaType, data}. @param {any} f @param {{pdf?: boolean}} [o] @returns {string|null} error */
export function fileError(f, { pdf = false } = {}) {
  if (!f || typeof f !== 'object') return 'file is missing';
  const types = pdf ? [...IMAGE_TYPES, ...PDF_TYPES] : IMAGE_TYPES;
  if (typeof f.mediaType !== 'string' || !types.includes(f.mediaType)) return `file type must be one of ${types.join(', ')}`;
  if (typeof f.data !== 'string' || f.data.length < 20 || f.data.length > MAX_BODY_BYTES || !/^[A-Za-z0-9+/]+={0,2}$/.test(f.data)) return 'file data must be base64 text';
  return null;
}
