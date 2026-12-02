// Open nights on Today and Receipts under Earnings, inside the real Host Console (fully mocked backend, nothing leaves the machine).
// Run: bun tests/host-panels.e2e.mjs
import { Backend, populated, empty, makeEnv, check, now, iso, DAY } from './support/host-harness.mjs';

const env = await makeEnv(); const { PAGE, open, goTab } = env;
const apiHits = [];
// The /api routes are absent here (like GitHub Pages): the server answers 404 for them. A second context answers them, to count AI calls.
const withApi = (page) => page.route('**/api/*', (route) => { apiHits.push(new URL(route.request().url()).pathname); route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, demo: true, data: { explanations: [{ index: 0, text: 'Because it is open.' }] } }) }); });
const openNights = (page) => page.locator('[data-yield] .yp');
const withTwoProperties = () => { const d = populated(); d.properties.push({ id: 'p2', title: 'Lake Cabin', address: '2 Lake', city: 'Tahoe', timezone: 'America/Los_Angeles', created_at: iso(now - 8e9) });
  d.spaces.push({ id: 's9', property_id: 'p2', parent_space_id: null, category: 'entire_home', title: 'Cabin', quantity: 1, created_at: iso(now - 5e9) }); return d; };
try {
  // Today: Open nights after the reservations and before the assistant; the page still has five tabs
  {
    const b = new Backend(populated()); b.db.activity_events = [];
    const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('[data-yield] .yp h2');
    check(await page.locator('.tabs button').count() === 5, 'still five tabs');
    const order = await page.evaluate(() => { const q = (s) => document.querySelector(s); const pos = (e) => e ? e.getBoundingClientRect().top + scrollY : Infinity;
      const res = [...document.querySelectorAll('h2')].find((h) => /Your reservations/.test(h.textContent)); const setup = [...document.querySelectorAll('h2')].find((h) => /Finish setting up/.test(h.textContent)); const ass = [...document.querySelectorAll('h2')].find((h) => /Assistant/.test(h.textContent));
      return { setup: pos(setup), yp: pos(q('[data-yield]')), res: pos(res), ass: pos(ass) }; });
    check(order.yp < order.res && order.res < order.ass, `Open nights sits before the reservations and the assistant (${JSON.stringify(order)})`);
    check(/Open nights/.test(await openNights(page).innerText()), 'the Open nights panel shows on Today');
    check(await page.locator('[data-yield-property]').count() === 0, 'one property: no property picker');
    check(!/\bnull\b|undefined|NaN/.test(await openNights(page).innerText()), 'the panel shows no "null", "undefined" or "NaN" text (it once appended a missing section as the word null)');
    // activity: the gap list was recorded, once, with counts only
    await page.waitForTimeout(300);
    const posts = b.log.filter((l) => l.method === 'POST' && l.path === '/rest/v1/activity_events').map((l) => JSON.parse(l.body));
    check(posts.length === 1 && posts[0].kind === 'gap_detected' && posts[0].property_id === 'p1' && typeof posts[0].meta.count === 'number' && /^[a-z][a-z0-9_-]*$/.test(posts[0].feature), `a gap list shown is recorded once with counts only (${JSON.stringify(posts)})`);
    await goTab(page, 'calendar'); await goTab(page, 'today'); await page.waitForTimeout(300);
    check(b.log.filter((l) => l.method === 'POST' && l.path === '/rest/v1/activity_events').length === 1, 'going back to Today does not record it again');
    // a draft is recorded
    const draft = page.locator('[data-yield] [data-yp=draft]').first();
    if (await draft.count()) { await draft.click(); await page.waitForSelector('dialog.yp-dialog[open]'); await page.waitForTimeout(300);
      const kinds = b.log.filter((l) => l.path === '/rest/v1/activity_events').map((l) => JSON.parse(l.body).kind);
      check(kinds.includes('listing_draft'), `a prepared draft is recorded (${kinds})`); await page.keyboard.press('Escape'); }
    else check(true, 'no draft button for this data (skipped)');
    await context.close();
  }
  // several properties: a picker; choosing another one shows its own nights
  {
    const { context, page } = await open(new Backend(withTwoProperties())); await page.goto(PAGE); await page.waitForSelector('[data-yield-property]');
    check(await page.locator('[data-yield-property] option').count() === 2, 'several properties: a picker with each one');
    check(/Maple House/.test(await openNights(page).innerText()), 'the first property is shown');
    await page.selectOption('[data-yield-property]', 'p2'); await page.waitForFunction(() => /Lake Cabin/.test(document.querySelector('[data-yield] .yp')?.innerText ?? ''));
    check(await page.locator('[data-yield-property]').inputValue() === 'p2', 'the picker keeps the choice after the redraw');
    await context.close();
  }
  // a calendar not connected: the panel's button goes to Listings
  {
    const d = populated(); d.reservations = []; d.calendar_imports = [];
    const { context, page } = await open(new Backend(d)); await page.goto(PAGE); await page.waitForSelector('[data-yp=connect]');
    await page.click('[data-yp=connect]'); await page.waitForSelector('.tabs [aria-current=page]:has-text("Listings")');
    check(await page.evaluate(() => location.hash) === '#listings', 'Connect a calendar goes to the Listings tab');
    await context.close();
  }
  // Explain with the routes present: not recorded by the page (the server records AI calls); with the routes absent (404): silent
  {
    const b = new Backend(populated()); const { context, page } = await open(b, { install: withApi }); await page.goto(PAGE); await page.waitForSelector('[data-yp=explain]');
    await page.locator('[data-yp=explain]').first().click(); await page.waitForSelector('[data-yp=explanation]:not([hidden])'); await page.waitForTimeout(300);
    check(apiHits.includes('/api/gap-explain'), 'Explain calls /api/gap-explain');
    const kinds = b.log.filter((l) => l.path === '/rest/v1/activity_events').map((l) => JSON.parse(l.body));
    check(!kinds.some((k) => k.kind === 'ai_call'), `the page does not record AI calls itself: the server does, with the service role (${JSON.stringify(kinds.map((k) => k.kind))})`);
    check(kinds.every((k) => ['gap_detected', 'listing_draft', 'receipt_uploaded'].includes(k.kind)), 'every kind the page writes is one the database policy allows');
    await context.close();
    const b2 = new Backend(populated()); const c2 = await open(b2); await c2.page.goto(PAGE); await c2.page.waitForSelector('[data-yp=explain]');
    await c2.page.locator('[data-yp=explain]').first().click(); await c2.page.waitForSelector('[data-yp=explanation]:not([hidden])');
    check(await c2.page.locator('[data-yield] [data-yp=explanation]:not([hidden])').first().innerText() !== '', 'without /api routes the built-in explanation is shown');
    check(!b2.log.some((l) => l.path === '/rest/v1/activity_events' && /ai_call/.test(l.body ?? '')), 'and no AI call is recorded');
    env.expected(/status of (404|405)/);
    await c2.context.close();
  }
  // the activity table missing (production): one try, then nothing, and the page shows nothing about it
  {
    const b = new Backend(populated()); delete b.db.activity_events; const { context, page } = await open(b);
    await page.goto(PAGE); await page.waitForSelector('[data-yield] .yp h2'); await page.waitForTimeout(400);
    await goTab(page, 'earnings'); await goTab(page, 'today'); await page.click('[data-yp=draft]'); await page.waitForTimeout(400); await page.keyboard.press('Escape');
    check(b.log.filter((l) => l.path === '/rest/v1/activity_events').length === 1, 'a missing activity table is tried once and then left alone');
    check(!/activity|relation|42P01/i.test(await page.locator('main').innerText()) && await page.locator('.toast:visible').count() === 0, 'no message about it on the page');
    env.expected(/status of 404/);
    await context.close();
  }
  // the module fails to download: Today still works
  {
    const { context, page } = await open(new Backend(populated()), { install: (p) => p.route('**/host/*-panel.js', (r) => r.abort()) });
    await page.goto(PAGE); await page.waitForSelector('h1:has-text("Hi Test")'); await page.waitForTimeout(500);
    check(await page.locator('[data-yield]').count() === 0 && await page.locator('main').innerText().then((t) => /Your reservations/.test(t)), 'if the panel cannot be loaded, Today works without it');
    await goTab(page, 'earnings'); check(await page.locator('[data-receipts-mount] .rp').count() === 0 && await page.locator('main h1').innerText() === 'Earnings', 'and Earnings works without the receipts panel');
    env.errors.length = 0; // aborted module requests are logged by the browser
    await context.close();
  }
  // Earnings: a useful empty state, and receipts under it
  {
    const b = new Backend(populated()); b.db.earnings_ledger = []; const { context, page } = await open(b); await page.goto(PAGE); await goTab(page, 'earnings'); await page.waitForSelector('[data-receipts-mount] .rp');
    const t = await page.locator('main').innerText();
    check(/No payouts yet\. Calendar links carry dates, not payout amounts/.test(t) && /receipts below/.test(t), 'the empty Earnings says why there is nothing and points to receipts');
    check(/Receipts/.test(await page.locator('[data-receipts-mount]').innerText()), 'the Receipts panel is under the earnings');
    await page.click('[data-rp=manual]'); await page.waitForTimeout(200);
    const form = page.locator('[data-receipts-mount] form').first();
    check(await form.count() >= 1, 'add a receipt by hand opens the form');
    await context.close();
  }
  // a receipt added is recorded
  {
    const b = new Backend(populated()); const { context, page } = await open(b); await page.goto(PAGE); await goTab(page, 'earnings'); await page.waitForSelector('[data-receipts-mount] .rp');
    await page.click('[data-rp=manual]');
    const f = page.locator('[data-receipts-mount] form').first();
    const fill = async (sel, v) => { const e = f.locator(sel).first(); if (await e.count()) await e.fill(v); };
    await fill('[data-rp=f-vendor]', 'Hardware Hank'); await fill('[data-rp=f-amount]', '84.50'); await fill('[data-rp=f-date]', '2026-12-01');
    await f.locator('[data-rp=save]').click(); await page.waitForTimeout(500);
    const kinds = b.log.filter((l) => l.path === '/rest/v1/activity_events').map((l) => JSON.parse(l.body).kind);
    check(kinds.includes('receipt_uploaded'), `a receipt added is recorded (${kinds})`);
    await context.close();
  }
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await env.finish(); }
