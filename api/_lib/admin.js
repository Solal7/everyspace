// Pure logic for the owner's admin page (api/admin.js): who may look, what the data sources return, how rows are reduced to an
// explicit allow-list, and the summary / account list / detail / CSV views. Nothing here logs, and no message carries a key or a token.
import { csvField } from '../../core/receipts.js';

export const DAY = 86_400_000;
export const KINDS = Object.freeze(['gap_detected', 'listing_draft', 'receipt_uploaded', 'ai_call']);
export const SORTS = Object.freeze(['email', 'created_at', 'last_sign_in_at', 'source', 'properties', 'spaces', 'calendars', 'gaps', 'drafts', 'receipts', 'ai_calls']);
export const PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
export const EXPORT_LIMIT = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (/** @type {unknown} */ v) => typeof v === 'string' && UUID.test(v);

/** Lower-cased, trimmed, comma-separated. Empty when ADMIN_EMAILS is unset. @param {Record<string, string|undefined>} env */
export function adminEmails(env) {
  const raw = (env.ADMIN_EMAILS ?? '').trim(); // no default in code: unset means nobody is an admin
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** The verified user may use the page only with a confirmed email that is on the list. @param {any} user @param {Record<string, string|undefined>} env */
export function isAdminUser(user, env) {
  if (!user || typeof user.email !== 'string' || !user.email_confirmed_at) return false;
  return adminEmails(env).includes(user.email.trim().toLowerCase());
}

// ---------------------------------------------------------------- allow-lists: nothing else from an upstream row is ever copied
const str = (/** @type {unknown} */ v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const when = (/** @type {unknown} */ v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v.slice(0, 40) : null);

/** @param {any} u */
export function pickUser(u) {
  if (!u || typeof u !== 'object' || typeof u.id !== 'string') return null;
  const meta = u.user_metadata && typeof u.user_metadata === 'object' ? u.user_metadata : {};
  const app = u.app_metadata && typeof u.app_metadata === 'object' ? u.app_metadata : {};
  return { id: u.id.slice(0, 80), email: str(u.email, 320) ?? '', created_at: when(u.created_at), last_sign_in_at: when(u.last_sign_in_at),
    source: str(app.provider, 40) ?? 'unknown', signup_source: str(meta.signup_source, 60) };
}
export const pickProperty = (/** @type {any} */ r) => ({ id: str(r.id, 80), host_id: str(r.host_id, 80), title: str(r.title, 120), address: str(r.address), city: str(r.city, 80), created_at: when(r.created_at) });
export const pickSpace = (/** @type {any} */ r) => ({ id: str(r.id, 80), property_id: str(r.property_id, 80), category: str(r.category, 60), title: str(r.title, 120), created_at: when(r.created_at) });
export const pickListing = (/** @type {any} */ r) => ({ id: str(r.id, 80), space_id: str(r.space_id, 80), channel: str(r.channel, 40), status: str(r.status, 20), created_at: when(r.created_at) });
// Calendar import URLs carry a secret and last_error can echo one: neither is copied.
export const pickCalendar = (/** @type {any} */ r) => ({ id: str(r.id, 80), space_id: str(r.space_id, 80), channel: str(r.channel, 40), status: r.last_status === 'ok' || r.last_status === 'error' ? r.last_status : 'not_synced', last_synced_at: when(r.last_synced_at), event_count: num(r.event_count), created_at: when(r.created_at) });
export const pickEvent = (/** @type {any} */ r) => ({ id: str(r.id, 80), user_id: str(r.user_id, 80), kind: KINDS.includes(r.kind) ? r.kind : null, feature: str(r.feature, 60), property_id: str(r.property_id, 80), created_at: when(r.created_at) });
/** One aggregated row of public.admin_activity_counts(): how many events of one kind (and feature) one user has. */
export const pickCount = (/** @type {any} */ r) => ({ user_id: str(r.user_id, 80), kind: KINDS.includes(r.kind) ? r.kind : null, feature: str(r.feature, 60), n: typeof r.n === 'number' && Number.isFinite(r.n) && r.n >= 0 ? Math.floor(r.n) : (typeof r.n === 'string' && /^\d{1,12}$/.test(r.n) ? Number(r.n) : null) });

/** @param {any} raw rows as returned by a data source @returns the same data, reduced to the allow-lists */
export function cleanData(raw) {
  const list = (/** @type {any} */ a, /** @type {(r: any) => any} */ f) => (Array.isArray(a) ? a.filter((r) => r && typeof r === 'object').map(f) : []);
  return {
    users: list(raw.users, pickUser).filter(Boolean), properties: list(raw.properties, pickProperty), spaces: list(raw.spaces, pickSpace),
    listings: list(raw.listings, pickListing), calendars: list(raw.calendars, pickCalendar), counts: list(raw.counts, pickCount).filter((c) => c.kind && c.user_id && c.n !== null), events: list(raw.events, pickEvent).filter((e) => e.kind),
    truncated: !!raw.truncated,
  };
}

// ---------------------------------------------------------------- joins
/** One row per account with its counts. @param {ReturnType<typeof cleanData>} d */
export function buildAccounts(d) {
  const propsBy = new Map(); const spaceOwner = new Map(); const propOwner = new Map();
  for (const p of d.properties) { propOwner.set(p.id, p.host_id); propsBy.set(p.host_id, (propsBy.get(p.host_id) ?? 0) + 1); }
  const spacesBy = new Map(); const calsBy = new Map(); const kinds = new Map();
  for (const s of d.spaces) { const o = propOwner.get(s.property_id); if (o) { spaceOwner.set(s.id, o); spacesBy.set(o, (spacesBy.get(o) ?? 0) + 1); } }
  for (const c of d.calendars) { const o = spaceOwner.get(c.space_id); if (o) calsBy.set(o, (calsBy.get(o) ?? 0) + 1); }
  for (const c of d.counts) { const k = `${c.user_id}|${c.kind}`; kinds.set(k, (kinds.get(k) ?? 0) + (c.n ?? 0)); }
  return d.users.map((u) => ({ ...u, properties: propsBy.get(u.id) ?? 0, spaces: spacesBy.get(u.id) ?? 0, calendars: calsBy.get(u.id) ?? 0,
    gaps: kinds.get(`${u.id}|gap_detected`) ?? 0, drafts: kinds.get(`${u.id}|listing_draft`) ?? 0, receipts: kinds.get(`${u.id}|receipt_uploaded`) ?? 0, ai_calls: kinds.get(`${u.id}|ai_call`) ?? 0 }));
}

const dayKey = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 10);

/** @param {ReturnType<typeof cleanData>} d @param {Date} now */
export function summary(d, now) {
  const t = now.getTime(); const week = t - 7 * DAY;
  const ms = (/** @type {string|null} */ s) => (s ? Date.parse(s) : NaN);
  const perDay = new Map();
  for (let i = 89; i >= 0; i--) perDay.set(dayKey(t - i * DAY), 0);
  for (const u of d.users) { const k = u.created_at ? dayKey(ms(u.created_at)) : null; if (k && perDay.has(k)) perDay.set(k, perDay.get(k) + 1); }
  return {
    total_accounts: d.users.length, new_this_week: d.users.filter((u) => ms(u.created_at) >= week).length,
    active_this_week: d.users.filter((u) => ms(u.last_sign_in_at) >= week).length,
    properties: d.properties.length, spaces: d.spaces.length, truncated: d.truncated,
    signups_per_day: [...perDay].map(([date, count]) => ({ date, count })),
  };
}

// ---------------------------------------------------------------- list, filters, sort, pages
/** @param {URLSearchParams} q @returns {{ok: true, f: any} | {ok: false, message: string}} */
export function parseFilters(q) {
  const date = (/** @type {string} */ k) => { const v = q.get(k); if (!v) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return undefined; return v; };
  const since = date('since'); const until = date('until');
  if (since === undefined || until === undefined) return { ok: false, message: 'Dates must look like 2026-12-31.' };
  const hp = q.get('has_properties') || '';
  if (hp && hp !== 'yes' && hp !== 'no') return { ok: false, message: 'has_properties must be yes or no.' };
  const sort = q.get('sort') || 'created_at'; const dir = q.get('dir') || 'desc';
  if (!SORTS.includes(sort) || (dir !== 'asc' && dir !== 'desc')) return { ok: false, message: 'Unknown sort.' };
  const intIn = (/** @type {string} */ k, /** @type {number} */ def, /** @type {number} */ max) => { const n = Number(q.get(k) ?? def); return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : def; };
  return { ok: true, f: { q: (q.get('q') ?? '').trim().toLowerCase().slice(0, 100), since, until, hasProperties: hp, source: (q.get('source') ?? '').trim().slice(0, 40),
    sort, dir, page: intIn('page', 1, 100000), pageSize: intIn('page_size', PAGE_SIZE, MAX_PAGE_SIZE) } };
}

/** All matching accounts, sorted. @param {any[]} accounts @param {any} f */
export function filterAccounts(accounts, f) {
  const from = f.since ? Date.parse(f.since) : -Infinity; const to = f.until ? Date.parse(f.until) + DAY : Infinity;
  const rows = accounts.filter((a) => {
    if (f.q && !a.email.toLowerCase().includes(f.q)) return false;
    const c = a.created_at ? Date.parse(a.created_at) : NaN;
    if ((f.since || f.until) && !(c >= from && c < to)) return false;
    if (f.hasProperties === 'yes' && !a.properties) return false;
    if (f.hasProperties === 'no' && a.properties) return false;
    if (f.source && a.source !== f.source) return false;
    return true;
  });
  const sign = f.dir === 'asc' ? 1 : -1;
  const key = (/** @type {any} */ a) => (f.sort === 'email' || f.sort === 'source' ? String(a[f.sort]).toLowerCase() : f.sort.endsWith('_at') ? (a[f.sort] ? Date.parse(a[f.sort]) : null) : a[f.sort]);
  return rows.sort((a, b) => {
    const x = key(a); const y = key(b);
    if (x === null || y === null) { if (x !== y) return x === null ? 1 : -1; } // missing values always last
    else if (x !== y) return (x < y ? -1 : 1) * sign;
    return a.email.localeCompare(b.email) || a.id.localeCompare(b.id);
  });
}

/** @param {any[]} accounts @param {any} f */
export function listAccounts(accounts, f) {
  const rows = filterAccounts(accounts, f); const pages = Math.max(1, Math.ceil(rows.length / f.pageSize)); const page = Math.min(f.page, pages);
  const sources = [...new Set(accounts.map((a) => a.source))].sort();
  return { total: rows.length, page, pages, page_size: f.pageSize, sources, accounts: rows.slice((page - 1) * f.pageSize, page * f.pageSize) };
}

/** @param {ReturnType<typeof cleanData>} d @param {string} id @param {number} [recent] */
export function accountDetail(d, id, recent = 50) {
  const account = buildAccounts(d).find((a) => a.id === id);
  if (!account) return null;
  const properties = d.properties.filter((p) => p.host_id === id);
  const pids = new Set(properties.map((p) => p.id));
  const spaces = d.spaces.filter((s) => pids.has(s.property_id)); const sids = new Set(spaces.map((s) => s.id));
  // d.events is the account's recent activity only (the source returns the newest 50); every number comes from the aggregated d.counts.
  const events = d.events.filter((e) => e.user_id === id).sort((a, b) => Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? ''));
  const aiByFeature = {};
  for (const c of d.counts) if (c.user_id === id && c.kind === 'ai_call') { const k = c.feature ?? 'unknown'; /** @type {any} */ (aiByFeature)[k] = (/** @type {any} */ (aiByFeature)[k] ?? 0) + (c.n ?? 0); }
  return { account, properties, spaces, listings: d.listings.filter((l) => sids.has(l.space_id)), calendars: d.calendars.filter((c) => sids.has(c.space_id)),
    recent_events: events.slice(0, recent).map(({ user_id, ...e }) => e), ai_by_feature: aiByFeature,
    counts: { properties: account.properties, spaces: account.spaces, calendars: account.calendars, gaps: account.gaps, drafts: account.drafts, receipts: account.receipts, ai_calls: account.ai_calls } };
}

