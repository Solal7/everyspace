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

// Pictures big enough for the page to measure, drawn in the browser: a sharp one, a second sharp one, the first made nearly black, and a smooth blur.
async function pictures(page) {
  const urls = await page.evaluate(() => {
    const draw = (kind) => {
      const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const x = c.getContext('2d');
      if (kind === 'blurry') { const g = x.createLinearGradient(0, 0, 1200, 900); g.addColorStop(0, '#89a'); g.addColorStop(1, '#cba'); x.fillStyle = g; x.fillRect(0, 0, 1200, 900); return c.toDataURL('image/png'); }
      x.fillStyle = kind === 'sharp2' ? '#e8e0d0' : '#d0dde8'; x.fillRect(0, 0, 1200, 900);
      for (let i = 0; i < 60; i++) { x.fillStyle = `hsl(${(i * (kind === 'sharp2' ? 97 : 47)) % 360} 60% ${30 + (i % 5) * 10}%)`; x.fillRect((i * (kind === 'sharp2' ? 211 : 137)) % 1100, (i * (kind === 'sharp2' ? 89 : 173)) % 800, 90, 60); }
      if (kind === 'sharp2') { x.fillStyle = '#111'; x.fillRect(0, 0, 600, 450); }
      if (kind === 'dark') { x.fillStyle = 'rgba(0,0,0,.93)'; x.fillRect(0, 0, 1200, 900); }
      return c.toDataURL('image/png');
    };
    return Object.fromEntries(['sharp', 'sharp2', 'dark', 'blurry'].map((k) => [k, draw(k)]));
  });
  return Object.fromEntries(Object.entries(urls).map(([k, u]) => [k, (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(u.split(',')[1], 'base64') })]));
}
const issueTexts = (page) => page.evaluate(() => [...document.querySelectorAll('.ph-tile')].map((t) => t.querySelector('[data-ph=issue]')?.textContent ?? ''));

await scenario('the page itself spots a dark photo and a blurry one, with labels switched off and nothing sent', async (page) => {
  await open(page, 'ai=off');
  const pic = await pictures(page);
  await add(page, [pic.sharp('good.png'), pic.dark('night.png'), pic.blurry('soft.png')]); await settle(page, 3);
  const t = await issueTexts(page);
  assert.equal(t[0], '', 'a sharp, bright photo has nothing against it');
  assert.match(t[1], /^Looks dark\. Retake it in daylight/);
  assert.match(t[2], /^Looks blurry\. Hold the phone still/);
});

await scenario('the same shot twice is said so and sent once; a photo read before is not sent again after a reload', async (page) => {
  await open(page);
  const pic = await pictures(page);
  await add(page, [pic.sharp('a.png'), pic.sharp('a-copy.png'), pic.sharp2('b.png')]); await settle(page, 3);
  let calls = await page.evaluate(() => window.__classify);
  assert.deepEqual(calls.map((c) => c.length), [2], 'three photos, two different shots: two sent');
  assert.deepEqual(await badges(page), ['Suggested: Pool', 'Suggested: Pool', 'Suggested: Kitchen'], 'the copy takes the label of the shot it repeats');
  const t = await issueTexts(page);
  assert.equal(t[0], ''); assert.match(t[1], /Same shot as another photo\. Keep the better one/); assert.equal(t[2], '');
  assert.deepEqual(await page.evaluate(() => [window.__store.info.sent, window.__store.info.reused]), [2, 1]);
  await open(page); // a reload: photos are gone from the page, but what was read is remembered in this browser
  await add(page, [pic.sharp2('b-again.png'), pic.sharp('a-again.png')]); await settle(page, 2);
  calls = await page.evaluate(() => window.__classify);
  assert.deepEqual(calls, [], 'nothing is sent the second time');
  assert.deepEqual(await badges(page), ['Suggested: Kitchen', 'Suggested: Pool']);
  await page.evaluate(() => localStorage.clear());
  await open(page, 'ai=issues');
  await add(page, [pic.blurry('soft.png')]); await settle(page, 1);
  assert.doesNotMatch((await issueTexts(page))[0], /blurry/i, "once a model has looked, its word on dark and blurry replaces the page's");
  assert.match((await issueTexts(page))[0], /Looks dark/);
});

