// Listing kit (core/listing-kit.js): text prepared for each rental site. Pure; no network. Run: node --test core/tests/listing-kit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE_FIT, suggestSites, buildListingKit } from '../listing-kit.js';

const f = (value) => ({ value, source: 'fixture' });
const caps = {
  airbnb: { name: 'Airbnb', calendarExport: f('yes'), calendarImport: f('yes'), listingByApi: f('partner-only'), startListingUrl: f('https://example.test/airbnb/new'), titleMax: f(20), descriptionMax: f(null) },
  vrbo: { name: 'Vrbo', calendarExport: f('yes'), calendarImport: f('no'), listingByApi: f('no'), startListingUrl: f(null), titleMax: f(null), descriptionMax: f(60) },
  neighbor: { name: 'Neighbor', calendarExport: f('no'), calendarImport: f('yes'), listingByApi: f('no'), startListingUrl: f('https://example.test/neighbor'), titleMax: f(null), descriptionMax: f(null) },
  craigslist: { name: 'Craigslist', calendarExport: f('no'), calendarImport: f('no'), listingByApi: f('no'), startListingUrl: f(null), titleMax: f(null), descriptionMax: f(null) },
  swimply: { name: 'Swimply', calendarExport: f('unknown'), calendarImport: f('no'), listingByApi: f('unknown'), startListingUrl: f(null), titleMax: f(null), descriptionMax: f(null) },
};

const baseInput = () => ({
  space: { title: 'Garage', category: 'garage' },
  place: { city: 'Pasadena', state: 'CA' },
  details: { headline: 'Dry garage near the Rose Bowl', description: 'Clean, dry and lockable.', priceCents: 2500, priceUnit: 'hour' },
  channels: ['airbnb'],
});

const FORBIDDEN = /automatically|posted|published for you|we post/i;
const seen = [];
const kit = (input, c = caps) => { const r = buildListingKit(input, c); seen.push(JSON.stringify(r)); return r; };

function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }

test('suggestSites: each category, unknown category, already', () => {
  for (const [cat, own] of Object.entries(SITE_FIT)) {
    const want = [...own, 'craigslist', 'facebook'];
    assert.deepEqual(suggestSites(cat), want, cat);
  }
  assert.deepEqual(suggestSites('storage'), ['neighbor', 'craigslist', 'facebook']);
  assert.deepEqual(suggestSites('spaceship'), ['craigslist', 'facebook']);
  assert.deepEqual(suggestSites('toString'), ['craigslist', 'facebook']);
  assert.deepEqual(suggestSites('backyard', ['peerspace', 'facebook']), ['sniffspot', 'hipcamp', 'swimply', 'craigslist']);
  assert.deepEqual(suggestSites('other', ['craigslist', 'facebook']), []);
});

test('missing and ready', () => {
  assert.deepEqual(kit(baseInput()).missing, []);
  assert.equal(kit(baseInput()).ready, true);
  const i = baseInput();
  i.details = { headline: '  ', description: '', priceCents: null, priceUnit: null };
  const r = kit(i);
  assert.deepEqual(r.missing, ['headline', 'description', 'price']);
  assert.equal(r.ready, false);
  assert.equal(r.drafts.length, 1, 'drafts still produced when not ready');
  const j = baseInput(); j.details.priceUnit = null;
  assert.deepEqual(kit(j).missing, ['price']);
});

test('title: fallback, collapse, cutting at a word boundary, exact length, no cut when titleMax is null', () => {
  const i = baseInput();
  i.details.headline = '';
  assert.equal(kit(i).drafts[0].title, 'Garage in Pasadena'.slice(0, 18));
  i.place = {};
  assert.equal(kit(i).drafts[0].title, 'Garage');
  const j = baseInput();
  j.details.headline = '  Dry   garage \n near the Rose Bowl ';
  j.channels = ['vrbo'];
  assert.equal(kit(j).drafts[0].title, 'Dry garage near the Rose Bowl');
  // airbnb titleMax 20: "Dry garage near the Rose Bowl"
  j.channels = ['airbnb'];
  let d = kit(j).drafts[0];
  assert.equal(d.title, 'Dry garage near the');
  assert.equal(d.titleCut, true);
  assert.ok(!d.title.includes('…'));
  // exact length: no cut
  j.details.headline = 'Dry garage near them!'.slice(0, 20);
  assert.equal(j.details.headline.length, 20);
  d = kit(j).drafts[0];
  assert.equal(d.titleCut, false);
  assert.equal(d.title.length, 20);
  // cut lands before a word that begins right after the limit
  j.details.headline = 'Twelve chars,  next word here';
  d = kit(j).drafts[0];
  assert.equal(d.title, 'Twelve chars, next');
  assert.equal(d.titleCut, true);
  // trailing punctuation dropped
  j.details.headline = 'Cozy garage, secure - and dry';
  d = kit(j).drafts[0];
  assert.equal(d.title, 'Cozy garage, secure');
  // one long word is cut hard
  j.details.headline = 'Supercalifragilisticexpialidocious';
  assert.equal(kit(j).drafts[0].title.length, 20);
  // null max never cuts
  j.channels = ['neighbor'];
  j.details.headline = 'x '.repeat(200).trim();
  assert.equal(kit(j).drafts[0].titleCut, false);
});

