import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADAPTERS, ADAPTER_CONTRACT_VERSION, HOME_PAGES, adapterFor, validateAdapter, routeSuggestion } from '../routing.js';
import { mergeCalendars } from '../calendar-merge.js';
import { suggestForGap, findGaps } from '../gaps.js';
import { CHANNEL_CAPABILITIES } from '../data/channel-capabilities.js';

const BANNED = /(will earn|guarantee|worth \$|!|official partner|endorse)/i;
const KEYS = ['swimply', 'peerspace', 'spothero', 'neighbor', 'airbnb', 'vrbo', 'booking_com', 'generic'];

test('contract version and every adapter validates', () => {
  assert.equal(ADAPTER_CONTRACT_VERSION, 1);
  assert.deepEqual(Object.keys(ADAPTERS).sort(), [...KEYS].sort());
  for (const k of KEYS) {
    const a = ADAPTERS[k];
    assert.deepEqual(validateAdapter(a), { ok: true, problems: [] }, k);
    assert.equal(a.capability.publish, false); assert.equal(a.capability.manageBookings, false); assert.equal(a.capability.draft, true);
    assert.ok(a.needsForApi.length > 20); assert.doesNotMatch(a.needsForApi, BANNED);
    assert.ok(Object.isFrozen(a) && Object.isFrozen(a.capability));
  }
});

test('validateAdapter rejects dishonest adapters', () => {
  const good = ADAPTERS.airbnb;
  assert.equal(validateAdapter({ ...good, capability: { ...good.capability, publish: true } }).ok, false);
  assert.equal(validateAdapter({ ...good, capability: { ...good.capability, manageBookings: true } }).ok, false);
  assert.equal(validateAdapter({ ...good, needsForApi: '' }).ok, false);
  assert.equal(validateAdapter({ ...good, publish() {} }).ok, false);
  assert.equal(validateAdapter({ ...good, startUrl: () => 'http://x.test' }).ok, false);
  assert.equal(validateAdapter({ ...good, capability: { ...good.capability, deepLink: true }, startUrl: () => null }).ok, false);
  assert.equal(validateAdapter(null).ok, false);
});

test('start URLs: confirmed ones from the data, else the public home page', () => {
  assert.equal(ADAPTERS.airbnb.startUrl(), CHANNEL_CAPABILITIES.airbnb.startListingUrl.value);
  assert.equal(ADAPTERS.airbnb.capability.deepLink, true);
  assert.equal(ADAPTERS.swimply.startUrl(), CHANNEL_CAPABILITIES.swimply.startListingUrl.value);
  assert.equal(ADAPTERS.spothero.startUrl(), CHANNEL_CAPABILITIES.spothero.startListingUrl.value);
  for (const k of ['peerspace', 'neighbor', 'vrbo', 'booking_com']) {
    assert.equal(ADAPTERS[k].capability.deepLink, false);
    assert.equal(ADAPTERS[k].startUrl(), HOME_PAGES[k]);
  }
  assert.equal(ADAPTERS.generic.startUrl(), null);
});

test('no adapter does I/O', () => {
  const src = readFileSync(new URL('../routing.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|from 'node:(fs|http|https|net)|Date\.now|new Date\(\)/);
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('io'); };
  try { for (const k of KEYS) { ADAPTERS[k].buildDraft({ space: { title: 'Pool' }, details: {} }); ADAPTERS[k].startUrl(); } } finally { globalThis.fetch = realFetch; }
});

// A real suggestion from the gap detector
const spaces = [{ id: 'house', title: 'Main house', category: 'entire_home' }, { id: 'pool', title: 'Pool', category: 'pool', parentId: 'house' },
  { id: 'drive', title: 'Driveway', category: 'parking_spot' }];
