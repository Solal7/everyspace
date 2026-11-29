// @ts-check
// LADOT City Owned Parking Lots (maps.lacity.org/lahub/rest/services/LADOT/MapServer/2). Verified live 2026-11-29.
// Covers City of Los Angeles municipal off-street lots/garages only (110 facilities citywide; GeoHub item last modified
// 2016-08-12). Excludes private/commercial garages and metered curb spaces. Missing/non-numeric Spaces ("--") are never
// treated as 0.

import { callJson, qs, fail, isoNow, num, text, sourced, unavailable } from './util.js';

export const ENDPOINT = 'https://maps.lacity.org/lahub/rest/services/LADOT/MapServer/2/query';
export const SOURCE = 'LADOT City Owned Parking Lots (City of LA)';
const DEFAULT_RADIUS_M = 1000;
const MAX_RADIUS_M = 50000;
const OUT_FIELDS = 'FacilityID,LotName,Address,City,Spaces,Status,Type,HourlyCost,DailyCost,Lat,Lon';

/**
 * Parse a numeric space count string like "471"; returns null for "--", "", null, etc.
 * @param {any} raw
 * @returns {number|null}
 */
export function parseSpaces(raw) {
  const s = text(raw);
  if (!s || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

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
    geometry: `${query.lng},${query.lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(radiusM),
    units: 'esriSRUnit_Meter',
    outFields: OUT_FIELDS,
    returnGeometry: 'false',
    f: 'json',
  });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (r.json?.error) return fail(`service error: ${r.json.error.message ?? r.json.error.code ?? 'unknown'}`, 'http_error');
  const features = r.json?.features;
  if (!Array.isArray(features)) return fail('malformed response', 'malformed_json');

  const records = features.map((f) => {
    const a = f?.attributes ?? {};
    const status = text(a.Status);
    return {
      facilityId: text(a.FacilityID),
      lotName: text(a.LotName),
      address: text(a.Address),
      city: text(a.City),
      spaces: parseSpaces(a.Spaces),
      status,
      operational: status ? /^operational$/i.test(status) : null,
      type: text(a.Type),
      hourlyCost: text(a.HourlyCost),
      dailyCost: text(a.DailyCost),
      lat: num(a.Lat),
      lng: num(a.Lon),
    };
  });

  const operationalLots = records.filter((x) => x.operational === true);
  const withSpaces = operationalLots.filter((x) => x.spaces !== null);
  const totalSpaces = withSpaces.reduce((sum, x) => sum + /** @type {number} */ (x.spaces), 0);

  const meta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: 0.75,
  };
  const scopeNote = `City of LA municipal parking lots within ${radiusM} m (dataset item last modified 2016-08-12; excludes private/commercial garages and non-LA cities).`;

  const lotField = sourced(records.length, {
    ...meta,
    unit: 'lots',
    method: `LADOT City Owned Parking Lots intersecting ${radiusM} m buffer around (${query.lat}, ${query.lng})`,
    note: `${operationalLots.length} Operational. ${scopeNote}`,
  });
  lotField.radiusM = radiusM;

  const spacesField = withSpaces.length
    ? sourced(totalSpaces, {
        ...meta,
        unit: 'spaces',
        method: `sum of numeric Spaces across Operational City-owned lots within ${radiusM} m`,
        note: `${withSpaces.length} of ${operationalLots.length} operational lots report a numeric space count. ${scopeNote}`,
      })
    : unavailable(
        operationalLots.length
          ? 'matched operational City-owned lots record no numeric Spaces'
          : 'no operational City-owned parking lots within radius',
        SOURCE,
      );
  if (spacesField.tag !== 'unavailable') spacesField.radiusM = radiusM;

  return {
    ok: /** @type {const} */ (true),
    radiusM,
    retrievedAt: at,
    fields: {
      city_parking_lot_count: lotField,
      city_parking_spaces: spacesField,
    },
    records,
  };
}

export const laCityParkingLots = {
  id: 'la-city-parking-lots',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 20,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (City of LA only)' },
  retentionDays: null,
  licenseNote: 'Public City of LA GeoHub MapServer (copyrightText empty on service; governed by City of LA Open Data Terms of Use: https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6).',
  lookup,
};
