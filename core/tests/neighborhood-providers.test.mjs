import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { laCountyStr, parseUsDateMs } from '../providers/la-county-str.js';
import { laCitySolarPermits, parseLadbsAddress, cleanApn } from '../providers/la-city-solar-permits.js';
import { laCountySolarPermits } from '../providers/la-county-solar-permits.js';
import { laCityMeteredParking } from '../providers/la-city-metered-parking.js';
import { laCityParkingLots, parseSpaces } from '../providers/la-city-parking-lots.js';
import { laCountyParkingLots } from '../providers/la-county-parking-lots.js';
import { laCityParkingBusinesses } from '../providers/la-city-parking-businesses.js';
import { caltransParkAndRide } from '../providers/caltrans-park-and-ride.js';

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

const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
const deps = (fetch, extra = {}) => ({ fetch, now: NOW, ...extra });
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
};

// ---- la-county-str -----------------------------------------------------------------------------------------------

test('la-county-str: recorded 91001 fixture counts total vs active registrations and handles missing/invalid dates', async () => {
  const f = router([['TTC_Short-Term_Rental', json(fx('la-county-str-91001.json'))]]);
  const r = await laCountyStr.lookup({ address: '123 E Las Flores Dr, Altadena, CA 91001' }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.zip, '91001');
  assert.equal(r.radiusM, null);
  assert.equal(r.retrievedAt, NOW);
  assert.equal(r.fields.registered_str_zip_total.value, 10);
  // fixture has 5 expired (11/30/2025), 5 expired (1/31/2026, 10/31/2026) relative to NOW 2026-11-29 -> 0 active
  assert.equal(r.fields.registered_str_zip_active.value, 0);
  assert.equal(r.fields.registered_str_zip_total.retrievedAt, NOW);
  assert.match(r.fields.registered_str_zip_total.source, /TTC Short-Term Rentals/);
  assert.ok(!JSON.stringify(r).includes('Applicant_Name'));

  // With an earlier clock, 10/31/2026 rows are active
  const earlier = await laCountyStr.lookup({ zip: '91001' }, { fetch: f, now: '2026-06-01T00:00:00Z' });
  assert.equal(earlier.fields.registered_str_zip_active.value, 3);

  // Unparseable dates (like 9/31/2026 in live data) become unavailable when all dates are unparseable
  assert.equal(parseUsDateMs('9/31/2026'), null);
  const badDates = await laCountyStr.lookup(
    { zip: '91001' },
    deps(router([['TTC_Short-Term_Rental', json({ features: [{ attributes: { Property_Address: '1 A St 91001', Expiration_Date: '9/31/2026' } }] })]])),
  );
  assert.equal(badDates.fields.registered_str_zip_active.tag, 'unavailable');
  assert.equal(badDates.fields.registered_str_zip_active.value, null);
});

test('la-county-str: rejects unsafe/missing zip and returns no_match when 0 unincorporated rows match', async () => {
  const f = router([['TTC_Short-Term_Rental', json({ features: [] })]]);
  assert.equal((await laCountyStr.lookup({}, deps(f))).code, 'bad_query');
  assert.equal((await laCountyStr.lookup({ zip: "91001' OR '1'='1" }, deps(f))).code, 'bad_query');
  assert.equal(f.calls.length, 0);
  const miss = await laCountyStr.lookup({ zip: '90012' }, deps(f));
  assert.equal(miss.ok, false);
  assert.equal(miss.code, 'no_match');
  assert.match(miss.reason, /unincorporated/);
});

// ---- la-city-solar-permits ---------------------------------------------------------------------------------------

test('la-city-solar-permits: recorded APN fixture returns permit count and latest issue date', async () => {
  const f = router([['ysqd-apz7.json', json(fx('la-city-solar-2287015045.json'))]]);
  const r = await laCitySolarPermits.lookup({ apn: '2287-015-045' }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'apn');
  assert.equal(r.radiusM, null);
  assert.equal(r.fields.solar_permits_count.value, 2);
  assert.equal(r.fields.solar_permits_count.retrievedAt, NOW);
  assert.equal(r.fields.latest_solar_issue_date.value, '2020-05-06');
  assert.match(new URL(f.calls[0].url).searchParams.get('$where'), /apn='2287015045' AND solar='Y'/);
});

