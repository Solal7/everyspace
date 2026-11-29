// Host Console: adding and editing places e2e with a fully mocked backend. Never touches a real Supabase project:
// every request to *.supabase.co is answered by the in-test Backend below, and anything unknown is aborted and fails the run.
// Covers: the add-a-place form (address suggestions, parts of the address, what is rented there), editing a place and a
// space, the quick "what do you rent here" buttons, the place handed over from the estimator, and the header links.
// Run: node tests/host-places.e2e.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserName, launchBrowser } from './support/browser.mjs';

// ======================================================================= shared mock harness (copied into each test file)
// Nothing here may reach a real Supabase project: every request to *.supabase.co is answered by `Backend`, and anything it does not know is aborted and recorded.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = 'u-1'; const EMAIL = 'host@example.test'; const PASSWORD = 'correct-horse-9';
const CORS_H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

// Stand-in for the supabase-js CDN bundle. Queries and auth calls still travel through fetch(), so the page's real network paths are exercised.
const STUB = `
window.supabase = { createClient(url, key) {
  const KEY = 'mock-sb-session', listeners = [];
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const write = (s) => { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); };
  const emit = (ev, s) => listeners.forEach((f) => f(ev, s));
  const H = (extra = {}) => ({ apikey: key, 'content-type': 'application/json', ...extra });
  const authFail = (j, status) => ({ name: status === 0 ? 'AuthRetryableFetchError' : 'AuthApiError', message: j.msg || j.message || j.error_description || 'error', status, code: j.error_code });
  const post = async (p, body, method = 'POST') => { const tok = read()?.access_token;
    try { const r = await fetch(url + p, { method, headers: H(tok ? { authorization: 'Bearer ' + tok } : {}), body: JSON.stringify(body ?? {}) }); const j = await r.json().catch(() => ({})); return { ok: r.ok, j, status: r.status }; }
    catch { return { ok: false, j: { message: 'Failed to fetch' }, status: 0 }; } };
  const q = (table) => { const p = new URLSearchParams(); let method = 'GET', body, single = false, maybe = false, upsert = false, wantRows = false;
    const b = { select(c) { if (method === 'GET') p.set('select', c); else wantRows = true; return b; },
      insert(v) { method = 'POST'; body = v; return b; }, upsert(v, o) { method = 'POST'; body = v; upsert = true; p.set('on_conflict', o?.onConflict ?? ''); return b; },
      update(v) { method = 'PATCH'; body = v; return b; }, delete() { method = 'DELETE'; return b; },
      eq(c, v) { p.set(c, 'eq.' + v); return b; }, gte(c, v) { p.set(c, 'gte.' + v); return b; }, is(c, v) { p.set(c, 'is.' + v); return b; },
      order() { return b; }, limit(n) { p.set('limit', n); return b; }, single() { single = true; return b; }, maybeSingle() { maybe = true; return b; },
      then(res, rej) { return (async () => { const tok = read()?.access_token;
        let r; try { r = await fetch(url + '/rest/v1/' + table + '?' + p, { method, headers: H({ authorization: 'Bearer ' + (tok ?? key), ...(upsert ? { prefer: 'resolution=merge-duplicates' } : {}) }), body: body === undefined ? undefined : JSON.stringify(body) }); }
        catch { return { data: null, error: { message: 'Failed to fetch' } }; }
        const j = await r.json().catch(() => null);
        if (!r.ok) return { data: null, error: { message: j?.message ?? 'request failed', code: j?.code, status: r.status } };
        if (method !== 'GET' && !wantRows) return { data: null, error: null };
        const rows = Array.isArray(j) ? j : [j];
        return { data: single ? rows[0] : maybe ? (rows[0] ?? null) : j, error: null }; })().then(res, rej); } };
    return b; };
  window.__mockAuth = { emit, expire() { write(null); emit('SIGNED_OUT', null); } };
  return { from: q,
    rpc: async (name, args) => { const tok = read()?.access_token; try { const r = await fetch(url + '/rest/v1/rpc/' + name, { method: 'POST', headers: H({ authorization: 'Bearer ' + (tok ?? key) }), body: JSON.stringify(args) }); const j = await r.json().catch(() => null);
      return r.ok ? { data: j, error: null } : { data: null, error: { message: j?.message ?? 'request failed', code: j?.code, status: r.status } }; } catch { return { data: null, error: { message: 'Failed to fetch' } }; } },
    auth: {
      getSession: async () => ({ data: { session: read() } }),
      async signInWithPassword({ email, password }) { const { ok, j, status } = await post('/auth/v1/token?grant_type=password', { email, password }); if (!ok) return { data: { session: null, user: null }, error: authFail(j, status) };
        write(j); emit('SIGNED_IN', j); return { data: { session: j, user: j.user }, error: null }; },
      async signUp({ email, password, options }) { const { ok, j, status } = await post('/auth/v1/signup?redirect_to=' + encodeURIComponent(options?.emailRedirectTo ?? ''), { email, password, data: options?.data }); if (!ok) return { data: { session: null, user: null }, error: authFail(j, status) };
        if (j.access_token) { write(j); emit('SIGNED_IN', j); return { data: { session: j, user: j.user }, error: null }; } return { data: { session: null, user: j.user ?? j }, error: null }; },
      async resetPasswordForEmail(email, o) { const { ok, j, status } = await post('/auth/v1/recover?redirect_to=' + encodeURIComponent(o?.redirectTo ?? ''), { email }); return ok ? { data: {}, error: null } : { data: null, error: authFail(j, status) }; },
      async updateUser(attrs) { const { ok, j, status } = await post('/auth/v1/user', attrs, 'PUT'); if (!ok) return { data: { user: null }, error: authFail(j, status) }; emit('USER_UPDATED', read()); return { data: { user: j }, error: null }; },
      async signOut(o) { if (o?.scope !== 'local') { const r = await post('/auth/v1/logout', {}); if (r.status === 0) return { error: authFail(r.j, 0) }; } write(null); emit('SIGNED_OUT', null); return { error: null }; },
      onAuthStateChange(f) { listeners.push(f);
        const h = new URLSearchParams(location.hash.slice(1));
        if (h.get('access_token') && h.get('type') === 'recovery') { const s = { access_token: h.get('access_token'), refresh_token: 'r', user: { id: '${U}', email: '${EMAIL}' } }; write(s); history.replaceState(null, '', location.pathname + location.search);
          Promise.resolve().then(() => f('INITIAL_SESSION', s)); setTimeout(() => f('PASSWORD_RECOVERY', s), 0); }
        else Promise.resolve().then(() => f('INITIAL_SESSION', read()));
        return { data: { subscription: { unsubscribe() {} } } }; } } };
} };`;