const res = (id, spaceId, a, b) => ({ id, spaceId, channel: 'airbnb', startsAt: a, endsAt: b, status: 'confirmed', kind: 'booking', allDay: true });
const cal = mergeCalendars({ spaces, reservations: [res('a', 'house', '2026-06-01', '2026-06-05'), res('b', 'house', '2026-06-08', '2026-06-20')], timeZone: 'America/Los_Angeles', from: '2026-06-01', to: '2026-07-01' });
const gap = findGaps(cal, { today: '2026-06-01' })[0];
const sugs = suggestForGap(gap, { spaces, prices: { drive: 2500 }, rules: { reservations: cal.reservations, timeZone: cal.timeZone } });

test('routeSuggestion on real suggestions: draft, url, steps, never publishes', () => {
  assert.ok(sugs.length >= 2);
  for (const s of sugs) {
    const r = routeSuggestion(s, { space: spaces.find((x) => x.id === s.spaceId), property: { city: 'Los Angeles', state: 'CA' }, owner: {}, gap });
    assert.equal(r.publishes, false);
    assert.equal(r.channel, s.site);
    assert.ok(r.draft.title && Array.isArray(r.draft.checklist) && r.draft.checklist.length >= 4);
    assert.ok(r.steps.length >= 5);
    assert.match(r.note, /you publish it yourself/i);
    assert.equal(r.draft.dates.start, gap.start);
    assert.equal(r.capability.publish, false);
    for (const t of [r.note, ...r.steps, ...r.draft.checklist]) assert.doesNotMatch(t, BANNED, t);
  }
});

test('the owner price goes in the draft, a planning default does not', () => {
  const parking = sugs.find((s) => s.category === 'parking_spot');
  assert.equal(parking.price.tag, 'owner-confirmed');
  const r = routeSuggestion(parking, { space: spaces[2], property: { city: 'Los Angeles' } });
  assert.equal(r.draft.priceLine, '$25 per day');
  const pool = sugs.find((s) => s.category === 'pool');
  assert.notEqual(pool.price.tag, 'owner-confirmed');
  const r2 = routeSuggestion(pool, { space: spaces[1] });
  assert.equal(r2.draft.priceLine, null);
  assert.ok(r2.draft.checklist.some((c) => /own price/i.test(c)));
});

test('sites without a confirmed start URL say open the site and start a new listing', () => {
  const r = routeSuggestion({ site: 'peerspace', category: 'backyard', unit: 'hour', price: { value: null, tag: 'unavailable' } }, { space: { title: 'Yard', category: 'backyard' } });
  assert.equal(r.startUrl, HOME_PAGES.peerspace);
  assert.match(r.steps[0], /Open the Peerspace site .* start a new listing/);
});

test('unknown channel uses a generic adapter; no suggestion at all still works', () => {
  const r = routeSuggestion({ site: 'sniffspot', category: 'backyard' }, { space: { title: 'Yard', category: 'backyard' } });
  assert.equal(r.channel, 'sniffspot'); assert.equal(r.publishes, false);
  const g = routeSuggestion({}, {});
  assert.equal(g.channel, 'generic'); assert.equal(g.startUrl, null); assert.match(g.note, /publish it yourself/i);
  assert.equal(adapterFor('hipcamp').startUrl(), CHANNEL_CAPABILITIES.hipcamp.startListingUrl.value);
});

test('title limits and address warnings come from the listing kit; inputs not mutated', () => {
  const owner = { headline: 'Sunny yard', description: 'A quiet yard.' };
  const ctx = { space: { title: 'Yard', category: 'backyard' }, property: { city: 'Pasadena', state: 'CA' }, owner };
  const copy = structuredClone(ctx);
  const r = routeSuggestion({ site: 'peerspace', category: 'backyard' }, ctx);
  assert.equal(r.draft.title, 'Sunny yard');
  assert.match(r.draft.description, /A quiet yard\./);
  assert.match(r.draft.description, /Pasadena, CA/);
  assert.deepEqual(ctx, copy);
});
