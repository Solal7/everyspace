// Daily caps on paid model calls, kept in the database so every serverless instance shares them (public.reserve_ai_call).
// Fails closed: anything other than a clear "yes" from the database means the paid provider does not run.

export const LIMIT_NOTE = "You have used today's AI help. It resets tomorrow.";
const cap = (/** @type {unknown} */ v, /** @type {number} */ dflt) => { const n = Number(v); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.max(0, Math.floor(n)) : dflt; };

/** @param {Record<string, string|undefined>} env */
export function caps(env) { return { user: cap(env.AI_DAILY_CAP_PER_USER, 30), global: cap(env.AI_DAILY_CAP_GLOBAL, 500) }; }

/**
 * @param {Record<string, string|undefined>} env @param {typeof fetch} fetchImpl @param {string|null} userId
 * @returns {Promise<'ok'|'capped'|'unavailable'>}
 */
export async function reserveAiCall(env, fetchImpl, userId) {
  const base = (env.SUPABASE_URL ?? '').trim().replace(/\/$/, ''); const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!base || !key || !userId) return 'unavailable';
  const c = caps(env);
  try {
    const r = await fetchImpl(`${base}/rest/v1/rpc/reserve_ai_call`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ p_user: userId, p_user_cap: c.user, p_global_cap: c.global }), signal: AbortSignal.timeout(4000) });
    if (!r.ok) return 'unavailable';
    const v = await r.json();
    return v === true ? 'ok' : v === false ? 'capped' : 'unavailable';
  } catch { return 'unavailable'; }
}
