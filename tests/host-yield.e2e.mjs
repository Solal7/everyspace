// Open nights panel e2e (host/yield-panel.js, mounted by tests/support/yield-panel.html). Chromium via Playwright.
// The repo is served on localhost and the real /api/gap-explain, /api/listing-optimizer and /api/competitors handlers are mounted in this
// test's own server: they run in demo mode (no keys). Any request that leaves localhost fails the run.
// Run: NODE_PATH="$HOME/.claude/skills/gstack/node_modules" bun tests/run-e2e.mjs host-yield   (SHOTS=1 also saves the screenshots)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './support/browser.mjs';
import gapExplain from '../api/gap-explain.js';
import listingOptimizer from '../api/listing-optimizer.js';
import competitors from '../api/competitors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE = path.join(os.homedir(), '.bun/install/cache/axe-core@4.12.1@@@1/axe.min.js');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const HANDLERS = { '/api/gap-explain': gapExplain, '/api/listing-optimizer': listingOptimizer, '/api/competitors': competitors };
const apiHits = [];
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (HANDLERS[p]) { apiHits.push(p); return HANDLERS[p](req, res); }
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('missing'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const PAGE = '/tests/support/yield-panel.html';
const SHOTS = process.env.SHOTS ? path.join(ROOT, 'docs/redesign/after') : null;
const BANNED = /\berrors?\b|\bfailed\b|not found|!|will earn|guarantee/i;

const browser = await launchBrowser();
const failures = []; let passed = 0;
async function scenario(name, fn, { viewport = { width: 1280, height: 900 }, colorScheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport, colorScheme });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN }).catch(() => {});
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
    await fn(page, rec, ctx);
    assert.deepEqual(rec.pageErrors, [], 'uncaught page errors'); assert.deepEqual(rec.external, [], 'requests that left localhost');
    const bad = rec.consoleErrors.filter((e) => !/status of 500/.test(e)); assert.deepEqual(bad, [], 'console errors');
    passed++; console.log(`  ok   ${name}`);
  } catch (e) { failures.push(`${name}: ${e.stack ?? e}`); console.log(`  FAIL ${name}\n       ${String(e.message).split('\n')[0]}`); }
  finally { await ctx.close(); }
}
const open = async (page, qs = '') => { await page.goto(`${ORIGIN}${PAGE}${qs ? `?${qs}` : ''}`); await page.waitForFunction(() => window.__ready === true); };
const text = (page, sel) => page.locator(sel).first().innerText();
const hscroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function axe(page, label) {
  await page.addScriptTag({ content: fs.readFileSync(AXE, 'utf8') });
  const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  assert.equal(r.violations.length, 0, `axe on ${label}: ${r.violations.map((v) => `${v.id} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`).join(' | ')}`);
}
async function targets(page, label) {
  const small = await page.evaluate(() => [...document.querySelectorAll('a[href], button, input, select, summary')].filter((e) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width && r.height && cs.visibility !== 'hidden' && !e.closest('.yp-sr') && (r.height < 43.5 || r.width < 43.5);
  }).map((e) => `${e.tagName.toLowerCase()}:${e.textContent.trim().slice(0, 24)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
  assert.deepEqual(small, [], `controls under 44px on ${label}`);
  const tiny = await page.evaluate(() => { const bad = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode; if (!n.textContent.trim()) continue; const el = n.parentElement; if (!el || el.closest('.yp-sr, script, style')) continue; const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue; if (parseFloat(cs.fontSize) < 13.99) bad.add(`${el.tagName}:${n.textContent.trim().slice(0, 20)} ${cs.fontSize}`); }
    return [...bad]; });
  assert.deepEqual(tiny, [], `text under 14px on ${label}`);
}

await scenario('renders from data: summary range, source line, gaps best first with weekday names and reasons', async (page) => {
  await open(page);
  const sum = await text(page, '[data-yp=summary]');
  assert.match(sum, /5 open stretches in the next 60 days \(\d+ nights\)/);
  assert.match(sum, /About \$\d[\d,]* to \$\d[\d,]* if the top idea for each one filled/);
  assert.match(await text(page, '[data-yp=figure-note]'), /range from your price\. How sure: (low|medium|high)\./);
  assert.equal(await page.locator('[data-yp=gap]').count(), 5);
  const scores = (await page.locator('[data-yp=score]').allInnerTexts()).map((s) => Number(/Score (\d+)/.exec(s)[1]));
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a), 'best first');
  const first = page.locator('[data-yp=gap]').first();
  assert.match(await first.locator('h4').innerText(), /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ to [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/);
  assert.match(await first.innerText(), /One or two nights between bookings/);
  assert.ok((await first.locator('[data-yp=reasons] li').count()) >= 3);
  const all = await page.locator('.yp').innerText();
  assert.match(all, /Midweek nights \(Monday to Thursday\)/);
  assert.match(all, /Price\s+\$60 per hour\s+Your price/);
  assert.match(all, /Range for 1 day\s+About \$[\d.,]+ to \$[\d.,]+/);
  assert.ok(!BANNED.test(all), `banned words: ${BANNED.exec(all)}`);
  assert.ok(await page.locator('.yp-primary:visible').count() <= 1, 'at most one amber button');
});

await scenario('with no own price the figure line says it is a planning default, not market data', async (page) => {
  await open(page, 'prices=default');
  assert.match(await text(page, '[data-yp=figure-note]'), /range from an Everyspace planning default, not market data\./);
  assert.match(await text(page, '[data-yp=gap]'), /Planning default/);
  assert.match(await page.locator('.yp').innerText(), /Where the price is from\s+An Everyspace planning default, not market data\./);
});

await scenario('"Prepare a draft" opens a labelled dialog with copyable fields; nothing is sent; focus returns', async (page, rec) => {
  await open(page);
  const before = apiHits.length;
  const btn = page.locator('[data-yp=draft]').first();
  assert.equal(await btn.innerText(), 'Prepare a draft for Swimply');
  await btn.click();
  const dlg = page.locator('dialog[open]');
  assert.equal(await dlg.count(), 1);
  const labelled = await dlg.getAttribute('aria-labelledby');
  assert.equal(await page.locator(`#${labelled}`).innerText(), 'Draft for Swimply');
  for (const k of ['title', 'description', 'price', 'dates']) assert.ok(await dlg.locator(`[data-yp=draft-${k}]`).innerText(), `${k} present`);
  assert.match(await dlg.locator('[data-yp=draft-dates]').innerText(), /Open (Sun|Mon|Tue|Wed|Thu|Fri|Sat), [A-Z][a-z]{2} \d+ up to/);
  assert.match(await dlg.locator('[data-yp=draft-price]').innerText(), /\$60/, 'the owner price is in the draft');
  assert.ok((await dlg.locator('[data-yp=checklist] li').count()) >= 3);
  assert.match(await dlg.locator('[data-yp=draft-note]').innerText(), /You publish it yourself on Swimply/);
  const link = dlg.locator('[data-yp=open-site]');
  assert.equal(await link.getAttribute('target'), '_blank'); assert.equal(await link.getAttribute('rel'), 'noopener noreferrer'); assert.match(await link.getAttribute('href'), /^https:\/\//);
  assert.equal((await link.innerText()).startsWith('Open Swimply'), true);
  const title = await dlg.locator('[data-yp=draft-title]').innerText();
  await dlg.locator('[data-yp=copy]').first().click();
  await page.waitForFunction(() => /Copied: title/.test(document.querySelector('[data-yp=copy-status]').textContent));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), title);
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('[data-yp=copy]')), true, 'focus stays on Copy');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.yp), 'draft', 'focus returns to the button that opened it');
  assert.equal(apiHits.length, before, 'preparing a draft calls nothing');
  // and the Close button
  await btn.click(); await page.locator('dialog [data-yp=close]').click();
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.yp), 'draft');
});

