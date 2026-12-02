import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminHandler, adminEmails, isAdminUser, cleanData, realSource, demoSource, accountsCsv, parseFilters, buildAccounts, filterAccounts, listAccounts, summary } from '../_lib/admin.js';
import { fakeReq, fakeRes, fakeFetch } from './helpers.mjs';

const NOW = () => new Date('2026-12-01T12:00:00Z');
const SERVICE = 'service-role-SECRET-key-123456';
const ANON = 'anon-key-public-123456';
const U = (n) => `a${String(n).padStart(7, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ADMIN_ID = U(900);
const TOKEN = 'good-token-1234567890';
const REAL_ENV = { ADMIN_EMAILS: 'admin@example.com', SUPABASE_URL: 'https://stg.supabase.co', SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE };

const hostile = {
  users: [
    { id: U(1), email: 'ana@example.com', created_at: '2026-11-28T10:00:00Z', last_sign_in_at: '2026-11-30T10:00:00Z', email_confirmed_at: 'x', phone: '+15551234567', encrypted_password: '$2a$hash', raw_app_meta_data: { x: 1 },
      app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: { signup_source: 'estimate', avatar_url: 'https://x' }, identities: [{ identity_data: { provider_token: 'PROVTOKEN' } }], refresh_token: 'REFRESH', access_token: 'ACCESS', recovery_token: 'RECOV' },
    { id: U(2), email: '=cmd|calc@example.com', created_at: '2026-09-10T10:00:00Z', last_sign_in_at: null, app_metadata: { provider: 'email' }, user_metadata: {} },
    { id: U(3), email: 'Zed@Example.com', created_at: '2026-11-01T10:00:00Z', last_sign_in_at: '2026-11-02T10:00:00Z', app_metadata: { provider: 'email' }, user_metadata: {} },
  ],
  properties: [{ id: U(10), host_id: U(1), title: 'House', address: '1 A St', city: 'LA', created_at: '2026-11-28T11:00:00Z', owner_phone: '555', secret: 'S' }],
  spaces: [{ id: U(20), property_id: U(10), category: 'adu', title: 'ADU', created_at: '2026-11-28T12:00:00Z' }],
  listings: [{ id: U(30), space_id: U(20), channel: 'airbnb', status: 'live', created_at: '2026-11-28T12:00:00Z', url: 'https://airbnb/rooms/1' }],
  calendars: [{ id: U(40), space_id: U(20), channel: 'airbnb', url: 'https://airbnb.com/ical/SECRETTOKEN.ics', last_status: 'error', last_error: 'GET https://airbnb.com/ical/SECRETTOKEN.ics failed', last_synced_at: '2026-11-30T00:00:00Z', event_count: 3, created_at: '2026-11-28T12:00:00Z' }],
  events: [
    { id: U(50), user_id: U(1), kind: 'ai_call', feature: 'recommend', property_id: U(10), created_at: '2026-11-29T00:00:00Z', meta: { token: 'T' } },
    { id: U(51), user_id: U(1), kind: 'gap_detected', feature: null, property_id: U(10), created_at: '2026-11-29T01:00:00Z' },
    { id: U(52), user_id: U(1), kind: 'receipt_uploaded', feature: null, property_id: U(10), created_at: '2026-11-29T02:00:00Z' },
    { id: U(53), user_id: U(1), kind: 'listing_draft', feature: null, property_id: null, created_at: '2026-11-29T03:00:00Z' },
    { id: U(54), user_id: U(1), kind: 'bogus', feature: null, property_id: null, created_at: '2026-11-29T03:00:00Z' },
  ],
};
const countsOf = (events) => { const m = new Map(); for (const e of events) { const k = `${e.user_id}|${e.kind}|${e.feature}`; m.set(k, { user_id: e.user_id, kind: e.kind, feature: e.feature, n: (m.get(k)?.n ?? 0) + 1 }); } return [...m.values()]; };
const hostileData = { ...hostile, counts: countsOf(hostile.events) };
const user = (email, confirmed = true) => ({ id: ADMIN_ID, email, email_confirmed_at: confirmed ? '2026-01-01T00:00:00Z' : null, phone: '+1555', app_metadata: {} });

/** A fake Supabase: auth, auth admin, REST, audit. `o.auditFail` makes the audit insert fail. */
function backend(o = {}) {
  const audits = [];
  const f = fakeFetch(async (url, init) => {
    const u = new URL(url); const auth = init?.headers?.Authorization;
    if (u.pathname === '/auth/v1/user') {
      if (auth === `Bearer ${TOKEN}`) return { status: 200, body: o.user ?? user('admin@example.com') };
      return { status: 401, body: {} };
    }
    assert.equal(auth, `Bearer ${SERVICE}`, `data call ${u.pathname} must use the service key`);
    if (u.pathname === '/auth/v1/admin/users') return { status: 200, body: { users: u.searchParams.get('page') === '1' ? (o.data ?? hostile).users : [], aud: 'authenticated' } };
    if (u.pathname === '/rest/v1/admin_audit') { if (o.auditFail) return { status: 500, body: { message: `boom ${SERVICE}` } }; audits.push(JSON.parse(init.body)); return { status: 201, body: {} }; }
    if (u.pathname === '/rest/v1/rpc/admin_activity_counts') { // what the database function returns: counts per user, kind and feature
      const m = new Map(); for (const e of (o.data ?? hostile).events) { const k = `${e.user_id}|${e.kind}|${e.feature}`; m.set(k, { user_id: e.user_id, kind: e.kind, feature: e.feature, n: (m.get(k)?.n ?? 0) + 1 }); }
      return { status: 200, body: o.counts ?? [...m.values()] };
    }
    if (u.pathname === '/rest/v1/activity_events') { // only the account's recent rows, newest first, limited
      const uid = /^eq\.(.+)$/.exec(u.searchParams.get('user_id') ?? '')?.[1];
      assert.equal(u.searchParams.get('order'), 'created_at.desc'); assert.equal(u.searchParams.get('limit'), '50');
      return { status: 200, body: (o.data ?? hostile).events.filter((e) => e.user_id === uid).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50) };
    }
    const t = u.pathname.replace('/rest/v1/', ''); const key = { channel_listings: 'listings', calendar_imports: 'calendars' }[t] ?? t;
    return { status: 200, body: u.searchParams.get('offset') === '0' ? (o.data ?? hostile)[key] ?? [] : [] };
  });
  f.audits = audits; return f;
}
const call = async (handler, { query = 'view=summary', token, host = 'everyspace-redesign.vercel.app', headers = {}, method = 'GET' } = {}) => {
  const res = fakeRes(); const req = fakeReq({ method, headers: { host, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }); req.url = `/api/admin?${query}`;
  await handler(req, res); return res;
};
const realHandler = (f, env = {}) => createAdminHandler({ env: { ...REAL_ENV, ...env }, fetch: f, now: NOW });
const snap = (r) => JSON.stringify([r.statusCode, r.headers, r.body]);

test('access: no token, bad token, non-admin and unconfirmed email all get the same 404', async () => {
  const f = backend(); const h = realHandler(f);
  const unknown = await call(h, { method: 'POST' });
  const cases = [await call(h), await call(h, { token: 'bad-token-1234567890' }), await call(realHandler(backend({ user: user('someone@example.com') })), { token: TOKEN }),
    await call(realHandler(backend({ user: user('admin@example.com', false) })), { token: TOKEN }), await call(h, { token: 'short' })];
  for (const r of cases) { assert.equal(r.statusCode, 404); assert.equal(snap(r), snap(unknown)); }
  assert.equal(f.audits.length, 0);
  assert.doesNotMatch(cases[0].body, /admin/i);
});

test('access: the admin is allowed and the audit row names who and what', async () => {
  const f = backend(); const res = await call(realHandler(f), { token: TOKEN, query: 'view=summary' });
  assert.equal(res.statusCode, 200); assert.equal(res.json.ok, true); assert.equal(res.json.demo, undefined);
  assert.deepEqual(f.audits, [{ admin_user_id: ADMIN_ID, admin_email: 'admin@example.com', action: 'view:summary', target_user_id: null }]);
});

test('ADMIN_EMAILS parsing: case and spaces, default, unconfirmed', () => {
  assert.deepEqual(adminEmails({}), []);
  assert.equal(isAdminUser({ email: 'admin@example.com', email_confirmed_at: 't' }, {}), false);
  assert.deepEqual(adminEmails({ ADMIN_EMAILS: ' A@x.com , ,b@Y.com ' }), ['a@x.com', 'b@y.com']);
  assert.equal(isAdminUser({ email: 'B@y.COM', email_confirmed_at: 't' }, { ADMIN_EMAILS: 'a@x.com, b@y.com' }), true);
  assert.equal(isAdminUser({ email: 'b@y.com' }, { ADMIN_EMAILS: 'b@y.com' }), false);
  assert.equal(isAdminUser(null, {}), false);
});

test('allow-list: no secret-looking field leaks even when upstream returns it', async () => {
  const f = backend(); const h = realHandler(f);
  const ids = [U(1)];
  const bodies = [];
  for (const q of ['view=summary', 'view=accounts', `view=account&id=${ids[0]}`, 'view=export']) bodies.push((await call(h, { token: TOKEN, query: q })).body);
  const all = bodies.join('\n');
  for (const bad of ['PROVTOKEN', 'REFRESH', 'ACCESS', 'RECOV', '$2a$hash', '+15551234567', 'SECRETTOKEN', 'owner_phone', 'avatar_url', 'encrypted_password', 'last_error', 'airbnb/rooms', 'identities', 'password', '"phone"']) assert.ok(!all.includes(bad), `leaked ${bad}`);
  const d = JSON.parse(bodies[2]).data;
  assert.equal(d.calendars.length, 1); assert.deepEqual(Object.keys(d.calendars[0]).sort(), ['channel', 'created_at', 'event_count', 'id', 'last_synced_at', 'space_id', 'status']);
  assert.equal(d.counts.gaps, 1); assert.equal(d.counts.drafts, 1); assert.equal(d.counts.receipts, 1); assert.equal(d.counts.ai_calls, 1);
  assert.deepEqual(d.ai_by_feature, { recommend: 1 });
  assert.equal(d.recent_events.length, 4); // the unknown kind is dropped
});

test('real source asks only for named columns and pages the auth admin endpoint', async () => {
  const f = backend(); await realHandler(f)(Object.assign(fakeReq({ method: 'GET', headers: { host: 'x.vercel.app', authorization: `Bearer ${TOKEN}` } }), { url: "/api/admin?view=summary" }), fakeRes());
  const users = f.calls.find((c) => c.url.includes('/auth/v1/admin/users'));
  assert.match(users.url, /page=1&per_page=1000/);
  const cal = f.calls.find((c) => c.url.includes('/calendar_imports'));
  assert.ok(!decodeURIComponent(cal.url).includes('url') || !/select=[^&]*\burl\b/.test(decodeURIComponent(cal.url)));
  assert.ok(!/select=[^&]*(url|last_error)/.test(decodeURIComponent(cal.url)));
});

test('audit: one row per view, with the target; a failing audit fails the request and shows no data', async () => {
  const f = backend(); const h = realHandler(f);
  await call(h, { token: TOKEN, query: 'view=accounts' }); await call(h, { token: TOKEN, query: 'view=export' }); await call(h, { token: TOKEN, query: `view=account&id=${U(1)}` });
  assert.deepEqual(f.audits.map((a) => [a.action, a.target_user_id]), [['view:accounts', null], ['view:export', null], ['view:account', U(1)]]);
  const bad = backend({ auditFail: true }); const res = await call(realHandler(bad), { token: TOKEN });
  assert.equal(res.statusCode, 503); assert.equal(res.json.error.code, 'audit_unavailable');
  assert.ok(!res.body.includes('ana@example.com')); assert.ok(!res.body.includes(SERVICE));
  assert.equal(bad.calls.some((c) => c.url.includes('/rest/v1/properties')), false, 'no data is read when the audit fails');
});

test('the service role key never appears in a response, a header or a thrown message', async () => {
  const failing = fakeFetch(async (url) => { if (url.includes('/auth/v1/user')) return { status: 200, body: user('admin@example.com') }; throw new Error(`connect failed with key ${SERVICE}`); });
  const res = await call(realHandler(failing), { token: TOKEN });
  assert.equal(res.statusCode, 503); assert.ok(!JSON.stringify([res.body, res.headers]).includes(SERVICE));
  await assert.rejects(realSource(REAL_ENV, failing).load(), (e) => !String(e.message + e.stack).includes(SERVICE) && e.code === 'upstream_unreachable');
  const wrong = fakeFetch(async () => ({ status: 200, body: { nope: SERVICE } }));
  await assert.rejects(realSource(REAL_ENV, wrong).load(), (e) => !String(e.message).includes(SERVICE));
  const ok = await call(realHandler(backend()), { token: TOKEN, query: 'view=accounts' });
  assert.ok(!JSON.stringify([ok.body, ok.headers]).includes(SERVICE));
});

test('accounts: search, filters, sort and pagination', () => {
  const accounts = buildAccounts(cleanData(hostileData));
  const f = (s) => parseFilters(new URLSearchParams(s)).f;
  assert.deepEqual(filterAccounts(accounts, f('q=ZED')).map((a) => a.email), ['Zed@Example.com']);
  assert.deepEqual(filterAccounts(accounts, f('since=2026-11-01&until=2026-11-28&sort=email&dir=asc')).map((a) => a.email), ['ana@example.com', 'Zed@Example.com']);
  assert.equal(filterAccounts(accounts, f('since=2026-11-29')).length, 0);
  assert.deepEqual(filterAccounts(accounts, f('has_properties=yes')).map((a) => a.email), ['ana@example.com']);
  assert.equal(filterAccounts(accounts, f('has_properties=no')).length, 2);
  assert.deepEqual(filterAccounts(accounts, f('source=google')).map((a) => a.email), ['ana@example.com']);
  assert.deepEqual(filterAccounts(accounts, f('sort=last_sign_in_at&dir=desc')).map((a) => a.id), [U(1), U(3), U(2)]); // never signed in is last
  assert.deepEqual(filterAccounts(accounts, f('sort=last_sign_in_at&dir=asc')).map((a) => a.id), [U(3), U(1), U(2)]);
  assert.equal(filterAccounts(accounts, f('sort=properties&dir=desc'))[0].id, U(1));
  const page = listAccounts(accounts, f('page_size=2&page=2&sort=email&dir=asc'));
  assert.equal(page.total, 3); assert.equal(page.pages, 2); assert.equal(page.accounts.length, 1);
  assert.equal(listAccounts(accounts, f('page=99')).page, 1);
  assert.equal(parseFilters(new URLSearchParams('since=nope')).ok, false);
  assert.equal(parseFilters(new URLSearchParams('sort=password')).ok, false);
  assert.equal(parseFilters(new URLSearchParams('page_size=9999')).f.pageSize, 100);
});

test('summary counts and 90 sign-up days', () => {
  const s = summary(cleanData(hostileData), NOW());
  assert.equal(s.total_accounts, 3); assert.equal(s.new_this_week, 1); assert.equal(s.active_this_week, 1); assert.equal(s.properties, 1); assert.equal(s.spaces, 1);
  assert.equal(s.signups_per_day.length, 90); assert.equal(s.signups_per_day.at(-1).date, '2026-12-01');
  assert.equal(s.signups_per_day.reduce((n, d) => n + d.count, 0), 3);
});

test('CSV: RFC 4180 with formula neutralisation, honouring filters', async () => {
  const csv = accountsCsv(buildAccounts(cleanData(hostileData)));
  assert.ok(csv.endsWith('\r\n')); assert.match(csv.split('\r\n')[0], /^"Email","Signed up"/);
  assert.ok(csv.includes(`"'=cmd|calc@example.com"`));
  assert.ok(!csv.includes(',=cmd') && !csv.includes('"=cmd'));
  const res = await call(realHandler(backend()), { token: TOKEN, query: 'view=export&q=zed' });
  assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8'); assert.equal(res.body.trim().split('\r\n').length, 2);
});

test('input checks: unknown view, bad id, bad filter are plain 400s after access is proven', async () => {
  const h = realHandler(backend());
  assert.equal((await call(h, { token: TOKEN, query: 'view=nope' })).json.error.code, 'bad_view');
  assert.equal((await call(h, { token: TOKEN, query: 'view=account&id=1%27or1' })).json.error.code, 'bad_input');
  assert.equal((await call(h, { token: TOKEN, query: 'view=accounts&since=x' })).statusCode, 400);
  assert.equal((await call(h, { token: TOKEN, query: `view=account&id=${U(77)}` })).json.error.code, 'no_such_account');
});

test('mock mode: demo data on localhost only (or ADMIN_DEMO with a verified admin); demo: true everywhere', async () => {
  const h = createAdminHandler({ env: {}, now: NOW, fetch: fakeFetch(() => { throw new Error('no network'); }) });
  for (const host of ['localhost:3000', '127.0.0.1:8080', '[::1]:3000']) {
    const r = await call(h, { host, query: 'view=accounts&page_size=100' });
    assert.equal(r.statusCode, 200); assert.equal(r.json.demo, true); assert.ok(r.json.data.total >= 20 && r.json.data.total <= 30);
    assert.ok(r.json.data.accounts.every((a) => a.email.endsWith('@example.com')));
  }
  for (const v of ['summary', 'accounts', 'export']) { const r = await call(h, { host: 'localhost', query: `view=${v}` }); assert.ok(v === 'export' ? r.headers['x-demo-data'] === 'true' : r.json.demo === true); }
  const s = (await call(h, { host: 'localhost', query: 'view=summary' })).json.data;
  assert.equal(s.signups_per_day.length, 90); assert.ok(s.signups_per_day.some((d) => d.count > 0));
  const unknown = await call(h, { host: 'x.vercel.app', method: 'POST' });
  for (const r of [await call(h, { host: 'everyspace-redesign.vercel.app' }), await call(h, { host: 'localhost.evil.com' }), await call(h, { host: 'localhost', headers: { origin: 'https://evil.example' } }),
    await call(createAdminHandler({ env: { VERCEL_ENV: 'production' }, now: NOW }), { host: 'localhost' }),
    await call(createAdminHandler({ env: { VERCEL: '1', VERCEL_ENV: 'preview' }, now: NOW }), { host: 'localhost' })]) assert.equal(snap(r), snap(unknown));
  // ADMIN_DEMO on a shared host: needs a verified admin
  const shared = createAdminHandler({ env: { ADMIN_EMAILS: 'admin@example.com', ADMIN_DEMO: 'on', SUPABASE_URL: REAL_ENV.SUPABASE_URL, SUPABASE_ANON_KEY: ANON }, fetch: backend(), now: NOW });
  assert.equal(snap(await call(shared)), snap(unknown));
  const ok = await call(shared, { token: TOKEN }); assert.equal(ok.statusCode, 200); assert.equal(ok.json.demo, true);
  assert.equal(snap(await call(createAdminHandler({ env: { ADMIN_DEMO: 'on' }, now: NOW }))), snap(unknown));
});

test('mock mode records audit rows in memory', async () => {
  const src = demoSource(NOW()); const h = createAdminHandler({ env: {}, now: NOW, source: src });
  await call(h, { host: 'localhost', query: 'view=summary' }); await call(h, { host: 'localhost', query: `view=account&id=${(await src.load()).users[0].id}` });
  assert.deepEqual(src.audits.map((a) => a.action), ['view:summary', 'view:account']); assert.equal(src.audits[0].admin_email, 'demo@localhost');
  const a = (await call(h, { host: 'localhost', query: 'view=accounts&page_size=1' })).json.data.accounts[0]; assert.ok(a.id);
  const again = demoSource(NOW()); assert.deepEqual(await again.load(), await src.load()); // deterministic
});

test('no ADMIN_EMAILS: nobody is an admin, even a signed-in confirmed user', async () => {
  const { ADMIN_EMAILS, ...noAdmin } = REAL_ENV;
  const f = backend(); const unknown = await call(realHandler(f), { method: 'POST' });
  const r = await call(createAdminHandler({ env: noAdmin, fetch: f, now: NOW }), { token: TOKEN, query: 'view=summary' });
  assert.equal(r.statusCode, 404); assert.equal(snap(r), snap(unknown)); assert.equal(f.audits.length, 0);
});

test('counts come from the database aggregate, not from paging raw rows: a user with thousands of events cannot hide anyone else\'s', async () => {
  const big = { ...hostile, counts: [{ user_id: U(2), kind: 'ai_call', feature: 'recommend', n: 123456 }, ...countsOf(hostile.events)] };
  const f = backend({ counts: big.counts });
  const res = await call(realHandler(f), { token: TOKEN, query: 'view=accounts&sort=ai_calls&dir=desc' });
  assert.equal(res.json.data.accounts[0].ai_calls, 123456); assert.equal(res.json.data.accounts.find((a) => a.id === U(1)).gaps, 1);
  assert.ok(f.calls.some((c) => c.url.endsWith('/rest/v1/rpc/admin_activity_counts') && c.init.method === 'POST'));
  assert.equal(f.calls.some((c) => c.url.includes('/rest/v1/activity_events')), false, 'the list views never page raw events');
});

test('account detail: recent activity is the newest 50 of that account only; AI use by feature comes from the aggregate', async () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ id: U(1000 + i), user_id: U(1), kind: 'gap_detected', feature: null, property_id: null, created_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() }));
  const data = { ...hostile, events: [...hostile.events.filter((e) => e.kind !== 'bogus'), ...many] };
  const res = await call(realHandler(backend({ data })), { token: TOKEN, query: `view=account&id=${U(1)}` });
  const d = res.json.data;
  assert.equal(d.recent_events.length, 50);
  assert.ok(d.recent_events.every((e, i, a) => i === 0 || Date.parse(a[i - 1].created_at) >= Date.parse(e.created_at)), 'newest first');
  assert.equal(d.counts.gaps, 81); assert.deepEqual(d.ai_by_feature, { recommend: 1 });
});

test('a bad counts answer is a plain data_unavailable', async () => {
  const f = fakeFetch(async (url, init) => { if (url.includes('/auth/v1/user')) return { status: 200, body: user('admin@example.com') }; if (url.includes('/rpc/')) return { status: 200, body: { nope: 1 } }; if (url.includes('/admin_audit')) return { status: 201, body: {} }; return { status: 200, body: [] }; });
  const res = await call(realHandler(f), { token: TOKEN });
  assert.equal(res.statusCode, 502); assert.equal(res.json.error.code, 'data_unavailable');
});
