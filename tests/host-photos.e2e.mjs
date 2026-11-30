// Host Console photos panel e2e (host/photos.js, mounted by tests/support/photos.html with fake deps). Chromium via Playwright.
// The fake labelling is a function in the test page; nothing here reaches a real service, and any outside request fails the run.
// Run: node tests/host-photos.e2e.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './support/browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const PAGE = '/tests/support/photos.html';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const png = (name) => ({ name, mimeType: 'image/png', buffer: PNG });

const browser = await launchBrowser();
const failures = []; let passed = 0;
async function scenario(name, fn, { viewport = { width: 1280, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const rec = { external: [], consoleErrors: [], pageErrors: [] };
  page.on('console', (m) => { if (m.type() === 'error') rec.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => rec.pageErrors.push(String(e)));
  await ctx.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(`${ORIGIN}/`) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    rec.external.push(url); return route.abort('failed');
  });
  try {
    await fn(page, rec);
    assert.deepEqual(rec.consoleErrors, [], 'console errors'); assert.deepEqual(rec.pageErrors, [], 'uncaught page errors'); assert.deepEqual(rec.external, [], 'outside requests');
    passed++; console.log(`  ok   ${name}`);
  } catch (e) { failures.push(`${name}: ${e.stack ?? e}`); console.log(`  FAIL ${name}\n       ${String(e.message).split('\n')[0]}`); }
  finally { await ctx.close(); }
}
const open = async (page, qs = '') => { await page.goto(`${ORIGIN}${PAGE}${qs ? `?${qs}` : ''}`); await page.waitForFunction(() => window.__ready === true); };
const add = async (page, files) => { await page.setInputFiles('[data-ph=file]', files); };
const badges = (page) => page.locator('[data-ph=badge]').allInnerTexts();
const settle = (page, n) => page.waitForFunction((k) => document.querySelectorAll('.ph-tile').length === k && !document.querySelector('.ph-tile[data-state=reading]'), n);

await scenario('starts empty: a button, a privacy line, a "not saved yet" line, no grid', async (page) => {
  await open(page);
  assert.equal(await page.locator('.ph-grid').isHidden(), true);
  assert.match(await page.locator('[data-ph=privacy]').innerText(), /sends a smaller copy to Claude\. It is not kept/);
  assert.match(await page.locator('[data-ph=local]').innerText(), /stay on this page/);
  await open(page, 'cloud=1');
  assert.equal(await page.locator('[data-ph=local]').count(), 0, 'no "not saved" line once photos are saved to the account');
});

await scenario('photos are read and suggested; only a shrunk JPEG without the file name leaves', async (page) => {
  await open(page);
  await add(page, [png('IMG_0001.png'), png('IMG_0002.png')]);
  await settle(page, 2);
  assert.deepEqual(await badges(page), ['Suggested: Pool', 'Suggested: Kitchen']);
  const calls = await page.evaluate(() => window.__classify);
  assert.equal(calls.length, 1); assert.equal(calls[0].length, 2);
  assert.ok(calls[0].every((c) => c.media_type === 'image/jpeg' && c.bytes > 10));
  assert.ok(!JSON.stringify(calls).includes('IMG_000'));
  assert.equal(await page.locator('.ph-tile img').first().getAttribute('alt'), 'A pool');
});

await scenario('the owner always wins: their label replaces the suggestion and is marked', async (page) => {
  await open(page);
  await add(page, [png('a.png')]); await settle(page, 1);
  await page.selectOption('[data-ph=label]', 'backyard');
  assert.deepEqual(await badges(page), ['You chose this']);
  assert.equal(await page.evaluate(() => window.__store.items[0].ai_label), 'pool', 'the model guess is kept, but not used');
  await page.selectOption('[data-ph=label]', '');
  assert.deepEqual(await badges(page), ['Suggested: Pool'], 'clearing the choice brings the suggestion back');
});

await scenario('a guess that is not sure says "Check this one" and offers nothing to add', async (page) => {
  await open(page, 'ai=unsure');
  await add(page, [png('a.png')]); await settle(page, 1);
  assert.deepEqual(await badges(page), ['Check this one']);
  assert.equal(await page.locator('[data-ph=seen]').count(), 0, 'an unsure guess never offers a new space');
  await page.selectOption('[data-ph=label]', 'pool');
  assert.equal(await page.locator('[data-ph=seen]').count(), 1, 'the owner saying it is a pool does');
});

await scenario('a sure photo of a pool offers "Add Pool by the hour"; once the space exists, it does not', async (page) => {
  await open(page);
  await add(page, [png('a.png')]); await settle(page, 1);
  assert.match(await page.locator('[data-ph=seen]').innerText(), /Add Pool by the hour/);
  await page.locator('[data-ph=seen] button').click();
  assert.deepEqual(await page.evaluate(() => window.__added), ['pool']);
  await open(page, 'spaces=poolhome');
  await add(page, [png('a.png')]); await settle(page, 1);
  assert.equal(await page.locator('[data-ph=seen]').count(), 0);
});

await scenario('with two spaces a photo goes to the space it helps; the owner can move it', async (page) => {
  await open(page, 'spaces=poolhome');
  await add(page, [png('a.png'), png('b.png')]); await settle(page, 2);
  assert.deepEqual(await page.locator('[data-ph=space]').evaluateAll((els) => els.map((e) => e.value)), ['p', 'h'], 'pool photo on the pool, kitchen photo on the home');
  await page.locator('[data-ph=space]').first().selectOption('');
  assert.equal(await page.evaluate(() => window.__store.items[0].space_id), null);
});

await scenario('helpful shots that are missing are listed per space', async (page) => {
  await open(page, 'spaces=poolhome');
  await add(page, [png('a.png')]); await settle(page, 1);
  const text = await page.locator('[data-ph=missing]').innerText();
  assert.match(text, /Whole home: .*front of the home.*living room.*bedroom.*bathroom/i);
  assert.doesNotMatch(text, /Pool: pool/, 'the pool already has its photo');
});

await scenario('a photo worth retaking says why and what to do; a small photo is marked even with labels off', async (page) => {
  await open(page, 'ai=issues');
  await add(page, [png('dusk.png')]); await settle(page, 1);
  const text = await page.locator('[data-ph=issue]').innerText();
  assert.match(text, /Looks dark\. Retake it in daylight/);
  assert.match(text, /People are in it\. Retake it with nobody in the shot/);
  assert.match(text, /Small photo\./, 'the 1 px test photo is small, measured in the page');
  assert.doesNotMatch(text, /made_up/);
  const st = await page.evaluate(() => window.__store.items.map((x) => ({ features: x.features, issues: x.issues })));
  assert.deepEqual(st, [{ features: ['hot_tub', 'fire_pit'], issues: ['dark', 'people', 'small'] }], 'only ids on the fixed lists are kept');
  await open(page, 'ai=off');
  await add(page, [png('tiny.png')]); await settle(page, 1);
  assert.match(await page.locator('[data-ph=issue]').innerText(), /^Small photo\./);
});

await scenario('labels switched off: the host labels by hand and is told so plainly', async (page) => {
  await open(page, 'ai=off');
  await add(page, [png('a.png')]); await settle(page, 1);
  assert.deepEqual(await badges(page), ['Choose a label']);
  assert.match(await page.locator('[data-ph=ai]').innerText(), /Automatic labels aren't switched on yet/);
  await page.selectOption('[data-ph=label]', 'garage');
  assert.deepEqual(await badges(page), ['You chose this']);
});

await scenario('a failed or crashing labeller leaves the photo, says so, and never an error page', async (page) => {
  for (const ai of ['error', 'throws']) {
    await open(page, `ai=${ai}`);
    await add(page, [png('a.png')]); await settle(page, 1);
    assert.deepEqual(await badges(page), ['Choose a label']);
    assert.match(await page.locator('[data-ph=ai]').innerText(), /not available right now|could not be read/i);
  }
});

await scenario('wrong file types and oversized files are refused with a reason; remove works', async (page) => {
  await open(page);
  await add(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') }, { name: 'ok.png', mimeType: 'image/png', buffer: PNG }]);
  await settle(page, 1);
  assert.match(await page.locator('.ph-status').innerText(), /notes\.txt: use a JPEG, PNG or WebP photo/);
  await page.getByRole('button', { name: 'Remove ok.png' }).click();
  assert.equal(await page.locator('.ph-tile').count(), 0);
  assert.equal(await page.evaluate(() => window.__store.items.length), 0);
});

await scenario('at most 30 photos per place; more than six are read in batches of six', async (page) => {
  await open(page);
  await add(page, Array.from({ length: 14 }, (_, i) => png(`p${i}.png`))); await settle(page, 14);
  const sizes = (await page.evaluate(() => window.__classify)).map((c) => c.length);
  assert.deepEqual(sizes, [6, 6, 2]);
  await add(page, Array.from({ length: 20 }, (_, i) => png(`q${i}.png`))); await settle(page, 30);
  assert.match(await page.locator('.ph-status').innerText(), /holds up to 30 photos/);
});

await scenario('names that look like markup are shown as text', async (page) => {
  await open(page);
  await add(page, [png('<img src=x onerror=window.__x=1>.png')]); await settle(page, 1);
  assert.equal(await page.evaluate(() => window.__x), undefined);
  assert.equal(await page.locator('.ph-tile img[src=x]').count(), 0);
});

await scenario('keyboard only: choose, label and remove without a pointer', async (page) => {
  await open(page);
  await add(page, [png('a.png')]); await settle(page, 1);
  await page.locator('[data-ph=label]').focus();
  await page.keyboard.press('ArrowDown'); // changes the select
  await page.locator('[data-ph=remove]').focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('.ph-tile').count(), 0);
});

for (const width of [320, 390]) {
  await scenario(`${width} px wide: no sideways scroll and 44 px tap targets`, async (page) => {
    await open(page, 'spaces=poolhome');
    await add(page, [png('a.png'), png('b.png')]); await settle(page, 2);
    const m = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll('.ph button, .ph select, .ph .ph-pick')].filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.className) }));
    assert.ok(m.over <= 0, `scrolls sideways by ${m.over}`); assert.deepEqual(m.small, []);
  }, { viewport: { width, height: 800 } });
}

await browser.close(); server.close();
console.log(`\n${passed} scenario(s) passed, ${failures.length} failure(s)`);
if (failures.length) { console.error(failures.join('\n\n')); process.exit(1); }