export const CSV_HEADER = Object.freeze(['Email', 'Signed up', 'Last sign-in', 'Source', 'Sign-up source', 'Properties', 'Spaces', 'Calendars', 'Gaps', 'Listing drafts', 'Receipts', 'AI calls']);
/** RFC 4180 (CRLF, quoted fields), with spreadsheet-formula neutralisation from csvField. @param {any[]} rows */
export function accountsCsv(rows) {
  const lines = [CSV_HEADER.map(csvField).join(',')];
  for (const a of rows.slice(0, EXPORT_LIMIT)) lines.push([a.email, a.created_at, a.last_sign_in_at, a.source, a.signup_source, a.properties, a.spaces, a.calendars, a.gaps, a.drafts, a.receipts, a.ai_calls].map(csvField).join(','));
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- sources
/** A hostile or broken upstream never gets its text into a thrown message: errors here carry a fixed code only. */
export class SourceError extends Error { constructor(/** @type {string} */ code) { super(code); this.code = code; } }

const PAGE = 1000; const MAX_PAGES = 20; const RECENT_LIMIT = 50;

/**
 * Real data, over fetch, with the service role key. Auth admin users: GET /auth/v1/admin/users?page=&per_page= answers
 * {users: [...], aud}. Tables: PostgREST with limit/offset. Select lists name the columns, so secrets are never even requested.
 * @param {Record<string, string|undefined>} env @param {typeof fetch} fetchImpl
 */
export function realSource(env, fetchImpl) {
  const base = (env.SUPABASE_URL ?? '').trim().replace(/\/$/, ''); const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  /** @param {string} url @param {RequestInit} [init] */
  async function call(url, init = {}) {
    let r;
    try { r = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15_000) }); } catch { throw new SourceError('upstream_unreachable'); }
    if (!r.ok) throw new SourceError('upstream_status');
    return r;
  }
  async function rest(/** @type {string} */ table, /** @type {string} */ select, extra = '') {
    const out = []; let truncated = false;
    for (let p = 0; p < MAX_PAGES; p++) {
      const r = await call(`${base}/rest/v1/${table}?select=${encodeURIComponent(select)}&order=id${extra}&limit=${PAGE}&offset=${p * PAGE}`);
      let rows; try { rows = await r.json(); } catch { throw new SourceError('upstream_shape'); }
      if (!Array.isArray(rows)) throw new SourceError('upstream_shape');
      out.push(...rows);
      if (rows.length < PAGE) return { rows: out, truncated };
    }
    truncated = true; return { rows: out, truncated };
  }
  /** Per user, kind and feature counts, added up in the database (public.admin_activity_counts, service role only): one user's rows cannot push anyone else's out. */
  async function counts() {
    const r = await call(`${base}/rest/v1/rpc/admin_activity_counts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    let rows; try { rows = await r.json(); } catch { throw new SourceError('upstream_shape'); }
    if (!Array.isArray(rows)) throw new SourceError('upstream_shape');
    return { rows, truncated: false };
  }
  async function users() {
    const out = [];
    for (let p = 1; p <= MAX_PAGES; p++) {
      const r = await call(`${base}/auth/v1/admin/users?page=${p}&per_page=${PAGE}`);
      let j; try { j = await r.json(); } catch { throw new SourceError('upstream_shape'); }
      const rows = j && Array.isArray(j.users) ? j.users : null;
      if (!rows) throw new SourceError('upstream_shape');
      out.push(...rows);
      if (rows.length < PAGE) return { rows: out, truncated: false };
    }
    return { rows: out, truncated: true };
  }
  return {
    demo: false,
    async load() {
      const [u, p, s, l, c, k] = await Promise.all([users(), rest('properties', 'id,host_id,title,address,city,created_at'), rest('spaces', 'id,property_id,category,title,created_at'),
        rest('channel_listings', 'id,space_id,channel,status,created_at'), rest('calendar_imports', 'id,space_id,channel,last_status,last_synced_at,event_count,created_at'),
        counts()]);
      return { users: u.rows, properties: p.rows, spaces: s.rows, listings: l.rows, calendars: c.rows, counts: k.rows, truncated: [u, p, s, l, c, k].some((x) => x.truncated) };
    },
    /** The newest events of ONE account, for its detail page. @param {string} userId */
    async recent(userId) {
      const r = await call(`${base}/rest/v1/activity_events?select=${encodeURIComponent('id,user_id,kind,feature,property_id,created_at')}&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=${RECENT_LIMIT}`);
      let rows; try { rows = await r.json(); } catch { throw new SourceError('upstream_shape'); }
      if (!Array.isArray(rows)) throw new SourceError('upstream_shape');
      return rows;
    },
    /** @param {{admin_user_id: string|null, admin_email: string, action: string, target_user_id: string|null}} row */
    async audit(row) {
      await call(`${base}/rest/v1/admin_audit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(row) });
    },
  };
}

