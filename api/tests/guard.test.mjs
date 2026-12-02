import test from 'node:test';
import assert from 'node:assert/strict';
import { originAllowed, readJson, rateLimit, resetRateLimit, authenticate, errorBody, fileError, MAX_BODY_BYTES } from '../_lib/guard.js';
import { fakeReq, fakeFetch, B64 } from './helpers.mjs';

test('CORS: default origins are the Vercel site and localhost; others are refused', () => {
  assert.equal(originAllowed('https://everyspace-redesign.vercel.app', {}), true);
  assert.equal(originAllowed('http://localhost:3000', {}), true);
  assert.equal(originAllowed('http://127.0.0.1:8080', {}), true);
  assert.equal(originAllowed('https://evil.example', {}), false);
  assert.equal(originAllowed('http://localhost.evil.example', {}), false);
  assert.equal(originAllowed(undefined, {}), true);
});

test('CORS: ALLOWED_ORIGINS replaces the defaults', () => {
  const env = { ALLOWED_ORIGINS: 'https://a.example, https://b.example/' };
  assert.equal(originAllowed('https://a.example', env), true);
  assert.equal(originAllowed('https://b.example', env), true);
  assert.equal(originAllowed('https://everyspace-redesign.vercel.app', env), false);
  assert.equal(originAllowed('http://localhost:3000', env), false);
});

test('body: objects, strings and bad json', async () => {
  assert.deepEqual((await readJson(fakeReq({ body: { a: 1 } }))).value, { a: 1 });
  assert.deepEqual((await readJson(fakeReq({ body: '{"a":2}' }))).value, { a: 2 });
  assert.equal((await readJson(fakeReq({ body: '{nope' }))).code, 'bad_json');
  assert.equal((await readJson(fakeReq({ body: [1] }))).code, 'bad_json');
  const bad = { method: 'POST', headers: {}, get body() { throw new Error('x'); } };
  assert.equal((await readJson(bad)).code, 'bad_json');
});

test('body: over 6 MB is refused, by header and by content', async () => {
  assert.equal(MAX_BODY_BYTES, 6 * 1024 * 1024);
  const byHeader = await readJson(fakeReq({ headers: { 'content-length': String(MAX_BODY_BYTES + 1) }, body: {} }));
  assert.deepEqual([byHeader.ok, byHeader.status], [false, 413]);
  const big = await readJson(fakeReq({ body: { x: 'a'.repeat(MAX_BODY_BYTES + 10) } }));
  assert.equal(big.status, 413);
});

test('body: a stream is read with the same limit', async () => {
  const mk = (chunks) => ({ method: 'POST', headers: {}, async *[Symbol.asyncIterator]() { for (const c of chunks) yield Buffer.from(c); } });
  const ok = await readJson({ ...mk(['{"a":', '1}']), on() {}, [Symbol.asyncIterator]: mk(['{"a":', '1}'])[Symbol.asyncIterator] });
  assert.deepEqual(ok.value, { a: 1 });
  const tooBig = await readJson({ on() {}, headers: {}, [Symbol.asyncIterator]: mk(['x'.repeat(100)])[Symbol.asyncIterator] }, 50);
  assert.equal(tooBig.status, 413);
});

test('rate limit: per key, per window', () => {
  resetRateLimit();
  const t = 1000;
  assert.equal(rateLimit('k', { max: 2, now: t }), true);
  assert.equal(rateLimit('k', { max: 2, now: t + 1 }), true);
  assert.equal(rateLimit('k', { max: 2, now: t + 2 }), false);
  assert.equal(rateLimit('other', { max: 2, now: t + 2 }), true);
  assert.equal(rateLimit('k', { max: 2, now: t + 60_001 }), true);
});

test('auth: not configured means mock only, with no network call', async () => {
  const f = fakeFetch(() => { throw new Error('no network'); });
  for (const env of [{}, { SUPABASE_URL: 'https://x.supabase.co' }, { SUPABASE_ANON_KEY: 'k' }]) {
    const a = await authenticate(fakeReq(), env, f);
    assert.deepEqual([a.ok, a.mockOnly], [true, true]);
  }
  assert.equal(f.calls.length, 0);
});

