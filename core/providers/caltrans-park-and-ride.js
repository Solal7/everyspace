// @ts-check
// Caltrans Park and Ride (caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/Park_and_Ride/FeatureServer/0).
// Verified live 2026-11-29. Statewide California dataset (73 commuter lots in LA County). Licensed CC BY.
// Counts state/partnered commuter Park & Ride lots and spaces within a radius; does NOT cover general commercial,
// municipal, or residential parking supply.

import { callJson, qs, fail, isoNow, num, pos, text, sourced, unavailable } from './util.js';

export const ENDPOINT = 'https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/Park_and_Ride/FeatureServer/0/query';
export const SOURCE = 'Caltrans Park and Ride';
const DEFAULT_RADIUS_M = 5000;
const MAX_RADIUS_M = 50000;
const OUT_FIELDS = 'LOT_ID__,MOBILITY_HUB_NAME,ADDRESS,CITY,ZIP_CODE,Owner,F__OF_SPACES,F__OF_BIKE_LOCKERS,EV_Chargers,Latitude,Longitude';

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
    resultRecordCount: '1000',
    f: 'json',
  });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (r.json?.error) return fail(`service error: ${r.json.error.message ?? r.json.error.code ?? 'unknown'}`, 'http_error');
  const features = r.json?.features;
  if (!Array.isArray(features)) return fail('malformed response', 'malformed_json');

  const records = features.map((f) => {
    const a = f?.attributes ?? {};
    return {
      lotId: a.LOT_ID__ ?? null,
      name: text(a.MOBILITY_HUB_NAME),
      address: text(a.ADDRESS),
      city: text(a.CITY),
      zip: a.ZIP_CODE ? String(a.ZIP_CODE) : null,
      owner: text(a.Owner),
      spaces: pos(a.F__OF_SPACES),
      bikeLockers: num(a.F__OF_BIKE_LOCKERS),
      evChargers: text(a.EV_Chargers),
      lat: num(a.Latitude),
      lng: num(a.Longitude),
    };
  });

  const withSpaces = records.filter((x) => x.spaces !== null);
  const totalSpaces = withSpaces.reduce((sum, x) => sum + /** @type {number} */ (x.spaces), 0);
  const meta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    license: 'CC-BY-4.0',
    retrievedAt: at,
    confidence: 0.85,
  };
  const scopeNote = `Caltrans commuter Park & Ride lots within ${radiusM} m (carpool/transit commuter lots only, not general commercial/residential parking).`;

  const lotField = sourced(records.length, {
    ...meta,
    unit: 'lots',
    method: `Caltrans Park and Ride features intersecting ${radiusM} m buffer around (${query.lat}, ${query.lng})`,
    note: scopeNote,
  });
  lotField.radiusM = radiusM;

  const spacesField = withSpaces.length
    ? sourced(totalSpaces, {
        ...meta,
        unit: 'spaces',
        method: `sum of F__OF_SPACES across ${withSpaces.length} matched Park & Ride lots within ${radiusM} m`,
        note: scopeNote,
      })
    : unavailable(
        records.length
          ? 'matched Park & Ride lots record no positive F__OF_SPACES'
          : 'no Caltrans Park & Ride lots within radius',
        SOURCE,
      );
  if (spacesField.tag !== 'unavailable') spacesField.radiusM = radiusM;

  return {
    ok: /** @type {const} */ (true),
    radiusM,
    retrievedAt: at,
    fields: {
      park_and_ride_lot_count: lotField,
      park_and_ride_spaces: spacesField,
    },
    records,
  };
}

export const caltransParkAndRide = {
  id: 'caltrans-park-and-ride',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 35,
  verified: true,
  coverage: { state: 'CA' },
  retentionDays: null,
  licenseNote: 'Creative Commons Attribution (CC BY; https://data.ca.gov/dataset/park-and-ride). Credit California Department of Transportation.',
  lookup,
};