// ---------------------------------------------------------------- demo data
/** Deterministic demo data: about 25 fake accounts over 90 days, in the same shape the real source returns. Audit rows stay in memory. @param {Date} now */
export function demoSource(now) {
  let seed = 20261201;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = (/** @type {any[]} */ a) => a[Math.floor(rnd() * a.length)];
  const id = (/** @type {string} */ p, /** @type {number} */ n) => `${p}${String(n).padStart(7, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const ago = (/** @type {number} */ days) => new Date(now.getTime() - days * DAY).toISOString();
  const names = ['ana', 'ben', 'carla', 'dev', 'elena', 'farid', 'gina', 'hugo', 'iris', 'jon', 'kai', 'lena', 'marco', 'nia', 'omar', 'pia', 'quinn', 'rosa', 'sam', 'tia', 'uma', 'vik', 'wren', 'xavi', 'yara'];
  const cities = ['Los Angeles', 'Pasadena', 'Santa Monica', 'Glendale', 'Long Beach'];
  const cats = ['entire_home', 'adu', 'pool', 'parking_spot', 'kayak'];
  const channels = ['airbnb', 'vrbo', 'swimply', 'peerspace', 'neighbor'];
  const d = { users: /** @type {any[]} */ ([]), properties: /** @type {any[]} */ ([]), spaces: /** @type {any[]} */ ([]), listings: /** @type {any[]} */ ([]), calendars: /** @type {any[]} */ ([]), events: /** @type {any[]} */ ([]) };
  let n = 0;
  names.forEach((name, i) => {
    const created = Math.min(89, Math.floor(90 * rnd() ** 0.7));
    const uid = id('a', i + 1);
    d.users.push({ id: uid, email: `${name}${i % 5 === 0 ? '+host' : ''}@example.com`, created_at: ago(created),
      last_sign_in_at: i % 7 === 6 ? null : ago(Math.floor(rnd() * Math.min(created, i % 3 === 0 ? 6 : 40))), email_confirmed_at: ago(created),
      app_metadata: { provider: i % 4 === 0 ? 'google' : 'email' }, user_metadata: i % 6 === 0 ? { signup_source: 'estimate' } : {} });
    const nProps = i % 4 === 3 ? 0 : 1 + (i % 3 === 0 ? 1 : 0);
    for (let p = 0; p < nProps; p++) {
      const pid = id('b', ++n); const pc = Math.max(0, created - 1 - p);
      d.properties.push({ id: pid, host_id: uid, title: `${pick(['Bungalow', 'Craftsman', 'Hillside house', 'Duplex'])} ${pick(['on Elm', 'near the park', 'by the canal'])}`, address: `${100 + Math.floor(rnd() * 900)} Sample St`, city: pick(cities), created_at: ago(pc) });
      const nSp = 1 + Math.floor(rnd() * 3);
      for (let s = 0; s < nSp; s++) {
        const sid = id('c', ++n); const category = cats[(s + i) % cats.length];
        d.spaces.push({ id: sid, property_id: pid, category, title: category.replace('_', ' '), created_at: ago(Math.max(0, pc - 1)) });
        if (rnd() < 0.7) d.listings.push({ id: id('d', ++n), space_id: sid, channel: pick(channels), status: pick(['live', 'live', 'pending', 'paused']), created_at: ago(Math.max(0, pc - 2)) });
        if (rnd() < 0.6) d.calendars.push({ id: id('e', ++n), space_id: sid, channel: pick(channels), last_status: pick(['ok', 'ok', 'ok', 'error']), last_synced_at: ago(rnd() * 3), event_count: Math.floor(rnd() * 30), created_at: ago(Math.max(0, pc - 2)) });
      }
      const k = Math.floor(rnd() * 6);
      for (let e = 0; e < k; e++) {
        const kind = pick(KINDS);
        d.events.push({ id: id('f', ++n), user_id: uid, kind, feature: kind === 'ai_call' ? pick(['listing-optimizer', 'receipt-extract', 'gap-explain', 'recommend']) : null, property_id: pid, created_at: ago(Math.max(0, rnd() * created)) });
      }
    }
  });
  /** @type {any[]} */ const audits = [];
  /** @type {Map<string, any>} */ const agg = new Map();
  for (const e of d.events) { const k = `${e.user_id}|${e.kind}|${e.feature ?? ''}`; const c = agg.get(k) ?? { user_id: e.user_id, kind: e.kind, feature: e.feature, n: 0 }; c.n += 1; agg.set(k, c); }
  const { events, ...rest } = d;
  return { demo: true, audits, async load() { return structuredClone({ ...rest, counts: [...agg.values()], truncated: false }); },
    async recent(/** @type {string} */ uid) { return structuredClone(events.filter((e) => e.user_id === uid).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, RECENT_LIMIT)); }, async audit(/** @type {any} */ row) { audits.push({ ...row, at: now.toISOString() }); } };
}

// ---------------------------------------------------------------- the handler
const NOT_FOUND = 'Not found';
/** The one answer for every refusal of this function: same status, headers and body whatever the reason. It is not byte-identical to the site's own 404 page, so the page's existence is not secret; its data is protected. @param {any} res */
function notFound(res) {
  res.statusCode = 404;
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(NOT_FOUND);
}
/** @param {any} res @param {number} status @param {string} type @param {string} body @param {Record<string, string>} [extra] */
function send(res, status, type, body, extra = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': type, ...extra })) res.setHeader(k, v);
  res.end(body);
}
const hdr = (/** @type {any} */ req, /** @type {string} */ n) => { const v = req?.headers?.[n]; return Array.isArray(v) ? v[0] : v; };
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
/** Local development only: never on Vercel (the Host header is client-controlled there), the Host header and, when there is one, the Origin are both local. */
export function isLocalRequest(/** @type {any} */ req, /** @type {Record<string, string|undefined>} */ env) {
  if (env.VERCEL || env.VERCEL_ENV) return false;
  const host = String(hdr(req, 'host') ?? ''); const origin = hdr(req, 'origin');
  return LOCAL_HOST.test(host) && (!origin || LOCAL_ORIGIN.test(origin));
}

/** Checks the access token with Supabase (as api/_lib/guard.js does) and returns the user, or null. @param {any} req @param {Record<string, string|undefined>} env @param {typeof fetch} fetchImpl */
export async function verifyUser(req, env, fetchImpl) {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/$/, ''); const anon = (env.SUPABASE_ANON_KEY ?? '').trim();
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{10,4096})$/.exec(String(hdr(req, 'authorization') ?? ''));
  if (!url || !anon || !m) return null;
  try {
    const r = await fetchImpl(`${url}/auth/v1/user`, { headers: { Authorization: `Bearer ${m[1]}`, apikey: anon }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const u = await r.json();
    return u && typeof u.id === 'string' ? u : null;
  } catch { return null; }
}

/** @param {{env?: Record<string, string|undefined>, fetch?: typeof fetch, now?: () => Date, source?: any}} [deps] injected in tests */
export function createAdminHandler(deps = {}) {
  /** @type {any} */ let demo = null;
  return async function handler(/** @type {any} */ req, /** @type {any} */ res) {
    const env = deps.env ?? process.env; const fetchImpl = deps.fetch ?? globalThis.fetch; const now = deps.now ? deps.now() : new Date();
    if (req.method !== 'GET') return notFound(res);
    const real = !!((env.SUPABASE_URL ?? '').trim() && (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim());
    /** @type {{id: string|null, email: string}|null} */ let admin = null; let source;
    if (real) {
      const user = await verifyUser(req, env, fetchImpl);
      if (!user || !isAdminUser(user, env)) return notFound(res);
      admin = { id: isUuid(user.id) ? user.id : null, email: String(user.email).trim().toLowerCase() };
      source = deps.source ?? realSource(env, fetchImpl);
    } else {
      if (isLocalRequest(req, env)) admin = { id: null, email: 'demo@localhost' };
      else if (env.ADMIN_DEMO === 'on') { // a shared preview: demo data, still only for a verified admin
        const user = await verifyUser(req, env, fetchImpl);
        if (user && isAdminUser(user, env)) admin = { id: isUuid(user.id) ? user.id : null, email: String(user.email).trim().toLowerCase() };
      }
      if (!admin) return notFound(res);
      source = deps.source ?? (demo ??= demoSource(now));
    }
    const isDemo = !!source.demo;
    const q = new URL(String(req.url ?? '/'), 'http://local').searchParams;
    const view = q.get('view') || 'summary';
    const bad = (/** @type {string} */ code, /** @type {string} */ message, status = 400) => send(res, status, 'application/json; charset=utf-8', JSON.stringify({ ok: false, ...(isDemo ? { demo: true } : {}), error: { code, message } }));
    if (!['summary', 'accounts', 'account', 'export'].includes(view)) return bad('bad_view', 'That view does not exist. Use summary, accounts, account or export.');
    let f = null; const id = q.get('id') ?? '';
    if (view === 'account' && !isUuid(id)) return bad('bad_input', 'The account id must be a UUID.');
    if (view === 'accounts' || view === 'export') { const p = parseFilters(q); if (!p.ok) return bad('bad_input', p.message); f = p.f; }

    // Audit first: a view that cannot be recorded is not served.
    try { await source.audit({ admin_user_id: admin.id, admin_email: admin.email, action: `view:${view}`, target_user_id: view === 'account' ? id : null }); }
    catch { return bad('audit_unavailable', 'The view was not shown because it could not be written to the audit log. Try again in a minute.', 503); }

    let data;
    try { data = cleanData({ ...(await source.load()), ...(view === 'account' ? { events: await source.recent(id) } : {}) }); } catch { return bad('data_unavailable', 'The account data could not be read just now. Try again in a minute.', 502); }
    const meta = { ok: true, view, ...(isDemo ? { demo: true } : {}) };
    if (view === 'summary') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ...meta, data: summary(data, now) }));
    if (view === 'accounts') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ...meta, data: listAccounts(buildAccounts(data), f) }));
    if (view === 'account') {
      const detail = accountDetail(data, id);
      return detail ? send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ...meta, data: detail })) : bad('no_such_account', 'No account has that id.', 400);
    }
    const rows = filterAccounts(buildAccounts(data), f);
    return send(res, 200, 'text/csv; charset=utf-8', accountsCsv(rows), { 'Content-Disposition': 'attachment; filename="accounts.csv"', ...(isDemo ? { 'X-Demo-Data': 'true' } : {}) });
  };
}
