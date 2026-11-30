import test from 'node:test';
import assert from 'node:assert/strict';
import { comparables, featureValues, normalizeFeatures } from '../feature-value.js';

// All listings below are 100% synthetic with invented coordinates and no private addresses or parcel numbers.
const CENTER = { lat: 34.05, lng: -118.25 };
const DEG_LAT_KM = 1 / 111.32;

const mk = (id, { kmNorth = 0, kind = 'entire_home', bedrooms = 2, nightlyRate = 180, features = [] } = {}) => ({
  id,
  lat: CENTER.lat + kmNorth * DEG_LAT_KM,
  lng: CENTER.lng,
  kind,
  bedrooms,
  nightlyRate,
  features,
});

test('comparables: filters by kind, bedrooms (+/-1), and maxKm; sorts nearest first with shares/lacks/extra', () => {
  const subject = {
    id: 'subj',
    lat: CENTER.lat,
    lng: CENTER.lng,
    kind: 'entire_home',
    bedrooms: 2,
    features: ['wifi', 'kitchen', 'hot_tub'],
  };
  const listings = [
    subject, // excluded by matching id
    mk('far', { kmNorth: 6.0, bedrooms: 2, nightlyRate: 200, features: ['wifi', 'hot_tub'] }),          // > 5 km
    mk('wrong-kind', { kmNorth: 0.4, kind: 'private_room', bedrooms: 2, nightlyRate: 90, features: ['wifi'] }),
    mk('too-big', { kmNorth: 0.3, bedrooms: 4, nightlyRate: 350, features: ['wifi', 'hot_tub'] }),    // |4 - 2| > 1
    mk('c2', { kmNorth: 1.5, bedrooms: 3, nightlyRate: 240, features: ['wifi', 'kitchen', 'pool'] }),
    mk('c1', { kmNorth: 0.5, bedrooms: 2, nightlyRate: 200, features: ['wifi', 'hot_tub', 'parking'] }),
    mk('c3', { kmNorth: 2.5, bedrooms: 1, nightlyRate: 145, features: ['kitchen'] }),
  ];

  const r = comparables(subject, listings, { maxKm: 5, minCount: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.count, 3);
  assert.deepEqual(r.listings.map((x) => x.id), ['c1', 'c2', 'c3']);
  assert.ok(r.listings[0].distanceKm < r.listings[1].distanceKm && r.listings[1].distanceKm < r.listings[2].distanceKm);

  assert.deepEqual(r.listings[0].shares, ['hot_tub', 'wifi']);
  assert.deepEqual(r.listings[0].lacks, ['kitchen']);
  assert.deepEqual(r.listings[0].extra, ['parking']);

  assert.deepEqual(r.listings[1].shares, ['kitchen', 'wifi']);
  assert.deepEqual(r.listings[1].lacks, ['hot_tub']);
  assert.deepEqual(r.listings[1].extra, ['pool']);

  // Fewer than minCount -> ok:false, empty listings (never surfaces thin comp sets as valid)
  const thin = comparables(subject, listings, { maxKm: 1, minCount: 3 });
  assert.equal(thin.ok, false);
  assert.equal(thin.count, 1);
  assert.deepEqual(thin.listings, []);
});

test('featureValues: recovers known true nightly premiums without bedroom confounding', () => {
  // Ground truth: base = 100 + 50 * bedrooms + 20 * hot_tub
  // Larger (3BR) homes have hot_tub 80% of the time vs 20% in 1BR; naive mean would overestimate, cohort mean recovers exact +20.
  const singleFeat = [];
  for (let i = 0; i < 10; i++) singleFeat.push(mk(`1br-${i}`, { bedrooms: 1, nightlyRate: 150 + (i < 2 ? 20 : 0), features: i < 2 ? ['hot_tub'] : [] }));
  for (let i = 0; i < 10; i++) singleFeat.push(mk(`2br-${i}`, { bedrooms: 2, nightlyRate: 200 + (i < 5 ? 20 : 0), features: i < 5 ? ['hot_tub'] : [] }));
  for (let i = 0; i < 10; i++) singleFeat.push(mk(`3br-${i}`, { bedrooms: 3, nightlyRate: 250 + (i < 8 ? 20 : 0), features: i < 8 ? ['hot_tub'] : [] }));

  const exact = featureValues(singleFeat, { minCount: 4 });
  assert.deepEqual([exact.hot_tub.estimate, exact.hot_tub.low, exact.hot_tub.high], [20, 20, 20]);
  assert.deepEqual([exact.hot_tub.count, exact.hot_tub.withCount, exact.hot_tub.withoutCount, exact.hot_tub.cohorts], [30, 15, 15, 3]);

  // Adding an orthogonal second feature (pool = +45 in 2BR) keeps both estimates exact and widens the CI honestly for unexplained spread
  const multiFeat = singleFeat.map((l) => ({ ...l, features: [...l.features] }));
  for (let i = 0; i < 10; i++) {
    if (i === 0 || i === 1 || i === 5 || i === 6) {
      multiFeat[10 + i].features.push('pool');
      multiFeat[10 + i].nightlyRate += 45;
    }
  }
  const fv = featureValues(multiFeat, { minCount: 4 });
  assert.equal(fv.hot_tub.estimate, 20);
  assert.ok(fv.hot_tub.low < 20 && fv.hot_tub.high > 20);
  assert.equal(fv.pool.estimate, 45);
  assert.equal(fv.pool.count, 10);
  assert.deepEqual([fv.pool.withCount, fv.pool.withoutCount, fv.pool.cohorts], [4, 6, 1]);
});

test('featureValues: noisy synthetic listings produce tight CI containing true +20 and narrower CI at higher N', () => {
  const makeSample = (perSide) => {
    const out = [];
    const offsets = [-8, -4, 0, 4, 8];
    for (let i = 0; i < perSide; i++) {
      const jitter = offsets[i % offsets.length];
      out.push(mk(`w-${i}`, { bedrooms: 2, nightlyRate: 200 + 20 + jitter, features: ['hot_tub'] }));
      out.push(mk(`wo-${i}`, { bedrooms: 2, nightlyRate: 200 + jitter, features: [] }));
    }
    return out;
  };

  const small = featureValues(makeSample(5), { minCount: 5 });
  const large = featureValues(makeSample(25), { minCount: 5 });

  assert.equal(small.hot_tub.estimate, 20);
  assert.ok(small.hot_tub.low < 20 && small.hot_tub.high > 20);
  assert.equal(large.hot_tub.estimate, 20);
  assert.ok(large.hot_tub.high - large.hot_tub.low < small.hot_tub.high - small.hot_tub.low, 'larger sample narrows interval');
});

test('featureValues: fewer than minCount on either side or un-matched cohorts always returns null, never a guess', () => {
  const listings = [
    // Only 3 with sauna (< minCount 5)
    ...Array.from({ length: 3 }, (_, i) => mk(`s-${i}`, { bedrooms: 2, nightlyRate: 230, features: ['sauna'] })),
    ...Array.from({ length: 10 }, (_, i) => mk(`n-${i}`, { bedrooms: 2, nightlyRate: 200, features: [] })),
    // 6 with pool ONLY on 4BR, and 6 without pool ONLY on 1BR (zero matched cohorts!)
    ...Array.from({ length: 6 }, (_, i) => mk(`p4-${i}`, { bedrooms: 4, nightlyRate: 400, features: ['pool'] })),
    ...Array.from({ length: 6 }, (_, i) => mk(`np1-${i}`, { bedrooms: 1, nightlyRate: 120, features: [] })),
    // Feature on every 2BR listing -> 0 without in 2BR
    ...Array.from({ length: 6 }, (_, i) => mk(`ev-${i}`, { bedrooms: 3, nightlyRate: 260, features: ['ev_charger'] })),
  ];

  const fv = featureValues(listings, { minCount: 5 });
  assert.equal(fv.sauna, null);
  assert.equal(fv.pool, null, 'confounded across bedrooms with 0 matched cohorts -> null');
  assert.equal(fv.ev_charger, null, 'no listings without ev_charger -> null');
  assert.deepEqual(normalizeFeatures({ Hot_Tub: true, Pool: false, ' Wifi ': true }), ['hot_tub', 'wifi']);
  assert.deepEqual(featureValues([], { minCount: 5 }), {});
});
