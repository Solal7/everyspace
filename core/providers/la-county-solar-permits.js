// @ts-check
// LA County EPIC-LA Case History (unincorporated LA County permitting). Verified live 2026-11-29:
// services.arcgis.com/RmCCgQtiZLDCtblq/.../EPIC-LA_Case_History_view/FeatureServer/0.
// Refreshed each business day. Covers ONLY unincorporated LA County (not City of LA or other incorporated cities).
// Has no dedicated solar boolean column; matches PermitManagement cases whose DESCRIPTION, CASENAME, or WORKCLASS_NAME
// contains SOLAR or PHOTOVOLTAIC.
//
// SQL SAFETY: only a validated 10-digit MAIN_AIN or finite coordinates/radius are sent.

import { callJson, qs, fail, isoNow, text, sourced, unavailable } from './util.js';

export const ENDPOINT = 'https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/EPIC-LA_Case_History_view/FeatureServer/0/query';
export const SOURCE = 'LA County EPIC-LA Permit History (unincorporated only)';
const DEFAULT_RADIUS_M = 250;
const MAX_RADIUS_M = 50000;
const OUT_FIELDS = 'CASENUMBER,MODULENAME,CASENAME,WORKCLASS_NAME,STATUS,DESCRIPTION,MAIN_ADDRESS,MAIN_AIN,APPLY_DATE,ISSUANCE_DATE,COMPLETE_DATE';
const SOLAR_FILTER = "MODULENAME='PermitManagement' AND (UPPER(DESCRIPTION) LIKE '%SOLAR%' OR UPPER(CASENAME) LIKE '%SOLAR%' OR UPPER(WORKCLASS_NAME) LIKE '%PHOTOVOLTAIC%')";

/** @param {any} raw */
function cleanAin(raw) {
  const s = text(raw);
  if (!s) return null;
  const d = s.replace(/[-\s]/g, '');
  return /^\d{10}$/.test(d) ? d : null;
}

/** @param {any} ms */
const isoDate = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);

/**
 * @param {{apn?:string, ain?:string, lat?:number, lng?:number, radiusM?:number}} query
 * @param {import('./types.js').ProviderDeps} deps
 */
async function lookup(query, deps) {
  const at = isoNow(deps?.now);
  const rawAin = query?.ain ?? query?.apn;
  const ain = cleanAin(rawAin);
  if (rawAin !== undefined && rawAin !== null && String(rawAin).trim() !== '' && !ain) {
    return fail('invalid AIN/APN (must be 10 digits)', 'bad_query');
  }

  /** @type {Record<string,string>} */
  const params = { outFields: OUT_FIELDS, outSR: '4326', returnGeometry: 'false', resultRecordCount: '1000', f: 'json' };
  let mode = 'ain';
  /** @type {number|null} */
  let radiusM = null;
  let scope = '';

  if (ain) {
    params.where = `MAIN_AIN='${ain}' AND ${SOLAR_FILTER}`;
    scope = `AIN ${ain}`;
  } else if (query && Number.isFinite(query.lat) && Number.isFinite(query.lng)) {
    const r = query.radiusM === undefined ? DEFAULT_RADIUS_M : Number(query.radiusM);
    if (!Number.isFinite(r) || r <= 0 || r > MAX_RADIUS_M) return fail(`radiusM must be in (0, ${MAX_RADIUS_M}]`, 'bad_query');
    mode = 'radius';
    radiusM = Math.round(r);
    params.where = SOLAR_FILTER;
    params.geometry = `${query.lng},${query.lat}`;
    params.geometryType = 'esriGeometryPoint';
    params.inSR = '4326';
    params.spatialRel = 'esriSpatialRelIntersects';
    params.distance = String(radiusM);
    params.units = 'esriSRUnit_Meter';
    scope = `${radiusM} m radius`;
  } else {
    return fail('10-digit ain/apn or finite lat/lng required', 'bad_query');
  }

  const r = await callJson(`${ENDPOINT}?` + qs(params), deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (r.json?.error) return fail(`service error: ${r.json.error.message ?? r.json.error.code ?? 'unknown'}`, 'http_error');
  const features = r.json?.features;
  if (!Array.isArray(features)) return fail('malformed response', 'malformed_json');

  const records = features.map((f) => {
    const a = f?.attributes ?? {};
    return {
      caseNumber: text(a.CASENUMBER),
      caseName: text(a.CASENAME),
      workClass: text(a.WORKCLASS_NAME),
      status: text(a.STATUS),
      description: text(a.DESCRIPTION),
      address: text(a.MAIN_ADDRESS),
      ain: text(a.MAIN_AIN),
      applyDate: isoDate(a.APPLY_DATE),
      issuanceDate: isoDate(a.ISSUANCE_DATE),
      completeDate: isoDate(a.COMPLETE_DATE),
    };
  });

  const active = records.filter((x) => !x.status || !/expired|canceled|cancelled|denied|withdrawn/i.test(x.status)).length;
  const truncated = Boolean(r.json?.exceededTransferLimit) && records.length >= 1000;
  const meta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: mode === 'ain' ? 0.75 : 0.7,
  };
  const limitNote = `Unincorporated LA County only; matched via SOLAR/PHOTOVOLTAIC text on PermitManagement cases (no dedicated solar flag).${truncated ? ' Truncated at 1,000 records.' : ''}`;

  const countField = sourced(records.length, {
    ...meta,
    unit: 'permits',
    method: `EPIC-LA PermitManagement cases mentioning SOLAR/PHOTOVOLTAIC (${scope})`,
    note: `${active} non-canceled/non-expired. ${limitNote}`,
  });
  if (radiusM !== null) countField.radiusM = radiusM;

  const latestIssuance = records.map((x) => x.issuanceDate).filter(Boolean).sort().pop() ?? null;

  return {
    ok: /** @type {const} */ (true),
    mode,
    radiusM,
    retrievedAt: at,
    truncated,
    fields: {
      solar_permits_count: countField,
      solar_permits_active_count: sourced(active, {
        ...meta,
        unit: 'permits',
        method: `EPIC-LA solar permit cases excluding Expired/Canceled/Denied/Withdrawn (${scope})`,
        note: limitNote,
        ...(radiusM !== null ? { radiusM } : {}),
      }),
      latest_solar_issuance_date: latestIssuance
        ? sourced(latestIssuance, { ...meta, method: 'most recent ISSUANCE_DATE among matched EPIC-LA solar cases', note: limitNote })
        : unavailable(records.length ? 'no ISSUANCE_DATE recorded on matched cases' : 'no EPIC-LA solar permits matched', SOURCE),
    },
    records,
  };
}

export const laCountySolarPermits = {
  id: 'la-county-solar-permits',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 20,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (unincorporated only)' },
  retentionDays: null,
  licenseNote: 'LA County eGIS Terms of Use (https://egis-lacounty.hub.arcgis.com/pages/terms-of-use) & LA County Public Works Terms (https://pw.lacounty.gov/general/privacy-and-terms-of-use.html): informational and commercial use allowed with attribution; provided as-is.',
  lookup,
};
