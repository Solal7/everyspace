// Receipts panel e2e (host/receipts-panel.js, mounted by tests/support/receipts-panel.html). Chromium via Playwright.
// The repo is served on localhost and the real /api/receipt-extract handler is mounted in this test's own server (demo mode, no keys).
// Any request that leaves localhost fails the run.
// Run: NODE_PATH="$HOME/.claude/skills/gstack/node_modules" bun tests/run-e2e.mjs host-receipts   (SHOTS=1 also saves the screenshots)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './support/browser.mjs';
import receiptExtract from '../api/receipt-extract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE = path.join(os.homedir(), '.bun/install/cache/axe-core@4.12.1@@@1/axe.min.js');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
let apiHits = 0;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/api/receipt-extract') { apiHits++; return receiptExtract(req, res); }
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('missing'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const PAGE = '/tests/support/receipts-panel.html';
const SHOTS = process.env.SHOTS ? path.join(ROOT, 'docs/redesign/after') : null;
const BANNED = /\berrors?\b|\bfailed\b|not found|!|will earn|guarantee/i;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const png = (name = 'receipt.png') => ({ name, mimeType: 'image/png', buffer: PNG });

const browser = await launchBrowser();
const failures = []; let passed = 0;
async function scenario(name, fn, { viewport = { width: 1280, height: 900 }, colorScheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport, colorScheme, acceptDownloads: true });
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const rec = { external: [], consoleErrors: [], pageErrors: [], nativeDialogs: [], printed: 0 };
  page.on('console', (m) => { if (m.type() === 'error') rec.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => rec.pageErrors.push(String(e)));
  page.on('dialog', (d) => { rec.nativeDialogs.push(d.type()); d.dismiss(); });
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await ctx.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(`${ORIGIN}/`) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    rec.external.push(url); return route.abort('failed');
  });
  try {
    await fn(page, rec, ctx);
    assert.deepEqual(rec.pageErrors, [], 'uncaught page errors'); assert.deepEqual(rec.external, [], 'requests that left localhost');
    assert.deepEqual(rec.nativeDialogs, [], 'no native alert, confirm or prompt');
    assert.deepEqual(rec.consoleErrors.filter((e) => !/status of 500/.test(e)), [], 'console errors');
    passed++; console.log(`  ok   ${name}`);
  } catch (e) { failures.push(`${name}: ${e.stack ?? e}`); console.log(`  FAIL ${name}\n       ${String(e.message).split('\n')[0]}`); }
  finally { await ctx.close(); }
}
const open = async (page, qs = '') => { await page.goto(`${ORIGIN}${PAGE}${qs ? `?${qs}` : ''}`); await page.waitForFunction(() => window.__ready === true); };
const text = (page, sel) => page.locator(sel).first().innerText();
const hscroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('everyspace.receipts') ?? '[]'));
const waitStatus = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('[data-rp=status]').textContent), re.source);
async function axe(page, label) {
  await page.addScriptTag({ content: fs.readFileSync(AXE, 'utf8') });
  const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  assert.equal(r.violations.length, 0, `axe on ${label}: ${r.violations.map((v) => `${v.id} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`).join(' | ')}`);
}
async function targets(page, label) {
  const small = await page.evaluate(() => [...document.querySelectorAll('a[href], button, input:not(.rp-file), select, summary')].filter((e) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width && r.height && cs.visibility !== 'hidden' && !e.closest('.rp-sr') && (r.height < 43.5 || r.width < 43.5);
  }).map((e) => `${e.tagName.toLowerCase()}:${(e.textContent || e.getAttribute('data-rp') || '').trim().slice(0, 24)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
  assert.deepEqual(small, [], `controls under 44px on ${label}`);
  const label44 = await page.locator('label.rp-btn').evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(label44 >= 43.5, 'the file label is a 44px target');
  const tiny = await page.evaluate(() => { const bad = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode; if (!n.textContent.trim()) continue; const el = n.parentElement; if (!el || el.closest('.rp-sr, script, style, .rp-print')) continue; const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue; if (parseFloat(cs.fontSize) < 13.99) bad.add(`${el.tagName}:${n.textContent.trim().slice(0, 20)} ${cs.fontSize}`); }
    return [...bad]; });
  assert.deepEqual(tiny, [], `text under 14px on ${label}`);
}
/** Upload one fake receipt and wait for its editable row. */
async function readOne(page, file = png()) { await page.setInputFiles('[data-rp=file]', file); await page.locator('[data-rp=editor]').waitFor(); }

await scenario('starts empty: notes always visible, one amber button, a labelled file input', async (page) => {
  await open(page);
  assert.match(await text(page, '[data-rp=notax]'), /not tax advice/);
  assert.match(await text(page, '[data-rp=local]'), /Kept on this device for now/);
  assert.equal(await page.locator('label[for]', { hasText: 'Choose a photo or PDF of a receipt' }).count(), 1);
  assert.equal(await page.locator('[data-rp=file]').getAttribute('accept'), 'image/jpeg,image/png,image/webp,image/gif,application/pdf');
  assert.equal(await page.locator('[data-rp=pick]').evaluate((e) => getComputedStyle(e).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--x')), false);
  assert.equal(await page.locator('.rp-primary:visible').count(), 1, 'exactly one amber button');
  assert.match(await text(page, '[data-rp=none]'), /No receipts yet/);
  assert.match(await text(page, '[data-rp=total]'), /No receipts in 2026 yet/);
  assert.ok(!BANNED.test(await page.locator('.rp').innerText()));
});

await scenario('upload: read by the function, shown in an editable row marked Demo data and Check this one; edit, save, totals, stored fields only', async (page) => {
  await open(page);
  const before = apiHits;
  await readOne(page);
  assert.equal(apiHits, before + 1);
  const ed = page.locator('[data-rp=editor]');
  assert.equal(await ed.locator('[data-rp=demo]').innerText(), 'Demo data');
  assert.equal(await ed.locator('[data-rp=check]').innerText(), 'Check this one');
  assert.equal(await ed.locator('[data-rp=f-vendor]').inputValue(), 'Demo Hardware Store (sample)');
  assert.equal(await ed.locator('[data-rp=f-date]').inputValue(), '2026-12-02');
  assert.match(await ed.locator('[data-rp=f-amount]').inputValue(), /^\d+\.\d\d$/);
  assert.equal(await ed.locator('[data-rp=f-property]').inputValue(), 'prop-1');
  assert.equal(await ed.locator('[data-rp=f-category]').inputValue(), 'supplies');
  assert.match(await ed.locator('[data-rp=may-qualify]').innerText(), /^May qualify — ask your accountant/);
  assert.equal(await page.locator('[data-rp=row]').count(), 0, 'nothing is saved before the host confirms');
  await ed.locator('[data-rp=f-vendor]').fill('Corner Hardware'); await ed.locator('[data-rp=f-amount]').fill('42.50'); await ed.locator('[data-rp=f-property]').selectOption('prop-2');
  await ed.locator('[data-rp=save]').click();
  await page.locator('[data-rp=row]').waitFor();
  const row = page.locator('[data-rp=row]');
  assert.match(await row.innerText(), /Corner Hardware[\s\S]*\$42\.50[\s\S]*Dec 2, 2026 · Supplies · Lake Cabin/);
  assert.equal(await row.locator('[data-rp=demo]').count(), 1, 'the row keeps its Demo data label');
  assert.equal(await row.locator('[data-rp=check]').count(), 0, 'checked, so the flag is gone');
  assert.match(await text(page, '[data-rp=total]'), /1 receipt in 2026, \$42\.50 in all/);
  assert.match(await text(page, '[data-rp=totals] table'), /Supplies\s+1\s+\$42\.50/);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'row', 'focus moves to the saved row');
  const s = await stored(page);
  assert.equal(s.length, 1); assert.equal(s[0].amountCents, 4250); assert.equal(s[0].vendor, 'Corner Hardware');
  assert.ok(Object.keys(s[0]).every((k) => ['id', 'date', 'vendor', 'description', 'amountCents', 'currency', 'category', 'tags', 'propertyId', 'source', 'confidence', 'needsReview', 'reasons', 'demo', 'reviewed'].includes(k)), 'fields only');
  assert.ok(JSON.stringify(s).length < 1000, 'no file bytes stored');
  await open(page, 'keep=1'); assert.equal(await page.locator('[data-rp=row]').count(), 1, 'kept across a reload');
});

await scenario('validation: every field is checked, with words, focus on the first and aria-invalid', async (page) => {
  await open(page);
  await page.click('[data-rp=manual]');
  const ed = page.locator('[data-rp=editor]');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'f-date', 'focus goes into the new row');
  await ed.locator('[data-rp=f-date]').fill('2027-01-05');
  await ed.locator('[data-rp=f-amount]').fill('abc'); await ed.locator('[data-rp=f-currency]').fill('US');
  await ed.locator('[data-rp=save]').click();
  assert.match(await text(page, '[data-rp=err-date]'), /has not happened yet/);
  assert.match(await text(page, '[data-rp=err-vendor]'), /Enter the name of the shop/);
  assert.match(await text(page, '[data-rp=err-amount]'), /as a number/);
  assert.match(await text(page, '[data-rp=err-currency]'), /three-letter/);
  assert.equal(await ed.locator('[data-rp=f-date]').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'f-date');
  assert.equal(await page.locator('[data-rp=row]').count(), 0);
  await ed.locator('[data-rp=f-amount]').fill('0'); await ed.locator('[data-rp=save]').click();
  assert.match(await text(page, '[data-rp=err-amount]'), /more than zero/);
  await ed.locator('[data-rp=f-date]').fill('2026-06-01'); await ed.locator('[data-rp=f-vendor]').fill('Fix-It Plumbing'); await ed.locator('[data-rp=f-amount]').fill('$1,250.5'); await ed.locator('[data-rp=f-currency]').fill('usd');
  await ed.locator('[data-rp=f-category]').selectOption('repairs_maintenance'); await ed.locator('[data-rp=f-tags]').fill('Plumbing, Leak');
  await ed.locator('[data-rp=save]').click();
  await page.locator('[data-rp=row]').waitFor();
  assert.match(await text(page, '[data-rp=row]'), /Fix-It Plumbing[\s\S]*\$1,250\.50[\s\S]*Tags: plumbing, leak/);
  const s = (await stored(page))[0]; assert.equal(s.amountCents, 125050); assert.equal(s.currency, 'USD'); assert.equal(s.source, 'manual');
  // cancel discards and returns focus
  await page.click('[data-rp=manual]'); await page.click('[data-rp=cancel]');
  assert.equal(await page.locator('[data-rp=editor]').count(), 0); assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'manual');
});

await scenario('refusals: wrong type and over 3 MB get a plain message and no request is made', async (page) => {
  await open(page);
  const before = apiHits;
  await page.setInputFiles('[data-rp=file]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  assert.match(await text(page, '[data-rp=message]'), /notes\.txt is not a photo or PDF Everyspace can read\. Use a JPEG, PNG, WebP or GIF photo, or a PDF\./);
  await page.setInputFiles('[data-rp=file]', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(3 * 1024 * 1024 + 1) });
  assert.match(await page.locator('[data-rp=message]').nth(1).innerText(), /big\.png is larger than 3 MB\. Take the photo again at a lower quality/);
  assert.equal(apiHits, before, 'nothing was sent');
  assert.equal(await page.locator('[data-rp=editor]').count(), 0);
  await page.setInputFiles('[data-rp=file]', { name: 'ok.png', mimeType: 'image/png', buffer: Buffer.alloc(3 * 1024 * 1024 - 100) }).catch(() => {});
  const all = await page.locator('.rp').innerText(); assert.ok(!BANNED.test(all), `banned: ${BANNED.exec(all)}`);
  await page.locator('[data-rp=dismiss]').first().click(); assert.equal(await page.locator('[data-rp=message]').count() >= 1, true);
});

await scenario('a PDF is accepted; drag and drop works', async (page) => {
  await open(page);
  await page.setInputFiles('[data-rp=file]', { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') });
  await page.locator('[data-rp=editor]').waitFor(); await page.click('[data-rp=cancel]');
  await page.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(64).fill(65)], 'dropped.png', { type: 'image/png' }));
    const z = document.querySelector('[data-rp=drop]');
    z.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.__over = z.classList.contains('rp-over');
    z.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  assert.equal(await page.evaluate(() => window.__over), true);
  await page.locator('[data-rp=editor]').waitFor();
  assert.equal(await page.locator('[data-rp=drop]').evaluate((e) => e.classList.contains('rp-over')), false);
});

for (const mode of ['down', 'none']) {
  await scenario(`reading is not available (${mode}): a plain message and a way to add it by hand`, async (page, rec, ctx) => {
    if (mode === 'down') await ctx.route('**/api/receipt-extract', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }));
    await open(page, mode === 'none' ? 'api=none' : '');
    await page.setInputFiles('[data-rp=file]', png('shop.png'));
    await page.locator('[data-rp=message]').waitFor();
    const t = await text(page, '[data-rp=message]');
    assert.match(t, /Everyspace could not read shop\.png just now\./); assert.ok(!BANNED.test(t), `banned: ${BANNED.exec(t)}`);
    await page.click('[data-rp=by-hand]');
    assert.equal(await page.locator('[data-rp=editor]').count(), 1);
    assert.equal(await page.locator('[data-rp=editor] [data-rp=demo]').count(), 0);
  });
}

await scenario('totals by category and by property, year choice, and the CSV (with a formula-injection vendor)', async (page) => {
  await open(page, 'seed=some');
  assert.match(await text(page, '[data-rp=total]'), /3 receipts in 2026, \$355\.25 in all/);
  const tables = page.locator('[data-rp=totals] table');
  assert.match(await tables.nth(0).innerText(), /Cleaning\s+1\s+\$120\.00/); assert.match(await tables.nth(0).innerText(), /Furnishings and equipment\s+1\s+\$150\.75/);
  assert.match(await tables.nth(1).innerText(), /Maple Street\s+2\s+\$235\.25/); assert.match(await tables.nth(1).innerText(), /Lake Cabin\s+1\s+\$120\.00/);
  assert.equal(await page.locator('[data-rp=row]').count(), 3, 'the list follows the year');
  assert.equal(await page.locator('[data-rp=csv]').innerText(), 'Download CSV for 2026');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-rp=csv]')]);
  assert.equal(dl.suggestedFilename(), 'receipts-2026.csv');
  const csv = fs.readFileSync(await dl.path(), 'utf8'); const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], '"Date","Vendor","Description","Category","Property","Amount","Currency","Source","Needs review"');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith('"2026-03-14","Hardware Hank"') && lines[1].includes('"Maple Street","84.50","USD"'), lines[1]);
  assert.ok(lines[2].includes(`"'=HYPERLINK(""http://evil.example"",""pay"")"`), `formula is defused: ${lines[2]}`);
  assert.ok(lines[3].includes('"Sunny Linens, Inc."') && lines[3].includes('"150.75"'));
  assert.ok(!csv.includes('City Water'), 'only the chosen year');
  await page.selectOption('[data-rp=year]', '2025');
  assert.match(await text(page, '[data-rp=total]'), /1 receipt in 2025, \$60\.00 in all/);
  assert.equal(await page.locator('[data-rp=row]').count(), 1); assert.equal(await page.locator('[data-rp=csv]').innerText(), 'Download CSV for 2025');
  // the row shows the vendor as text, not as a link
  await page.selectOption('[data-rp=year]', '2026');
  assert.equal(await page.locator('.rp a').count(), 0);
  assert.match(await page.locator('.rp-vendor', { hasText: 'HYPERLINK' }).innerText(), /^=HYPERLINK\("http:\/\/evil\.example","pay"\)$/);
});

await scenario('remove asks in a dialog (not confirm), then offers Undo in the status line', async (page, rec) => {
  await open(page, 'seed=some&store=memory');
  const row = page.locator('[data-rp=row]', { hasText: 'Hardware Hank' });
  await row.locator('[data-rp=remove]').click();
  const dlg = page.locator('dialog[open]'); assert.equal(await dlg.count(), 1);
  assert.equal(await page.locator(`#${await dlg.getAttribute('aria-labelledby')}`).innerText(), 'Remove this receipt?');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'keep', 'focus starts on the safe choice');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.equal(await page.locator('[data-rp=row]').count(), 3);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'remove', 'focus returns to the button');
  await row.locator('[data-rp=remove]').click(); await page.click('[data-rp=confirm-remove]');
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.equal(await page.locator('[data-rp=row]').count(), 2);
  assert.match(await text(page, '[data-rp=status]'), /Receipt from Hardware Hank removed\./);
  assert.match(await text(page, '[data-rp=total]'), /2 receipts in 2026, \$270\.75 in all/);
  assert.equal(await page.evaluate(() => window.__all().length), 3);
  await page.click('[data-rp=undo]');
  await page.waitForFunction(() => document.querySelectorAll('[data-rp=row]').length === 3);
  assert.match(await text(page, '[data-rp=status]'), /Receipt put back\./);
  assert.match(await text(page, '[data-rp=total]'), /3 receipts in 2026, \$355\.25/);
  assert.equal(await page.evaluate(() => window.__all().length), 4);
});

