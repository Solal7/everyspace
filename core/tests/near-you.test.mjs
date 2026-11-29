import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nearYou, classifyPlace, formatMonthYear } from '../near-you.js';

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/providers/${name}`, import.meta.url), 'utf8'));
const NOW = '2026-11-29T12:00:00Z';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function router(routes) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    for (const [m, h] of routes) {
      if (typeof m === 'function' ? m(String(url), init) : String(url).includes(m)) {
        return typeof h === 'function' ? h(String(url), init) : h.clone();
      }
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  f.calls = calls;
  return f;
}

const hang = (_u, init) => new Promise((_, rej) => {
  if (init?.signal) init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
});

test('classifyPlace and formatMonthYear distinguish City of LA, unincorporated LA County, other cities, and outside LA', () => {
  assert.equal(classifyPlace({ address: '4321 N Example Ave, Los Angeles, CA 90099' }).zone, 'city_of_la');
  assert.equal(classifyPlace({ city: 'Van Nuys', state: 'CA' }).zone, 'city_of_la');
  assert.equal(classifyPlace({ address: '101 Example Way, Altadena, CA 91001' }).zone, 'unincorporated');
  assert.equal(classifyPlace({ city: 'Marina del Rey', state: 'CA' }).zone, 'unincorporated');
  assert.equal(classifyPlace({ address: '123 Ocean Ave, Santa Monica, CA 90401' }).zone, 'other_la_city');
  assert.equal(classifyPlace({ address: '100 Main St, Phoenix, AZ 85001' }).zone, 'outside_ca');
  assert.equal(classifyPlace({ lat: 34.05, lng: -118.24 }).zone, 'unknown_la_jurisdiction');
  assert.equal(formatMonthYear('2026-11-29T12:00:00Z'), 'Nov 2026');
});

test('nearYou (City of Los Angeles): asks only City of LA + countywide/statewide providers, returns plain facts and unavailables', async () => {
  const f = router([
    ['ysqd-apz7.json', json(fx('synthetic-la-city-solar.json'))],
    ['s49e-q6j2.json', json(fx('la-city-metered-parking-spring-500m.json'))],
    ['LADOT/MapServer/2', json(fx('la-city-parking-lots-spring-1000m.json'))],
    ['Parking_Lots_(2014)_from_LARIAC', json(fx('la-county-parking-lots-spring-500m.json'))],
    ['6rrh-rzua.json', json(fx('la-city-parking-businesses-spring-500m.json'))],
    ['Park_and_Ride', json(fx('caltrans-park-and-ride-la-15km.json'))],
  ]);

  const res = await nearYou(
    { lat: 34.0537, lng: -118.2427, address: '4321 N Example Ave, Los Angeles, CA 90099', apn: '9999000001', city: 'Los Angeles', zip: '90099' },
    { fetch: f, now: NOW },
  );

  // Never calls unincorporated-only endpoints for City of LA
  assert.equal(f.calls.length, 6);
  assert.ok(!f.calls.some((c) => c.url.includes('TTC_Short-Term_Rental') || c.url.includes('EPIC-LA')));

  const byKey = Object.fromEntries(res.facts.map((x) => [x.key, x]));
  assert.equal(byKey.solar_permits.count, 2);
  assert.equal(byKey.solar_permits.radiusM, null);
  assert.equal(byKey.solar_permits.sentence, '2 solar permits issued since 2020 at this parcel (City of Los Angeles, Nov 2026)');

  assert.equal(byKey.metered_parking_spaces.count, 179);
  assert.equal(byKey.metered_parking_spaces.radiusM, 250);
  assert.equal(byKey.metered_parking_spaces.sentence, '179 metered street parking spaces within 250 m (City of Los Angeles, Nov 2026)');

  assert.equal(byKey.city_parking_lots.count, 2);
  assert.equal(byKey.city_parking_lots.sentence, '2 City-owned parking lots (770 spaces) within 1,000 m (City of Los Angeles, Nov 2026)');

  assert.equal(byKey.surface_parking_lots.count, 10);
  assert.match(byKey.surface_parking_lots.sentence, /^10 surface parking lot parcels \(76,2\d\d sq ft, 2014 survey\) within 500 m \(Los Angeles County, Nov 2026\)$/);

  assert.equal(byKey.commercial_parking_businesses.count, 5);
  assert.equal(byKey.commercial_parking_businesses.sentence, '5 registered commercial parking businesses within 500 m (City of Los Angeles, Nov 2026)');

  assert.equal(byKey.park_and_ride_lots.count, 2);
  assert.equal(byKey.park_and_ride_lots.sentence, '2 Caltrans Park & Ride lots (405 spaces) within 5,000 m (California, Nov 2026)');

  for (const fact of res.facts) {
    assert.equal(fact.asOf, NOW);
    assert.ok(fact.source && fact.sourceUrl);
    assert.ok(!fact.sentence.includes('\n'));
  }

  const unavailKeys = res.unavailable.map((u) => u.key).sort();
  assert.deepEqual(unavailKeys, ['event_space_supply', 'registered_str', 'storage_supply']);
});

test('nearYou (unincorporated LA County): asks only unincorporated + countywide/statewide providers', async () => {
  const f = router([
    ['TTC_Short-Term_Rental', json(fx('la-county-str-91001.json'))],
    ['EPIC-LA_Case_History_view', json(fx('la-county-solar-epicla.json'))],
    ['Parking_Lots_(2014)_from_LARIAC', json(fx('la-county-parking-lots-spring-500m.json'))],
    ['Park_and_Ride', json(fx('caltrans-park-and-ride-la-15km.json'))],
  ]);

  const res = await nearYou(
    { lat: 34.0003, lng: -118.2999, address: '101 Example Way, Altadena, CA 91001', city: 'Altadena', zip: '91001' },
    { fetch: f, now: '2026-06-01T12:00:00Z' },
  );

  assert.equal(f.calls.length, 4);
  assert.ok(!f.calls.some((c) => c.url.includes('data.lacity.org') || c.url.includes('maps.lacity.org')));

  const byKey = Object.fromEntries(res.facts.map((x) => [x.key, x]));
  assert.equal(byKey.registered_str.count, 3);
  assert.equal(byKey.registered_str.radiusM, null);
  assert.equal(byKey.registered_str.sentence, '3 active registered short-term rentals in ZIP 91001 (unincorporated LA County, Jun 2026)');

  assert.equal(byKey.solar_permits.count, 1);
  assert.equal(byKey.solar_permits.radiusM, 250);
  assert.equal(byKey.solar_permits.sentence, '1 solar permit on record within 250 m (unincorporated LA County, Jun 2026)');

  assert.equal(byKey.surface_parking_lots.count, 10);
  assert.equal(byKey.park_and_ride_lots.count, 2);

  assert.deepEqual(
    res.unavailable.map((u) => u.key).sort(),
    ['city_parking_lots', 'commercial_parking_businesses', 'event_space_supply', 'metered_parking_spaces', 'storage_supply'],
  );
});

test('nearYou (other LA County city and outside California): skips out-of-coverage providers with zero wasted requests', async () => {
  const f = router([
    ['Parking_Lots_(2014)_from_LARIAC', json({ features: [] })],
    ['Park_and_Ride', json({ features: [] })],
  ]);
  const sm = await nearYou(
    { lat: 34.0195, lng: -118.4912, address: '100 Example Blvd, Santa Monica, CA 90401', city: 'Santa Monica', zip: '90401' },
    { fetch: f, now: NOW },
  );
  assert.equal(f.calls.length, 2);
  assert.deepEqual(sm.facts.map((x) => x.key), ['surface_parking_lots', 'park_and_ride_lots']);
  assert.ok(sm.unavailable.some((u) => u.key === 'registered_str'));
  assert.ok(sm.unavailable.some((u) => u.key === 'solar_permits'));
  assert.ok(sm.unavailable.some((u) => u.key === 'metered_parking_spaces'));

  const azCalls = router([]);
  const az = await nearYou(
    { lat: 33.4484, lng: -112.074, address: '100 Example St, Phoenix, AZ 85001', city: 'Phoenix', zip: '85001' },
    { fetch: azCalls, now: NOW },
  );
  assert.equal(azCalls.calls.length, 0);
  assert.equal(az.facts.length, 0);
  assert.equal(az.unavailable.length, 9);
});

test('nearYou: runs in parallel with per-provider timeout; failed/timed-out providers go to unavailable, never zero', async () => {
  const f = router([
    ['ysqd-apz7.json', json({}, 500)],
    ['s49e-q6j2.json', hang],
    ['LADOT/MapServer/2', json(fx('la-city-parking-lots-spring-1000m.json'))],
    ['Parking_Lots_(2014)_from_LARIAC', json(fx('la-county-parking-lots-spring-500m.json'))],
    ['6rrh-rzua.json', json(fx('la-city-parking-businesses-spring-500m.json'))],
    ['Park_and_Ride', json(fx('caltrans-park-and-ride-la-15km.json'))],
  ]);

  const t0 = Date.now();
  const res = await nearYou(
    { lat: 34.0537, lng: -118.2427, city: 'Los Angeles', address: '4321 N Example Ave, Los Angeles, CA 90099' },
    { fetch: f, now: NOW, timeoutMs: 30 },
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 500, `expected parallel timeout, took ${elapsed} ms`);

  const factKeys = res.facts.map((x) => x.key);
  assert.ok(!factKeys.includes('solar_permits'));
  assert.ok(!factKeys.includes('metered_parking_spaces'));
  assert.equal(res.facts.length, 4);

  const solarUnavail = res.unavailable.find((u) => u.key === 'solar_permits');
  const meterUnavail = res.unavailable.find((u) => u.key === 'metered_parking_spaces');
  assert.match(solarUnavail.reason, /500/);
  assert.match(meterUnavail.reason, /timeout/i);
});

test('nearYou: supports injected registry (.get or plain object) and missing providers become unavailable', async () => {
  const customRegistry = {
    get(id) {
      if (id === 'la-city-metered-parking') {
        return {
          async lookup() {
            return {
              ok: true,
              radiusM: 250,
              fields: {
                metered_parking_spaces: { value: 14, tag: 'measured', source: 'LADOT Mock', sourceUrl: 'https://example.test', retrievedAt: NOW, confidence: 0.9, radiusM: 250 },
              },
            };
          },
        };
      }
      return null;
    },
  };

  const res = await nearYou(
    { lat: 34.0537, lng: -118.2427, city: 'Los Angeles' },
    { fetch: router([]), now: NOW, registry: customRegistry },
  );
  assert.equal(res.facts.length, 1);
  assert.equal(res.facts[0].sentence, '14 metered street parking spaces within 250 m (City of Los Angeles, Nov 2026)');
  assert.ok(res.unavailable.some((u) => u.key === 'city_parking_lots' && /not available/.test(u.reason)));
});
