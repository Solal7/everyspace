// @ts-check
// LADOT Metered Parking Inventory & Policies (data.lacity.org/resource/s49e-q6j2). Verified live 2026-11-29.
// Counts official on-street metered parking spaces within a radius in the City of Los Angeles using Socrata
// `within_circle(latlng, lat, lng, radiusM)` grouped by `metertype`. Public Domain. Covers City of LA metered
// curb spaces only (excludes unmetered curb spaces, off-street lots, and other cities).

import { callJson, qs, fail, isoNow, text, sourced } from './util.js';

export const ENDPOINT = 'https://data.lacity.org/resource/s49e-q6j2.json';
export const SOURCE = 'LADOT Metered Parking Inventory & Policies (City of LA)';
const DEFAULT_RADIUS_M = 500;
const MAX_RADIUS_M = 50000;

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
    $select: 'metertype,count(*) as cnt',
    $where: `within_circle(latlng, ${query.lat}, ${query.lng}, ${radiusM})`,
    $group: 'metertype',
  });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (!Array.isArray(r.json)) return fail('malformed response: expected array', 'malformed_json');

  let total = 0;
  /** @type {Record<string, number>} */
  const byType = {};
  for (const row of r.json) {
    const cnt = Number(row?.cnt);
    if (!Number.isFinite(cnt) || cnt < 0 || !Number.isInteger(cnt)) {
      return fail('malformed count in response', 'malformed_json');
    }
    const label = text(row?.metertype) ?? 'Unspecified';
    byType[label] = (byType[label] ?? 0) + cnt;
    total += cnt;
  }

  const breakdown = Object.entries(byType).map(([k, v]) => `${k}: ${v}`).join(', ');
  const countField = sourced(total, {
    tag: 'measured',
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: 0.9,
    unit: 'spaces',
    method: `within_circle(latlng, ${query.lat}, ${query.lng}, ${radiusM}) grouped by metertype`,
    note: `City of LA on-street metered spaces within ${radiusM} m (${breakdown || 'none'}). Excludes unmetered curb spaces, off-street lots, and areas outside City of LA.`,
  });
  countField.radiusM = radiusM;

  return {
    ok: /** @type {const} */ (true),
    radiusM,
    retrievedAt: at,
    byType,
    fields: {
      metered_parking_spaces: countField,
    },
  };
}

export const laCityMeteredParking = {
  id: 'la-city-metered-parking',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'primary',
  priority: 10,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (City of LA only)' },
  retentionDays: null,
  licenseNote: 'Public Domain (LADOT via data.lacity.org; https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6).',
  lookup,
};