await scenario('editing a saved receipt: Edit, change, Save; Cancel puts the row back', async (page) => {
  await open(page, 'seed=some');
  const row = page.locator('[data-rp=row]', { hasText: 'Hardware Hank' });
  await row.locator('[data-rp=edit]').click();
  const ed = page.locator('[data-rp=editor]'); assert.equal(await ed.locator('[data-rp=f-vendor]').inputValue(), 'Hardware Hank');
  await ed.locator('[data-rp=cancel]').click();
  assert.equal(await page.locator('[data-rp=editor]').count(), 0); assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'edit');
  await page.locator('[data-rp=row]', { hasText: 'Hardware Hank' }).locator('[data-rp=edit]').click();
  await ed.locator('[data-rp=f-amount]').fill('100'); await ed.locator('[data-rp=save]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-rp=editor]').length === 0);
  assert.match(await text(page, '[data-rp=total]'), /3 receipts in 2026, \$370\.75 in all/);
  assert.equal((await stored(page)).find((r) => r.id === 'a1').amountCents, 10000);
});

await scenario('Print or save as PDF: a clean summary is shown only for print, with the notes', async (page) => {
  await open(page, 'seed=some');
  assert.equal(await page.locator('[data-rp=print]').isVisible(), false, 'hidden on screen');
  await page.click('[data-rp=print-btn]');
  assert.equal(await page.evaluate(() => window.__printed), 1);
  await page.evaluate(() => document.documentElement.classList.add('rp-printing'));
  await page.emulateMedia({ media: 'print' });
  const p = page.locator('[data-rp=print]');
  assert.equal(await p.isVisible(), true);
  const t = await p.innerText();
  assert.match(t, /Receipts for 2026/); assert.match(t, /Maple Street: \$235\.25 \(2\)/); assert.match(t, /Cleaning: \$120\.00/); assert.match(t, /not tax advice/); assert.match(t, /May qualify — ask your accountant/);
  assert.equal(await page.locator('[data-rp=csv]').isVisible(), false, 'the controls are not printed');
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('[data-rp=print]')).position === 'absolute'));
});