await scenario('Explain this: demo answer with a "Demo data" badge', async (page) => {
  await open(page);
  const gap = page.locator('[data-yp=gap]').first();
  assert.equal(await gap.locator('[data-yp=explanation]:visible').count(), 0, 'explanations start hidden');
  await gap.locator('[data-yp=explain]').click();
  await gap.locator('[data-yp=demo]').waitFor();
  assert.equal(await gap.locator('[data-yp=demo]').innerText(), 'Demo data');
  assert.match(await gap.locator('[data-yp=explanation]').first().innerText(), /^Demo data: offering the pool/);
  assert.equal(await gap.locator('[data-yp=explain]').getAttribute('aria-expanded'), 'true');
  await gap.locator('[data-yp=explain]').click();
  assert.equal(await gap.locator('[data-yp=explanation]:visible').count(), 0, 'toggles closed');
});

await scenario('Explain this: a reached daily cap shows the plain limit note beside the demo label', async (page, rec, ctx) => {
  await ctx.route('**/api/gap-explain', async (r) => { const res = await r.fetch(); const j = await res.json(); r.fulfill({ response: res, json: { ...j, capped: true, limit: "You have used today's AI help. It resets tomorrow." } }); });
  await open(page);
  const gap = page.locator('[data-yp=gap]').first();
  await gap.locator('[data-yp=explain]').click();
  await gap.locator('[data-yp=limit]').waitFor();
  assert.equal(await gap.locator('[data-yp=limit]').innerText(), "You have used today's AI help. It resets tomorrow.");
  assert.equal(await gap.locator('[data-yp=demo]').innerText(), 'Demo data');
});

