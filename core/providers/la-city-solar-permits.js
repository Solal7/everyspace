// @ts-check
// City of Los Angeles LADBS Electrical Permits Issued from 2020 to Present (dataset ysqd-apz7). Verified live 2026-11-29:
// data.lacity.org/resource/ysqd-apz7.json. Solar PV permits in LA City are filed as Electrical permits with solar='Y'
// (77,191 rows; Building permits pi9x-tg5x has solar='N' on every row). Refreshed weekly. Covers City of LA only.
// Companion 2010-2019 table yaaf-cyfa is not queried here.
//
// SQL SAFETY: every value placed in SoQL `$where` is strictly validated (10-digit APN, digits+alnum street, finite lat/lng/radius).

import { parseStreet, stripUnit } from '../parcel.js';
import { callJson, qs, fail, isoNow, num, text, sourced, unavailable } from './util.js';

export const ENDPOINT = 'https://data.lacity.org/resource/ysqd-apz7.json';
export const SOURCE = 'LADBS Electrical Permits Issued 2020-Present (City of LA)';
const DEFAULT_RADIUS_M = 250;
const MAX_RADIUS_M = 50000;
const SELECT = 'permit_nbr,primary_address,zip_code,apn,permit_type,permit_sub_type,submitted_date,issue_date,status_desc,status_date,work_desc,solar,ev,lat,lon,refresh_time';

/** @param {any} raw */
export function cleanApn(raw) {
  const s = text(raw);
  if (!s) return null;
  const digits = s.replace(/[-\s]/g, '');
  return /^\d{10}$/.test(digits) ? digits : null;
}

/**
 * Parse an address into validated street parts matching LADBS `primary_address` (e.g. "3854 N ENCINO HILLS PL").
 * @param {string} address
 */
export function parseLadbsAddress(address) {
  if (typeof address !== 'string' || !address.trim() || address.length > 200) return null;
  const firstLine = stripUnit(address).address.split(',')[0]?.trim();
  if (!firstLine) return null;
  const p = parseStreet(firstLine);
  if (!p || !/^\d{1,6}$/.test(p.num) || !p.core.length) return null;
  if (!p.core.every((w) => /^[A-Z0-9]+$/.test(w))) return null;
  if (p.dir !== null && !/^[NSEW]$/.test(p.dir)) return null;
  if (p.suffix !== null && !/^[A-Z0-9]+$/.test(p.suffix)) return null;
  const street = [p.num, p.dir, ...p.core, p.suffix].filter(Boolean).join(' ');
  return /^[A-Z0-9 ]+$/.test(street) ? street : null;
}

/**
 * Build validated SoQL `$where` and mode description.
 * @param {{apn?:string, address?:string, lat?:number, lng?:number, radiusM?:number}} query
 */
function buildQuery(query) {
  const apn = cleanApn(query?.apn);
  if (apn) {
    return { ok: true, mode: 'apn', radiusM: null, where: `apn='${apn}' AND solar='Y'`, scope: `APN ${apn}` };
  }
  if (query?.apn !== undefined && query?.apn !== null && String(query.apn).trim() !== '') {
    return { ok: false, reason: 'invalid APN (must be 10 digits)' };
  }
  if (typeof query?.address === 'string' && query.address.trim()) {
    const street = parseLadbsAddress(query.address);
    if (!street) return { ok: false, reason: 'address could not be parsed into safe street number and name' };
    return { ok: true, mode: 'address', radiusM: null, where: `primary_address LIKE '${street}%' AND solar='Y'`, scope: `address ${street}` };
  }
  if (query && Number.isFinite(query.lat) && Number.isFinite(query.lng)) {
    const r = query.radiusM === undefined ? DEFAULT_RADIUS_M : Number(query.radiusM);
    if (!Number.isFinite(r) || r <= 0 || r > MAX_RADIUS_M) return { ok: false, reason: `radiusM must be in (0, ${MAX_RADIUS_M}]` };
    const radiusM = Math.round(r);
    return { ok: true, mode: 'radius', radiusM, where: `within_circle(geolocation, ${query.lat}, ${query.lng}, ${radiusM}) AND solar='Y'`, scope: `${radiusM} m radius` };
  }
  return { ok: false, reason: 'apn, address, or finite lat/lng required' };
}