test('description assembly order', () => {
  const i = baseInput();
  i.space.quantity = 3;
  i.details.rules = ['No smoking', '  ', 'Quiet after 9pm'];
  i.details.availability = 'Weekdays 8-6';
  i.channels = ['neighbor'];
  assert.equal(kit(i).drafts[0].description,
    'Clean, dry and lockable.\n\nWhere: Pasadena, CA\n\nGood to know:\n- No smoking\n- Quiet after 9pm\n\nWhen: Weekdays 8-6\n\n3 available');
  const j = baseInput();
  j.channels = ['neighbor'];
  assert.equal(kit(j).drafts[0].description, 'Clean, dry and lockable.\n\nWhere: Pasadena, CA');
  j.space.quantity = 1; j.place = { city: 'Reno' };
  assert.equal(kit(j).drafts[0].description, 'Clean, dry and lockable.\n\nWhere: Reno');
  j.place = {};
  assert.equal(kit(j).drafts[0].description, 'Clean, dry and lockable.');
  assert.equal(kit(j).drafts[0].descriptionCut, false);
});

test('description cutting: whole paragraphs, then sentences, then words', () => {
  const i = baseInput();
  i.channels = ['vrbo']; // descriptionMax 60
  i.details.description = 'First sentence here. Second sentence goes on.';
  i.details.rules = ['No smoking'];
  // full: "First sentence here. Second sentence goes on.\n\nWhere: Pasadena, CA\n\nGood to know:\n- No smoking" > 60
  let d = kit(i).drafts[0];
  assert.equal(d.descriptionCut, true);
  assert.ok(d.description.length <= 60);
  assert.equal(d.description, 'First sentence here. Second sentence goes on.');
  // a paragraph that does not fit is cut at a sentence
  i.details.description = 'Short one. ' + 'Long sentence with many words in it that will not fit at all.';
  d = kit(i).drafts[0];
  assert.equal(d.description, 'Short one.');
  // a single overlong sentence falls back to a word boundary
  i.details.description = 'A very long opening sentence without any full stop that keeps going well past sixty characters';
  d = kit(i).drafts[0];
  assert.ok(d.description.length <= 60);
  assert.equal(d.description, 'A very long opening sentence without any full stop that');
  assert.ok(i.details.description.startsWith(d.description));
  // exact length is not cut
  i.details.description = 'a'.repeat(60); i.place = {}; i.details.rules = [];
  d = kit(i).drafts[0];
  assert.equal(d.descriptionCut, false);
  assert.equal(d.description.length, 60);
});

test('price formatting', () => {
  const p = (cents, unit) => { const i = baseInput(); i.details.priceCents = cents; i.details.priceUnit = unit; return kit(i).drafts[0].priceLine; };
  assert.equal(p(2500, 'hour'), '$25 per hour');
  assert.equal(p(125000, 'month'), '$1,250 per month');
  assert.equal(p(1999, 'day'), '$19.99 per day');
  assert.equal(p(1005, 'night'), '$10.05 per night');
  assert.equal(p(0, 'hour'), null);
  assert.equal(p(-5, 'hour'), null);
  assert.equal(p(NaN, 'hour'), null);
  assert.equal(p(Infinity, 'hour'), null);
  assert.equal(p(2500, null), null);
  assert.equal(p(2500, undefined), null);
  assert.equal(p(null, 'week'), null);
  assert.equal(p(123456789, 'week'), '$1,234,567.89 per week');
  const i = baseInput(); i.details.priceCents = 0;
  assert.ok(!kit(i).drafts[0].steps.some((s) => s.startsWith('Set the price')));
});

