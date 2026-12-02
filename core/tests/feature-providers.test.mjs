import test from 'node:test';
import assert from 'node:assert/strict';
import { insideAirbnbLA, mock, airdna, pricelabs, mashvisor, platformPartner, PROVIDERS, pickProvider, SUPPORTED_FEATURES, NOT_IN_DATA } from '../feature-providers.js';
import { FEATURE_VALUES_LA } from '../data/feature-values-la.js';

const LA = { lat: 34.05, lng: -118.25, name: 'Los Angeles' };
const NYC = { lat: 40.71, lng: -74.0 };
const BANNED = /(will earn|guarantee|worth \$|!)/i;
const texts = (rows) => rows.flatMap((r) => [r.caveat, r.reason ?? '', r.perNight?.note ?? '']);

test('inside airbnb LA reuses the existing table, not new numbers', () => {
  const rows = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3 });
  assert.equal(rows.length, SUPPORTED_FEATURES.length);
  const pool = rows.find((r) => r.feature === 'pool');
  const t = FEATURE_VALUES_LA.kinds.house.bands['3'].features.private_pool;
  assert.equal(pool.percent.estimate, Math.round(t.share.estimate * 100));
  assert.equal(pool.percent.low, Math.round(t.share.low * 100));
  assert.deepEqual(pool.basis, { withCount: t.withCount, withoutCount: t.withoutCount });
  assert.equal(pool.clear, true);
  assert.equal(pool.demo, false);
  assert.equal(pool.source.licence, 'CC BY 4.0');
  assert.equal(pool.source.snapshot, FEATURE_VALUES_LA.snapshot);
  assert.match(pool.caveat, /asking rates, not booked rates/i);
  assert.match(pool.caveat, /association, not a cause/i);
});

test('features not in the data are null with the reason, never a guess', () => {
  const rows = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3 });
  for (const f of ['extra_bedroom', 'sofa_bed', 'parking', 'storage']) {
    const r = rows.find((x) => x.feature === f);
    assert.equal(r.percent, null); assert.equal(r.perNight, null); assert.equal(r.reason, NOT_IN_DATA);
  }
  const odd = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3, features: ['helipad'] });
  assert.equal(odd[0].percent, null);
});

test('units get no figure for pool, hot tub, sauna; backyard is allowed', () => {
  const rows = insideAirbnbLA.featureValues({ area: LA, propertyType: 'unit', bedrooms: 1 });
  for (const f of ['hot_tub', 'sauna', 'pool']) assert.equal(rows.find((r) => r.feature === f).percent, null);
  assert.ok(rows.find((r) => r.feature === 'backyard').percent);
});

test('an unclear figure keeps its range and says no clear difference', () => {
  const r = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3, features: ['hot_tub'] })[0];
  assert.equal(r.clear, false);
  assert.match(r.caveat, /no clear difference/i);
});

test('per-night dollars need the owner rate or a real neighbourhood rate, else null', () => {
  const none = insideAirbnbLA.featureValues({ area: { lat: 34.05, lng: -118.25 }, propertyType: 'house', bedrooms: 3, features: ['pool'] })[0];
  assert.ok(none.perNight === null || none.perNight.tag === 'estimated');
  const mine = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3, features: ['pool'], nightlyRate: 400 })[0];
  assert.equal(mine.perNight.unit, 'cents per night');
  assert.ok(Number.isInteger(mine.perNight.value) && mine.perNight.value > 0);
  assert.match(mine.perNight.note, /Roughly \$\d+/);
});

test('outside the area or with missing facts: rows are empty with a reason', () => {
  assert.equal(insideAirbnbLA.coverage(NYC).covered, false);
  const out = insideAirbnbLA.featureValues({ area: NYC, propertyType: 'house', bedrooms: 3 });
  assert.ok(out.every((r) => r.percent === null && r.perNight === null && r.reason));
  const nobeds = insideAirbnbLA.featureValues({ area: LA, propertyType: 'house' });
  assert.ok(nobeds.every((r) => r.percent === null && /bedrooms/.test(r.reason)));
  assert.equal(insideAirbnbLA.coverage({}).covered, false);
});

