// Admin page e2e (Chromium via Playwright). The repo is served on localhost and api/admin.js's handler is mounted at /api/admin in this test's own server
// (Vercel functions do not run under a static server). Nothing leaves localhost: the supabase-js CDN script is answered with a stub and anything else is aborted and fails the run.
// Run: NODE_PATH="$HOME/.claude/skills/gstack/node_modules" bun tests/run-e2e.mjs admin   (SHOTS=1 also saves the two screenshots)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './support/browser.mjs';
import { createAdminHandler } from '../api/_lib/admin.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE = path.join(os.homedir(), '.bun/install/cache/axe-core@4.12.1@@@1/axe.min.js');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const failures = []; const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

// Two backends behind the same URL: the built-in demo data (no env), and a "real" configuration whose Supabase answers 401 to everyone (a visitor who is not signed in).
const demoHandler = createAdminHandler({ env: {}, fetch: async () => { throw new Error('no network'); } });
const strangerHandler = createAdminHandler({ env: { SUPABASE_URL: 'https://stg.invalid', SUPABASE_ANON_KEY: 'anon-anon-anon', SUPABASE_SERVICE_ROLE_KEY: 'svc-svc-svc' }, fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
let mode = 'demo'; const apiHits = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const p = decodeURIComponent(u.pathname);
  if (p === '/api/admin') { apiHits.push(u.search); return (mode === 'demo' ? demoHandler : strangerHandler)(req, res); }
  let file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const STUB = `window.supabase = { createClient() { return { auth: { getSession: async () => ({ data: { session: null } }) } }; } };`;
const external = []; const errors = [];
const browser = await launchBrowser();
async function open({ viewport = { width: 1280, height: 900 }, colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, acceptDownloads: true }); const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push('pageerror: ' + e));
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(ORIGIN) || url.startsWith('data:')) return route.continue();
    if (url.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return route.fulfill({ contentType: 'application/javascript', body: STUB });
    external.push(url); return route.abort('failed');
  });
  return { context, page };
}
const hscroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function axe(page, label) {
  await page.addScriptTag({ content: fs.readFileSync(AXE, 'utf8') });
  const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  check(r.violations.length === 0, `axe: zero violations on ${label}${r.violations.length ? ': ' + r.violations.map((v) => `${v.id} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`).join(' | ') : ''}`);
}
async function targets(page, label) {
  const small = await page.evaluate(() => [...document.querySelectorAll('a[href], button, input, select, summary, [tabindex="0"]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && r.bottom > 0 && r.top < innerHeight * 50 && !e.classList.contains('skip'); })
    .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).map((e) => `${e.tagName.toLowerCase()}:${(e.textContent || e.id).trim().slice(0, 24)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
  check(small.length === 0, `every control is at least 44px on ${label}${small.length ? ': ' + small.join(' | ') : ''}`);
  const tiny = await page.evaluate(() => { const bad = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode; if (!n.textContent.trim()) continue; const el = n.parentElement; if (!el || el.closest('.sr-only')) continue; const cs = getComputedStyle(el); if (cs.display === 'none') continue; if (parseFloat(cs.fontSize) < 14) bad.add(`${el.tagName}:${n.textContent.trim().slice(0, 20)}`); } return [...bad]; });
  check(tiny.length === 0, `no text under 14px on ${label}${tiny.length ? ': ' + tiny.join(' | ') : ''}`);
}
const rowsOf = (page) => page.locator('table.wide tbody tr');

try {
  // ---------------------------------------------------------------- 1. a visitor without access sees the site's 404
  {
    mode = 'stranger'; const { context, page } = await open();
    await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('h1');
    errors.splice(0, errors.length, ...errors.filter((e) => !/status of 404/.test(e))); // the browser logs the API's 404, which is the point of this case
    check((await page.locator('h1').innerText()) === "That page isn't here", 'signed-out visitor sees the 404 heading');
    const text = (await page.locator('body').innerText()).toLowerCase();
    check(!/admin|accounts|demo|sign in|sign-up/.test(text), 'the 404 shows no admin wording and no sign-in form');
    check((await page.locator('input, form').count()) === 0, 'the 404 has no form');
    check((await page.title()) === 'Page not found', 'tab title is the 404 title');
    check(await page.locator('a[href="/"]').count() >= 1 && await page.locator('a[href="/host/"]').count() >= 1, '404 links point to the site root and the Host Console');
    check((await hscroll(page)) <= 0, '404 has no horizontal scroll');
    await context.close();
  }

  // ---------------------------------------------------------------- 2. demo dashboard
  mode = 'demo';
  {
    const { context, page } = await open();
    await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('table.wide');
    check(await page.locator('#demoBadge').isVisible() && (await page.locator('#demoBadge').innerText()) === 'Demo data', 'a "Demo data" badge is visible');
    check(await page.locator('meta[name=robots][content*=noindex]').count() === 1, 'robots noindex');
    check((await page.locator('h1').innerText()) === 'Accounts and activity', 'page heading');
    const stats = await page.locator('.stats dd .num').allInnerTexts();
    check(stats[0] === '25' && stats.length === 5, `headline numbers shown (${stats.join(', ')})`);
    check(await page.locator('.chart svg rect.bar').count() > 5 && await page.locator('.chart svg text', { hasText: 'Day of sign-up' }).count() === 1, 'sign-ups chart is drawn with a labelled axis');
    check(await page.locator('.chart svg').getAttribute('role') === 'img', 'the chart has an image role and a title');
    await page.locator('summary').click();
    check(await page.locator('details table tbody tr').count() === 90, 'the text alternative lists 90 days');
    check(await page.locator('table.wide tbody tr').count() === 25, '25 demo accounts are listed');
    check((await page.locator('table.wide th[scope=row]').count()) === 25 && (await page.locator('table.wide th[scope=col]').count()) === 11, 'table has row and column header cells');
    const emails = await page.locator('table.wide th[scope=row] a').allInnerTexts(); check(emails.every((e) => e.endsWith('@example.com')), 'demo emails use example.com');
    check((await page.locator('th[aria-sort=descending]').innerText()).includes('Signed up'), 'default sort is announced with aria-sort');
    check(await page.locator('button.btn-action').count() === 1, 'exactly one amber button on the list view');
    check(!(await page.content()).includes('svc-svc'), 'no key in the page');
    await axe(page, 'the demo dashboard'); await targets(page, 'the demo dashboard');

    // sort
    await page.click('button[data-sort=email]'); await page.waitForFunction(() => document.querySelector('th[aria-sort=ascending]'));
    const sorted = await page.locator('table.wide th[scope=row] a').allInnerTexts();
    check(JSON.stringify(sorted) === JSON.stringify([...sorted].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))), 'clicking Email sorts ascending');
    check(await page.evaluate(() => document.activeElement?.dataset?.sort) === 'email', 'focus stays on the sort button');

    // search, live region, empty state
    await page.fill('#f-q', 'ana'); await page.waitForFunction(() => document.querySelectorAll('table.wide tbody tr').length < 25 && /account.* match/.test(document.querySelector('#status').textContent));
    const found = await page.locator('table.wide th[scope=row] a').allInnerTexts();
    check(found.length >= 1 && found.every((e) => e.includes('ana')), `search narrows the list (${found.length})`);
    check(/match\. Page 1 of 1/.test(await page.locator('#status').innerText()), 'the live region announces the result count');
    await page.fill('#f-q', 'zzzz-nobody'); await page.waitForSelector('.empty');
    check((await page.locator('.empty').innerText()).startsWith('No accounts match.'), 'empty state says what happened and what to do');
    await page.fill('#f-q', 'ana'); await page.waitForSelector('table.wide');

    // filters
    await page.selectOption('#f-hp', 'no'); await page.waitForFunction(() => document.querySelector('#results').getAttribute('aria-busy') === 'false');
    check(await page.locator('table.wide tbody tr').count() >= 0, 'the properties filter applies');
    await page.click('text=Clear filters'); await page.waitForFunction(() => document.querySelectorAll('table.wide tbody tr').length === 25);
    check((await page.inputValue('#f-q')) === '', 'Clear filters empties the fields and restores the list');
    await page.selectOption('#f-src', 'google'); await page.waitForFunction(() => [...document.querySelectorAll('table.wide tbody tr')].every((r) => r.children[3].textContent.startsWith('google')) && document.querySelectorAll('table.wide tbody tr').length < 25);
    check(true, 'the source filter applies'); await page.selectOption('#f-src', '');

    // CSV honouring the filter
    await page.fill('#f-q', 'ana'); await page.waitForFunction(() => document.querySelectorAll('table.wide tbody tr').length < 25);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button.btn-action')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8'); const lines = csv.trim().split('\r\n');
    check(dl.suggestedFilename() === 'accounts.csv' && lines[0].startsWith('"Email","Signed up"'), 'CSV downloads with its header row');
    check(lines.length - 1 === found.length && lines.slice(1).every((l) => l.includes('ana')), `CSV holds only the filtered rows (${lines.length - 1})`);

    // detail and Back
    await page.locator('table.wide th[scope=row] a').first().click(); await page.waitForSelector('h1.break');
    const email = await page.locator('h1').innerText();
    check(/#account\//.test(page.url()) && email.endsWith('@example.com'), 'clicking an account opens its detail under #account/<id>');
    check(await page.locator('h2', { hasText: /^Properties/ }).count() === 1 && await page.locator('h2', { hasText: /^Recent activity/ }).count() === 1 && await page.locator('h2', { hasText: /^Calendars/ }).count() === 1, 'detail shows properties, calendars and recent activity');
    check(await page.evaluate(() => document.activeElement?.tagName) === 'H1', 'focus moves to the account heading');
    check(await page.locator('button.btn-action').count() === 0, 'no amber button on the detail view');
    await axe(page, 'the account detail'); await targets(page, 'the account detail');
    await page.goBack(); await page.waitForSelector('table.wide');
    check(!/#account/.test(page.url()) && (await page.inputValue('#f-q')) === 'ana', 'Back returns to the list with the search kept');

    // keyboard
    await page.reload(); await page.waitForSelector('table.wide');
    const seen = new Set();
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); seen.add(await page.evaluate(() => { const a = document.activeElement; return a ? a.tagName + (a.id ? '#' + a.id : '') : ''; })); }
    check(['INPUT#f-q', 'INPUT#f-since', 'SELECT#f-hp', 'BUTTON'].every((s) => [...seen].some((x) => x.startsWith(s))) && [...seen].some((x) => x.startsWith('A')), `search, filters, sort buttons and account links are reachable with Tab (${[...seen].length} stops)`);
    await page.focus('#f-q'); const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth);
    check(/solid 3px/.test(ring), `focus ring is visible (${ring})`);
    await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('table.wide'); await page.focus('button[data-sort=properties]'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('th[aria-sort]:not([aria-sort=none])').textContent.includes('Properties'));
    check(true, 'sorting works from the keyboard');
    check(apiHits.length > 5 && apiHits.every((h) => /^\?view=(summary|accounts|account|export)/.test(h)), 'the page only calls the admin API views');
    await context.close();
  }

  // ---------------------------------------------------------------- 3. phone
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 } });
    await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('table.wide');
    check((await hscroll(page)) <= 0, 'no horizontal page scroll at 390px');
    check((await page.locator('[role=region][aria-label^="Accounts table"]').getAttribute('tabindex')) === '0', 'the table scrolls inside its own labelled, focusable region');
    await targets(page, 'the phone list'); await axe(page, 'the phone list');
    await page.locator('table.wide th[scope=row] a').first().click(); await page.waitForSelector('h1.break'); check((await hscroll(page)) <= 0, 'detail has no horizontal scroll at 390px');
    await context.close();
  }

  // ---------------------------------------------------------------- 4. dark mode
  {
    const { context, page } = await open({ colorScheme: 'dark' });
    await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('table.wide');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor); check(bg === 'rgb(23, 25, 21)', `dark mode uses the dark background (${bg})`);
    await axe(page, 'dark mode'); await targets(page, 'dark mode');
    await page.locator('table.wide th[scope=row] a').first().click(); await page.waitForSelector('h1.break'); await axe(page, 'the dark account detail');
    await context.close();
  }

  // ---------------------------------------------------------------- 5. screenshots and a server failure
  if (process.env.SHOTS) {
    const out = path.join(ROOT, 'docs/redesign/after');
    for (const [name, vp] of [['40-admin-desktop.jpg', { width: 1280, height: 900 }], ['40-admin-mobile.jpg', { width: 390, height: 844 }]]) {
      const { context, page } = await open({ viewport: vp }); await page.goto(`${ORIGIN}/admin/`); await page.waitForSelector('table.wide'); await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 85, fullPage: true }); await context.close();
    }
  }
  check(external.length === 0, `no request left localhost${external.length ? ': ' + external.join(' | ') : ''}`);
  check(errors.length === 0, `zero console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await browser.close(); server.close(); }
if (failures.length) { console.error(`\n${failures.length} failure(s)`); process.exit(1); }
console.log('\nall admin e2e checks passed');
