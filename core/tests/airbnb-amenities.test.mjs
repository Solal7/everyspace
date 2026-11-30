import test from 'node:test';
import assert from 'node:assert/strict';
import { bathsOf, FEATURES, FEATURE_KEYS, PLACEBO_KEYS, BANDS, bandOf, NO_FIGURE_FOR_UNITS, shareOf, bandEffects, parsePrice, kindOf, featuresOf, placebosOf, listingFromRow, buildFeatureTable, adjustedEffects, parseCsv, KEEP_COLUMNS } from '../airbnb-amenities.js';

const has = (names, key) => featuresOf(JSON.stringify(names)).includes(key);

test('hot tub: yours counts, a shared one in the building does not', () => {
  for (const a of ['Hot tub', 'Private hot tub', 'Private hot tub - available all year, open 24 hours', 'Jacuzzi']) assert.ok(has([a], 'hot_tub'), a);
  for (const a of ['Shared hot tub', 'Shared hot tub - available all year, open specific hours', 'Hot water', 'Kitchen']) assert.ok(!has([a], 'hot_tub'), a);
});

test('pool: a private pool counts; a shared pool, a pool view, a pool table and pool toys do not', () => {
  for (const a of ['Pool', 'Private pool', 'Private outdoor pool - available all year, open 24 hours, heated', 'Outdoor pool', 'Private indoor pool']) assert.ok(has([a], 'private_pool'), a);
  for (const a of ['Shared pool', 'Shared outdoor pool - available all year', 'Pool view', 'Pool table', 'Pool toys', 'Shared pool - available all year']) assert.ok(!has([a], 'private_pool'), a);
  assert.ok(has(['Pool table'], 'game_room'));
});

test('gym, sauna, EV charger, BBQ: private ones only', () => {
  assert.ok(has(['Private gym'], 'gym')); assert.ok(has(['Gym'], 'gym'));
  for (const a of ['Gym nearby', 'Shared gym in building', 'Shared gym', 'Gym in building']) assert.ok(!has([a], 'gym'), a);
  assert.ok(has(['Private sauna'], 'sauna')); assert.ok(!has(['Shared sauna'], 'sauna'));
  assert.ok(has(['EV charger - level 2'], 'ev_charger')); assert.ok(!has(['Whirlpool refrigerator'], 'hot_tub'));
  assert.ok(has(['BBQ grill: gas'], 'bbq')); assert.ok(!has(['Shared BBQ grill: gas'], 'bbq'));
});

test('junk and wrong shapes give no features, never a throw', () => {
  for (const v of [undefined, null, '', 'not json', '{"a":1}', '[1,2,null]', 7]) assert.deepEqual(featuresOf(v), []);
  assert.ok(FEATURE_KEYS.length >= 10 && FEATURE_KEYS.every((k) => FEATURES[k].label));
});

test('parsePrice and kindOf', () => {
  assert.equal(parsePrice('$1,234.00'), 1234); assert.equal(parsePrice('$76.31'), 76.31);
  for (const v of ['', null, undefined, '$0.00', 'free', 5]) assert.equal(parsePrice(v), null);
  assert.equal(kindOf('Entire home', 'Entire home/apt'), 'house');
  assert.equal(kindOf('Entire guesthouse', 'Entire home/apt'), 'house');
  assert.equal(kindOf('Entire rental unit', 'Entire home/apt'), 'unit');
  assert.equal(kindOf('Entire condo', 'Entire home/apt'), 'unit');
  assert.equal(kindOf('Private room in home', 'Private room'), null);
  assert.equal(kindOf(undefined, 'Entire home/apt'), null);
});

test('listingFromRow drops what cannot be compared: odd prices, no bedrooms, no coordinates, rooms', () => {
  const ok = { id: '1', property_type: 'Entire home', room_type: 'Entire home/apt', bedrooms: '2', price: '$250.00', latitude: '34.1', longitude: '-118.3', neighbourhood_cleansed: 'Venice', amenities: '["Hot tub"]', estimated_occupancy_l365d: '120', bathrooms: '1.5', accommodates: '4' };
  assert.deepEqual(listingFromRow(ok), { id: '1', kind: 'house', bedrooms: 2, price: 250, lat: 34.1, lng: -118.3, bathrooms: 1.5, sleeps: 4, neighbourhood: 'Venice', features: ['hot_tub'], placebos: [] });
  assert.equal('nights' in listingFromRow(ok), false, 'modelled nights are not read at all: no figure uses them');
  for (const bad of [{ price: '$5.00' }, { price: '$9000.00' }, { price: '' }, { bedrooms: '' }, { bedrooms: '12' }, { latitude: '' }, { accommodates: '' }, { room_type: 'Private room' }]) assert.equal(listingFromRow({ ...ok, ...bad }), null, JSON.stringify(bad));
});

