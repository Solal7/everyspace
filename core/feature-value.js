// @ts-check
// Pure functions for comparable short-term rentals and per-feature nightly rate differences.
// Zero I/O, zero clock, no assumed data source: callers pass listings in directly.
//
// METHOD (plain words):
//  1. `comparables(subject, listings, { maxKm, minCount })`:
//     Finds listings within `maxKm` km of `subject` (great-circle distance via core/geometry.js `distanceM`) that have
//     the same `kind` (case-insensitive) and `bedrooms` within +/- 1 of `subject.bedrooms`. Results are sorted nearest
//     first and each comparable reports `shares` (features present on both subject and comparable), `lacks` (features
//     on subject that this comparable lacks), and `extra` (features on this comparable that subject lacks). When fewer
//     than `minCount` comparables qualify, `ok` is false and `listings` is empty so thin samples are never shown as comps.
//  2. `featureValues(listings, { minCount })`:
//     To avoid confusing property size or type with amenity value (e.g. larger homes having more pools), listings are
//     grouped into cohorts sharing the same `(kind, bedrooms)`. For each feature, only cohorts that contain at least one
//     listing WITH the feature and at least one listing WITHOUT it are used. Within each matched cohort s, we take the
//     mean nightly rate with the feature minus the mean without it (Delta_s), then combine cohorts using effective-sample
//     weights w_s = (n1 * n0) / (n1 + n0). Low and high bounds are a 95% confidence interval computed from the pooled
//     within-cohort variance s_p^2 across all matched cohorts (Student's t distribution on df = N - 2*S degrees of
//     freedom). Any feature with fewer than `minCount` listings on either side across matched cohorts, or fewer than 2
//     degrees of freedom, returns `null` rather than guessing.

import { distanceM } from './geometry.js';

export const DEFAULT_MAX_KM = 5;
export const DEFAULT_MIN_COUNT = 5;

const round2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * Normalize a feature list (array of strings or {name: boolean} map) to a sorted unique lowercase array.
 * @param {any} raw
 * @returns {string[]}
 */
export function normalizeFeatures(raw) {
  /** @type {string[]} */
  const items = [];
  if (Array.isArray(raw)) {
    for (const v of raw) if (typeof v === 'string' && v.trim()) items.push(v.trim().toLowerCase());
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) if (v && k.trim()) items.push(k.trim().toLowerCase());
  }
  return [...new Set(items)].sort();
}

/** @param {any} raw */
const normKind = (raw) => (typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : null);

/**
 * Two-sided 95% Student's t critical value for df >= 1 (exact table for df <= 30, Cornish-Fisher above 30).
 * @param {number} df
 * @returns {number}
 */
function tCrit95(df) {
  const TABLE = [
    0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
    2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
    2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042,
  ];
  if (df <= 30) return TABLE[Math.max(1, Math.floor(df))];
  return 1.95996 + 2.37227 / df + 2.8225 / (df * df);
}

/**
 * Validate and normalize a listing object; returns null if unusable.
 * @param {any} item
 */
function cleanListing(item) {
  if (!item || typeof item !== 'object') return null;
  const kind = normKind(item.kind);
  const bedrooms = Number(item.bedrooms);
  const rate = Number(item.nightlyRate ?? item.price);
  const lat = Number(item.lat);
  const lng = Number(item.lng);
  if (!kind || !Number.isFinite(bedrooms) || bedrooms < 0 || !Number.isFinite(rate) || rate <= 0) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const features = normalizeFeatures(item.features ?? item.amenities);
  return {
    id: item.id ?? null,
    kind,
    bedrooms,
    nightlyRate: rate,
    lat,
    lng,
    features,
    featureSet: new Set(features),
  };
}

/**
 * Find the nearest comparable listings (same kind, bedrooms within 1, within maxKm).
 * @param {{id?:any, lat:number, lng:number, kind:string, bedrooms:number, features?:string[]|Record<string,boolean>}} subject
 * @param {Array<any>} listings
 * @param {{maxKm?:number, minCount?:number, limit?:number}} [opts]
 */