test('la-city-solar-permits: address/radius modes, SQL safety, and unavailable when 0 permits', async () => {
  assert.equal(cleanApn('2287-015-045'), '2287015045');
  assert.equal(cleanApn('abc'), null);
  assert.equal(parseLadbsAddress('3854 N Encino Hills Pl, Los Angeles, CA 91436'), '3854 N ENCINO HILLS PL');
  assert.equal(parseLadbsAddress("3854 N O'Brien St"), null);

  const f = router([['ysqd-apz7.json', json([])]]);
  const bad = await laCitySolarPermits.lookup({ address: "200 N Spring St'; DROP TABLE x" }, deps(f));
  assert.equal(bad.code, 'bad_query');
  assert.equal(f.calls.length, 0);

  const rad = await laCitySolarPermits.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 300 }, deps(f));
  assert.equal(rad.ok, true);
  assert.equal(rad.radiusM, 300);
  assert.equal(rad.fields.solar_permits_count.radiusM, 300);
  assert.equal(rad.fields.solar_permits_count.value, 0);
  assert.equal(rad.fields.latest_solar_issue_date.tag, 'unavailable');
  assert.equal(rad.fields.latest_solar_issue_date.value, null);
});

// ---- la-county-solar-permits -------------------------------------------------------------------------------------

test('la-county-solar-permits: recorded EPIC-LA fixture counts total vs non-canceled/non-expired and handles null dates', async () => {
  const f = router([['EPIC-LA_Case_History_view', json(fx('la-county-solar-epicla.json'))]]);
  const r = await laCountySolarPermits.lookup({ lat: 34.1142, lng: -118.7763, radiusM: 400 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 400);
  assert.equal(r.fields.solar_permits_count.value, 3);
  assert.equal(r.fields.solar_permits_count.radiusM, 400);
  // 1 Finaled, 1 Expired, 1 Canceled -> 1 active
  assert.equal(r.fields.solar_permits_active_count.value, 1);
  assert.equal(r.fields.latest_solar_issuance_date.value, '2018-01-03');

  const noDates = await laCountySolarPermits.lookup(
    { ain: '4443-012-014' },
    deps(router([['EPIC-LA_Case_History_view', json({ features: [{ attributes: { CASENUMBER: 'X', STATUS: 'Expired', ISSUANCE_DATE: null } }] })]])),
  );
  assert.equal(noDates.fields.latest_solar_issuance_date.tag, 'unavailable');
  assert.equal((await laCountySolarPermits.lookup({ ain: 'bad' }, deps(f))).code, 'bad_query');
});

// ---- la-city-metered-parking -------------------------------------------------------------------------------------

test('la-city-metered-parking: recorded grouped fixture returns space count with radius and retrievedAt', async () => {
  const f = router([['s49e-q6j2.json', json(fx('la-city-metered-parking-spring-500m.json'))]]);
  const r = await laCityMeteredParking.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 500 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 500);
  assert.equal(r.fields.metered_parking_spaces.value, 179);
  assert.equal(r.fields.metered_parking_spaces.radiusM, 500);
  assert.equal(r.fields.metered_parking_spaces.retrievedAt, NOW);
  assert.equal(r.byType['Single-Space'], 179);

  const badCount = await laCityMeteredParking.lookup(
    { lat: 34.05, lng: -118.24 },
    deps(router([['s49e-q6j2.json', json([{ metertype: 'Single-Space', cnt: 'NaN' }])]])),
  );
  assert.equal(badCount.code, 'malformed_json');
});

// ---- la-city-parking-lots ----------------------------------------------------------------------------------------

test('la-city-parking-lots: recorded fixture sums numeric Spaces; missing Spaces ("--") stays unavailable', async () => {
  assert.equal(parseSpaces('471'), 471);
  assert.equal(parseSpaces('--'), null);
  assert.equal(parseSpaces('0'), null);

  const f = router([['LADOT/MapServer/2', json(fx('la-city-parking-lots-spring-1000m.json'))]]);
  const r = await laCityParkingLots.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 1000 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 1000);
  assert.equal(r.fields.city_parking_lot_count.value, 2);
  assert.equal(r.fields.city_parking_spaces.value, 770);
  assert.equal(r.fields.city_parking_spaces.radiusM, 1000);

  const uncounted = await laCityParkingLots.lookup(
    { lat: 34.05, lng: -118.24, radiusM: 500 },
    deps(router([['LADOT/MapServer/2', json({ features: [{ attributes: { FacilityID: '666', Status: 'Operational', Spaces: '--' } }] })]])),
  );
  assert.equal(uncounted.fields.city_parking_lot_count.value, 1);
  assert.equal(uncounted.fields.city_parking_spaces.tag, 'unavailable');
  assert.equal(uncounted.fields.city_parking_spaces.value, null);
});

// ---- la-county-parking-lots --------------------------------------------------------------------------------------

