// @ts-check
// LA City Office of Finance Listing of Active Businesses (data.lacity.org/resource/6rrh-rzua.json), filtered to
// primary NAICS 812930 ("Parking lots & garages", 2,112 active registrations citywide). Verified live 2026-11-29.
// Updated monthly; CC0 Public Domain Dedication. Covers City of Los Angeles business tax registrations only.
// Counts registered commercial parking business locations, NOT space capacity; omits municipal/free lots and any
// operators registered under general real-estate or other NAICS codes.

import { callJson, qs, fail, isoNow, num, text, sourced } from './util.js';

export const ENDPOINT = 'https://data.lacity.org/resource/6rrh-rzua.json';
export const SOURCE = 'LA City Active Businesses — Parking Lots & Garages (NAICS 812930)';
export const NAICS_PARKING = '812930';
const DEFAULT_RADIUS_M = 500;
const MAX_RADIUS_M = 50000;
const SELECT = 'location_account,business_name,dba_name,street_address,city,zip_code,naics,primary_naics_description,location_start_date,location_1';

/**
 * @param {{lat:number, lng:number, radiusM?:number}} query
 * @param {import('./types.js').ProviderDeps} deps
 */
async function lookup(query, deps) {
  const at = isoNow(deps?.now);
  if (!query || !Number.isFinite(query.lat) || !Number.isFinite(query.lng)) {
    return fail('finite lat and lng required', 'bad_query');
  }
  const rIn = query.radiusM === undefined ? DEFAULT_RADIUS_M : Number(query.radiusM);
  if (!Number.isFinite(rIn) || rIn <= 0 || rIn > MAX_RADIUS_M) {
    return fail(`radiusM must be in (0, ${MAX_RADIUS_M}]`, 'bad_query');
  }
  const radiusM = Math.round(rIn);

  const url = `${ENDPOINT}?` + qs({
    $select: SELECT,
    $where: `within_circle(location_1, ${query.lat}, ${query.lng}, ${radiusM}) AND naics='${NAICS_PARKING}'`,
    $limit: '1000',
  });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (!Array.isArray(r.json)) return fail('malformed response: expected array', 'malformed_json');

  const records = r.json.map((row) => ({
    locationAccount: text(row.location_account),
    businessName: text(row.business_name),
    dbaName: text(row.dba_name),
    streetAddress: text(row.street_address),
    city: text(row.city),
    zip: text(row.zip_code),
    naics: text(row.naics),
    startDate: text(row.location_start_date),
    lat: num(row.location_1?.latitude),
    lng: num(row.location_1?.longitude),
  }));

  const truncated = records.length >= 1000;
  const countField = sourced(records.length, {
    tag: 'measured',
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: 0.75,
    unit: 'businesses',
    method: `within_circle(location_1, ${query.lat}, ${query.lng}, ${radiusM}) AND naics='${NAICS_PARKING}'`,
    note: `Active City of LA Office of Finance business tax registrations (NAICS ${NAICS_PARKING}) within ${radiusM} m; counts registered operators/locations rather than parking space capacity, and excludes municipal lots and non-LA cities.${truncated ? ' Truncated at 1,000 rows.' : ''}`,
  });
  countField.radiusM = radiusM;

  return {
    ok: /** @type {const} */ (true),
    radiusM,
    retrievedAt: at,
    truncated,
    fields: {
      commercial_parking_business_count: countField,
    },
    records,
  };
}

export const laCityParkingBusinesses = {
  id: 'la-city-parking-businesses',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 25,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (City of LA only)' },
  retentionDays: null,
  licenseNote: 'Creative Commons 1.0 Universal (CC0 Public Domain Dedication, http://creativecommons.org/publicdomain/zero/1.0/legalcode) via data.lacity.org.',
  lookup,
};