test('parseCsv: quotes, commas, doubled quotes, line breaks inside quotes; only the kept columns', () => {
  const text = 'id,name,price\r\n1,"Cozy, ""quiet"" place\nwith a view",$100\n2,plain,$200\n';
  assert.deepEqual(parseCsv(text, ['id', 'price']), [{ id: '1', price: '$100' }, { id: '2', price: '$200' }]);
  assert.deepEqual(parseCsv(text, ['name'])[0], { name: 'Cozy, "quiet" place\nwith a view' });
  assert.deepEqual(parseCsv('', ['id']), []); assert.deepEqual(parseCsv('id\n', ['id']), []);
  assert.ok(KEEP_COLUMNS.includes('amenities'));
});


// A market where the nice areas have more hot tubs AND higher prices. Inside an area and size, a hot tub really goes with +15%.
function market(seed = 7) {
  let a = seed;
  const rnd = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rows = [];
  let n = 0;
  for (let area = 0; area < 10; area++) {
    const luxury = area >= 5;
    for (let i = 0; i < 160; i++) {
      const beds = 2 + (i % 2);
      const hot = rnd() < (luxury ? 0.7 : 0.1);
      const fire = rnd() < 0.3; // no effect at all
      const logPrice = 5 + (luxury ? 0.9 : 0) + 0.3 * beds + (hot ? 0.15 : 0) + (rnd() - 0.5) * 0.2;
      rows.push({ id: String(++n), kind: 'house', bedrooms: beds, price: Math.exp(logPrice), lat: 34, lng: -118, bathrooms: beds + (rnd() < 0.5 ? 0 : 0.5), sleeps: beds * 2 + (rnd() < 0.5 ? 0 : 2), neighbourhood: `Area${area}`,
        features: [...(hot ? ['hot_tub'] : []), ...(fire ? ['fire_pit'] : [])], nights: 100 + (hot ? 10 : 0) + Math.round((rnd() - 0.5) * 20) });
    }
  }
  return rows;
}

test('adjustedEffects: recovers the real +15% and is not fooled by luxury areas having more hot tubs', () => {
  const rows = market();
  const naive = Math.log(rows.filter((l) => l.features.includes('hot_tub')).reduce((s, l) => s + l.price, 0) / rows.filter((l) => l.features.includes('hot_tub')).length
    / (rows.filter((l) => !l.features.includes('hot_tub')).reduce((s, l) => s + l.price, 0) / rows.filter((l) => !l.features.includes('hot_tub')).length));
  assert.ok(naive > 0.4, `the naive comparison is badly inflated (${naive.toFixed(2)})`);
  const e = adjustedEffects(rows, (l) => Math.log(l.price), { minCount: 30 });
  assert.ok(Math.abs(e.hot_tub.estimate - 0.15) < 0.03, `hot tub ${e.hot_tub.estimate}`);
  assert.ok(e.hot_tub.low < 0.15 && 0.15 < e.hot_tub.high, `the range holds the truth (${e.hot_tub.low}..${e.hot_tub.high})`);
  assert.ok(e.fire_pit.low < 0 && e.fire_pit.high > 0, `an amenity with no effect has a range that includes zero (${e.fire_pit.low}..${e.fire_pit.high})`);
  assert.equal(e.private_pool, null, 'no listing has a pool: nothing is claimed');
});

test('adjustedEffects: needs enough listings with and without, and enough neighbourhoods', () => {
  const rows = market().filter((l) => l.neighbourhood === 'Area0' || l.neighbourhood === 'Area1');
  assert.equal(adjustedEffects(rows, (l) => Math.log(l.price), { minCount: 30 }).hot_tub, null, 'two neighbourhoods are too few to trust');
  const few = market(); few.forEach((l) => { l.features = l.features.filter((f) => f !== 'hot_tub'); }); few.slice(0, 5).forEach((l) => l.features.push('hot_tub'));
  assert.equal(adjustedEffects(few, (l) => Math.log(l.price), { minCount: 30 }).hot_tub, null, 'five listings with it are too few');
});

