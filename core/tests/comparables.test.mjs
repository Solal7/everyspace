import test from 'node:test';
import assert from 'node:assert/strict';
import { selectComparables, haversineKm, parsePrice } from '../comparables.js';

const row = (o) => ({ id: '1', latitude: 34.05, longitude: -118.25, room_type: 'Entire home/apt', bedrooms: 2, price: '$150.00', minimum_nights: 2, ...o });
const q = { roomType: 'Entire home/apt', bedrooms: 2, lat: 34.05, lon: -118.25, maxKm: 3 };

test('haversine: known distances', () => {
  assert.equal(haversineKm(34.05, -118.25, 34.05, -118.25), 0);
  // Los Angeles to Santa Monica pier is roughly 24 km
  const d = haversineKm(34.0522, -118.2437, 34.0092, -118.4977);
  assert.ok(d > 22 && d < 26, String(d));
});

test('parsePrice: dollars strings and numbers, nothing else', () => {
  assert.equal(parsePrice('$1,234.50'), 1234.5);
  assert.equal(parsePrice(99), 99);
  for (const bad of ['', 'free', '$0', 0, -5, null, undefined, NaN, '12abc']) assert.equal(parsePrice(bad), null);
});

test('same room type, bedrooms within 1, within distance, nearest first', () => {
  const rows = [
    row({ id: 'far', longitude: -118.20 }), // about 4.6 km
    row({ id: 'b', latitude: 34.052 }),
    row({ id: 'a', latitude: 34.0505 }),
    row({ id: 'wrongType', room_type: 'Private room' }),
    row({ id: 'beds4', bedrooms: 4 }),
    row({ id: 'beds3', bedrooms: 3, latitude: 34.06 }),
    row({ id: 'nobeds', bedrooms: '' }),
  ];
  const out = selectComparables(rows, q);
  assert.deepEqual(out.map((c) => c.id), ['a', 'b', 'beds3']);
  assert.ok(out[0].distanceKm < out[1].distanceKm);
  assert.equal(out[0].price, 150);
});

test('ties in distance break by id; limit and excludeId apply', () => {
  const rows = [row({ id: 'z' }), row({ id: 'm' }), row({ id: 'a' })];
  assert.deepEqual(selectComparables(rows, { ...q, limit: 2 }).map((c) => c.id), ['a', 'm']);
  assert.deepEqual(selectComparables(rows, { ...q, excludeId: 'a' }).map((c) => c.id), ['m', 'z']);
});

test('bad rows and bad queries are skipped, inputs are not mutated', () => {
  const rows = [null, 5, row({ id: 'x', latitude: 'north' }), row({ id: 'y', latitude: 99 }), row({ id: '' }), row({ id: 'ok' })];
  const copy = JSON.parse(JSON.stringify(rows));
  assert.deepEqual(selectComparables(rows, q).map((c) => c.id), ['ok']);
  assert.deepEqual(rows, copy);
  assert.deepEqual(selectComparables('nope', q), []);
  assert.deepEqual(selectComparables(rows, { ...q, lat: NaN }), []);
});

test('amenities parse from a JSON string or an array; room type match ignores case', () => {
  const out = selectComparables([row({ id: 'p', room_type: 'entire home/apt', amenities: '["Hot tub","Wifi"]' }), row({ id: 'q', amenities: ['Pool', 5] })], q);
  assert.deepEqual(out.find((c) => c.id === 'p').amenities, ['Hot tub', 'Wifi']);
  assert.deepEqual(out.find((c) => c.id === 'q').amenities, ['Pool']);
});
