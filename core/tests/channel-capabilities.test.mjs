import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_CAPABILITIES, connectLevel, connectSentence } from '../data/channel-capabilities.js';

const KEYS = [
  'airbnb', 'vrbo', 'booking_com', 'expedia', 'furnished_finder', 'swimply', 'peerspace',
  'neighbor', 'spothero', 'sniffspot', 'hipcamp', 'getmyboat', 'outdoorsy', 'rvshare',
  'craigslist', 'facebook', 'direct', 'other',
];

// Domains a source for each site may be on.
const DOMAINS = {
  airbnb: ['airbnb.com'],
  vrbo: ['vrbo.com', 'expediagroup.com'],
  booking_com: ['booking.com'],
  expedia: ['expedia.com', 'expediagroup.com'],
  furnished_finder: ['furnishedfinder.com'],
  swimply: ['swimply.com', 'swimply.zendesk.com'],
  peerspace: ['peerspace.com'],
  neighbor: ['neighbor.com'],
  spothero: ['spothero.com'],
  sniffspot: ['sniffspot.com'],
  hipcamp: ['hipcamp.com'],
  getmyboat: ['getmyboat.com'],
  outdoorsy: ['outdoorsy.com'],
  rvshare: ['rvshare.com', 'rvshare.my.site.com'],
  craigslist: ['craigslist.org'],
  facebook: ['facebook.com', 'meta.com', 'fb.com'],
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function onDomain(url, key) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  return (DOMAINS[key] || []).some((d) => u.hostname === d || u.hostname.endsWith('.' + d));
}

test('all 18 keys are present, in order', () => {
  assert.deepEqual(Object.keys(CHANNEL_CAPABILITIES), KEYS);
  for (const k of KEYS) {
    const c = CHANNEL_CAPABILITIES[k];
    assert.ok(c.name && typeof c.name === 'string', `${k} has a name`);
    for (const f of ['calendarExport', 'calendarImport', 'listingByApi', 'startListingUrl', 'titleMax', 'descriptionMax', 'automationRule']) {
      assert.ok(c[f] && typeof c[f] === 'object', `${k}.${f} exists`);
    }
  }
});

test('values use only the allowed words', () => {
  for (const k of KEYS) {
    const c = CHANNEL_CAPABILITIES[k];
    assert.ok(['yes', 'no', 'unknown'].includes(c.calendarExport.value), `${k} export`);
    assert.ok(['yes', 'no', 'unknown'].includes(c.calendarImport.value), `${k} import`);
    assert.ok(['partner-only', 'no', 'unknown'].includes(c.listingByApi.value), `${k} api`);
  }
});

test('every confirmed calendar and listing fact has an https source on the site, a quote and a date', () => {
  for (const k of KEYS.filter((x) => x !== 'direct' && x !== 'other')) {
    const c = CHANNEL_CAPABILITIES[k];
    for (const f of ['calendarExport', 'calendarImport', 'listingByApi']) {
      const fact = c[f];
      if (fact.value === 'unknown') {
        assert.equal(fact.source, null, `${k}.${f} unknown must have no source`);
        assert.equal(fact.quote, null, `${k}.${f} unknown must have no quote`);
        continue;
      }
      assert.ok(onDomain(fact.source, k), `${k}.${f} source ${fact.source} is on the site's domain`);
      assert.ok(fact.quote && fact.quote.length > 0 && fact.quote.length <= 200, `${k}.${f} has a quote of at most 200 characters`);
      assert.match(fact.retrieved || '', DATE, `${k}.${f} has a retrieved date`);
    }
  }
});

test('every start-listing URL, limit and automation rule that is set has a source and a date', () => {
  for (const k of KEYS.filter((x) => x !== 'direct' && x !== 'other')) {
    const c = CHANNEL_CAPABILITIES[k];
    if (c.startListingUrl.value !== null) {
      assert.ok(onDomain(c.startListingUrl.value, k), `${k} start URL is on the site's domain`);
      assert.ok(onDomain(c.startListingUrl.source, k), `${k} start URL source is on the site's domain`);
      assert.match(c.startListingUrl.retrieved || '', DATE, `${k} start URL date`);
    } else {
      assert.equal(c.startListingUrl.source, null);
    }
    for (const f of ['titleMax', 'descriptionMax']) {
      const l = c[f];
      if (l.value === null) {
        assert.equal(l.source, null, `${k}.${f} empty must have no source`);
        continue;
      }
      assert.ok(Number.isInteger(l.value) && l.value > 0, `${k}.${f} is a positive whole number`);
      assert.ok(onDomain(l.source, k), `${k}.${f} source on the site's domain`);
      assert.ok(l.quote && l.quote.length <= 200, `${k}.${f} has a quote`);
      assert.match(l.retrieved || '', DATE, `${k}.${f} date`);
    }
    const r = c.automationRule;
    if (r.quote !== null) {
      assert.ok(r.quote.length <= 200, `${k} rule quote at most 200 characters`);
      assert.ok(onDomain(r.source, k), `${k} rule source on the site's domain`);
      assert.match(r.retrieved || '', DATE, `${k} rule date`);
    } else {
      assert.equal(r.source, null);
    }
  }
});