// One size band (3 bedrooms), every placebo common enough to measure. Inside an area a hot tub really goes with +15% and a fire pit
// with +3%. `hidden` plants a spread of that many log points on the ten placebo amenities (half up, half down), the way real
// listings that bother to list hangers differ from ones that do not.
function bandMarket(hidden, seed = 11) {
  let a = seed; const rnd = () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
  const rows = []; let n = 0;
  for (let area = 0; area < 12; area++) for (let i = 0; i < 300; i++) {
    const hot = rnd() < 0.3, fire = rnd() < 0.3;
    const placebos = PLACEBO_KEYS.filter(() => rnd() < 0.5);
    const lift = PLACEBO_KEYS.reduce((sum, k, j) => sum + (placebos.includes(k) ? (j % 2 ? -hidden : hidden) : 0), 0);
    const logPrice = 5.5 + area * 0.05 + (hot ? 0.15 : 0) + (fire ? 0.03 : 0) + lift + (rnd() - 0.5) * 0.2;
    rows.push({ id: String(++n), kind: 'house', bedrooms: 3, price: Math.exp(logPrice), lat: 34 + area * 0.01, lng: -118.2, bathrooms: 2 + (rnd() < 0.5 ? 0 : 0.5), sleeps: 6 + (rnd() < 0.5 ? 0 : 2),
      neighbourhood: `Area${area}`, features: [...(hot ? ['hot_tub'] : []), ...(fire ? ['fire_pit'] : [])], placebos });
  }
  return rows;
}

test('shareOf turns log points into a true percentage', () => {
  assert.ok(Math.abs(shareOf(0.188) - 0.2068) < 0.0001, '0.188 log points is 20.7% more, not 18.8%');
  assert.equal(shareOf(0), 0); assert.ok(shareOf(-0.1) > -0.1);
});

test('bands: 0 to 2, 3, and 4 to 8 bedrooms; nothing outside', () => {
  assert.deepEqual(BANDS.map((b) => b.key), ['0-2', '3', '4-8']);
  assert.deepEqual([0, 2, 3, 4, 8].map((b) => bandOf(b)), ['0-2', '0-2', '3', '4-8', '4-8']);
  for (const v of [9, -1, NaN, null]) assert.equal(bandOf(v), null);
});

test('window air conditioning counts as air conditioning; the ten placebo amenities are read by exact name', () => {
  assert.ok(has(['Window AC unit'], 'air_conditioning')); assert.ok(has(['Central air conditioning'], 'air_conditioning')); assert.ok(!has(['Ceiling fan'], 'air_conditioning'));
  assert.equal(PLACEBO_KEYS.length, 10);
  assert.deepEqual(placebosOf(JSON.stringify(['Hangers', 'Iron', 'Board games', 'Ironing board', 'Coffee'])).sort(), ['board_games', 'coffee_maker', 'hangers', 'iron'].sort());
});

test('bandEffects: a planted +15% is recovered as a true percentage and is clear when the placebos show little noise', () => {
  const e = bandEffects(bandMarket(0.005), { minCount: 30 });
  assert.ok(e.noise < 0.02, `noise ${e.noise}`);
  const hot = e.features.hot_tub;
  assert.ok(Math.abs(hot.logCoefficient.estimate - 0.15) < 0.02, `log points ${hot.logCoefficient.estimate}`);
  assert.ok(Math.abs(hot.share.estimate - (Math.exp(0.15) - 1)) < 0.025, `share ${hot.share.estimate}`);
  assert.ok(Math.abs(hot.share.estimate - shareOf(hot.logCoefficient.estimate)) < 0.0002, 'the share is exp(b) - 1 of the stored coefficient');
  assert.equal(hot.clear, true);
  assert.ok(hot.logCoefficient.widenedSe > hot.logCoefficient.se);
  assert.equal(Object.values(e.placebo).filter((v) => v != null).length, 10);
});

test('bandEffects: a planted placebo spread widens every range, so a real but small +3% is no longer clear and +15% still is', () => {
  const quiet = bandEffects(bandMarket(0.005), { minCount: 30 }), noisy = bandEffects(bandMarket(0.05), { minCount: 30 });
  assert.ok(Math.abs(noisy.noise - 0.05) < 0.012, `the planted 0.05 is measured (${noisy.noise})`);
  assert.equal(quiet.features.fire_pit.clear, true, 'with little noise the small effect shows');
  assert.equal(noisy.features.fire_pit.clear, false, 'with noise as large as the effect, it does not');
  assert.ok(noisy.features.fire_pit.share.low < 0 && noisy.features.fire_pit.share.high > 0);
  assert.equal(noisy.features.hot_tub.clear, true);
  assert.ok(noisy.features.hot_tub.share.high - noisy.features.hot_tub.share.low > quiet.features.hot_tub.share.high - quiet.features.hot_tub.share.low);
});

