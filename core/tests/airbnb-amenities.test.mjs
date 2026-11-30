import test from 'node:test';
import assert from 'node:assert/strict';
import { bathsOf, FEATURES, FEATURE_KEYS, parsePrice, kindOf, featuresOf, listingFromRow, buildFeatureTable, adjustedEffects, parseCsv, KEEP_COLUMNS } from '../airbnb-amenities.js';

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
  assert.deepEqual(listingFromRow(ok), { id: '1', kind: 'house', bedrooms: 2, price: 250, lat: 34.1, lng: -118.3, bathrooms: 1.5, sleeps: 4, neighbourhood: 'Venice', features: ['hot_tub'], nights: 120 });
  assert.equal(listingFromRow({ ...ok, estimated_occupancy_l365d: '0' }).nights, null, 'zero modelled nights is "none modelled", not a measured zero');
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

test('buildFeatureTable: feature shares, a nights figure, and baselines by bedrooms and neighbourhood', () => {
  const t = buildFeatureTable(market());
  assert.ok(Math.abs(t.house.features.hot_tub.price.estimate - 0.15) < 0.03);
  assert.ok(t.house.features.hot_tub.nights.estimate > 0, 'modelled nights are higher with it in this data');
  assert.ok(t.house.baselines.all[2].price > 0 && t.house.baselines.byArea.Area7[3].n >= 10);
  assert.equal(t.unit.listings, 0); assert.deepEqual(t.unit.features, {});
  assert.equal(t.house.features.private_pool, undefined);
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