/**
 * @param {{apn?:string, address?:string, lat?:number, lng?:number, radiusM?:number}} query
 * @param {import('./types.js').ProviderDeps} deps
 */
async function lookup(query, deps) {
  const at = isoNow(deps?.now);
  const q = buildQuery(query);
  if (!q.ok) return fail(/** @type {string} */ (q.reason), 'bad_query');

  const url = `${ENDPOINT}?` + qs({ $select: SELECT, $where: /** @type {string} */ (q.where), $order: 'issue_date DESC', $limit: '1000' });
  const r = await callJson(url, deps);
  if (!r.ok) return fail(r.reason, r.code);
  if (!Array.isArray(r.json)) return fail('malformed response: expected array', 'malformed_json');

  const rows = r.json;
  const records = rows.map((row) => ({
    permitNumber: text(row.permit_nbr),
    address: text(row.primary_address),
    zip: text(row.zip_code),
    apn: text(row.apn),
    issueDate: text(row.issue_date),
    status: text(row.status_desc),
    workDescription: text(row.work_desc),
    lat: num(row.lat),
    lng: num(row.lon),
  }));

  const finaled = records.filter((x) => x.status && /finaled|cofO/i.test(x.status)).length;
  const truncated = rows.length >= 1000;
  const latestRefresh = rows.map((x) => text(x.refresh_time)).filter(Boolean).sort().pop() ?? null;
  const meta = {
    tag: /** @type {const} */ ('measured'),
    source: SOURCE,
    sourceUrl: ENDPOINT,
    retrievedAt: at,
    confidence: q.mode === 'apn' ? 0.9 : q.mode === 'address' ? 0.8 : 0.85,
  };
  const coverageNote = `City of Los Angeles only, issued 2020-present (solar='Y' in Electrical Permits). Pre-2020 permits (yaaf-cyfa) and non-LA cities are not included.${latestRefresh ? ` Dataset refresh_time ${latestRefresh.slice(0, 10)}.` : ''}${truncated ? ' Truncated at 1,000 rows.' : ''}`;

  const countField = sourced(records.length, {
    ...meta,
    unit: 'permits',
    method: `LADBS Electrical Permits with solar='Y' (${q.scope})`,
    note: `${finaled} Permit Finaled. ${coverageNote}`,
  });
  if (q.radiusM !== null) countField.radiusM = q.radiusM;

  const latestIssue = records.map((x) => x.issueDate).filter(Boolean).sort().pop() ?? null;

  return {
    ok: /** @type {const} */ (true),
    mode: q.mode,
    radiusM: q.radiusM,
    retrievedAt: at,
    truncated,
    fields: {
      solar_permits_count: countField,
      latest_solar_issue_date: latestIssue
        ? sourced(latestIssue.slice(0, 10), { ...meta, method: 'most recent issue_date among matched solar permits', note: coverageNote })
        : unavailable(records.length ? 'no issue_date recorded on matched permits' : 'no solar permits matched', SOURCE),
    },
    records,
  };
}

export const laCitySolarPermits = {
  id: 'la-city-solar-permits',
  label: SOURCE,
  kind: 'neighborhood',
  needsKey: false,
  role: 'primary',
  priority: 10,
  verified: true,
  coverage: { state: 'CA', countyFips: '06037', county: 'Los Angeles County (City of LA only)' },
  retentionDays: null,
  licenseNote: 'City of Los Angeles Open Data Terms of Use (https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6): official public dataset provided as-is for informational use.',
  lookup,
};