for (const mode of ['down', 'none']) {
  await scenario(`Explain this falls back to the built-in text without a word of trouble (${mode})`, async (page, rec, ctx) => {
    if (mode === 'down') await ctx.route('**/api/gap-explain', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }));
    await open(page, mode === 'none' ? 'api=none' : '');
    const gap = page.locator('[data-yp=gap]').first();
    await gap.locator('[data-yp=explain]').click();
    await gap.locator('[data-yp=explanation]:visible').first().waitFor();
    const t = await gap.innerText();
    assert.match(t, /Your pool could be offered on Swimply during these 1 day, for about \$[\d.,]+ to \$[\d.,]+/);
    assert.equal(await gap.locator('[data-yp=demo]').count(), 0);
    assert.ok(!BANNED.test(t), `banned: ${BANNED.exec(t)}`);
    assert.equal(await gap.locator('[data-yp=explain]').isEnabled(), true);
  });
}

await scenario('insurance card: once, information only, links open safely, disclaimer shown', async (page) => {
  await open(page);
  assert.equal(await page.locator('[data-yp=insurance]').count(), 1);
  const card = page.locator('[data-yp=insurance]');
  assert.match(await card.locator('[data-yp=insurance-disclaimer]').innerText(), /not insurance advice/);
  const links = card.locator('a'); assert.ok((await links.count()) >= 2);
  for (const a of await links.all()) { assert.equal(await a.getAttribute('rel'), 'noopener noreferrer'); assert.equal(await a.getAttribute('target'), '_blank'); assert.match(await a.getAttribute('href'), /^https:\/\//); }
  assert.doesNotMatch(await card.innerText(), /recommend|best|you are covered/i);
});

await scenario('feature values: Inside Airbnb credit, basis counts, rows not in the data', async (page) => {
  await open(page);
  const f = page.locator('[data-yp=features]');
  assert.match(await f.locator('h3').innerText(), /What features are worth here/);
  const hot = f.locator('[data-yp=feature]', { hasText: 'Hot tub' });
  assert.match(await hot.innerText(), /ask about \d+% to \d+% more per night/);
  assert.match(await hot.innerText(), /Based on \d+ listings with it and \d+ without\. Source: .*Inside Airbnb.*CC BY 4\.0/);
  assert.match(await f.locator('[data-yp=credit]').innerText(), /Inside Airbnb[\s\S]*CC BY 4\.0/);
  assert.ok((await f.locator('[data-yp=not-in-data]').count()) >= 3);
  assert.equal(await f.locator('[data-yp=demo]').count(), 0, 'real data is not labelled demo');
});

await scenario('feature values: the made-up provider carries a "Demo data" badge', async (page) => {
  await open(page, 'features=demo');
  const f = page.locator('[data-yp=features]');
  assert.equal(await f.locator('[data-yp=demo]').first().innerText(), 'Demo data');
  assert.match(await f.innerText(), /made up/);
  await open(page, 'features=none'); assert.equal(await page.locator('[data-yp=features]').count(), 0);
});

await scenario('Improve this listing and Compare with similar listings call the functions with the data passed in', async (page) => {
  await open(page);
  const sec = page.locator('[data-yp=listings]');
  await sec.locator('[data-yp=optimize]').click();
  await sec.locator('[data-yp=platform]').first().waitFor();
  assert.equal(await sec.locator('[data-yp=optimize-result] [data-yp=demo]').innerText(), 'Demo data');
  assert.equal(await sec.locator('[data-yp=platform]').count(), 2);
  const p = sec.locator('[data-yp=platform]').first();
  assert.match(await p.innerText(), /Photos: \d+ out of 100/); assert.match(await p.innerText(), /Title and description: \d+ out of 100/);
  assert.ok((await p.locator('[data-yp=shots] li').count()) >= 3);
  await p.locator('[data-yp=copy]').first().click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Sunny guest house');
  await sec.locator('[data-yp=compare]').click();
  await sec.locator('[data-yp=basis]').waitFor();
  assert.match(await sec.locator('[data-yp=basis]').innerText(), /^Based on 5 comparable listings from Inside Airbnb/);
  assert.ok((await sec.locator('[data-yp=advice] li').count()) >= 3);
  assert.match(await sec.locator('[data-yp=compare-result] [data-yp=credit]').innerText(), /Inside Airbnb.*CC BY 4\.0/);
  assert.equal(await sec.locator('[data-yp=compare-result] [data-yp=demo]').innerText(), 'Demo data');
  assert.ok(!BANNED.test(await sec.innerText()), 'banned words');
});

await scenario('no calendars: says what to connect and why, one button raises yp:connect', async (page) => {
  await open(page, 'state=empty');
  const e = page.locator('[data-yp=empty]');
  assert.match(await e.innerText(), /Airbnb, Vrbo or Booking\.com/); assert.match(await e.innerText(), /cannot tell which nights are free/);
  assert.equal(await page.locator('[data-yp=gap]').count(), 0);
  await page.locator('[data-yp=connect]').click();
  assert.deepEqual(await page.evaluate(() => window.__events), [{ propertyId: 'prop-1' }]);
  assert.ok(!BANNED.test(await e.innerText()));
});

await scenario('loading shows placeholders, not a blank panel; update() swaps them for the list', async (page) => {
  await open(page, 'state=loading');
  assert.ok((await page.locator('.yp-skel').count()) >= 2);
  assert.equal(await page.locator('.yp').getAttribute('aria-busy'), 'true');
  await page.evaluate(() => window.__panel.update({ loading: false }));
  assert.equal(await page.locator('[data-yp=gap]').count(), 5);
  assert.equal(await page.locator('.yp').getAttribute('aria-busy'), null);
});

await scenario('data is shown as text: markup in a space name or a draft stays text', async (page) => {
  await open(page);
  await page.evaluate(() => { const o = window.__opts; window.__panel.update({ spaces: o.spaces.map((s) => (s.id === 'p' ? { ...s, title: '<img src=x onerror=window.__pwned=1>Pool' } : s)) }); });
  assert.equal(await page.locator('.yp img').count(), 0);
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.match(await page.locator('.yp').innerText(), /<img src=x onerror=window\.__pwned=1>Pool, on Swimply/);
  await page.locator('[data-yp=draft]').first().click();
  assert.match(await page.locator('dialog [data-yp=draft-title]').innerText(), /<img src=x/);
  assert.equal(await page.locator('dialog img').count(), 0);
});

await scenario('keyboard only: reach a draft with Tab, open with Enter, copy with Space, close with Escape', async (page) => {
  await open(page);
  let n = 0;
  while (n++ < 60) { await page.keyboard.press('Tab'); if (await page.evaluate(() => document.activeElement?.dataset?.yp === 'draft')) break; }
  assert.ok(n < 60, 'a draft button can be reached by Tab');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid', 'visible focus');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('dialog[open]').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2');
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement?.dataset?.yp), 'copy');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => /Copied/.test(document.querySelector('[data-yp=copy-status]').textContent));
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('dialog') || document.activeElement === document.body), true, 'focus never lands behind the open dialog');
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.yp), 'draft');
  // Explain this by keyboard
  await page.focus('[data-yp=explain]'); await page.keyboard.press('Enter');
  await page.locator('[data-yp=explanation]:visible').first().waitFor();
});