await scenario('Print total: receipts in other currencies are listed but said to be left out of the total', async (page) => {
  await open(page, 'seed=mixed');
  assert.match(await text(page, '[data-rp=total]'), /3 receipts in 2026, \$355\.25 in all\. 2 receipts in other currencies are listed below but not in this total, which counts USD only\./);
  await page.evaluate(() => document.documentElement.classList.add('rp-printing'));
  await page.emulateMedia({ media: 'print' });
  const t = await page.locator('[data-rp=print]').innerText();
  assert.match(t, /3 receipts, \$355\.25 in all\. 2 receipts in other currencies are listed below but not in this total, which counts USD only\./);
  assert.match(t, /Paris Plomberie/, 'the list still shows the euro receipts');
  await open(page, 'seed=some'); await page.evaluate(() => document.documentElement.classList.add('rp-printing'));
  assert.doesNotMatch(await page.locator('[data-rp=print]').innerText(), /other currencies/, 'nothing is said when nothing is left out');
});

await scenario('keyboard only: the file input opens the chooser, a row is checked and saved, a receipt is removed', async (page) => {
  await open(page, 'seed=some&store=memory');
  let n = 0;
  while (n++ < 12 && !(await page.evaluate(() => document.activeElement?.dataset?.rp === 'file'))) await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'file');
  assert.equal(await page.locator('[data-rp=pick]').evaluate((e) => getComputedStyle(e).outlineStyle), 'solid', 'the label shows the focus');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
  await chooser.setFiles(png());
  await page.locator('[data-rp=editor]').waitFor();
  await page.focus('[data-rp=f-vendor]'); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Keyboard Shop');
  await page.keyboard.press('Tab'); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('19.99');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('[data-rp=editor]'));
  assert.equal(await page.evaluate(() => window.__all().some((r) => r.vendor === 'Keyboard Shop' && r.amountCents === 1999)), true);
  await page.focus('[data-rp=remove]'); await page.keyboard.press('Enter');
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement?.dataset?.rp), 'confirm-remove');
  await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.querySelector('dialog'));
  await page.focus('[data-rp=undo]'); await page.keyboard.press('Enter');
  await waitStatus(page, /put back/);
});