await scenario('what comparable listings ask: shown once there are photos, leaving out what the photos already show', async (page) => {
  await open(page, 'compare=1&ai=issues'); // the stand-in reader says each photo is a backyard with a hot tub and a fire pit
  assert.equal(await page.locator('[data-ph=compare]').count(), 0, 'nothing before there is a photo');
  await add(page, [png('yard.png')]); await settle(page, 1);
  const box = page.locator('[data-ph=compare]');
  assert.match(await box.locator('b').first().innerText(), /^What comparable listings ask$/);
  assert.match(await page.locator('[data-ph=compare-seen]').innerText(), /^Your photos already show: hot tub, fire pit, backyard\. Those are left out below\.$/);
  const owned = (await box.locator('[data-ph=compare-owned]').innerText()).replace(/\s+/g, ' ');
  assert.match(owned, /^You already have Hot tub Houses like yours with a hot tub ask about \d+% more a night \(roughly \d+% to \d+%\)\. Put a photo of it among your first few\.$/, 'what the photos show and comparable listings ask more for is named as already yours');
  const keys = await box.locator(':scope > ul > li').evaluateAll((els) => els.map((e) => e.dataset.feature));
  assert.deepEqual(keys, ['private_pool', 'sauna'], 'a small house: hot tub would lead, but the photos show one, so the pool and the sauna remain');
  const first = (await box.locator(':scope > ul > li').first().innerText()).replace(/\s+/g, ' ');
  assert.match(first, /^Private pool Houses like yours with a private pool ask about \d+% more a night \(roughly \d+% to \d+%\)\. At the typical asking rate near you \(\$[\d,]+ for 2 bedrooms in [^)]+\) that is about \$[\d,]+ to \$[\d,]+ a night\.$/);
  const text = (await box.innerText()).replace(/\s+/g, ' ');
  assert.match(text, /No clear difference in asking rates: /);
  assert.doesNotMatch(text.split('No clear difference')[1].split('This compares')[0], /hot tub|fire pit|backyard/, 'what the photos show is left out of that line too');
  assert.match(text, /It is not proof that adding one would earn this/);
  assert.doesNotMatch(text, /a year|will earn/i);
  await page.selectOption('[data-ph=label]', 'kitchen'); // the owner says it is a kitchen: their word wins, but the amenities seen in it stay seen
  assert.equal(await page.locator('[data-ph=compare] > ul > li').count(), 2);
  await open(page, 'compare=1&ai=issues&note=1');
  await add(page, [png('yard.png')]); await settle(page, 1);
  assert.match(await page.locator('[data-ph=compare-note]').innerText(), /guest house is compared with small homes/);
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

await scenario('HEIC and HEIF are accepted when the decoder works and the model receives JPEG', async (page) => {
  // Simulate a browser with the HEIF codec. The real bitmap and canvas still do the resizing and JPEG encoding.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    window.__heifDecodes = [];
    window.createImageBitmap = (blob) => {
      if (['image/heic', 'image/heif'].includes(blob.type)) {
        window.__heifDecodes.push(blob.type);
        return decode(blob.slice(0, blob.size, 'image/png'));
      }
      return decode(blob);
    };
  });
  await open(page);
  const accept = (await page.locator('[data-ph=file]').getAttribute('accept')).split(',');
  for (const type of ['image/heic', 'image/heif', '.heic', '.heif']) assert.ok(accept.includes(type), type);
  await add(page, [{ ...png('sample.heic'), mimeType: 'image/heic' }, { ...png('sample.heif'), mimeType: 'image/heif' }]);
  await settle(page, 2);
  await page.getByText('Added 2 photos.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__heifDecodes), ['image/heic', 'image/heif']);
  const sent = (await page.evaluate(() => window.__classify)).flat();
  assert.equal(sent.length, 2);
  assert.ok(sent.every((x) => x.media_type === 'image/jpeg' && x.bytes > 10));
});

await scenario('HEIC and HEIF that the browser cannot decode are refused with the format message', async (page) => {
  await open(page);
  const unreadable = (ext) => ({ name: 'broken.' + ext, mimeType: 'image/' + ext, buffer: Buffer.from('unreadable') });
  await add(page, [unreadable('heic'), unreadable('heif'), png('supported.png')]);
  await page.getByText(/Added 1 photo\./).waitFor();
  await settle(page, 1);
  const status = await page.locator('.ph-status').innerText();
  assert.match(status, /broken\.heic: use a JPEG, PNG or WebP photo/);
  assert.match(status, /broken\.heif: use a JPEG, PNG or WebP photo/);
  assert.equal(await page.locator('.ph-tile').count(), 1, 'neither rejected file has a tile');
  assert.deepEqual((await page.evaluate(() => window.__classify)).flat().map((x) => x.media_type), ['image/jpeg']);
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