test('auth: configured requires a valid bearer token, verified at /auth/v1/user', async () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_ANON_KEY: 'anon-key' };
  const f = fakeFetch((url, init) => (init.headers.Authorization === 'Bearer good.jwt.token' ? { status: 200, body: { id: 'u1' } } : { status: 401, body: {} }));
  assert.equal((await authenticate(fakeReq(), env, f)).status, 401);
  assert.equal((await authenticate(fakeReq({ headers: { authorization: 'Basic abc' } }), env, f)).status, 401);
  assert.equal((await authenticate(fakeReq({ headers: { authorization: 'Bearer bad.jwt.token' } }), env, f)).status, 401);
  const ok = await authenticate(fakeReq({ headers: { authorization: 'Bearer good.jwt.token' } }), env, f);
  assert.deepEqual([ok.ok, ok.mockOnly, ok.userId], [true, false, 'u1']);
  assert.equal(f.calls.at(-1).url, 'https://x.supabase.co/auth/v1/user');
  assert.equal(f.calls.at(-1).init.headers.apikey, 'anon-key');
});

test('auth: a failing auth service is a 503, never a pass', async () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' };
  const down = fakeFetch(() => { throw new Error('boom'); });
  assert.equal((await authenticate(fakeReq({ headers: { authorization: 'Bearer good.jwt.token' } }), env, down)).status, 503);
  const five = fakeFetch(() => ({ status: 500, body: {} }));
  assert.equal((await authenticate(fakeReq({ headers: { authorization: 'Bearer good.jwt.token' } }), env, five)).status, 503);
  const noId = fakeFetch(() => ({ status: 200, body: {} }));
  assert.equal((await authenticate(fakeReq({ headers: { authorization: 'Bearer good.jwt.token' } }), env, noId)).status, 401);
});

test('error bodies are fixed text and never carry keys or tokens', () => {
  for (const code of ['method_not_allowed', 'origin_not_allowed', 'too_many_requests', 'sign_in_required', 'too_large', 'bad_json', 'upstream_error', 'bad_model_output', 'declined']) {
    const s = JSON.stringify(errorBody(code));
    assert.doesNotMatch(s, /sk-ant|Bearer|apikey|x-api-key/i);
    assert.equal(errorBody(code).ok, false);
  }
});

test('files: media type allow-list and base64', () => {
  assert.equal(fileError({ mediaType: 'image/png', data: B64 + B64 }), null);
  assert.equal(fileError({ mediaType: 'application/pdf', data: B64 + B64 }, { pdf: true }), null);
  assert.match(fileError({ mediaType: 'application/pdf', data: B64 + B64 }), /file type/);
  assert.match(fileError({ mediaType: 'image/svg+xml', data: B64 + B64 }), /file type/);
  assert.match(fileError({ mediaType: 'image/png', data: 'not base64 !!!!!!!!!!!!!!!!!!!!' }), /base64/);
  assert.match(fileError(null), /missing/);
});

test('CORS: the deployment\'s own origins (Vercel system variables) are allowed on any domain', () => {
  const env = { VERCEL_URL: 'app-abc123-team.vercel.app', VERCEL_BRANCH_URL: 'app-git-redesign-p1-team.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'everyspace.example' };
  for (const h of Object.values(env)) assert.equal(originAllowed(`https://${h}`, env), true, h);
  assert.equal(originAllowed('http://app-abc123-team.vercel.app', env), false, 'scheme must be https');
  assert.equal(originAllowed('https://app-abc123-team.vercel.app.evil.example', env), false);
  assert.equal(originAllowed('https://evil.example', env), false);
  assert.equal(originAllowed('https://app-abc123-team.vercel.app', {}), false, 'no variables, no extra origin');
  assert.equal(originAllowed('https://x.example', { VERCEL_URL: 'https://x.example' }), false, 'a value with a scheme is not a host name and is ignored');
  assert.equal(originAllowed('https://app-abc123-team.vercel.app', { ...env, ALLOWED_ORIGINS: 'https://a.example' }), true, 'ALLOWED_ORIGINS is an addition');
  assert.equal(originAllowed('https://a.example', { ...env, ALLOWED_ORIGINS: 'https://a.example' }), true);
});

test('CORS: x-forwarded-host counts only when it equals one of the deployment\'s own hosts', () => {
  const env = { VERCEL_URL: 'app-abc123-team.vercel.app' };
  const req = (h) => ({ headers: { 'x-forwarded-host': h } });
  assert.equal(originAllowed('https://app-abc123-team.vercel.app', env, req('app-abc123-team.vercel.app')), true);
  assert.equal(originAllowed('https://evil.example', env, req('evil.example')), false, 'the header alone is never trusted');
  assert.equal(originAllowed('https://evil.example', {}, req('evil.example')), false);
  assert.equal(originAllowed('https://evil.example', env, req('app-abc123-team.vercel.app')), false, 'the origin must equal https://<that host>');
});