test('steps', () => {
  const a = kit(baseInput()).drafts[0];
  assert.deepEqual(a.steps, [
    'Open Airbnb and start a new listing.',
    'Paste the title and description from here.',
    'Set the price: $25 per hour.',
    'Add your photos on Airbnb.',
    'Publish it there.',
  ]);
  assert.equal(a.startUrl, 'https://example.test/airbnb/new');
  const i = baseInput(); i.channels = ['vrbo']; i.details.priceCents = null;
  const v = kit(i).drafts[0];
  assert.equal(v.startUrl, null);
  assert.deepEqual(v.steps, ['Go to Vrbo and start a new listing.', 'Paste the title and description from here.', 'Add your photos on Vrbo.', 'Publish it there.']);
});

test('afterPosting: the five variants', () => {
  const i = baseInput(); i.channels = ['airbnb', 'vrbo', 'neighbor', 'craigslist', 'swimply'];
  const by = Object.fromEntries(kit(i).drafts.map((d) => [d.channel, d.afterPosting]));
  assert.equal(by.airbnb, "Then paste the listing's web address here and connect its calendar, so both calendars stay in step.");
  assert.equal(by.vrbo, "Then paste the listing's web address here and add its calendar link, so Everyspace can see its bookings.");
  assert.equal(by.neighbor, "Then paste the listing's web address here and give Neighbor the Everyspace calendar link.");
  assert.equal(by.craigslist, "Then paste the listing's web address here. Craigslist has no calendar link, so add its bookings here by hand.");
  assert.equal(by.swimply, "Then paste the listing's web address here. Check Swimply's calendar settings for a calendar link.");
});

test('a channel missing from caps', () => {
  const i = baseInput(); i.channels = ['peerspace'];
  const d = kit(i).drafts[0];
  assert.equal(d.name, 'Peerspace');
  assert.equal(d.startUrl, null);
  assert.equal(d.titleCut, false);
  assert.equal(d.descriptionCut, false);
  assert.equal(d.afterPosting, "Then paste the listing's web address here. Check Peerspace's calendar settings for a calendar link.");
  assert.equal(d.steps[0], 'Go to Peerspace and start a new listing.');
  const e = buildListingKit(i, {});
  assert.equal(e.drafts[0].name, 'Peerspace');
  const n = buildListingKit(i, undefined);
  assert.equal(n.drafts.length, 1);
  assert.deepEqual(buildListingKit({ ...i, channels: [] }, caps).drafts, []);
});

test('street-address warning: positive and negative cases', () => {
  const warn = (headline, description) => { const i = baseInput(); i.details.headline = headline; i.details.description = description; return kit(i).warnings; };
  assert.deepEqual(warn('Nice garage', 'Located at 123 Main St, easy access.'), ['address']);
  assert.deepEqual(warn('Nice garage', 'We are at 4500 N Oak Park Avenue.'), ['address']);
  assert.deepEqual(warn('Spot at 12 Elm Way', 'Clean.'), ['address']);
  assert.deepEqual(warn('Garage', '742 Evergreen Terrace Blvd is the place'), ['address']);
  assert.deepEqual(warn('Nice garage', '5 minutes from the beach'), []);
  assert.deepEqual(warn('Nice garage', 'Fits 2 cars. 10 min on the way to downtown.'), []);
  assert.deepEqual(warn('3 bedrooms near the park', 'Open 24 hours a day'), []);
  assert.deepEqual(warn('Nice garage', 'Two blocks from Main Street'), []);
  // text is left as written
  const i = baseInput(); i.details.description = 'At 123 Main St.';
  const r = kit(i);
  assert.ok(r.drafts[0].description.startsWith('At 123 Main St.'));
  assert.match(r.warningMessages.address, /street address/);
  // the Where line itself never trips it
  assert.deepEqual(kit(baseInput()).warnings, []);
});

test('inputs are not mutated and output is deterministic', () => {
  const i = baseInput();
  i.space.quantity = 2; i.details.rules = ['No smoking']; i.channels = ['airbnb', 'vrbo'];
  const before = JSON.stringify([i, caps]);
  deepFreeze(i); deepFreeze(caps);
  const a = buildListingKit(i, caps);
  const b = buildListingKit(i, caps);
  seen.push(JSON.stringify(a));
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify([i, caps]), before);
  assert.throws(() => { 'use strict'; SITE_FIT.pool.push('x'); });
});

test('no output string ever says it posts for the host', () => {
  const i = baseInput(); i.channels = Object.keys(caps).concat('unknownsite'); i.space.quantity = 5; i.details.rules = ['a', 'b'];
  kit(i);
  assert.ok(seen.length > 5);
  for (const s of seen) assert.doesNotMatch(s, FORBIDDEN);
});