class Backend {
  static all = [];
  constructor(data = {}) {
    Backend.all.push(this);
    this.db = structuredClone(data); this.log = []; this.unmocked = []; this.fail = {}; this.fn = {}; this.delay = 0; this.seq = 0;
    this.users = { [EMAIL]: PASSWORD }; this.unconfirmed = new Set(); this.restDown = null; this.jwtExpired = false;
  }
  session(email = EMAIL) { return { access_token: 'mock-token', refresh_token: 'r', expires_in: 3600, user: { id: U, email } }; }
  async handle(route) {
    const req = route.request(); const u = new URL(req.url()); const method = req.method(); const p = u.pathname;
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS_H });
    this.log.push({ method, path: p, query: u.search, body: req.postData() });
    const json = (status, body) => route.fulfill({ status, headers: { ...CORS_H, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    // ---- auth
    if (p.startsWith('/auth/v1/')) {
      const body = req.postDataJSON?.() ?? {};
      if (p === '/auth/v1/token') {
        if (this.users[body.email] !== body.password) return json(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (this.unconfirmed.has(body.email)) return json(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        return json(200, this.session(body.email));
      }
      if (p === '/auth/v1/signup') return json(200, { id: 'new-user', email: body.email }); // email confirmation is on: a user and no session; the same for an address that already exists
      if (p === '/auth/v1/recover') return json(200, {});
      if (p === '/auth/v1/user' && method === 'PUT') { this.users[EMAIL] = body.password; return json(200, { id: U, email: EMAIL }); }
      if (p === '/auth/v1/logout') return json(204, {});
    }
    // ---- edge functions
    const fm = p.match(/^\/functions\/v1\/([\w-]+)$/);
    if (fm && this.fn[fm[1]]) { const r = await this.fn[fm[1]](req.postDataJSON?.() ?? {}, this); return json(r.status ?? 200, r.body ?? {}); }
    // ---- tables
    const rm = p.match(/^\/rest\/v1\/(?:rpc\/)?(\w+)$/);
    if (rm) {
      if (this.jwtExpired) return json(401, { code: 'PGRST301', message: 'JWT expired' });
      if (this.restDown) return json(this.restDown, { message: 'upstream unavailable', code: 'XX000' });
      const t = rm[1]; const f = this.fail[`${method} ${t}`]; if (f) return json(f.status ?? 500, { message: f.message ?? 'boom', code: f.code });
      if (p.includes('/rpc/')) { if (t === 'dismiss_alert') { const id = req.postDataJSON().p_alert; this.db.booking_alerts = (this.db.booking_alerts ?? []).filter((a) => a.id !== id); return json(200, true); } return json(404, { message: 'function not found' }); }
      if (!(t in this.db)) return json(404, { message: `relation "${t}" does not exist`, code: '42P01' });
      const rows = this.db[t]; const match = (r) => [...u.searchParams].every(([k, v]) => {
        if (['select', 'order', 'limit', 'on_conflict'].includes(k)) return true;
        if (v.startsWith('eq.')) return String(r[k]) === v.slice(3); if (v.startsWith('gte.')) return String(r[k]) >= v.slice(4); if (v === 'is.null') return r[k] == null; return true; });
      if (method === 'GET') { const lim = +u.searchParams.get('limit') || Infinity; return json(200, rows.filter(match).slice(0, lim)); }
      if (method === 'POST') {
        const body = req.postDataJSON(); const out = [];
        for (const b of Array.isArray(body) ? body : [body]) {
          const keys = (u.searchParams.get('on_conflict') || '').split(',').filter(Boolean);
          const dup = rows.find((r) => keys.length ? keys.every((k) => r[k] === b[k]) : (t === 'channel_listings' || t === 'calendar_feeds') && r.space_id === b.space_id && (r.channel ?? r.for_channel) === (b.channel ?? b.for_channel));
          if (dup && keys.length) { Object.assign(dup, b); out.push(dup); continue; }
          if (dup) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
          if (t === 'channel_listings' && b.booking_mode === 'instant' && rows.some((r) => r.space_id === b.space_id && r.booking_mode === 'instant')) return json(400, { code: 'P0001', message: 'Only one site can take instant bookings for the same space. airbnb already does for "x".' });
          const row = { id: `${t}-${++this.seq}`, created_at: new Date().toISOString(), ...(t === 'properties' ? { timezone: 'America/Los_Angeles' } : {}), ...(t === 'calendar_feeds' ? { token: `tok${this.seq}`.padEnd(64, '0'), last_fetched_at: null } : {}), ...(t === 'channel_listings' ? { booking_mode: 'request', url: null } : {}), ...b };
          rows.push(row); out.push(row);
        }
        return json(201, out);
      }
      if (method === 'PATCH') { const hit = rows.filter(match); const pb = req.postDataJSON();
        if (t === 'channel_listings' && pb.booking_mode === 'instant' && hit.some((h) => rows.some((r) => r !== h && r.space_id === h.space_id && r.booking_mode === 'instant'))) return json(400, { code: 'P0001', message: 'Only one site can take instant bookings for the same space. airbnb already does for "x".' }); hit.forEach((r) => Object.assign(r, req.postDataJSON())); return json(200, hit); }
      if (method === 'DELETE') { const hit = rows.filter(match); this.db[t] = rows.filter((r) => !hit.includes(r)); return json(200, hit); }
    }
    this.unmocked.push(`${method} ${p}`); return route.abort();
  }
  count(method, p) { return this.log.filter((l) => l.method === method && l.path === p).length; }
}

// Serves the repo under /everyspace/ (like GitHub Pages) and also at /.
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/everyspace(?=\/|$)/, '');
      let f = path.join(ROOT, rel);
      if (f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/plain' }); res.end(fs.readFileSync(f));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

// Every non-local request is answered here. Nothing can reach the internet.
async function wire(context, backend, seen) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname.endsWith('.supabase.co')) { seen.supabase++; return backend.handle(route); }
    if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('@supabase/supabase-js')) { if (seen.blockCdn) return route.abort(); return route.fulfill({ contentType: 'application/javascript', body: STUB }); }
    if (u.hostname === 'public.gis.lacounty.gov' && u.pathname.includes('CAMS_Locator')) { // the address suggestions and their check
      seen.county.push(u.pathname.split('/').pop() + ':' + (u.searchParams.get('text') ?? u.searchParams.get('Single Line Input')));
      const body = u.pathname.endsWith('/suggest') ? { suggestions: seen.suggest(u.searchParams.get('text') ?? '').map((text) => ({ text })) } : { candidates: seen.candidates(u.searchParams.get('Single Line Input') ?? '') };
      return route.fulfill({ contentType: 'application/json', headers: CORS_H, body: JSON.stringify(body) });
    }
    if (u.hostname === 'photon.komoot.io') return route.fulfill({ contentType: 'application/json', headers: CORS_H, body: JSON.stringify({ features: [] }) });
    seen.other.push(`${route.request().method()} ${u.href}`); return route.abort();
  });
}
function watch(page, errors) {
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e));
}
const hscroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const failures = []; const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };
// ======================================================================= end shared harness