for (const scheme of ['light', 'dark']) {
  await scenario(`axe: zero violations in ${scheme} (list, an open editor with errors, the remove dialog); targets and text size`, async (page) => {
    await open(page, 'seed=some');
    await axe(page, `${scheme} list`); await targets(page, `${scheme} list`);
    await readOne(page);
    await page.fill('[data-rp=editor] [data-rp=f-vendor]', ''); await page.click('[data-rp=save]');
    await axe(page, `${scheme} editor with errors`); await targets(page, `${scheme} editor`);
    await page.click('[data-rp=cancel]');
    await page.locator('[data-rp=remove]').first().click();
    await axe(page, `${scheme} dialog`);
  }, { colorScheme: scheme });
  await scenario(`axe: the empty state and a message in ${scheme}`, async (page) => {
    await open(page);
    await page.setInputFiles('[data-rp=file]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await axe(page, `${scheme} empty`); await targets(page, `${scheme} empty`);
  }, { colorScheme: scheme });
}

for (const width of [320, 390]) {
  await scenario(`no horizontal scroll at ${width}px, with the list, an editor and the dialog`, async (page) => {
    await open(page, 'seed=some');
    assert.ok((await hscroll(page)) <= 0, 'list');
    await readOne(page);
    assert.ok((await hscroll(page)) <= 0, 'editor');
    await targets(page, `${width}px`);
    await page.click('[data-rp=cancel]');
    await page.locator('[data-rp=remove]').first().click();
    assert.ok((await hscroll(page)) <= 0, 'dialog');
    const box = await page.locator('dialog').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5);
  }, { viewport: { width, height: 800 } });
}

if (SHOTS) {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [name, viewport] of [['desktop', { width: 1280, height: 1500 }], ['mobile', { width: 390, height: 1900 }]]) {
    const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort()));
    await open(page, 'seed=some');
    await page.setInputFiles('[data-rp=file]', png()); await page.locator('[data-rp=editor]').waitFor();
    await page.screenshot({ path: path.join(SHOTS, `31-receipts-${name}.jpg`), type: 'jpeg', quality: 82 });
    await ctx.close();
  }
}

await browser.close(); server.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.error(failures.join('\n\n')); process.exit(1); }