for (const scheme of ['light', 'dark']) {
  await scenario(`axe: zero violations in ${scheme}, with and without the draft open; targets and text size`, async (page) => {
    await open(page);
    await page.locator('[data-yp=explain]').first().click(); await page.locator('[data-yp=demo]').first().waitFor();
    await page.locator('[data-yp=optimize]').click(); await page.locator('[data-yp=platform]').first().waitFor();
    await page.locator('[data-yp=compare]').click(); await page.locator('[data-yp=basis]').waitFor();
    await page.locator('details > summary').first().click();
    await axe(page, `${scheme} page`); await targets(page, `${scheme} page`);
    await page.locator('[data-yp=draft]').first().click();
    await axe(page, `${scheme} dialog`); await targets(page, `${scheme} dialog`);
  }, { colorScheme: scheme });
  await scenario(`axe: the empty state and loading in ${scheme}`, async (page) => {
    await open(page, 'state=empty'); await axe(page, `${scheme} empty`); await targets(page, `${scheme} empty`);
    await open(page, 'state=loading'); await axe(page, `${scheme} loading`);
  }, { colorScheme: scheme });
}

for (const width of [320, 390]) {
  await scenario(`no horizontal scroll at ${width}px, also with every result and the dialog open`, async (page) => {
    await open(page);
    assert.ok((await hscroll(page)) <= 0, 'page');
    await page.locator('[data-yp=explain]').first().click(); await page.locator('[data-yp=demo]').first().waitFor();
    await page.locator('[data-yp=optimize]').click(); await page.locator('[data-yp=platform]').first().waitFor();
    await page.locator('[data-yp=compare]').click(); await page.locator('[data-yp=basis]').waitFor();
    await page.locator('details[data-yp=more-ideas] > summary').first().click();
    assert.ok((await hscroll(page)) <= 0, 'with results');
    await targets(page, `${width}px`);
    await page.locator('[data-yp=draft]').first().click();
    assert.ok((await hscroll(page)) <= 0, 'with the dialog');
    const box = await page.locator('dialog').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, 'dialog fits');
  }, { viewport: { width, height: 800 } });
}

if (SHOTS) {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [name, viewport, height] of [['desktop', { width: 1280, height: 1500 }], ['mobile', { width: 390, height: 1800 }]]) {
    const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort()));
    await open(page);
    await page.locator('[data-yp=explain]').first().click(); await page.locator('[data-yp=demo]').first().waitFor();
    await page.screenshot({ path: path.join(SHOTS, `30-yield-${name}.jpg`), type: 'jpeg', quality: 82 });
    await ctx.close();
  }
}

await browser.close(); server.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.error(failures.join('\n\n')); process.exit(1); }
