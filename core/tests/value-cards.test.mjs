import test from 'node:test';
import assert from 'node:assert/strict';
import { valueCards, NOT_FOR_UNITS } from '../value-cards.js';
import { FEATURE_VALUES_LA } from '../data/feature-values-la.js';

const eff = (estimate, low, high, w = 500, wo = 5000) => ({ estimate, low, high, withCount: w, withoutCount: wo });
const DATA = {
  source: 'Inside Airbnb', area: 'Los Angeles', snapshot: '2026-09-14', licence: 'CC BY 4.0', priceKind: 'asking', occupancyKind: 'modelled',
  labels: { hot_tub: 'Hot tub', private_pool: 'Private pool', fire_pit: 'Fire pit', workspace: 'Dedicated workspace' },
  kinds: {
    house: { listings: 1000, baselines: { all: { 3: { n: 400, price: 400, nights: 120 } }, byArea: { Venice: { 3: { n: 30, price: 600, nights: 150 } } } },
      features: {
        hot_tub: { price: eff(0.1, 0.06, 0.14), nights: eff(1, -5, 7) },
        private_pool: { price: eff(0.2, 0.15, 0.25), nights: eff(10, 4, 16) },
        fire_pit: { price: eff(0.03, -0.01, 0.07), nights: null },
      } },
    unit: { listings: 500, baselines: { all: { 1: { n: 200, price: 150, nights: 110 } }, byArea: {} }, features: { hot_tub: { price: eff(0.1, 0.05, 0.15), nights: null }, workspace: { price: eff(0.04, 0.01, 0.07), nights: null } } },
  },
};

test('a hot tub on a $400 house booked 120 nights: the share of the rate, per night and per year, as ranges', () => {
  const r = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400, nightsBooked: 120 }, DATA);
  assert.equal(r.ok, true);
  const c = r.cards.find((x) => x.key === 'hot_tub');
  assert.deepEqual(c.perNight, { low: 24, estimate: 40, high: 56 });
  assert.equal(c.clear, true);
  assert.deepEqual(c.perYear, { low: 24 * 120, estimate: 40 * 120, high: 56 * (120 + 7) }, 'no extra bookings in the middle figure: the data does not show a clear gain');
  assert.ok(c.notes.some((n) => /do not show clearly more bookings/.test(n)));
  assert.equal(r.baseline.rateFrom, 'yours'); assert.equal(r.baseline.nightsFrom, 'yours');
});

test('a clear booking gain is counted in the middle and top figures, never the bottom one', () => {
  const c = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400, nightsBooked: 120 }, DATA).cards.find((x) => x.key === 'private_pool');
  assert.deepEqual(c.extraNights, { low: 4, estimate: 10, high: 16 });
  assert.equal(c.perYear.low, 60 * 120);
  assert.equal(c.perYear.estimate, 80 * 130);
  assert.equal(c.perYear.high, 100 * 136);
});

test('no clear gain in price: the figures are zero and it says so, and it sorts below the clear ones', () => {
  const r = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400, nightsBooked: 120 }, DATA);
  const fire = r.cards.find((x) => x.key === 'fire_pit');
  assert.equal(fire.clear, false); assert.equal(fire.perNight.low, 0);
  assert.match(fire.notes.join(' '), /do not ask clearly more/);
  assert.deepEqual(r.cards.map((c) => c.key), ['private_pool', 'hot_tub', 'fire_pit']);
});

test('with no rate given, the neighbourhood is used, then the whole area; the source of each is stated', () => {
  const venice = valueCards({ kind: 'house', bedrooms: 3, neighbourhood: 'Venice' }, DATA);
  assert.deepEqual([venice.baseline.rate, venice.baseline.nights, venice.baseline.rateFrom, venice.baseline.comparables], [600, 150, 'area', 30]);
  const wide = valueCards({ kind: 'house', bedrooms: 3, neighbourhood: 'Elsewhere' }, DATA);
  assert.deepEqual([wide.baseline.rate, wide.baseline.nights, wide.baseline.comparables], [400, 120, 400]);
  assert.equal(valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 800 }, DATA).baseline.nightsFrom, 'area', "the host's rate with the area's typical nights");
});

test('what the host already has is not offered', () => {
  const keys = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400, has: ['hot_tub'] }, DATA).cards.map((c) => c.key);
  assert.ok(!keys.includes('hot_tub') && keys.includes('private_pool'));
});

test('in a condo or apartment, building amenities are not offered', () => {
  const keys = valueCards({ kind: 'unit', bedrooms: 1 }, DATA).cards.map((c) => c.key);
  assert.deepEqual(keys, ['workspace']);
  assert.ok(NOT_FOR_UNITS.includes('hot_tub') && NOT_FOR_UNITS.includes('private_pool'));
});

test('nothing is made up: no data for the kind, no rate, bad bedrooms', () => {
  assert.equal(valueCards({ kind: 'house', bedrooms: 7 }, DATA).ok, false, 'no typical rate for 7 bedrooms and none given');
  assert.equal(valueCards({ kind: 'castle', bedrooms: 3 }, DATA).ok, false);
  assert.equal(valueCards({ kind: 'house', bedrooms: -1 }, DATA).ok, false);
  assert.equal(valueCards({ kind: 'house', bedrooms: Number.NaN }, DATA).ok, false);
  assert.equal(valueCards(null, DATA).ok, false); assert.equal(valueCards({ kind: 'house', bedrooms: 3 }, null).ok, false);
  assert.equal(valueCards({ kind: 'house', bedrooms: 7, nightlyRate: 900 }, DATA).ok, true, 'a host who gives their own rate still gets figures');
});

test('the source line carries what a reader must know: asking rates and modelled nights', () => {
  const s = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400 }, DATA).source;
  assert.deepEqual(s, { name: 'Inside Airbnb', area: 'Los Angeles', snapshot: '2026-09-14', licence: 'CC BY 4.0', priceKind: 'asking', occupancyKind: 'modelled' });
});

test('with the real Los Angeles table: a 3-bedroom house with a $400 rate gets a hot tub range near 9% of the rate', () => {
  const r = valueCards({ kind: 'house', bedrooms: 3, nightlyRate: 400, nightsBooked: 120 }, FEATURE_VALUES_LA);
  assert.equal(r.ok, true);
  const hot = r.cards.find((c) => c.key === 'hot_tub');
  assert.ok(hot.perNight.estimate >= 25 && hot.perNight.estimate <= 50, `hot tub $${hot.perNight.estimate} a night`);
  assert.ok(hot.perNight.low < hot.perNight.estimate && hot.perNight.estimate < hot.perNight.high);
  assert.equal(r.source.snapshot, '2026-09-14');
  assert.ok(r.cards.every((c) => c.perNight.low >= 0 && c.perYear.low >= 0), 'never a negative gain');
});

test('inputs are never mutated', () => {
  const subject = Object.freeze({ kind: 'house', bedrooms: 3, has: Object.freeze(['pool']) });
  assert.doesNotThrow(() => valueCards(subject, FEATURE_VALUES_LA));
});