test('bandEffects: when any placebo cannot be measured there is no yardstick, so there is no figure at all', () => {
  const rows = bandMarket(0.005); rows.forEach((l) => { l.placebos = l.placebos.filter((k) => k !== 'hangers'); });
  assert.deepEqual(bandEffects(rows, { minCount: 30 }), { noise: null, placebo: { ...Object.fromEntries(PLACEBO_KEYS.map((k) => [k, bandEffects(rows, { minCount: 30 }).placebo[k]])) }, features: {} });
  assert.equal(bandEffects(rows, { minCount: 30 }).placebo.hangers, null);
});

test('buildFeatureTable: one figure per kind and size band, none pooled; units get no hot tub, pool, sauna or gym', () => {
  const houses = bandMarket(0.005);
  const units = bandMarket(0.005, 23).map((l) => ({ ...l, kind: 'unit', id: `u${l.id}`, features: [...l.features, ...(Number(l.id) % 3 === 0 ? ['private_pool'] : []), ...(Number(l.id) % 4 === 0 ? ['gym'] : [])] }));
  const t = buildFeatureTable([...houses, ...units]);
  assert.deepEqual(Object.keys(t.kinds.house.bands).sort(), ['0-2', '3', '4-8']);
  assert.equal(t.kinds.house.bands['3'].listings, 3600);
  assert.ok(t.kinds.house.bands['3'].features.hot_tub.clear);
  assert.deepEqual(t.kinds.house.bands['0-2'].features, {}, 'no listings of that size: no figure, and nothing borrowed from another size');
  assert.equal(t.kinds.house.features, undefined, 'there is no figure for all sizes together');
  const u = t.kinds.unit.bands['3'].features;
  assert.ok(u.fire_pit, 'units still get figures for what is theirs');
  for (const k of NO_FIGURE_FOR_UNITS) assert.equal(u[k], undefined, k);
  assert.deepEqual(NO_FIGURE_FOR_UNITS, ['hot_tub', 'private_pool', 'sauna', 'gym']);
});

test('buildFeatureTable: asking-rate baselines by neighbourhood and bedrooms (10 or more listings), with each neighbourhood\'s middle', () => {
  const rows = bandMarket(0.005);
  const t = buildFeatureTable([...rows, { ...rows[0], id: 'lonely', neighbourhood: 'Tiny', lat: 35, lng: -119 }]);
  assert.equal(t.kinds.house.baselines.Area3['3'].n, 300);
  assert.ok(t.kinds.house.baselines.Area3['3'].price > 200);
  assert.deepEqual(t.neighbourhoods.Area3, { lat: 34.03, lng: -118.2 });
  assert.equal(t.kinds.house.baselines.Tiny, undefined, 'one listing is not a baseline');
  assert.equal(t.neighbourhoods.Tiny, undefined, 'and its position is never published');
  assert.equal(t.kinds.house.baselines.all, undefined, 'there is no rate for the whole area');
});

test('bathsOf: the number column, or the text when the column is blank (as in the real file)', () => {
  assert.equal(bathsOf('1.5', ''), 1.5); assert.equal(bathsOf('', '2 baths'), 2); assert.equal(bathsOf('', '1.5 shared baths'), 1.5);
  assert.equal(bathsOf('', 'Half-bath'), 0.5); assert.equal(bathsOf('', 'Shared half-bath'), 0.5);
  for (const v of [['', ''], [undefined, undefined], ['', 'none']]) assert.equal(bathsOf(...v), null);
  const row = { id: '1', property_type: 'Entire home', room_type: 'Entire home/apt', bedrooms: '2', price: '$250.00', latitude: '34.1', longitude: '-118.3', amenities: '[]', accommodates: '4', bathrooms: '', bathrooms_text: '2 baths' };
  assert.equal(listingFromRow(row).bathrooms, 2);
});

test('adjustedEffects: columns with no variation are dropped instead of breaking everything', () => {
  const rows = market(); rows.forEach((l) => { l.bathrooms = l.bedrooms; l.sleeps = l.bedrooms * 2; });
  const e = adjustedEffects(rows, (l) => Math.log(l.price), { minCount: 30 });
  assert.ok(Math.abs(e.hot_tub.estimate - 0.15) < 0.03, `hot tub ${e.hot_tub?.estimate}`);
});