test('la-county-parking-lots: recorded LARIAC fixture counts polygons and converts Web Mercator Shape__Area to sqft', async () => {
  const f = router([['Parking_Lots_(2014)_from_LARIAC', json(fx('la-county-parking-lots-spring-500m.json'))]]);
  const r = await laCountyParkingLots.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 500 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 500);
  assert.equal(r.fields.surface_parking_polygon_count.value, 10);
  assert.equal(r.fields.surface_parking_polygon_count.radiusM, 500);
  // Sum of Shape__Area in fixture is ~10,321.0039 Web Mercator m2 -> * cos^2(34.0537) * 10.7639 ~= 76,268 sqft
  assert.ok(r.fields.surface_parking_area_sqft.value > 75000 && r.fields.surface_parking_area_sqft.value < 78000);
  assert.equal(r.fields.surface_parking_area_sqft.unit, 'sqft');

  const empty = await laCountyParkingLots.lookup(
    { lat: 34.05, lng: -118.24, radiusM: 500 },
    deps(router([['Parking_Lots_(2014)_from_LARIAC', json({ features: [] })]])),
  );
  assert.equal(empty.fields.surface_parking_polygon_count.value, 0);
  assert.equal(empty.fields.surface_parking_area_sqft.tag, 'unavailable');
});

// ---- la-city-parking-businesses ----------------------------------------------------------------------------------

test('la-city-parking-businesses: recorded 6rrh-rzua fixture counts NAICS 812930 registrations with radius and date', async () => {
  const f = router([['6rrh-rzua.json', json(fx('la-city-parking-businesses-spring-500m.json'))]]);
  const r = await laCityParkingBusinesses.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 500 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 500);
  assert.equal(r.fields.commercial_parking_business_count.value, 5);
  assert.equal(r.fields.commercial_parking_business_count.radiusM, 500);
  assert.equal(r.fields.commercial_parking_business_count.retrievedAt, NOW);
  assert.match(new URL(f.calls[0].url).searchParams.get('$where'), /naics='812930'/);
});

// ---- caltrans-park-and-ride --------------------------------------------------------------------------------------

test('caltrans-park-and-ride: recorded fixture counts lots and sums F__OF_SPACES; missing spaces is unavailable', async () => {
  const f = router([['Park_and_Ride', json(fx('caltrans-park-and-ride-la-15km.json'))]]);
  const r = await caltransParkAndRide.lookup({ lat: 34.0537, lng: -118.2427, radiusM: 15000 }, deps(f));
  assert.equal(r.ok, true);
  assert.equal(r.radiusM, 15000);
  assert.equal(r.fields.park_and_ride_lot_count.value, 2);
  assert.equal(r.fields.park_and_ride_spaces.value, 405);
  assert.equal(r.fields.park_and_ride_spaces.radiusM, 15000);

  const nullSpaces = await caltransParkAndRide.lookup(
    { lat: 34.05, lng: -118.24, radiusM: 1000 },
    deps(router([['Park_and_Ride', json({ features: [{ attributes: { LOT_ID__: 1, F__OF_SPACES: null } }] })]])),
  );
  assert.equal(nullSpaces.fields.park_and_ride_spaces.tag, 'unavailable');
});

// ---- shared failure modes & determinism --------------------------------------------------------------------------

test('all 8 providers return failure objects on HTTP/timeout/malformed/no_fetch and do not mutate frozen queries', async () => {
  const providers = [
    [laCountyStr, { zip: '91001' }],
    [laCitySolarPermits, { apn: '2287015045' }],
    [laCountySolarPermits, { lat: 34.11, lng: -118.77, radiusM: 400 }],
    [laCityMeteredParking, { lat: 34.05, lng: -118.24, radiusM: 500 }],
    [laCityParkingLots, { lat: 34.05, lng: -118.24, radiusM: 500 }],
    [laCountyParkingLots, { lat: 34.05, lng: -118.24, radiusM: 500 }],
    [laCityParkingBusinesses, { lat: 34.05, lng: -118.24, radiusM: 500 }],
    [caltransParkAndRide, { lat: 34.05, lng: -118.24, radiusM: 5000 }],
  ];
  for (const [p, q] of providers) {
    assert.equal(p.needsKey, false, p.id);
    assert.ok(p.licenseNote.length > 10, p.id);
    assert.equal((await p.lookup(deepFreeze({ ...q }), { now: NOW })).code, 'no_fetch', p.id);
    assert.equal((await p.lookup(q, deps(router([[() => true, json({}, 500)]])))).code, 'server_error', p.id);
    assert.equal((await p.lookup(q, deps(hang, { timeoutMs: 15 }))).code, 'timeout', p.id);
    assert.equal((await p.lookup(q, deps(router([[() => true, new Response('<html>', { status: 200 })]])))).code, 'malformed_json', p.id);
  }
  // Bad coordinates/radius on spatial providers
  for (const p of [laCityMeteredParking, laCityParkingLots, laCountyParkingLots, laCityParkingBusinesses, caltransParkAndRide]) {
    assert.equal((await p.lookup({ lat: 'x', lng: -118 }, deps(router([])))).code, 'bad_query', p.id);
    assert.equal((await p.lookup({ lat: 34, lng: -118, radiusM: 0 }, deps(router([])))).code, 'bad_query', p.id);
  }
});
