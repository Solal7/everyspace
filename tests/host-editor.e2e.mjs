// The listing editor: every field editable from one form, one Save, one Cancel, plain-word messages next to the field, and no loss of unsaved changes.
// Run: bun tests/host-editor.e2e.mjs   (fully mocked backend, nothing leaves the machine)
import { Backend, populated, makeEnv, check, iso, now } from './support/host-harness.mjs';

const env = await makeEnv(); const { PAGE, open, goTab } = env;
const data = () => { const d = populated(); d.spaces.unshift({ id: 's0', property_id: 'p1', parent_space_id: null, category: 'entire_home', title: 'Whole home', quantity: 1, created_at: iso(now - 9e9) });
  d.spaces.find((x) => x.id === 's1').parent_space_id = null; return d; };
const SAVE = 'dialog button[type=submit][form=editor-form]';
const patches = (b, t) => b.log.filter((l) => l.method === 'PATCH' && l.path === `/rest/v1/${t}`).map((l) => ({ query: l.query, body: JSON.parse(l.body) }));
const edit = async (page, id) => { await goTab(page, 'places'); await page.click(`#space-${id} [data-act=editspace]`); await page.waitForSelector(`dialog[open] [data-editor="${id}"]`); };
const err = (page, n) => page.locator(`dialog [data-err="${n}"]`);
const draft = (page, id) => page.evaluate((k) => JSON.parse(localStorage.getItem(`everyspace.listing.${k}`)), id);
try {
  // ---- messages next to the field, in plain words; nothing is sent while something is wrong
  {
    const b = new Backend(data()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await edit(page, 's1');
    await page.fill('dialog [name=title]', ''); await page.fill('dialog [name=quantity]', '0'); await page.fill('dialog [name=setup]', '-5'); await page.fill('dialog [name=price]', '-3');
    await page.fill('dialog [name="url:l1"]', 'http://airbnb.com/x');
    await page.click(SAVE); await page.waitForTimeout(200);
    check(await err(page, 'title').innerText() === 'Give it a name.' && await err(page, 'quantity').innerText() === 'Enter a whole number from 1 to 500.' && await err(page, 'setup').innerText() === 'Enter whole minutes, from 0 to 1,440.' && await err(page, 'price').innerText() === 'The price should be a number, like 120.', 'each mistake is named in plain words next to its own field');
    check(await page.locator('dialog [data-saved="site-l1"].bad').innerText() === 'That web address does not look right. It should start with https://', 'a site address that is not https is refused next to that address');
    check(await page.locator('dialog [aria-invalid=true]').count() === 5 && await page.evaluate(() => document.activeElement.name) === 'title', 'the fields are marked invalid and the first one has the focus');
    check(await page.locator('dialog [aria-invalid=true][name=title]').getAttribute('aria-describedby') === 'err-title', 'the message is tied to its field for screen readers');
    check(patches(b, 'spaces').length === 0 && patches(b, 'channel_listings').length === 0, 'nothing is sent while a field is wrong');
    await page.fill('dialog [name=title]', 'Guest room 2');
    check(await err(page, 'title').isHidden() && await page.locator('dialog [name=title][aria-invalid]').count() === 0, 'a message goes away as soon as that field is corrected');
    await page.fill('dialog [name=quantity]', '2'); await page.fill('dialog [name=setup]', '15'); await page.fill('dialog [name=cleanup]', '30'); await page.fill('dialog [name=price]', '95'); await page.fill('dialog [name="url:l1"]', 'https://www.airbnb.com/rooms/9');
    await page.click(SAVE); await page.waitForFunction(() => document.querySelector('dialog [data-saved=basics]')?.textContent === 'Saved.');
    const sp = patches(b, 'spaces');
    check(sp.length === 1 && sp[0].query === '?id=eq.s1' && JSON.stringify(sp[0].body) === JSON.stringify({ title: 'Guest room 2', quantity: 2, setup_minutes: 15, cleanup_minutes: 30 }), `one Save writes name, how many and the setup and cleanup times to the account, only what changed (${JSON.stringify(sp)})`);
    check(patches(b, 'channel_listings').length === 1 && patches(b, 'channel_listings')[0].body.url === 'https://www.airbnb.com/rooms/9' && await page.locator('dialog [data-saved="site-l1"]').innerText() === 'Saved.' && await page.locator('dialog [data-saved=details]').innerText() === 'Saved on this device.', 'the same Save writes the site address, keeps the price on this device, and each part says Saved');
    check((await draft(page, 's1')).price === '95', 'the price is in the on-device draft');
    check(await page.locator('dialog[open]').count() === 1 && /Edit “Guest room 2”/.test(await page.locator('dialog [data-editor-title]').innerText()), 'the editor stays open after Save');
    await page.click('dialog [data-act=close]'); await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    check(true, 'with nothing changed since Save, Cancel closes without asking');
    await page.click('#space-s1 [data-act=editspace]'); await page.waitForSelector('dialog[open] [data-editor]');
    check(await page.inputValue('dialog [name=setup]') === '15' && await page.inputValue('dialog [name=cleanup]') === '30' && await page.inputValue('dialog [name=quantity]') === '2', 'reopened, the editor shows the saved times');
    await context.close();
  }
  // ---- the room-inside-a-whole-home relation can be changed after creation
  {
    const b = new Backend(data()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await edit(page, 's1');
    check(await page.locator('dialog [name=parent] option').allInnerTexts().then((t) => t.join('|')) === 'No, it is separate|Yes, inside “Whole home”', 'a space can be put inside a whole home from the editor');
    await page.selectOption('dialog [name=parent]', 's0'); await page.click(SAVE); await page.waitForFunction(() => document.querySelector('dialog [data-saved=basics]')?.textContent === 'Saved.');
    check(JSON.stringify(patches(b, 'spaces').at(-1)) === JSON.stringify({ query: '?id=eq.s1', body: { parent_space_id: 's0' } }) && /inside “Whole home”/.test(await page.locator('#space-s1').innerText()), 'it is saved to the account and the card says so');
    await page.selectOption('dialog [name=parent]', ''); await page.click(SAVE); await page.waitForTimeout(400);
    check(patches(b, 'spaces').at(-1).body.parent_space_id === null, 'and it can be taken out again');
    await page.click('dialog [data-act=close]'); await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await page.click('#space-s0 [data-act=editspace]'); await page.waitForSelector('dialog[open] [data-editor="s0"]');
    check(await page.locator('dialog [name=parent] option').count() === 1, 'the whole home itself cannot be put inside a space (no choices here)');
    await context.close();
  }
  // ---- unsaved changes are not lost by accident
  {
    const b = new Backend(data()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await edit(page, 's1');
    await page.fill('dialog [name=headline]', 'Typed but not saved');
    await page.click('dialog [data-act=close]'); await page.waitForSelector('dialog.ask[open]');
    const ask = await page.evaluate(() => { const d = document.querySelector('dialog.ask'); return { role: d.getAttribute('role'), label: document.getElementById(d.getAttribute('aria-labelledby')).textContent, focus: document.activeElement.textContent.trim(), buttons: [...d.querySelectorAll('button')].map((x) => x.textContent.trim()), danger: getComputedStyle(d.querySelector('[data-ask=ok]')).backgroundColor }; });
    check(ask.label === 'Leave without saving?' && ask.role === 'alertdialog' && ask.focus === 'Keep editing' && ask.buttons.join() === 'Keep editing,Discard changes', `Cancel on a changed editor asks first, with “Keep editing” focused (${JSON.stringify(ask)})`);
    check(ask.danger === 'rgb(168, 50, 31)', `the destructive button uses the destructive colour (${ask.danger})`);
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('dialog.ask'));
    check(await page.inputValue('dialog [name=headline]') === 'Typed but not saved' && await page.locator('dialog[open] [data-editor]').count() === 1, 'Escape on the question keeps the editor and what was typed');
    await page.keyboard.press('Escape'); await page.waitForSelector('dialog.ask[open]');
    check(true, 'Escape on the editor asks as well');
    await page.click('dialog.ask [data-ask=ok]'); await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    check(await draft(page, 's1') === null && patches(b, 'spaces').length === 0, 'Discard closes the editor and saves nothing');
    // beforeunload is set while there is something unsaved
    await page.click('#space-s1 [data-act=editspace]'); await page.waitForSelector('dialog[open] [data-editor]'); await page.fill('dialog [name=title]', 'x');
    const prevented = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    check(prevented, 'reloading or leaving the page with unsaved changes is warned about by the browser');
    await context.close();
  }
  // ---- features, and what lives where
  {
    const b = new Backend(data()); const { context, page } = await open(b); await page.goto(PAGE); await page.waitForSelector('.tabs'); await edit(page, 's2');
    await page.fill('dialog [name=features]', 'Heated\nFenced'); await page.fill('dialog [name=rules]', 'No glass'); await page.fill('dialog [name=availability]', 'Daily 8 to 8'); await page.fill('dialog [name=description]', 'Warm pool.');
    await page.click(SAVE); await page.waitForFunction(() => document.querySelector('dialog [data-saved=details]')?.textContent === 'Saved on this device.');
    const d = await draft(page, 's2');
    check(d.features === 'Heated\nFenced' && d.rules === 'No glass' && d.availability === 'Daily 8 to 8' && d.description === 'Warm pool.' && patches(b, 'spaces').length === 0, 'features, rules, availability and description are kept on this device, and nothing is sent to the account');
    check(/Kept on this device for now/.test(await page.locator('dialog [data-part=details]').innerText()), 'and Details says so');
    check(await page.locator('dialog [data-part=photos] #kit-photos-panel').count() === 1 && await page.locator('dialog [data-part=photos]').isVisible(), 'photos are managed in the same editor, with the photo panel');
    await context.close();
  }
  // ---- an account without the setup and cleanup columns: the times are kept on this device and the page says so
  {
    const b = new Backend(data());
    const { context, page } = await open(b, { install: (p) => p.route(/\/rest\/v1\/spaces\?.*setup_minutes/, (r) => r.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: '42703', message: 'column spaces.setup_minutes does not exist' }) })) });
    await page.goto(PAGE); await page.waitForSelector('.tabs'); await edit(page, 's1');
    check(await page.locator('dialog [data-part=basics] .tiny', { hasText: 'Kept on this device for now.' }).count() === 2, 'without the columns, setup and cleanup say “Kept on this device for now.”');
    await page.fill('dialog [name=setup]', '10'); await page.click(SAVE); await page.waitForFunction(() => document.querySelector('dialog [data-saved=details]')?.textContent === 'Saved on this device.');
    check((await draft(page, 's1')).setup === '10' && patches(b, 'spaces').length === 0, 'the time is kept in the on-device draft and not sent to the account');
    env.expected(/status of 400/);
    await context.close();
  }
} catch (e) { check(false, 'test crashed: ' + e.stack); }
finally { await env.finish(); }