test('direct and other are fixed, with no sources', () => {
  const d = CHANNEL_CAPABILITIES.direct;
  assert.equal(d.calendarExport.value, 'no');
  assert.equal(d.calendarImport.value, 'no');
  assert.equal(d.listingByApi.value, 'no');
  const o = CHANNEL_CAPABILITIES.other;
  assert.equal(o.calendarExport.value, 'unknown');
  assert.equal(o.calendarImport.value, 'unknown');
  assert.equal(o.listingByApi.value, 'unknown');
  for (const c of [d, o]) {
    for (const f of ['calendarExport', 'calendarImport', 'listingByApi']) assert.equal(c[f].source, null);
    assert.equal(c.startListingUrl.value, null);
  }
});

test('Airbnb facts are the confirmed ones', () => {
  const a = CHANNEL_CAPABILITIES.airbnb;
  assert.equal(a.calendarExport.value, 'yes');
  assert.equal(a.calendarImport.value, 'yes');
  assert.equal(a.listingByApi.value, 'partner-only');
  assert.equal(connectLevel('airbnb'), 'two-way');
});

// Small fixtures: one site per combination.
const fx = (exp, imp, name = 'Site') => ({
  name,
  calendarExport: { value: exp, source: null, quote: null, retrieved: null },
  calendarImport: { value: imp, source: null, quote: null, retrieved: null },
});
const FIX = {
  both: fx('yes', 'yes', 'Alpha'),
  exportOnly: fx('yes', 'no', 'Bravo'),
  exportOnlyUnk: fx('yes', 'unknown', 'Bravo2'),
  importOnly: fx('no', 'yes', 'Charlie'),
  importOnlyUnk: fx('unknown', 'yes', 'Charlie2'),
  neither: fx('no', 'no', 'Delta'),
  unkBoth: fx('unknown', 'unknown', 'Echo'),
  noUnk: fx('no', 'unknown', 'Foxtrot'),
  unkNo: fx('unknown', 'no', 'Golf'),
};

test('connectLevel covers every combination', () => {
  assert.equal(connectLevel('both', FIX), 'two-way');
  assert.equal(connectLevel('exportOnly', FIX), 'reads-site');
  assert.equal(connectLevel('exportOnlyUnk', FIX), 'reads-site');
  assert.equal(connectLevel('importOnly', FIX), 'site-reads');
  assert.equal(connectLevel('importOnlyUnk', FIX), 'site-reads');
  assert.equal(connectLevel('neither', FIX), 'by-hand');
  assert.equal(connectLevel('unkBoth', FIX), 'unknown');
  assert.equal(connectLevel('noUnk', FIX), 'unknown');
  assert.equal(connectLevel('unkNo', FIX), 'unknown');
  assert.equal(connectLevel('missing', FIX), 'unknown');
});

test('connectLevel for the shipped data', () => {
  assert.equal(connectLevel('direct'), 'by-hand');
  assert.equal(connectLevel('other'), 'unknown');
  assert.equal(connectLevel('not-a-site'), 'unknown');
  // Any site whose cells are all unknown must come out 'unknown'.
  assert.equal(connectLevel('neighbor'), 'unknown');
});

test('connectSentence is one plain sentence and never overstates', () => {
  assert.equal(connectSentence('both', FIX), "Alpha and Everyspace can read each other's calendars by link.");
  assert.match(connectSentence('exportOnly', FIX), /^Everyspace can read Bravo's calendar by link, but Bravo cannot read Everyspace's/);
  assert.match(connectSentence('exportOnlyUnk', FIX), /could not confirm that Bravo2 can read Everyspace's/);
  assert.match(connectSentence('importOnly', FIX), /^Charlie can read Everyspace's calendar by link, but Everyspace cannot read Charlie's/);
  assert.match(connectSentence('importOnlyUnk', FIX), /^Charlie2 can read Everyspace's calendar by link; Everyspace could not confirm/);
  assert.equal(connectSentence('neither', FIX), 'Everyspace and Delta cannot share calendars by link; add bookings by hand.');
  assert.equal(
    connectSentence('unkBoth', FIX),
    'Everyspace has not confirmed whether Echo offers calendar links. Look in its calendar settings: if it has one, connect it here; if not, add its bookings by hand.',
  );
  assert.equal(
    connectSentence('neighbor'),
    'Everyspace has not confirmed whether Neighbor offers calendar links. Look in its calendar settings: if it has one, connect it here; if not, add its bookings by hand.',
  );
  assert.equal(connectSentence('airbnb'), "Airbnb and Everyspace can read each other's calendars by link.");
  assert.equal(
    connectSentence('other'),
    'Everyspace has not confirmed whether this site offers calendar links. Look in its calendar settings: if it has one, connect it here; if not, add its bookings by hand.',
  );
  for (const k of KEYS) {
    const s = connectSentence(k);
    assert.ok(typeof s === 'string' && s.length > 10 && s.endsWith('.'), `${k} sentence`);
  }
});
