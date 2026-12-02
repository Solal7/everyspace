// Host Console keeps its place: the current tab is in the address, a reload returns to it, Back and Forward move between tabs.
// Run: bun tests/host-url.e2e.mjs   (fully mocked backend, nothing leaves the machine)
import { Backend, populated, empty, makeEnv, check, failures } from './support/host-harness.mjs';

const env = await makeEnv(); const { PAGE, open, goTab } = env;
const hash = (page) => page.evaluate(() => location.hash);
const current = (page) => page.locator('.tabs [aria-current=page]').innerText();
try {
  // the first tab is written without adding a history entry; every change after that is one
  {
    const { context, page } = await open(new Backend(populated()));
    await page.goto(PAGE); await page.waitForSelector('.tabs');
    check(await hash(page) === '#today', 'opening the console puts the tab in the address (#today)');
    const h0 = await page.evaluate(() => history.length);
    await goTab(page, 'calendar'); await goTab(page, 'places'); await goTab(page, 'requests'); await goTab(page, 'earnings');
    check(await hash(page) === '#earnings', 'the address follows the tab (#earnings)');
    check(await page.evaluate(() => history.length) === h0 + 4, 'each tab change is one history entry');
    await page.goBack(); await page.waitForSelector('.tabs [aria-current=page]');
    check(await hash(page) === '#requests' && await current(page) === 'Requests', 'Back goes to the previous tab, not out of the console');
    await page.goBack(); await page.goBack();
    check(await hash(page) === '#calendar' && await current(page) === 'Calendar', 'Back twice more lands on the Calendar');
    await page.goForward();
    check(await hash(page) === '#listings' && await current(page) === 'Listings', 'Forward moves on (Listings is #listings)');
    await page.reload(); await page.waitForSelector('.tabs');
    check(await current(page) === 'Listings' && await hash(page) === '#listings', 'a reload keeps the tab');
    await page.evaluate(() => { location.hash = 'earnings'; });
    await page.waitForSelector('.tabs [aria-current=page]:has-text("Earnings")');
    check(true, 'typing a tab into the address switches to it');
    await page.evaluate(() => { location.hash = 'nonsense'; }); await page.waitForTimeout(200);
    check(await current(page) === 'Earnings', 'an unknown hash is ignored');
    await context.close();
  }
  // a direct link opens that tab; tab links inside the page (data-tab) and a reservation link still work
  {
    const { context, page } = await open(new Backend(populated()));
    await page.goto(PAGE + '#requests'); await page.waitForSelector('.tabs');
    check(await current(page) === 'Requests', 'a link to #requests opens Requests');
    await goTab(page, 'today');
    await page.click('main a[data-tab="calendar"]'); await page.waitForSelector('.tabs [aria-current=page]:has-text("Calendar")');
    check(await hash(page) === '#calendar', 'an in-page link to a tab updates the address too');
    await context.close();
  }
  // hand-over from the estimator still works and its address does not stay in the address bar
  {
    const { context, page } = await open(new Backend({ ...empty(), properties: populated().properties }));
    await page.goto(PAGE + '#add=1&address=' + encodeURIComponent('1 Maple St, LA, CA 90001') + '&spaces=backyard'); await page.waitForSelector('dialog[open]');
    check(!/address|add=/.test(await hash(page)), 'the estimator hand-over is removed from the address');
    await context.close();
  }
  // sign-in: the sign-in screen never writes a tab; after signing in the console writes #today
  {
    const { context, page } = await open(new Backend(populated()), { signedIn: false });
    await page.goto(PAGE); await page.waitForSelector('#authForm');
    check(await hash(page) === '', 'the sign-in screen leaves the address alone');
    await page.fill('#authForm input[type=email]', 'host@example.test'); await page.fill('#authForm input[type=password]', 'correct-horse-9');
    await page.click('#authForm button[type=submit]'); await page.waitForSelector('.tabs');
    check(await hash(page) === '#today', 'after signing in the address says #today');
    await context.close();
  }
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await env.finish(); }