const now = Date.now(); const iso = (ms) => new Date(ms).toISOString();
const empty = () => ({ profiles: [{ id: U, full_name: 'Test Host' }], properties: [], spaces: [], channel_listings: [], calendar_imports: [], calendar_feeds: [], reservations: [], booking_holds: [], booking_alerts: [], conflicts: [], earnings_ledger: [] });
const onePlace = () => ({ ...empty(),
  properties: [{ id: 'p1', title: 'Maple House', address: '1 Maple St', city: 'Los Angeles', state: 'CA', postal_code: '90001', timezone: 'America/Los_Angeles', created_at: iso(now - 9e9) }],
  spaces: [{ id: 's1', property_id: 'p1', parent_space_id: null, category: 'private_room', title: 'Guest room', quantity: 1, created_at: iso(now - 8e9) }] });

const { server, base } = await startServer();
const PAGE = `${base}/everyspace/host/`;
const errors = [];
const CORBIN = '5741 Corbin Avenue';
const seen = { supabase: 0, other: [], blockCdn: false, county: [],
  suggest: (q) => (/^5741/.test(q) ? [`${CORBIN}, Chatsworth, CA`, `${CORBIN}, Los Angeles, CA`] : []),
  candidates: (street) => (street === CORBIN ? [{ address: `${CORBIN}, Los Angeles, CA, 91356`, score: 100, location: { x: -118.56, y: 34.17 } }, { address: `${CORBIN}, Tarzana, CA, 91356`, score: 100, location: { x: -118.56, y: 34.17 } }] : []) };
const browser = await launchBrowser();
const session = JSON.stringify({ access_token: 'mock-token', refresh_token: 'r', user: { id: U, email: EMAIL } });
async function open(backend, { viewport = { width: 1280, height: 900 }, signedIn = true } = {}) {
  const context = await browser.newContext({ viewport }); await wire(context, backend, seen);
  if (signedIn) await context.addInitScript((s) => { try { if (!localStorage.getItem('mock-sb-session')) localStorage.setItem('mock-sb-session', s); } catch {} }, session);
  const page = await context.newPage(); watch(page, errors); return { context, page };
}
const SHOTS = process.env.HOST_SHOTS; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `places-${name}.png`), fullPage: true }); };
const view = (page) => page.locator('main').innerText();
const expected = (re) => { for (let i = errors.length - 1; i >= 0; i--) if (re.test(errors[i])) errors.splice(i, 1); };
const goPlaces = async (page) => { await page.click('button[data-tab="places"]'); await page.waitForSelector('button[data-tab="places"][aria-current="page"]'); };
const posts = (b, table) => b.log.filter((l) => l.method === 'POST' && l.path === `/rest/v1/${table}`).map((l) => JSON.parse(l.body));
const patches = (b, table) => b.log.filter((l) => l.method === 'PATCH' && l.path === `/rest/v1/${table}`).map((l) => ({ query: l.query, body: JSON.parse(l.body) }));
const toastText = async (page) => { await page.waitForSelector('.toast'); return page.locator('.toast').innerText(); };
const HANDOFF = `#add=1&address=${encodeURIComponent('1829 South Cochran Avenue, Los Angeles, CA, 90019')}&spaces=${encodeURIComponent('backyard:Backyard|private_room:Private room|garden_plot:Garden bed space')}`;

