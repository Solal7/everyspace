// @ts-check
// LA County Parking Lots (2014) from LARIAC. Verified live 2026-11-29:
// services.arcgis.com/RmCCgQtiZLDCtblq/.../Parking_Lots_(2014)_from_LARIAC/FeatureServer/0.
// Countywide surface parking lot polygons >= 5,000 sq ft delineated from 2014 LARIAC imagery (162,553 features).
// Polygons are split at Assessor parcel (AIN) boundaries. Shape__Area is in Web Mercator square meters (wkid 3857),
// so ground area is corrected by cos^2(lat) before converting to square feet.
// Excludes lots < 5,000 sq ft, underground/structured garages, rooftop lots, unpaved lots, and post-2014 changes.

import { callJson, qs, fail, isoNow, pos, text, sourced, unavailable, round } from './util.js';

export const ENDPOINT = 'https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/Parking_Lots_(2014)_from_LARIAC/FeatureServer/0/query';
export const SOURCE = 'LA County Parking Lots (2014 LARIAC)';
const DEFAULT_RADIUS_M = 500;
const MAX_RADIUS_M = 25000;
const OUT_FIELDS = 'FID,AIN,UseType,UseDescrip,Shape__Area';
const SQFT_PER_M2 = 10.7639104167;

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
    resultRecordCount: '2000',
    f: 'json',
  });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (r.json?.error) return fail(`service error: ${r.json.error.message ?? r.json.error.code ?? 'unknown'}`, 'http_error');
  const features = r.json?.features;
  if (!Array.isArray(features)) return fail('malformed response', 'malformed_json');

  const cos2 = Math.cos((query.lat * Math.PI) / 180) ** 2;
  let withArea = 0;
  let totalSqft = 0;
  const records = features.map((f) => {
    const a = f?.attributes ?? {};
    const webMercatorM2 = pos(a.Shape__Area);
    const areaSqft = webMercatorM2 !== null ? round(webMercatorM2 * cos2 * SQFT_PER_M2, 1) : null;
    if (areaSqft !== null) {
      withArea++;
      totalSqft += areaSqft;
    }
    return {
      fid: a.FID ?? null,
      ain: text(a.AIN),
      useType: text(a.UseType),
      useDescription: text(a.UseDescrip),
      areaSqft,
    };
  });

  const truncated = Boolean(r.json?.exceededTransferLimit) && records.length >= 2000;
  const meta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: 0.7,
  };
  const limitNote = `2014 LARIAC countywide snapshot of paved surface parking lots >= 5,000 sq ft within ${radiusM} m (polygons split by parcel AIN; excludes garages, rooftop/unpaved lots, lots < 5,000 sq ft, and post-2014 changes).${truncated ? ' Truncated at 2,000 polygons.' : ''}`;

  const countField = sourced(records.length, {
    ...meta,
    unit: 'polygons',
    method: `LARIAC 2014 parking lot polygons intersecting ${radiusM} m buffer around (${query.lat}, ${query.lng})`,
    note: limitNote,
  });
  countField.radiusM = radiusM;

  const areaField = withArea
    ? sourced(Math.round(totalSqft), {
        ...meta,
        unit: 'sqft',
        method: `sum of Shape__Area * cos^2(lat) * 10.7639 across ${withArea} matched parking polygons within ${radiusM} m`,
        note: limitNote,
      })
    : unavailable(
        records.length
          ? 'matched parking lot polygons recorded no positive Shape__Area'
          : 'no LARIAC 2014 surface parking lot polygons within radius',
        SOURCE,
      );
  if (areaField.tag !== 'unavailable') areaField.radiusM = radiusM;

  return {
    ok: /** @type {const} */ (true),
    radiusM,
    retrievedAt: at,
    truncated,
    fields: {
      surface_parking_polygon_count: countField,
      surface_parking_area_sqft: areaField,
    },
    records,
  };
}

export const laCountyParkingLots = {
  id: 'la-county-parking-lots',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 30,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County' },
  retentionDays: null,
  licenseNote: 'No limits, attribute the County of Los Angeles; LA County eGIS Terms of Use (https://egis-lacounty.hub.arcgis.com/pages/terms-of-use).',
  lookup,
};