export function comparables(subject, listings, opts = {}) {
  const maxKm = opts?.maxKm ?? DEFAULT_MAX_KM;
  const minCount = opts?.minCount ?? 1;
  if (!Number.isFinite(maxKm) || maxKm <= 0) throw new RangeError('comparables: maxKm must be > 0');
  if (!Number.isFinite(minCount) || minCount < 1) throw new RangeError('comparables: minCount must be >= 1');

  const sKind = normKind(subject?.kind);
  const sBeds = Number(subject?.bedrooms);
  if (!subject || !Number.isFinite(subject.lat) || !Number.isFinite(subject.lng) || !sKind || !Number.isFinite(sBeds)) {
    return { ok: /** @type {const} */ (false), count: 0, maxKm, minCount, listings: [], reason: 'subject must have lat, lng, kind, and bedrooms' };
  }
  const sFeatures = normalizeFeatures(subject.features);
  const sSet = new Set(sFeatures);

  const matched = [];
  for (const raw of Array.isArray(listings) ? listings : []) {
    const c = cleanListing(raw);
    if (!c) continue;
    if (subject.id != null && c.id != null && c.id === subject.id) continue;
    if (c.kind !== sKind) continue;
    if (Math.abs(c.bedrooms - sBeds) > 1) continue;
    const distKm = distanceM({ lat: subject.lat, lng: subject.lng }, { lat: c.lat, lng: c.lng }) / 1000;
    if (distKm > maxKm) continue;
    const shares = sFeatures.filter((f) => c.featureSet.has(f));
    const lacks = sFeatures.filter((f) => !c.featureSet.has(f));
    const extra = c.features.filter((f) => !sSet.has(f));
    matched.push({
      id: c.id,
      kind: c.kind,
      bedrooms: c.bedrooms,
      nightlyRate: c.nightlyRate,
      distanceKm: round2(distKm),
      features: c.features,
      shares,
      lacks,
      extra,
    });
  }

  matched.sort((a, b) => a.distanceKm - b.distanceKm || Math.abs(a.bedrooms - sBeds) - Math.abs(b.bedrooms - sBeds));
  const limited = Number.isFinite(opts?.limit) && /** @type {number} */ (opts.limit) > 0
    ? matched.slice(0, /** @type {number} */ (opts.limit))
    : matched;

  if (limited.length < minCount) {
    return {
      ok: /** @type {const} */ (false),
      count: limited.length,
      maxKm,
      minCount,
      listings: [],
      reason: `only ${limited.length} comparable listing(s) within ${maxKm} km (need at least ${minCount})`,
    };
  }

  return {
    ok: /** @type {const} */ (true),
    count: limited.length,
    maxKm,
    minCount,
    listings: limited,
  };
}

/**
 * Estimate the nightly rate difference for each feature across listings using (kind, bedrooms)-matched cohorts.
 * Returns null for any feature with fewer than `minCount` listings on either side in matched cohorts.
 * @param {Array<any>} listings
 * @param {{minCount?:number}} [opts]
 * @returns {Record<string, null|{estimate:number, low:number, high:number, count:number, withCount:number, withoutCount:number, cohorts:number}>}
 */
export function featureValues(listings, opts = {}) {
  const minCount = opts?.minCount ?? DEFAULT_MIN_COUNT;
  if (!Number.isFinite(minCount) || minCount < 1) throw new RangeError('featureValues: minCount must be >= 1');

  const clean = [];
  const allFeatures = new Set();
  for (const raw of Array.isArray(listings) ? listings : []) {
    // Allow listings without lat/lng in featureValues when coordinates aren't needed
    if (!raw || typeof raw !== 'object') continue;
    const kind = normKind(raw.kind);
    const bedrooms = Number(raw.bedrooms);
    const rate = Number(raw.nightlyRate ?? raw.price);
    if (!kind || !Number.isFinite(bedrooms) || bedrooms < 0 || !Number.isFinite(rate) || rate <= 0) continue;
    const feats = normalizeFeatures(raw.features ?? raw.amenities);
    for (const f of feats) allFeatures.add(f);
    clean.push({ kind, bedrooms, rate, featureSet: new Set(feats) });
  }

  // Group into (kind, bedrooms) cohorts
  /** @type {Map<string, typeof clean>} */
  const cohorts = new Map();
  for (const row of clean) {
    const key = `${row.kind}::${row.bedrooms}`;
    let list = cohorts.get(key);
    if (!list) { list = []; cohorts.set(key, list); }
    list.push(row);
  }

  /** @type {Record<string, null|{estimate:number, low:number, high:number, count:number, withCount:number, withoutCount:number, cohorts:number}>} */
  const result = {};
  for (const feat of [...allFeatures].sort()) {
    let withCount = 0;
    let withoutCount = 0;
    let matchedCohorts = 0;
    let sumW = 0;
    let sumWDelta = 0;
    let sse = 0;

    for (const group of cohorts.values()) {
      const y1 = [];
      const y0 = [];
      for (const r of group) {
        if (r.featureSet.has(feat)) y1.push(r.rate);
        else y0.push(r.rate);
      }
      const n1 = y1.length;
      const n0 = y0.length;
      if (n1 === 0 || n0 === 0) continue;

      matchedCohorts++;
      withCount += n1;
      withoutCount += n0;
      const mean1 = y1.reduce((s, v) => s + v, 0) / n1;
      const mean0 = y0.reduce((s, v) => s + v, 0) / n0;
      const w = (n1 * n0) / (n1 + n0);
      sumW += w;
      sumWDelta += w * (mean1 - mean0);
      for (const v of y1) sse += (v - mean1) ** 2;
      for (const v of y0) sse += (v - mean0) ** 2;
    }

    const total = withCount + withoutCount;
    const df = total - 2 * matchedCohorts;
    if (withCount < minCount || withoutCount < minCount || df < 2 || sumW <= 0) {
      result[feat] = null;
      continue;
    }

    const estimate = sumWDelta / sumW;
    const sp2 = sse / df;
    const se = Math.sqrt(sp2 / sumW);
    const margin = tCrit95(df) * se;

    result[feat] = {
      estimate: round2(estimate),
      low: round2(estimate - margin),
      high: round2(estimate + margin),
      count: total,
      withCount,
      withoutCount,
      cohorts: matchedCohorts,
    };
  }

  return result;
}