try {
  // ---------------------------------------------------------------- 1. first place: suggestions fill the address parts; ticked spaces are added with it
  {
    const b = new Backend(empty()); const { context, page } = await open(b);
    await page.goto(PAGE); await page.waitForSelector('.tabs'); await goPlaces(page);
    check(/Add your first place/.test(await view(page)) && await page.locator('form[data-form=place] #place-address').count() === 1, 'empty account: the add-a-place form is on the page');
    check(await page.locator('form[data-form=place] [data-act=close]').count() === 0, 'the first-place form has no Cancel (there is nothing to go back to)');
    check(await page.locator('.pick input[type=checkbox]').count() === 9 && await page.locator('.pick input:checked').count() === 0, 'nine kinds of space are offered, none ticked');
    await page.locator('#place-address').pressSequentially('5741 Corbin', { delay: 15 });
    await page.waitForSelector('[role="option"]');
    check(JSON.stringify(await page.locator('[role="option"]').allInnerTexts()) === JSON.stringify([`${CORBIN}, Los Angeles, CA 91356`, `${CORBIN}, Tarzana, CA 91356`]), 'the address field offers the checked county suggestions');
    await page.locator('[role="option"]').first().click();
    const f = (n) => page.locator(`form[data-form=place] [name="${n}"]`).inputValue();
    check(await f('address') === CORBIN && await f('city') === 'Los Angeles' && await f('state') === 'CA' && await f('postal_code') === '91356' && await f('timezone') === 'America/Los_Angeles', 'choosing one fills street, city, state, ZIP and time zone');
    check(b.count('POST', '/rest/v1/properties') === 0, 'choosing a suggestion saves nothing');
    await page.locator('.pick', { hasText: 'Whole home' }).click(); await page.locator('.pick', { hasText: /^\s*Room\s*$/ }).click(); await page.locator('.pick', { hasText: 'Pool' }).click();
    await shot(page, 'first-place-form');
    await page.click('form[data-form=place] button[type=submit]');
    const toast = await toastText(page);
    check(/Place added with 3 spaces\. Now add the sites each one is listed on\./.test(toast), `the toast says what was added (${toast})`);
    const [place] = posts(b, 'properties');
    check(place.host_id === U && place.title === CORBIN && place.address === CORBIN && place.city === 'Los Angeles' && place.state === 'CA' && place.postal_code === '91356' && place.timezone === 'America/Los_Angeles', `the place is saved with its parts; the name defaults to the street (${JSON.stringify(place)})`);
    const sp = posts(b, 'spaces'); const home = b.db.spaces.find((s) => s.category === 'entire_home');
    check(sp.length === 3 && sp[0].category === 'entire_home' && sp.every((s) => s.property_id === b.db.properties[0].id && s.quantity === 1), 'three spaces are saved for that place, the whole home first');
    check(sp.find((s) => s.category === 'private_room').parent_space_id === home.id && sp.find((s) => s.category === 'pool').parent_space_id === null, 'the room sits inside the whole home; the pool does not');
    const card = page.locator(`#place-${b.db.properties[0].id}`);
    check((await card.locator('[data-place-address]').innerText()) === `${CORBIN}, Los Angeles, CA 91356`, 'the place card shows the whole address');
    check(await card.locator('a[data-earn]').getAttribute('href') === `../estimate/#address=${encodeURIComponent(`${CORBIN}, Los Angeles, CA 91356`)}`, 'the place links to its estimate');
    check(await card.locator('h3').count() === 3 && await card.locator('[data-act=editspace]').count() === 3, 'each space is listed with an Edit button');
    await shot(page, 'after-add');
    await context.close();
  }

  // ---------------------------------------------------------------- 2. another place by dialog: a typed whole address is split; no spaces ticked -> quick buttons
  {
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    await page.goto(PAGE); await page.waitForSelector('.tabs'); await goPlaces(page);
    await page.click('[data-act=addplace]'); await page.waitForSelector('dialog[open] #place-address');
    check(await page.evaluate(() => document.activeElement.id) === 'place-address', 'the dialog opens with the address field focused');
    await page.click('dialog [type=submit]');
    check((await page.locator('dialog [data-place-msg]').innerText()) === 'Enter the street address.' && b.count('POST', '/rest/v1/properties') === 0, 'an empty address is refused in plain words and nothing is sent');
    await page.fill('dialog #place-address', '12 Elm St, Pasadena, CA 91101');
    await page.fill('dialog [name=state]', 'C1'); await page.click('dialog [type=submit]');
    check((await page.locator('dialog [data-place-msg]').innerText()) === 'Use the two-letter state, like CA.', 'a state that is not two letters is refused');
    await page.fill('dialog [name=state]', ''); await page.fill('dialog [name=title]', 'Elm cottage');
    await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const place = posts(b, 'properties')[0];
    check(place.title === 'Elm cottage' && place.address === '12 Elm St' && place.city === 'Pasadena' && place.state === 'CA' && place.postal_code === '91101', `a whole address typed into the street box is split into its parts (${JSON.stringify(place)})`);
    check(/Place added\. Now add what you rent there\./.test(await toastText(page)) && b.count('POST', '/rest/v1/spaces') === 0, 'with nothing ticked only the place is added');
    const card = page.locator(`#place-${b.db.properties[1].id}`);
    check(await card.locator('[data-act=quickspace]').count() === 9, 'a place with no spaces offers quick buttons');
    await shot(page, 'quick-buttons');
    await card.locator('[data-act=quickspace][data-type=pool]').click(); await page.waitForFunction((id) => document.querySelectorAll(`#place-${id} h3`).length === 1, b.db.properties[1].id);
    const pool = posts(b, 'spaces')[0];
    check(pool.title === 'Pool' && pool.category === 'pool' && pool.property_id === b.db.properties[1].id && await card.locator('[data-act=quickspace]').count() === 0, 'one tap adds that space, and the quick buttons give way to it');
    // a place can have a name and no street address (a field, a dock): no estimate link for it
    await page.click('[data-act=addplace]'); await page.waitForSelector('dialog[open]'); await page.fill('dialog [name=title]', 'North field'); await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const field = posts(b, 'properties')[1]; const fieldCard = page.locator(`#place-${b.db.properties[2].id}`);
    check(field.title === 'North field' && field.address === null && (await fieldCard.locator('[data-place-address]').innerText()) === 'No address yet' && await fieldCard.locator('a[data-earn]').count() === 0, `a place can be added by name alone, and then has no estimate link (${JSON.stringify(field)})`);
    await page.evaluate(() => document.querySelector('.toast')?.remove());
    // Cancel closes the dialog without saving
    await page.click('[data-act=addplace]'); await page.waitForSelector('dialog[open]'); await page.fill('dialog #place-address', '99 Nowhere Rd'); await page.click('dialog [data-act=close]');
    check(await page.locator('dialog[open]').count() === 0 && b.count('POST', '/rest/v1/properties') === 2, 'Cancel closes the form and saves nothing');

    // ---- 3. edit a place and a space
    await page.click('#place-p1 [data-act=editplace]'); await page.waitForSelector('dialog[open] #place-address');
    const dv = (n) => page.locator(`dialog [name="${n}"]`).inputValue();
    check(await dv('address') === '1 Maple St' && await dv('city') === 'Los Angeles' && await dv('title') === 'Maple House' && await dv('postal_code') === '90001' && await page.locator('dialog .picks-set').count() === 0, 'Edit opens the place with its values and no space tick-list');
    await page.fill('dialog [name=title]', 'Maple bungalow'); await page.fill('dialog [name=city]', 'Tarzana'); await page.selectOption('dialog [name=timezone]', 'America/Denver');
    await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const pp = patches(b, 'properties')[0];
    check(pp.query.includes('id=eq.p1') && pp.body.title === 'Maple bungalow' && pp.body.city === 'Tarzana' && pp.body.address === '1 Maple St' && pp.body.timezone === 'America/Denver', `the edit is saved to that place only (${JSON.stringify(pp)})`);
    check(/Maple bungalow/.test(await page.locator('#place-p1 h2').innerText()) && (await page.locator('#place-p1 [data-place-address]').innerText()) === '1 Maple St, Tarzana, CA 90001', 'the card shows the edited place');
    await page.click('#space-s1 [data-act=editspace]'); await page.waitForSelector('dialog[open] [name=title]');
    await page.fill('dialog [name=title]', 'Back bedroom'); await page.fill('dialog [name=quantity]', '2'); await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const sp = patches(b, 'spaces')[0];
    check(sp.query.includes('id=eq.s1') && sp.body.title === 'Back bedroom' && sp.body.quantity === 2 && sp.body.category === 'private_room', `a space can be renamed (${JSON.stringify(sp)})`);
    check(/Back bedroom/.test(await page.locator('#space-s1 h3').innerText()), 'the space shows its new name');
    await context.close();
  }

  // ---------------------------------------------------------------- 4. handed over from the estimator, signed in
  {
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    await page.goto(PAGE + HANDOFF); await page.waitForSelector('dialog[open] [data-from-estimate]');
    check(await page.evaluate(() => location.hash) === '', 'the address is taken out of the address bar');
    const dv = (n) => page.locator(`dialog [name="${n}"]`).inputValue();
    check(await dv('address') === '1829 South Cochran Avenue' && await dv('city') === 'Los Angeles' && await dv('state') === 'CA' && await dv('postal_code') === '90019', 'the form arrives filled in from the estimate');
    check(JSON.stringify(await page.locator('dialog .pick:has(input:checked)').allInnerTexts().then((a) => a.map((t) => t.trim()))) === JSON.stringify(['Backyard', 'Private room', 'Garden bed space']), 'the ideas in the estimate are ticked');
    check(await page.locator('dialog .pick').count() === 10 && await page.locator('dialog .pick', { hasText: /^\s*Room\s*$/ }).count() === 0, 'the other kinds of space are offered too; a kind the estimate already brought is not offered twice');
    await shot(page, 'handoff-dialog');
    check(b.count('POST', '/rest/v1/properties') === 0 && b.count('POST', '/rest/v1/spaces') === 0, 'arriving saves nothing');
    await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const place = posts(b, 'properties')[0]; const sp = posts(b, 'spaces');
    check(place.address === '1829 South Cochran Avenue' && place.title === '1829 South Cochran Avenue' && place.postal_code === '90019', 'the place is added once the host presses the button');
    check(JSON.stringify(sp.map((s) => [s.category, s.title])) === JSON.stringify([['backyard', 'Backyard'], ['private_room', 'Private room'], ['other', 'Garden bed space']]) && sp.every((s) => s.parent_space_id === null), `its ideas become spaces (an idea with no matching kind is "Other"); with no whole home the room stands alone (${JSON.stringify(sp.map((s) => [s.category, s.title]))})`);
    check(await page.evaluate(() => sessionStorage.length) === 0, 'the handed-over address is dropped once used');
    await page.reload(); await page.waitForSelector('.tabs'); await page.waitForTimeout(300);
    check(await page.locator('dialog[open]').count() === 0 && b.count('POST', '/rest/v1/properties') === 1, 'a reload does not offer it again');
    await context.close();
  }
  { // Escape drops it
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    await page.goto(PAGE + HANDOFF); await page.waitForSelector('dialog[open] [data-from-estimate]');
    await page.keyboard.press('Escape'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    check(await page.evaluate(() => sessionStorage.length) === 0 && b.count('POST', '/rest/v1/properties') === 0, 'closing the form drops the handed-over address and saves nothing');
    await context.close();
  }

  // ---------------------------------------------------------------- 5. handed over while signed out: the sign-in screen says so, and the form follows sign-in
  {
    const b = new Backend(empty()); const { context, page } = await open(b, { signedIn: false, viewport: { width: 390, height: 844 } });
    await page.goto(PAGE + HANDOFF); await page.waitForSelector('#authForm');
    const note = await page.locator('[data-pending]').innerText();
    check(/^Sign in to add 1829 South Cochran Avenue, Los Angeles, CA 90019 to your places\. Nothing is saved until you press “Add place”\./.test(note), `the sign-in screen says what is waiting (${note})`);
    check(await hscroll(page) <= 0, 'phone: the sign-in screen with the note does not scroll sideways');
    await shot(page, 'signin-note-390');
    await page.fill('#authForm [name=email]', EMAIL); await page.fill('#authForm [name=password]', PASSWORD); await page.click('#authForm [type=submit]');
    await page.waitForSelector('button[data-tab="places"][aria-current="page"]');
    check(await page.locator('form[data-form=place] #place-address').inputValue() === '1829 South Cochran Avenue' && await page.locator('.pick input:checked').count() === 3, 'after sign-in an empty account lands on the filled-in first-place form');
    check(await page.locator('form[data-form=place] [data-act=close]').count() === 1 && b.count('POST', '/rest/v1/properties') === 0, 'it can still be cancelled, and nothing is saved yet');
    check(await hscroll(page) <= 0, 'phone: the filled-in form does not scroll sideways');
    await shot(page, 'first-place-390');
    await page.click('form[data-form=place] [data-act=close]');
    check(await page.locator('#place-address').inputValue() === '' && await page.evaluate(() => sessionStorage.length) === 0, 'Cancel empties the form and drops the address');
    await context.close();
  }
  { // "Not now" on the sign-in screen
    const b = new Backend(empty()); const { context, page } = await open(b, { signedIn: false });
    await page.goto(PAGE + HANDOFF); await page.waitForSelector('[data-pending]');
    await page.click('[data-act=droppending]');
    check(await page.locator('[data-pending]').count() === 0 && await page.evaluate(() => sessionStorage.length) === 0, '“Not now” removes the note and drops the address');
    await context.close();
  }
  { // what arrives in the link is text, never markup, and junk is ignored
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    const evil = `#add=1&address=${encodeURIComponent('<img src=x onerror=window.__x=1> 5 Elm St, Pasadena, CA 91101')}&spaces=${encodeURIComponent('pool:<b>Pool</b>|../../x:Bad|javascript:alert(1)|:nokey|backyard')}`;
    await page.goto(PAGE + evil); await page.waitForSelector('dialog[open] #place-address');
    check(await page.evaluate(() => window.__x) === undefined && await page.locator('dialog img, dialog b').count() === 0, 'markup in the link is shown as text');
    check(JSON.stringify(await page.locator('dialog .pick:has(input:checked)').allInnerTexts().then((a) => a.map((t) => t.trim()))) === JSON.stringify(['<b>Pool</b>', 'alert(1)', 'Backyard']), 'only well-formed ideas are kept');
    await context.close();
  }
  { // an empty or missing address in the link is ignored
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    await page.goto(PAGE + '#add=1&address=%20%20'); await page.waitForSelector('.tabs'); await page.waitForTimeout(300);
    check(await page.locator('dialog[open]').count() === 0 && await page.evaluate(() => sessionStorage.length) === 0, 'a link with no address does nothing');
    await context.close();
  }

  // ---------------------------------------------------------------- 6. header links, and small screens
  {
    const b = new Backend(onePlace()); const { context, page } = await open(b, { viewport: { width: 320, height: 640 } });
    await page.goto(PAGE); await page.waitForSelector('.tabs');
    check(await page.locator('header a.logo').getAttribute('href') === '../' && await page.locator('header a[data-nav=estimate]').getAttribute('href') === '../', 'signed in: the name and “Estimate a property” lead to the estimator');
    await goPlaces(page);
    check(await hscroll(page) <= 0, '320 px: Places with the new buttons does not scroll sideways');
    await page.click('[data-act=addplace]'); await page.waitForSelector('dialog[open]');
    const fits = await page.evaluate(() => { const d = document.querySelector('dialog').getBoundingClientRect(); const s = document.querySelector('dialog [type=submit]'); s.scrollIntoView(); const r = s.getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
    check(fits && await hscroll(page) <= 0, '320 px: the add-a-place dialog fits and its button can be reached');
    await context.close();
    const out = await open(new Backend(empty()), { signedIn: false });
    await out.page.goto(PAGE); await out.page.waitForSelector('#authForm');
    check(await out.page.locator('header a.logo').getAttribute('href') === '../' && (await out.page.locator('header a[data-nav=estimate]').innerText()) === 'Estimate a property' && await out.page.locator('[data-pending]').count() === 0, 'signed out: the header leads back to the estimator, and no note is shown without a hand-over');
    await out.context.close();
  }

  // ---------------------------------------------------------------- 7. the other way in: see what the address could earn first
  {
    const b = new Backend(empty()); const { context, page } = await open(b);
    await page.route((url) => url.pathname.endsWith('/estimate/'), (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>estimator stand-in</title>' })); // only where it leads is checked here
    await page.goto(PAGE); await page.waitForSelector('.tabs'); await goPlaces(page);
    await page.click('[data-act=estimatefirst]');
    check((await page.locator('[data-place-msg]').innerText()) === 'Enter the street address.', 'see-what-it-could-earn needs an address first');
    await page.fill('#place-address', '12 Elm St'); await page.fill('form[data-form=place] [name=city]', 'Pasadena'); await page.fill('form[data-form=place] [name=postal_code]', '91101');
    await page.click('[data-act=estimatefirst]'); await page.waitForURL(/\/estimate\/#address=/);
    check(decodeURIComponent(new URL(page.url()).hash) === '#address=12 Elm St, Pasadena, CA 91101' && b.count('POST', '/rest/v1/properties') === 0, `it opens the estimator for that address and saves nothing (${decodeURIComponent(new URL(page.url()).hash)})`);
    await context.close();
  }

  // ---------------------------------------------------------------- 8. the assistant on Today, and one listing prepared for each site
  {
    const day = 86400000; const at = (n, h = 20) => { const d = new Date(now + n * day); d.setUTCHours(h, 0, 0, 0); return d.toISOString(); };
    const data = onePlace();
    data.channel_listings = [{ id: 'l1', space_id: 's1', channel: 'airbnb', status: 'live', booking_mode: 'request', url: null, created_at: iso(now - 5e9) }];
    data.calendar_imports = [{ id: 'i1', space_id: 's1', channel: 'airbnb', url: 'https://www.airbnb.com/calendar/ical/1.ics?s=SECRET', last_synced_at: iso(now - 600000), last_status: 'ok', last_error: null, event_count: 1 }];
    data.calendar_feeds = [{ id: 'f1', space_id: 's1', for_channel: 'airbnb', token: 'a'.repeat(64), last_fetched_at: iso(now - 1e6) }];
    data.reservations = [{ id: 'r1', space_id: 's1', channel: 'airbnb', kind: 'booking', status: 'confirmed', starts_at: at(40), ends_at: at(42), all_day: true, guest_name: 'Sam', summary: null, payout_cents: null }];
    const b = new Backend(data); const { context, page } = await open(b);
    // ideas from this place's estimate, as the hand-over leaves them in this browser
    await context.addInitScript(() => { try { localStorage.setItem('everyspace.ideas', JSON.stringify({ p1: [{ key: 'private_room', label: 'Private room', lowCents: 434400, highCents: 1218000 }, { key: 'garage_storage', label: 'Garage storage', lowCents: 120000, highCents: 340000 }] })); } catch {} });
    await page.goto(PAGE); await page.waitForSelector('#assistant .item');
    const advice = await page.locator('#assistant .item').evaluateAll((els) => els.map((e) => [e.dataset.advice, e.querySelector('b').textContent, e.querySelector('.grow').textContent]));
    check(advice.some(([k, t, d]) => k === 'idea-not-added' && t === 'Add “Garage storage” at Maple House' && /about \$1,200 to \$3,400 a year/.test(d)), `the assistant points at an idea from the estimate that is not a space yet, with the estimate's own range (${JSON.stringify(advice)})`);
    check(!advice.some(([k, t]) => k === 'idea-not-added' && /Private room/.test(t)), 'an idea that is already a space is not suggested');
    check(advice.some(([k, t]) => k === 'mostly-open' && /^“Guest room” has 0 booked nights in the next 30\.$/.test(t)), 'it reads the calendar: how booked a connected space is');
    check(advice.every(([k]) => !['sync-error', 'no-calendar', 'feed-not-read', 'no-site', 'no-space'].includes(k)), 'what “Finish setting up” already lists is not repeated');
    check(await page.locator('#ask').count() === 0, 'the question box is not shown while it is switched off');
    await shot(page, 'assistant');
    // act on the idea: the space is added and its listing opens
    await page.locator('#assistant .item', { hasText: 'Garage storage' }).locator('button').click();
    await page.waitForSelector('dialog[open] form[data-form=listing]');
    const sp = posts(b, 'spaces')[0];
    check(sp.title === 'Garage storage' && sp.category === 'garage' && sp.property_id === 'p1', `the idea becomes a space (${JSON.stringify(sp)})`);
    const dialogText = () => page.locator('dialog').innerText();
    check(/Everyspace cannot post to these sites for you\./.test(await dialogText()) && !/automatic/i.test(await dialogText()), 'the dialog says plainly that Everyspace does not post for you');
    check(JSON.stringify(await page.locator('dialog .picks').first().locator('.pick').allInnerTexts().then((a) => a.map((t) => t.trim()))) === JSON.stringify(['Neighbor', 'Peerspace', 'Craigslist', 'Facebook Marketplace']), 'sites that suit a garage are offered first');
    check(/Still to add: a headline, a description, a price\./.test(await page.locator('[data-kit-missing]').innerText()), 'it says what the listing still needs');
    await page.fill('dialog [name=headline]', 'Dry, lockable garage storage'); await page.fill('dialog [name=description]', 'Half of a clean two-car garage. Ground level, easy to load.');
    await page.fill('dialog [name=price]', '150'); await page.fill('dialog [name=rules]', 'No fuel or paint\nAccess by appointment');
    await page.waitForFunction(() => !document.querySelector('[data-kit-missing]') && document.querySelectorAll('.draft').length === 3 && /Access by appointment/.test(document.querySelector('.draft[data-draft=neighbor] [data-kit-description]')?.textContent ?? ''));
    const nb = page.locator('.draft[data-draft=neighbor]');
    check((await nb.locator('[data-kit-title]').innerText()) === 'Dry, lockable garage storage' && /Half of a clean two-car garage[\s\S]*Where: Los Angeles, CA[\s\S]*Good to know:\s*- No fuel or paint\s*- Access by appointment/.test(await nb.locator('[data-kit-description]').innerText()), 'each site gets the title and a description built from what was typed, with the city and never the street');
    check(!/1 Maple St/.test(await dialogText()) && /\$150 per month/.test(await nb.innerText()), 'the street address is not in any version; the price is shown the way it was entered');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await nb.locator('button', { hasText: 'Copy title' }).click();
    check(/^(Copied\.|Selected\. Copy it from here\.)$/.test(await toastText(page)), 'Copy puts the text on the clipboard (or selects it and says so), and the note shows above the dialog');
    await page.evaluate(() => document.querySelector('.toast')?.remove());
    await nb.locator('[data-listing-url]').fill('not a link'); await nb.locator('[data-act=marklisted]').click();
    check(/does not look right/.test(await toastText(page)) && b.count('POST', '/rest/v1/channel_listings') === 0, 'a listing web address that is not one is refused');
    await page.evaluate(() => document.querySelector('.toast')?.remove());
    await nb.locator('[data-listing-url]').fill('https://www.neighbor.com/storage/123'); await nb.locator('[data-act=marklisted]').click();
    await page.waitForSelector('.draft[data-draft=neighbor] .chip.ok');
    const listing = posts(b, 'channel_listings')[0]; const feed = posts(b, 'calendar_feeds')[0];
    check(listing.channel === 'neighbor' && listing.status === 'live' && listing.booking_mode === 'request' && listing.url === 'https://www.neighbor.com/storage/123' && feed.for_channel === 'neighbor', `“I posted it” records the site on the space with its web address and makes its Everyspace link (${JSON.stringify(listing)})`);
    await shot(page, 'listing-kit');
    check(await hscroll(page) <= 0, 'the listing dialog does not scroll sideways');
    await page.click('dialog [data-act=close]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const newSpace = b.db.spaces.find((x) => x.title === 'Garage storage');
    check(/Neighbor/.test(await page.locator(`#space-${newSpace.id}`).innerText()), 'back on Places the space shows the site, ready for its calendar');
    // the draft is kept in this browser, and reopening shows it
    await page.locator(`#space-${newSpace.id} [data-act=listspace]`).click(); await page.waitForSelector('dialog[open] form[data-form=listing]');
    check(await page.locator('dialog [name=headline]').inputValue() === 'Dry, lockable garage storage' && await page.locator('dialog .pick', { hasText: 'Neighbor' }).count() === 0, 'reopening shows the draft; a site the space is already on is not offered again');
    await page.click('dialog [data-act=close]');
    // adding a site says what connecting means for that site
    await page.locator(`#space-${newSpace.id} [data-act=addsite]`).click(); await page.waitForSelector('dialog[open] #siteCap');
    const cap1 = await page.locator('#siteCap').innerText();
    await page.selectOption('dialog select[name=channel]', 'craigslist');
    const cap2 = await page.locator('#siteCap').innerText();
    check(/Airbnb/.test(cap1) && /Craigslist/.test(cap2) && cap1 !== cap2, `the add-a-site dialog says what that site's calendar can do (“${cap1}” / “${cap2}”)`);
    await context.close();
    // phone
    const ph = await open(new Backend(data), { viewport: { width: 390, height: 844 } });
    await ph.page.goto(PAGE); await ph.page.waitForSelector('#assistant'); check(await hscroll(ph.page) <= 0, 'phone: Today with the assistant does not scroll sideways');
    await goPlaces(ph.page); await ph.page.click('#space-s1 [data-act=listspace]'); await ph.page.waitForSelector('dialog[open] form[data-form=listing]');
    check(await ph.page.evaluate(() => { const d = document.querySelector('dialog').getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth; }) && await hscroll(ph.page) <= 0, 'phone: the listing dialog fits the screen');
    await ph.context.close();
  }

  // ---------------------------------------------------------------- 9. ideas travel with the hand-over and stay with the place
  {
    const b = new Backend(onePlace()); const { context, page } = await open(b);
    const withIdeas = `${HANDOFF}&ideas=${encodeURIComponent('backyard:Backyard:249700:700100|private_room:Private room:434400:1218000|garden_plot:Garden bed space:11500:32200|garage_storage:Garage storage:120000:340000|bad key:x:1:2|pool:Pool:abc:5')}`;
    await page.goto(PAGE + withIdeas); await page.waitForSelector('dialog[open] [data-from-estimate]');
    await page.click('dialog [type=submit]'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('everyspace.ideas')));
    const placeId = b.db.properties[1].id;
    check(JSON.stringify(Object.keys(kept)) === JSON.stringify([placeId]) && JSON.stringify(kept[placeId].map((x) => [x.key, x.lowCents, x.highCents])) === JSON.stringify([['backyard', 249700, 700100], ['private_room', 434400, 1218000], ['garden_plot', 11500, 32200], ['garage_storage', 120000, 340000], ['pool', null, 5]]), `the estimate's ideas are kept for that place in this browser; junk is dropped (${JSON.stringify(kept)})`);
    await page.click('button[data-tab="today"]'); await page.waitForSelector('#assistant .item');
    const titles = await page.locator('#assistant .item b').allInnerTexts();
    check(JSON.stringify(titles.filter((t) => t.startsWith('Add “')).sort()) === JSON.stringify(['Add “Garage storage” at 1829 South Cochran Avenue', 'Add “Pool” at 1829 South Cochran Avenue']), `only the ideas that were not added are suggested (${JSON.stringify(titles)})`);
    // removing the place forgets its ideas
    await goPlaces(page); page.once('dialog', (d) => d.accept()); await page.click(`#place-${placeId} [data-act=delplace]`); await page.waitForFunction((id) => !document.getElementById(`place-${id}`), placeId);
    check(JSON.stringify(await page.evaluate(() => JSON.parse(localStorage.getItem('everyspace.ideas')))) === '{}', 'removing a place forgets its ideas');
    await context.close();
  }

  // ---------------------------------------------------------------- 10. questions in the host's own words: only when switched on
  {
    const b = new Backend(onePlace());
    const asked = [];
    b.fn.assistant = async (body) => { asked.push(body); return asked.length === 1 ? { body: { answer: 'Your guest room has no bookings in the next 30 nights.', model: 'm', usage: { input_tokens: 1, output_tokens: 1 } } } : { status: 503, body: { error: 'assistant_not_configured' } }; };
    const { context, page } = await open(b);
    await context.addInitScript(() => { window.EVERYSPACE_FLAGS = { assistantChat: true }; });
    await page.goto(PAGE); await page.waitForSelector('#ask form');
    check(/It has no market prices and cannot change anything on other sites\./.test(await page.locator('#ask').innerText()), 'switched on: the box says what the assistant reads and what it cannot do');
    await page.fill('#ask input', 'When is my guest room free?'); await page.click('#ask button[type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('#ask .ask-turns p').length === 2);
    check(JSON.stringify(await page.locator('#ask .ask-turns p').allInnerTexts()) === JSON.stringify(['When is my guest room free?', 'Your guest room has no bookings in the next 30 nights.']), 'a question is sent and its answer shown');
    check(JSON.stringify(asked[0]) === JSON.stringify({ question: 'When is my guest room free?', history: [] }), `only the question and the earlier turns are sent (${JSON.stringify(asked[0])})`);
    await page.fill('#ask input', 'And the pool?'); await page.click('#ask button[type=submit]');
    await page.waitForFunction(() => !document.getElementById('ask'));
    check(asked[1].history.length === 2 && /aren.t switched on yet/.test(await toastText(page)), 'if the server side is not set up, the box goes away and says so once');
    expected(/status of 503/);
    await context.close();
    const off = new Backend(onePlace()); const o = await open(off);
    await o.page.goto(PAGE); await o.page.waitForSelector('#assistant');
    check(await o.page.locator('#ask').count() === 0 && off.log.every((l) => !l.path.includes('/functions/v1/assistant')), 'switched off (as on the live site today): no box and no request');
    await o.context.close();
  }

  check(errors.length === 0, `zero console errors and unhandled rejections${errors.length ? ': ' + errors.join(' | ') : ''}`);
  const unmocked = [...seen.other, ...Backend.all.flatMap((x) => x.unmocked)];
  check(unmocked.length === 0, `zero unmocked requests${unmocked.length ? ': ' + [...new Set(unmocked)].join(' | ') : ''}`);
  check(seen.supabase > 0 && seen.county.length > 0, `backend and address requests were intercepted (${seen.supabase}, ${seen.county.length})`);
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await browser.close(); server.close(); }
if (failures.length) { console.error(`\n${failures.length} failure(s)`); process.exit(1); }
console.log('\nall host places e2e checks passed');
