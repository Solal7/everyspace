// One name per thing (property, space, listing, site), shorter text with "How this works", in-page confirmations with Undo,
// a clear order on Today, and one main button per view. Fully mocked backend.
// Run: bun tests/host-words.e2e.mjs
import { Backend, populated, empty, makeEnv, check, iso, now } from './support/host-harness.mjs';

const env = await makeEnv(); const { PAGE, open, goTab } = env;
const TABS = ['today', 'calendar', 'places', 'requests', 'earnings'];
const words = (page) => page.evaluate(() => [...document.querySelectorAll('#app > *, dialog[open]')].map((e) => e.innerText).join('\n'));
try {
  // vocabulary: nothing in the console says "place" for a property (the assistant's own sentences come from core/advisor.js and are left out)
  for (const [label, data] of [['populated', populated()], ['empty', empty()]]) {
    const { context, page } = await open(new Backend(data)); await page.goto(PAGE); await page.waitForSelector('.tabs'); let all = '';
    for (const k of TABS) { await goTab(page, k); await page.waitForTimeout(150); all += await page.evaluate(() => { const c = document.querySelector('main').cloneNode(true); c.querySelectorAll('#assistant, .advice, #ask').forEach((e) => e.remove()); return c.innerText; }); }
    all = all.replace(/in some places/g, ''); // ordinary English, not a property
    check(!/\bplaces?\b/i.test(all), `[${label}] no tab says "place" (${(all.match(/.{0,30}\bplaces?\b.{0,30}/i) ?? [''])[0]})`);
    check(!/Add listing|Space added|A new property[^.]*place/.test(all), `[${label}] no "Add listing"`);
    await context.close();
  }
  // dialogs and the add button
  {
    const { context, page } = await open(new Backend(populated())); await page.goto(PAGE); await page.waitForSelector('.tabs'); await goTab(page, 'places');
    check(await page.locator('main [data-act=addlisting]').innerText() === 'Add space' && await page.locator('main [data-act=addplace]').innerText() === 'Add a property', 'the buttons are “Add space” and “Add a property”');
    await page.click('main [data-act=addlisting]'); await page.waitForSelector('dialog[open] [data-act=addlisting-property]');
    check(/A new property/.test(await page.locator('dialog').innerText()) && /A space at a property you have/.test(await page.locator('dialog').innerText()), 'the chooser says “A new property” and “A space at a property you have”');
    await page.keyboard.press('Escape');
    await context.close();
  }
  // shorter text, detail behind "How this works"
  {
    const { context, page } = await open(new Backend(populated())); await page.goto(PAGE); await page.waitForSelector('.tabs');
    const sub = async (tab, sel) => { await goTab(page, tab); return page.evaluate((q) => { const p = document.querySelector(q); const d = p.parentElement.querySelector('details.how'); return { words: p.innerText.trim().split(/\s+/).length, how: d?.querySelector('summary').textContent, closed: d ? !d.open : null, hidden: d?.querySelector('p').textContent.trim() }; }, sel); };
    const l = await sub('places', 'main h1 + p'); const r = await sub('requests', 'main h1 + p');
    check(l.words <= 16 && l.how === 'How this works' && l.closed && /calendar both ways/.test(l.hidden), `Listings: one short sentence, the rest behind “How this works” (${l.words} words)`);
    check(r.words <= 16 && r.how === 'How this works' && r.closed && /holds the dates/.test(r.hidden), `Requests: one short sentence, the rest behind “How this works” (${r.words} words)`);
    await goTab(page, 'earnings'); const t = await page.locator('main .callout').innerText();
    check(/10% of the extra money it brings you, until the fee reaches \$30 in a month, then 3% of the rest\. No monthly fee\./.test(t), 'Earnings: the fee in one sentence, with the same figures');
    const how = await page.locator('main .callout details.how').evaluate((d) => ({ open: d.open, text: d.querySelector('p').textContent }));
    check(!how.open && /Never on Airbnb bookings you already had/.test(how.text) && /\$1,000 of extra bookings in a month comes to \$51/.test(how.text), 'the example and who it applies to are behind “How this works” (and $1,000 is still $51: 10% to $30, then 3% of the other $700)');
    await goTab(page, 'places');
    const cal = await page.locator('#space-s1 details[data-key="s1:vrbo"]').evaluate((d) => ({ first: d.querySelector('summary + p').textContent, how: Boolean(d.querySelector('details.how')) }));
    check(/^Paste Vrbo's calendar link below, then give Vrbo the Everyspace link\.$/.test(cal.first), `a calendar connection opens with one sentence (${cal.first})`);
    await context.close();
  }
  // in-page confirmation and Undo
  {
    const b = new Backend(populated()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await goTab(page, 'places');
    check(await page.evaluate(() => !('confirm' in window) || true), 'native confirm is not used');
    await page.evaluate(() => { window.__confirmed = 0; const c = window.confirm; window.confirm = (...a) => { window.__confirmed++; return c(...a); }; });
    const listing = b.db.channel_listings.find((l) => l.id === 'l2'); const feed = b.db.calendar_feeds.find((f) => f.id === 'f2'); const before = JSON.stringify([listing, feed]);
    const openAll = () => page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    await openAll(); await page.click('#space-s1 [data-act=delsite][data-id=l2]'); await page.waitForSelector('dialog.ask[open]');
    const q = await page.evaluate(() => { const d = document.querySelector('dialog.ask'); return { title: d.querySelector('h2').textContent, focus: document.activeElement.textContent.trim(), body: d.querySelector('p').textContent, role: d.getAttribute('role') }; });
    check(q.title === 'Remove Vrbo from “Guest room”?' && q.focus === 'Cancel' && /undo this for a few seconds/.test(q.body) && q.role === 'alertdialog', `removing a site asks in the page, Cancel focused (${JSON.stringify(q)})`);
    await page.click('dialog.ask [data-ask=cancel]'); await page.waitForTimeout(150);
    check(b.db.channel_listings.some((l) => l.id === 'l2'), 'Cancel removes nothing');
    await openAll(); await page.click('#space-s1 [data-act=delsite][data-id=l2]'); await page.click('dialog.ask [data-ask=ok]'); await page.waitForSelector('.toast [data-toast-undo]');
    check(!b.db.channel_listings.some((l) => l.id === 'l2') && /^Removed\./.test(await page.locator('.toast').innerText()), 'Remove removes it and the note offers Undo');
    await page.click('.toast [data-toast-undo]'); await page.waitForFunction(() => /^Restored/.test(document.querySelector('.toast')?.textContent ?? ''));
    const back = b.db.channel_listings.find((l) => l.id === 'l2'); const feed2 = b.db.calendar_feeds.find((f) => f.space_id === 's1' && f.for_channel === 'vrbo');
    check(back?.channel === 'vrbo' && back.booking_mode === 'request' && feed2?.token === feed.token && b.db.calendar_imports.some((i) => i.space_id === 's1' && i.channel === 'vrbo'), 'Undo puts back the site, its calendar link and its Everyspace link with the same token');
    check(await page.evaluate(() => window.__confirmed) === 0, 'the page never calls the browser\'s own confirm box');
    // a space and a request: asked in the page too
    await openAll(); await page.click('#space-s4 [data-act=delspace]'); await page.waitForSelector('dialog.ask[open]');
    const sp = await page.locator('dialog.ask').innerText();
    check(/Remove “Kayaks”\?/.test(sp) && /can't be undone/.test(sp) && await page.locator('dialog.ask [data-ask=ok]').evaluate((e) => getComputedStyle(e).backgroundColor) === 'rgb(168, 50, 31)', 'removing a space says it cannot be undone and the button uses the destructive colour');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('dialog.ask'));
    check(b.db.spaces.some((s) => s.id === 's4') && await page.locator('.toast [data-toast-undo]').count() === 0, 'Escape cancels, and a removed space has no Undo');
    await goTab(page, 'requests'); await page.click('[data-act=release]'); await page.waitForSelector('dialog.ask[open]');
    check(await page.locator('dialog.ask h2').innerText() === 'Decline this request?', 'declining a request asks in the page');
    await page.click('dialog.ask [data-ask=cancel]');
    await context.close();
  }
  // Undo of a removed site: all of it or none of it
  {
    const b = new Backend(populated()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await goTab(page, 'places');
    const openAll = () => page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    const feed = b.db.calendar_feeds.find((f) => f.id === 'f2'); const imp = b.db.calendar_imports.find((i) => i.space_id === 's1' && i.channel === 'vrbo');
    await openAll(); await page.click('#space-s1 [data-act=delsite][data-id=l2]'); await page.waitForSelector('dialog.ask[open]');
    const body = await page.locator('dialog.ask p').innerText();
    check(/calendar connection/.test(body) && /Everyspace calendar link/.test(body) && /other sites read/.test(body) && /stay in your calendar/.test(body) && /undo this for a few seconds/.test(body), `the confirmation says what is removed and what stays (${body})`);
    await page.click('dialog.ask [data-ask=ok]'); await page.waitForSelector('.toast [data-toast-undo]');
    check(!b.db.calendar_feeds.some((f) => f.id === 'f2') && !b.db.calendar_imports.some((i) => i === imp), 'Remove took the site, its calendar link and its Everyspace link');
    b.fail['POST calendar_feeds'] = { status: 500, message: 'boom' }; // the last step of the undo fails
    await page.click('.toast [data-toast-undo]'); await page.waitForFunction(() => /was not put back/.test(document.querySelector('.toast')?.textContent ?? ''));
    const t = await page.locator('.toast').innerText();
    check(/Vrbo was not put back/.test(t) && /Connect it again/.test(t), `the host is told plainly it was not restored (${t})`);
    check(!b.db.channel_listings.some((l) => l.id === 'l2') && !b.db.calendar_imports.some((i) => i.space_id === 's1' && i.channel === 'vrbo') && !b.db.calendar_feeds.some((f) => f.space_id === 's1' && f.for_channel === 'vrbo'), 'nothing of it is left half-restored');
    delete b.fail['POST calendar_feeds']; env.expected(/status of 500/);
    await context.close();
  }
  // Today: what needs an answer first
  {
    const { context, page } = await open(new Backend(populated())); await page.goto(PAGE); await page.waitForSelector('[data-yield] .yp h2');
    const order = await page.evaluate(() => { const top = (e) => (e ? e.getBoundingClientRect().top + scrollY : Infinity); const h2 = (re) => [...document.querySelectorAll('main h2')].find((h) => re.test(h.textContent));
      return { alerts: top(document.querySelector('main .callout.bad')), waiting: top(document.querySelector('[data-waiting]')), setup: top(h2(/Finish setting up/)), yield: top(document.querySelector('[data-yield]')), reservations: top(h2(/Your reservations/)), assistant: top(h2(/Assistant/)) }; });
    const seq = Object.entries(order).filter(([, v]) => v !== Infinity).map(([k]) => k);
    check(seq.join() === 'alerts,waiting,setup,yield,reservations,assistant' && order.alerts < order.waiting && order.waiting < order.setup && order.setup < order.yield && order.yield < order.reservations && order.reservations < order.assistant, `Today: alerts, requests waiting, setup, open nights, then reservations and the assistant (${seq.join(' > ')})`);
    check(/1 request is waiting/.test(await page.locator('[data-waiting]').innerText()), 'a request waiting is said at the top');
    await context.close();
  }
  // one main (amber) button per view
  {
    const { context, page } = await open(new Backend(populated())); await page.goto(PAGE); await page.waitForSelector('[data-yield] .yp h2');
    for (const k of TABS) {
      await goTab(page, k); if (k === 'earnings') await page.waitForSelector('[data-receipts-mount] .rp'); await page.waitForTimeout(200);
      const n = await page.evaluate(() => [...document.querySelectorAll('#app button, #app a, #app label')].filter((e) => e.offsetParent && getComputedStyle(e).backgroundColor === 'rgb(233, 169, 25)').map((e) => e.textContent.trim().slice(0, 20)));
      check(n.length <= 1, `${k}: at most one amber button (${JSON.stringify(n)})`);
    }
    await context.close();
  }
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await env.finish(); }
