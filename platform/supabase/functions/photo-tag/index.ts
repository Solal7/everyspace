// Host Console photo tagging: a signed-in host sends up to six (already shrunk) photos and gets back what each one shows
// ("this is the backyard"), so a photo can be put on the right space and the right site.
//
// POST /functions/v1/photo-tag   JSON { images: [{ id, media_type, data(base64) }] }   (Authorization: Bearer <host's login token>)
// Answers 200 { tags: [{ id, label, confidence, caption, features: [...], issues: [...] }], model, usage }
//   features: amenities plainly visible (hot tub, fire pit, ...); issues: reasons to retake (dark, blurry, ...). Both only from fixed lists.
//   400 bad body · 401 not signed in · 405 not POST · 429 hourly limit · 502 upstream failed · 503 { error: 'photo_tag_not_configured' }
//
// The function reads no rows and writes none: the photos and the labels go back to the page, which saves them under the host's own
// login. Photos are sent to the Claude Messages API and never stored or logged here.
//
// Secrets and settings (function env, never in a file): ANTHROPIC_API_KEY (required; without it the function answers 503),
// PHOTO_TAG_MODEL (default claude-haiku-5-5), PHOTO_TAG_HOURLY_LIMIT (default 60 photos per user per rolling hour, in memory per instance).
// Supabase provides SUPABASE_URL and SUPABASE_ANON_KEY.
//
// Logging: status codes, photo counts and token counts only. Never a photo, a caption, a label or the key.
import { CORS, preflight } from '../_shared/cors.ts';
import {
  ANTHROPIC_URL, ANTHROPIC_VERSION, DEFAULT_HOURLY_LIMIT, DEFAULT_MODEL, MAX_BODY_BYTES, UPSTREAM_TIMEOUT_MS,
  buildRequest, makeLimiter, parseReply, validateBody,
} from '../_shared/photo-tag.ts';
import type { Limiter } from '../_shared/photo-tag.ts';

export type PhotoTagDeps = {
  now(): Date;
  /** The Anthropic key, or undefined when photo tagging is not set up. */
  apiKey: string | undefined;
  model?: string;
  hourlyLimit?: number;
  /** The signed-in user's id for this Authorization header, or null if the token is not valid. */
  userId(auth: string): Promise<string | null>;
  fetch: typeof fetch;
  limiter?: Limiter;
  timeoutMs?: number;
  log?(entry: Record<string, string | number>): void;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json', 'Cache-Control': 'no-store' } });
const UNAVAILABLE = 'Photo labels are not available right now.';

const limiters = new WeakMap<PhotoTagDeps, Limiter>();
const limiterFor = (deps: PhotoTagDeps) => {
  if (deps.limiter) return deps.limiter;
  let l = limiters.get(deps);
  if (!l) { l = makeLimiter(deps.hourlyLimit && deps.hourlyLimit > 0 ? deps.hourlyLimit : DEFAULT_HOURLY_LIMIT); limiters.set(deps, l); }
  return l;
};

export async function handle(req: Request, deps: PhotoTagDeps): Promise<Response> {
  const log = deps.log ?? ((e) => console.log(JSON.stringify(e)));
  const done = (status: number, body: unknown, extra: Record<string, string | number> = {}) => { log({ fn: 'photo-tag', status, ...extra }); return json(body, status); };

  const pre = preflight(req); if (pre) return pre;
  if (req.method !== 'POST') return done(405, { error: 'Use POST.' });

  const auth = req.headers.get('Authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(auth)) return done(401, { error: 'Sign in first.' });
  let userId: string | null = null;
  try { userId = await deps.userId(auth); } catch { userId = null; }
  if (!userId) return done(401, { error: 'Sign in first.' });

  if (!deps.apiKey) return done(503, { error: 'photo_tag_not_configured' });

  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return done(400, { error: 'Those photos are too large.' });
  let text: string;
  try { text = await req.text(); } catch { return done(400, { error: 'The request could not be read.' }); }
  if (text.length > MAX_BODY_BYTES) return done(400, { error: 'Those photos are too large.' });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return done(400, { error: 'Send the photos as JSON.' }); }
  const parsed = validateBody(body);
  if (!parsed.ok) return done(400, { error: parsed.message });

  if (!limiterFor(deps).take(userId, parsed.images.length, deps.now().getTime())) {
    return done(429, { error: 'You have labelled a lot of photos this hour. Try again later.' });
  }

  const model = deps.model || DEFAULT_MODEL;
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => { ctrl.abort(); resolve('timeout'); }, deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS); });
  try {
    const call = (async () => {
      const res = await deps.fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': deps.apiKey!, 'anthropic-version': ANTHROPIC_VERSION },
        body: JSON.stringify(buildRequest(parsed.images, model)),
        signal: ctrl.signal,
      });
      return { status: res.status, body: res.ok ? await res.json().catch(() => null) : (await res.body?.cancel().catch(() => {}), null) };
    })();
    const out = await Promise.race([call, timeout]);
    if (out === 'timeout') return done(502, { error: UNAVAILABLE }, { stage: 'timeout', photos: parsed.images.length });
    if (out.status < 200 || out.status >= 300) return done(502, { error: UNAVAILABLE }, { upstream: out.status, photos: parsed.images.length });
    const reply = parseReply(out.body, parsed.images, model);
    if (!reply) return done(502, { error: UNAVAILABLE }, { upstream: out.status, stage: 'parse', photos: parsed.images.length });
    return done(200, { tags: reply.tags, model: reply.model, usage: reply.usage }, {
      upstream: out.status, photos: parsed.images.length, input_tokens: reply.usage.input_tokens, output_tokens: reply.usage.output_tokens,
    });
  } catch {
    return done(502, { error: UNAVAILABLE }, { stage: 'fetch', photos: parsed.images.length });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- production wiring (Deno only)

export function productionDeps(): PhotoTagDeps {
  // deno-lint-ignore no-explicit-any
  const D = (globalThis as any).Deno;
  // deno-lint-ignore no-explicit-any
  let lib: Promise<{ createClient: any }> | null = null;
  const limit = Number(D.env.get('PHOTO_TAG_HOURLY_LIMIT'));
  return {
    now: () => new Date(),
    apiKey: D.env.get('ANTHROPIC_API_KEY') || undefined,
    model: D.env.get('PHOTO_TAG_MODEL') || DEFAULT_MODEL,
    hourlyLimit: Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_HOURLY_LIMIT,
    fetch: (input, init) => fetch(input, init),
    async userId(auth) {
      const { createClient } = await (lib ??= import('npm:@supabase/supabase-js@2.45.4'));
      const sb = createClient(D.env.get('SUPABASE_URL')!, D.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });
      const { data, error } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
      return error || !data?.user?.id ? null : data.user.id;
    },
  };
}

const deno = (globalThis as { Deno?: { serve?: (h: (r: Request) => Promise<Response>) => unknown } }).Deno;
if (typeof deno?.serve === 'function') { const deps = productionDeps(); deno.serve((req) => handle(req, deps)); }
