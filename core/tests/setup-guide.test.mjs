import test from 'node:test';
import assert from 'node:assert/strict';
import { guideHtml, GUIDE_TITLES, ASK_SITES } from '../../host/setup-guide.js';
import { planSetup } from '../setup-plan.js';

const names = { airbnb: 'Airbnb', vrbo: 'Vrbo', booking_com: 'Booking.com', swimply: 'Swimply' };
const ctxFor = (place, spaces, extra = {}) => ({
  place, spaceTitle: (id) => spaces.find((s) => s.id === id)?.title ?? id, siteName: (c) => names[c] ?? c,
  firstSpaceId: spaces[0]?.id ?? null, photoCount: 0, ...extra,
});
const home = { id: 'h', category: 'entire_home', title: 'Whole home' };
const pool = { id: 'p', category: 'pool', title: 'Pool' };

test('nothing known yet: step 1 asks about existing sites, Airbnb first, and says it is not listed is fine', () => {
  const plan = planSetup({ spaces: [home], listings: [], imports: [], photos: [] });
  const html = guideHtml(plan, ctxFor({ id: 'pl', title: 'Hillside House' }, [home]));
  assert.match(html, /Set up Hillside House/);
  assert.match(html, /0 of 3 done/);
  assert.ok(html.indexOf('Airbnb') < html.indexOf('Vrbo'), 'Airbnb is offered first');
  assert.deepEqual(ASK_SITES.slice(0, 1), ['airbnb']);
  assert.match(html, /data-act="guideskip" data-step="connect"/);
  assert.equal((html.match(/aria-current="step"/g) ?? []).length, 1, 'one open step');
  assert.doesNotMatch(html, /data-photos-mount/, 'photos wait until the sites are dealt with');
});

test('an existing listing is connected first, Airbnb above the rest, each with its own button', () => {
  const plan = planSetup({ spaces: [home, pool], listings: [{ space_id: 'p', channel: 'swimply' }, { space_id: 'h', channel: 'airbnb' }], imports: [], photos: [] });
  const html = guideHtml(plan, ctxFor({ id: 'pl', title: 'X' }, [home, pool]));
  assert.ok(html.indexOf('Connect Airbnb') > 0 && html.indexOf('Connect Airbnb') < html.indexOf('Connect Swimply'));
  assert.match(html, /data-act="guideconnect" data-id="h" data-site="airbnb"/);
  assert.doesNotMatch(html, /data-photos-mount/);
});

test('once connected, the photos step opens with the mount point for its panel', () => {
  const plan = planSetup({ spaces: [home], listings: [{ space_id: 'h', channel: 'airbnb' }], imports: [{ space_id: 'h', channel: 'airbnb' }], photos: [] });
  const html = guideHtml(plan, ctxFor({ id: 'pl', title: 'X' }, [home]));
  assert.match(html, /data-photos-mount="pl"/);
  assert.match(html, /2 of 3 done/, "connected, and nothing left to suggest for a space already on a site");
  assert.match(html, /Skip photos for now/);
});

test('the sites step offers Swimply for a pool, with prepare and already-on buttons', () => {
  const plan = planSetup({ spaces: [pool], listings: [], imports: [], photos: [{ id: '1', owner_label: 'pool' }], skipped: ['connect'] });
  const html = guideHtml(plan, ctxFor({ id: 'pl', title: 'X' }, [pool]));
  assert.match(html, /data-site="swimply"/);
  assert.match(html, /data-act="whereprep" data-id="p"/);
  assert.match(html, /data-act="whereadd" data-id="p"/);
});

test('everything the host or a database supplies is escaped', () => {
  const evil = { id: 'h', category: 'entire_home', title: '<img src=x onerror=alert(1)>' };
  const plan = planSetup({ spaces: [evil], listings: [{ space_id: 'h', channel: 'airbnb' }], imports: [], photos: [] });
  const html = guideHtml(plan, ctxFor({ id: 'p"><script>', title: '<b>Home</b>' }, [evil], { siteName: () => '<i>Site</i>' }));
  assert.doesNotMatch(html, /<img|<script|<b>Home|<i>Site/);
  assert.match(html, /&lt;b&gt;Home&lt;\/b&gt;/);
});

test('every step has a title', () => {
  for (const id of ['connect', 'photos', 'sites']) assert.ok(GUIDE_TITLES[id].length > 4);
});