test('mock is deterministic, fake and flagged demo on every row', () => {
  const a = mock.featureValues({ area: NYC, features: [...SUPPORTED_FEATURES, 'helipad'], nightlyRate: 200 });
  assert.deepEqual(a, mock.featureValues({ area: NYC, features: [...SUPPORTED_FEATURES, 'helipad'], nightlyRate: 200 }));
  assert.ok(a.every((r) => r.demo === true));
  assert.ok(a.every((r) => /demo data/i.test(r.source.name)));
  assert.equal(a.find((r) => r.feature === 'helipad').percent, null);
  assert.equal(mock.demo, true);
});

test('stubs are declared, disabled, and never return numbers', () => {
  for (const p of [airdna, pricelabs, mashvisor, platformPartner]) {
    assert.ok(p.needs === 'api_key' || p.needs === 'partnership');
    const st = p.status({ keys: { [p.id]: 'abc' } });
    assert.equal(st.available, false); assert.ok(st.reason);
    assert.equal(p.coverage(LA).covered, false);
    const rows = p.featureValues({ area: LA, propertyType: 'house', bedrooms: 3, nightlyRate: 300 });
    assert.ok(rows.every((r) => r.percent === null && r.perNight === null && r.demo === false));
  }
  assert.equal(platformPartner.needs, 'partnership');
  assert.deepEqual([...platformPartner.platforms], ['airbnb', 'vrbo', 'booking_com']);
});

test('every provider has the interface', () => {
  for (const p of PROVIDERS) {
    for (const k of ['id', 'label', 'licence', 'needs']) assert.ok(k in p);
    for (const fn of ['status', 'coverage', 'featureValues']) assert.equal(typeof p[fn], 'function');
  }
  assert.equal(new Set(PROVIDERS.map((p) => p.id)).size, PROVIDERS.length);
});

test('pickProvider: real first, then flagged mock, then none; keys never enable a stub', () => {
  assert.equal(pickProvider(LA).provider.id, 'inside_airbnb_la');
  const keyed = pickProvider(NYC, { keys: { airdna: 'k', pricelabs: 'k', mashvisor: 'k' } });
  assert.equal(keyed.provider, null);
  const m = pickProvider(NYC, { allowMock: true });
  assert.equal(m.provider.id, 'mock'); assert.equal(m.demo, true); assert.match(m.reason, /demo data/i);
  assert.ok(m.skipped.some((s) => s.id === 'airdna'));
  assert.equal(pickProvider(NYC).provider, null);
  assert.equal(pickProvider(LA, { allowMock: true }).demo, false);
});

test('wording: no banned phrases, no earnings claims', () => {
  const rows = [...insideAirbnbLA.featureValues({ area: LA, propertyType: 'house', bedrooms: 3, nightlyRate: 300 }),
    ...mock.featureValues({ area: LA, nightlyRate: 300 }), ...airdna.featureValues({ area: LA })];
  for (const t of texts(rows)) assert.doesNotMatch(t, BANNED, t);
  for (const p of PROVIDERS) assert.doesNotMatch(`${p.label} ${p.status().reason ?? ''}`, BANNED);
});

test('inputs are not mutated and no clock is read', () => {
  const q = { area: { ...LA }, propertyType: 'house', bedrooms: 3, features: ['pool'], nightlyRate: 300 };
  const copy = structuredClone(q);
  const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...a) { if (!a.length) throw new Error('clock'); super(...a); } static now() { throw new Error('clock'); } };
  try { insideAirbnbLA.featureValues(q); mock.featureValues(q); pickProvider(q.area, { allowMock: true }); } finally { globalThis.Date = RealDate; }
  assert.deepEqual(q, copy);
});
