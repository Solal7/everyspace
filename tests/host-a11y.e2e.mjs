// Accessibility: axe-core (WCAG 2.0, 2.1 and 2.2, A and AA) on the five tabs of the Host Console, light and dark, desktop and phone.
// The original console had 140 nodes without a valid role on the Calendar and 6 low-contrast nodes on Listings; both must stay at zero.
// Run: bun tests/host-a11y.e2e.mjs   (needs axe-core in the bun cache: see AXE in tests/support/host-harness.mjs)
import fs from 'node:fs';
import { Backend, populated, empty, makeEnv, check, AXE } from './support/host-harness.mjs';

const env = await makeEnv(); const { PAGE, open, goTab } = env;
const src = fs.readFileSync(AXE, 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const scan = async (page) => { await page.evaluate(src); return page.evaluate(async (tags) => (await axe.run(document, { runOnly: { type: 'tag', values: tags } })).violations.map((v) => `${v.id} x${v.nodes.length}: ${v.nodes[0].html.slice(0, 110)}`), TAGS); };
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) for (const scheme of ['light', 'dark']) {
    const { context, page } = await open(new Backend(populated()), { viewport, scheme }); await page.goto(PAGE); await page.waitForSelector('[data-yield] .yp h2');
    for (const k of ['today', 'calendar', 'places', 'requests', 'earnings']) {
      await goTab(page, k); await page.waitForTimeout(250);
      if (k === 'earnings') await page.waitForSelector('[data-receipts-mount] .rp');
      const v = await scan(page);
      check(v.length === 0, `[${label}/${scheme}] ${k}: no accessibility violations${v.length ? ' ' + JSON.stringify(v) : ''}`);
    }
    await context.close();
  }
  // the editor and the in-page question
  {
    const { context, page } = await open(new Backend(populated())); await page.goto(PAGE); await page.waitForSelector('.tabs'); await goTab(page, 'places');
    await page.click('#space-s1 [data-act=editspace]'); await page.waitForSelector('dialog[open] [data-editor]');
    let v = await scan(page); check(v.length === 0, `the listing editor: no accessibility violations${v.length ? ' ' + JSON.stringify(v) : ''}`);
    await page.fill('dialog [name=headline]', 'x'); await page.click('dialog [data-act=close]'); await page.waitForSelector('dialog.ask[open]');
    v = await scan(page); check(v.length === 0, `the “Leave without saving?” question: no accessibility violations${v.length ? ' ' + JSON.stringify(v) : ''}`);
    await context.close();
  }
  // an account with nothing in it
  {
    const { context, page } = await open(new Backend(empty())); await page.goto(PAGE); await page.waitForSelector('.tabs');
    for (const k of ['today', 'calendar', 'places', 'requests', 'earnings']) { await goTab(page, k); await page.waitForTimeout(250); const v = await scan(page); check(v.length === 0, `[empty account] ${k}: no accessibility violations${v.length ? ' ' + JSON.stringify(v) : ''}`); }
    await context.close();
  }
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await env.finish(); }
