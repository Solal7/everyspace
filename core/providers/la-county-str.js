// @ts-check
// LA County Treasurer and Tax Collector (TTC) Short-Term Rentals table (unincorporated LA County only). Verified live
// 2026-11-29: services.arcgis.com/RmCCgQtiZLDCtblq/.../TTC_Short-Term_Rental/FeatureServer/0.
// Non-spatial table (no coordinates, no AIN): queries by 5-digit ZIP code in Property_Address. Covers ONLY
// unincorporated Los Angeles County (211 total records); City of Los Angeles and other 87 incorporated cities have
// no open API and are NOT covered. Personal name/phone columns are never requested.
//
// SQL SAFETY: only a validated 5-digit ZIP code is placed in `where`; anything else returns {ok:false, code:'bad_query'}.

import { callJson, qs, fail, isoNow, text, sourced, unavailable } from './util.js';

export const ENDPOINT = 'https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/TTC_Short-Term_Rental/FeatureServer/0/query';
export const SOURCE = 'LA County TTC Short-Term Rentals (unincorporated only)';
export const DATASET_LAST_EDITED = '2026-04-01';
const OUT_FIELDS = 'ObjectId,Property_Address,Approval_Date,Expiration_Date,Certificate_Issue_Date';

/**
 * Extract a validated 5-digit ZIP code from `query.zip` or `query.address`.
 * @param {{zip?:string, address?:string}} query
 * @returns {string|null}
 */
export function extractZip(query) {
  const z = text(query?.zip);
  if (z) {
    const m = /^(\d{5})(?:-\d{4})?$/.exec(z);
    return m ? m[1] : null;
  }
  const addr = text(query?.address);
  if (!addr || addr.length > 200) return null;
  const m = /\b(\d{5})(?:-\d{4})?\s*$/.exec(addr);
  return m ? m[1] : null;
}

/**
 * Parse M/D/YYYY into a UTC epoch ms timestamp at end-of-day, or null if invalid (source contains dates like 9/31/2026).
 * @param {any} raw
 * @returns {number|null}
 */
export function parseUsDateMs(raw) {
  const s = text(raw);
  if (!s) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]), year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.getTime();
}

/**
 * @param {{zip?:string, address?:string}} query
 * @param {import('./types.js').ProviderDeps} deps
 */
async function lookup(query, deps) {
  const at = isoNow(deps?.now);
  const zip = extractZip(query);
  if (!zip) {
    return fail('valid 5-digit ZIP code required (TTC Short-Term Rentals has no coordinates for a point-radius query)', 'bad_query');
  }
  const where = `Property_Address LIKE '%${zip}%'`;
  const url = `${ENDPOINT}?` + qs({ where, outFields: OUT_FIELDS, resultRecordCount: '1000', f: 'json' });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (r.json?.error) return fail(`service error: ${r.json.error.message ?? r.json.error.code ?? 'unknown'}`, 'http_error');
  const features = r.json?.features;
  if (!Array.isArray(features)) return fail('malformed response', 'malformed_json');
  if (features.length === 0) {
    return fail(
      `no unincorporated LA County STR registrations found for ZIP ${zip}; City of Los Angeles and other incorporated cities are not covered by this dataset`,
      'no_match',
    );
  }

  const nowMs = Date.parse(at);
  let active = 0, expired = 0, unparseableDates = 0;
  const records = features.map((f) => {
    const a = f?.attributes ?? {};
    const expMs = parseUsDateMs(a.Expiration_Date);
    let status = 'unknown';
    if (expMs === null || Number.isNaN(nowMs)) unparseableDates++;
    else if (expMs >= nowMs) { active++; status = 'active'; }
    else { expired++; status = 'expired'; }
    return {
      address: text(a.Property_Address),
      approvalDate: text(a.Approval_Date),
      expirationDate: text(a.Expiration_Date),
      certificateIssueDate: text(a.Certificate_Issue_Date),
      status,
    };
  });

  const baseMeta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: 0.55,
  };
  const scopeNote = `ZIP ${zip}, unincorporated LA County only (table last edited ${DATASET_LAST_EDITED}; no coordinates for radius search; incorporated cities excluded).`;

  return {
    ok: /** @type {const} */ (true),
    radiusM: null,
    zip,
    retrievedAt: at,
    fields: {
      registered_str_zip_total: sourced(records.length, {
        ...baseMeta,
        unit: 'registrations',
        method: `count of TTC STR registration rows matching ZIP ${zip}`,
        note: scopeNote,
      }),
      registered_str_zip_active: unparseableDates === records.length
        ? unavailable('expiration dates could not be parsed', SOURCE)
        : sourced(active, {
            ...baseMeta,
            unit: 'registrations',
            method: `TTC STR registration rows in ZIP ${zip} with Expiration_Date >= ${at.slice(0, 10)}`,
            note: `${expired} expired${unparseableDates ? `, ${unparseableDates} unparseable expiration date` : ''}. ${scopeNote}`,
          }),
    },
    records,
  };
}

export const laCountyStr = {
  id: 'la-county-str',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'fallback',
  priority: 10,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (unincorporated only)' },
  retentionDays: null,
  licenseNote: 'LA County eGIS Terms of Use (https://egis-lacounty.hub.arcgis.com/pages/terms-of-use): informational and commercial use allowed with attribution; provided as-is. Unincorporated LA County only.',
  lookup,
};
