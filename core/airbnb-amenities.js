// @ts-check
// Turns one row of an Inside Airbnb `listings.csv` into what core/feature-value.js needs, and the whole file into a small table of
// "what does this amenity go with?" figures. Pure and deterministic: no files, no network, no clock.
//
// Source: Inside Airbnb (insideairbnb.com), CC BY 4.0. Prices are Airbnb ASKING nightly rates, not booked rates. `estimated_occupancy_l365d`
// is Inside Airbnb's own model (from review counts), not a booking record. Both are stated wherever a figure from this file is shown.

/** Amenities a host could add (or already has) that are worth a figure. Views and beach access are not on the list: they cannot be added. */
export const FEATURES = Object.freeze({
  hot_tub: { label: 'Hot tub', test: (a) => /(hot tub|jacuzzi)/.test(a) && !/^shared /.test(a) },
  private_pool: { label: 'Private pool', test: (a) => /^(private )?(outdoor |indoor |heated )*pool\b(?! table| view| toys| float| access)/.test(a) && !/^shared /.test(a) },
  sauna: { label: 'Sauna', test: (a) => /^(private )?sauna/.test(a) },
  ev_charger: { label: 'EV charger', test: (a) => /^ev charger/.test(a) },
  fire_pit: { label: 'Fire pit', test: (a) => /^(private )?fire pit/.test(a) },
  bbq: { label: 'BBQ grill', test: (a) => /bbq grill/.test(a) && !/^shared /.test(a) },
  gym: { label: 'Home gym', test: (a) => /^(private )?gym\b/.test(a) && !/(nearby|shared|in building)/.test(a) },
  game_room: { label: 'Game room', test: (a) => /(pool table|arcade|life size games|ping pong|foosball|air hockey)/.test(a) },
  workspace: { label: 'Dedicated workspace', test: (a) => /dedicated workspace/.test(a) },
  air_conditioning: { label: 'Air conditioning', test: (a) => /(air conditioning|^ac - )/.test(a) },
  fireplace: { label: 'Indoor fireplace', test: (a) => /indoor fireplace/.test(a) },
  private_patio: { label: 'Private patio or balcony', test: (a) => /(private patio|^patio or balcony)/.test(a) && !/shared/.test(a) },
  private_backyard: { label: 'Private backyard', test: (a) => /(^private backyard|^backyard)/.test(a) },
});
export const FEATURE_KEYS = Object.freeze(Object.keys(FEATURES));

/** @param {unknown} v "$1,234.00" -> 1234, anything else -> null */
export function parsePrice(v) {
  if (typeof v !== 'string') return null;
  const n = Number(v.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The kinds of place compared with each other. A condo's pool is a building's pool, so units are kept apart from houses. @param {unknown} propertyType @param {unknown} roomType */
export function kindOf(propertyType, roomType) {
  if (roomType !== 'Entire home/apt' || typeof propertyType !== 'string' || !/^Entire /i.test(propertyType)) return null;
  return /(home|house|villa|bungalow|cottage|cabin|guesthouse|guest suite|townhouse|chalet|tiny)/i.test(propertyType) ? 'house' : 'unit';
}

/** Bathrooms from the number column, or from text like "1.5 baths", "2 shared baths" or "Half-bath". @param {unknown} num @param {unknown} text */
export function bathsOf(num, text) {
  const n = typeof num === 'string' && num.trim() !== '' ? Number(num) : NaN;
  if (Number.isFinite(n)) return n;
  const t = String(text ?? '').toLowerCase();
  if (/half-bath/.test(t)) return 0.5;
  const m = /(\d+(?:\.\d+)?)/.exec(t);
  return m ? Number(m[1]) : null;
}

/** Which of FEATURE_KEYS a listing's amenity text has. @param {unknown} amenitiesJson */
export function featuresOf(amenitiesJson) {
  let list;
  try { list = JSON.parse(String(amenitiesJson ?? '[]')); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const names = list.filter((a) => typeof a === 'string').map((a) => a.trim().toLowerCase());
  return FEATURE_KEYS.filter((k) => names.some((a) => FEATURES[k].test(a)));
}

export const PRICE_MIN = 20;
export const PRICE_MAX = 2000;

/**
 * One CSV row (an object by column name) -> a listing, or null when it cannot be compared.
 * @param {Record<string, string>} row
 */
export function listingFromRow(row) {
  const kind = kindOf(row.property_type, row.room_type);
  const price = parsePrice(row.price);
  const bedrooms = Number(row.bedrooms);
  const lat = Number(row.latitude), lng = Number(row.longitude);
  if (!kind || price == null || price < PRICE_MIN || price > PRICE_MAX) return null; // asking rates outside this range are mostly test or placeholder prices
  if (!row.bedrooms || !Number.isFinite(bedrooms) || bedrooms < 0 || bedrooms > 8) return null;
  if (!row.latitude || !row.longitude || !Number.isFinite(lat) || !Number.isFinite(lng)) return null; // a blank cell is not coordinate 0
  const occ = Number(row.estimated_occupancy_l365d);
  const baths = bathsOf(row.bathrooms, row.bathrooms_text);
  const sleeps = Number(row.accommodates);
  if (!Number.isFinite(sleeps) || sleeps < 1 || sleeps > 30) return null; // a listing that does not say how many it sleeps cannot be compared on size
  return {
    id: row.id, kind, bedrooms, price, lat, lng, bathrooms: Number.isFinite(baths) && baths >= 0 && baths <= 12 ? baths : null, sleeps,
    neighbourhood: String(row.neighbourhood_cleansed ?? '').trim(),
    features: featuresOf(row.amenities),
    nights: Number.isFinite(occ) && occ > 0 ? occ : null, // modelled nights booked in a year; 0 means "none modelled", left out of that comparison
  };
}

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** @param {number[]} xs */
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
/** @param {number[]} xs */
function median(xs) { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }

/** Inverse of a small square matrix (Gauss-Jordan with partial pivoting). Returns null when it is singular. @param {number[][]} A */
function invert(A) {
  const n = A.length;
  const M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r) => r.slice(n));
}

/**
 * What each amenity goes with, holding the others fixed.
 * Every listing is compared only with listings of the same kind, in the same neighbourhood, with the same number of bedrooms
 * (the group's average is taken out of every column), and the amenities, bathrooms and how many it sleeps are fitted together,
 * so a hot tub is not credited with the luxury home it usually sits in. Standard errors are clustered by neighbourhood.
 * This is a comparison of listings, not an experiment: it says what the amenity goes with, not what adding it causes.
 * @param {Array<NonNullable<ReturnType<typeof listingFromRow>>>} rows
 * @param {(l: any) => number | null} outcome the number to explain (log price, or nights)
 * @param {{minCount: number}} opts
 * @returns {Record<string, {estimate: number, low: number, high: number, withCount: number, withoutCount: number} | null>}
 */
export function adjustedEffects(rows, outcome, { minCount }) {
  const used = rows.filter((l) => outcome(l) != null && l.bathrooms != null);
  /** @type {Record<string, any>} */ const out = {};
  const keys = FEATURE_KEYS.filter((k) => {
    const w = used.filter((l) => l.features.includes(k)).length;
    return w >= minCount && used.length - w >= minCount;
  });
  for (const k of FEATURE_KEYS) out[k] = null;
  if (!keys.length) return out;
  const cols = [...keys.map((k) => (l) => (l.features.includes(k) ? 1 : 0)), (l) => l.bathrooms, (l) => Math.log(l.sleeps)];
  const p = cols.length;
  // take each group's average out of every column (the "within" transform)
  /** @type {Map<string, number[]>} */ const groups = new Map();
  used.forEach((l, i) => { const g = `${l.kind}|${l.neighbourhood}|${l.bedrooms}`; (groups.get(g) ?? groups.set(g, []).get(g)).push(i); });
  const X = used.map((l) => cols.map((f) => f(l))), y = used.map((l) => /** @type {number} */ (outcome(l)));
  for (const idx of groups.values()) {
    if (idx.length < 2) { for (const i of idx) { X[i].fill(0); y[i] = 0; } continue; }
    for (let j = 0; j < p; j++) { const m = mean(idx.map((i) => X[i][j])); for (const i of idx) X[i][j] -= m; }
    const my = mean(idx.map((i) => y[i])); for (const i of idx) y[i] -= my;
  }
  // a column with no variation inside the groups (every home of a size has the same bathrooms, say) says nothing and would make the sums unsolvable
  const live = [...Array(p).keys()].filter((j) => X.reduce((ss, r) => ss + r[j] * r[j], 0) > 1e-9);
  if (!live.length) return out;
  const liveKeyAt = new Map(live.map((j, at) => [j, at]));
  for (let i = 0; i < X.length; i++) X[i] = live.map((j) => X[i][j]);
  const P = live.length;
  const XtX = Array.from({ length: P }, () => new Array(P).fill(0)), Xty = new Array(P).fill(0);
  for (let i = 0; i < X.length; i++) for (let a = 0; a < P; a++) { Xty[a] += X[i][a] * y[i]; for (let b = a; b < P; b++) XtX[a][b] += X[i][a] * X[i][b]; }
  for (let a = 0; a < P; a++) for (let b = 0; b < a; b++) XtX[a][b] = XtX[b][a];
  const inv = invert(XtX);
  if (!inv) return out;
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * Xty[j], 0));
  // cluster-robust variance (clusters = neighbourhoods)
  /** @type {Map<string, number[]>} */ const clusters = new Map();
  for (let i = 0; i < X.length; i++) {
    const e = y[i] - X[i].reduce((s, v, j) => s + v * beta[j], 0);
    const c = used[i].neighbourhood || '?';
    const sc = clusters.get(c) ?? clusters.set(c, new Array(P).fill(0)).get(c);
    for (let j = 0; j < P; j++) sc[j] += X[i][j] * e;
  }
  const G = clusters.size;
  if (G < 5) return out;
  const meat = Array.from({ length: P }, () => new Array(P).fill(0));
  for (const sc of clusters.values()) for (let a = 0; a < P; a++) for (let b = 0; b < P; b++) meat[a][b] += sc[a] * sc[b];
  const n = X.length, scale = (G / (G - 1)) * ((n - 1) / Math.max(1, n - P));
  keys.forEach((k, jj) => {
    const j = liveKeyAt.get(jj); if (j === undefined) return; // this amenity does not vary inside the groups
    let v = 0; for (let a = 0; a < P; a++) for (let b = 0; b < P; b++) v += inv[j][a] * meat[a][b] * inv[b][j];
    const se = Math.sqrt(Math.max(0, v * scale));
    const w = used.filter((l) => l.features.includes(k)).length;
    out[k] = { estimate: beta[j], low: beta[j] - 1.96 * se, high: beta[j] + 1.96 * se, withCount: w, withoutCount: used.length - w };
  });
  return out;
}

/**
 * The table the pages read, one block per kind of place (house, unit):
 *   features[k].price  how much more (as a share) listings with the amenity ask per night, other things held fixed, with a 95% range
 *   features[k].nights how many more nights a year Inside Airbnb models them booked, with a 95% range
 *   baselines          the typical asking rate and modelled nights for a kind, a neighbourhood and a number of bedrooms
 * An amenity with too few listings with or without it is `null`, never a guess.
 * @param {Array<NonNullable<ReturnType<typeof listingFromRow>>>} listings
 * @param {{minCount?: number, minBaseline?: number}} [opts]
 */
export function buildFeatureTable(listings, opts = {}) {
  const minCount = opts.minCount ?? 30, minBaseline = opts.minBaseline ?? 10;
  /** @type {Record<string, any>} */ const byKind = {};
  for (const kind of ['house', 'unit']) {
    const set = listings.filter((l) => l.kind === kind);
    const price = adjustedEffects(set, (l) => Math.log(l.price), { minCount });
    const nights = adjustedEffects(set.filter((l) => l.nights != null), (l) => l.nights, { minCount });
    /** @type {Record<string, any>} */ const features = {};
    for (const k of FEATURE_KEYS) {
      const p = price[k]; if (!p) continue;
      const r = (e) => ({ estimate: round(e.estimate, 4), low: round(e.low, 4), high: round(e.high, 4) });
      features[k] = { price: { ...r(p), withCount: p.withCount, withoutCount: p.withoutCount },
        nights: nights[k] ? { ...r(nights[k]), withCount: nights[k].withCount, withoutCount: nights[k].withoutCount } : null };
    }
    /** @type {Record<string, any>} */ const base = { all: {}, byArea: {} };
    /** @param {typeof set} rows */
    const cell = (rows) => ({ n: rows.length, price: round(median(rows.map((l) => l.price)), 0), nights: round(median(rows.filter((l) => l.nights != null).map((l) => l.nights)), 0) || null });
    for (let b = 0; b <= 8; b++) { const rows = set.filter((l) => l.bedrooms === b); if (rows.length >= minBaseline) base.all[b] = cell(rows); }
    /** @type {Record<string, typeof set>} */ const cells = {};
    for (const l of set) if (l.neighbourhood) (cells[`${l.neighbourhood}|${l.bedrooms}`] ??= []).push(l);
    for (const [key, rows] of Object.entries(cells)) {
      if (rows.length < minBaseline) continue;
      const [area, beds] = [key.slice(0, key.lastIndexOf('|')), key.slice(key.lastIndexOf('|') + 1)];
      (base.byArea[area] ??= {})[beds] = cell(rows);
    }
    byKind[kind] = { listings: set.length, features, baselines: base };
  }
  return byKind;
}

// ---------------------------------------------------------------- CSV (the file has quoted fields with commas and line breaks)

/**
 * Reads CSV text into rows of objects by header name. Handles quotes, doubled quotes, and line breaks inside quotes.
 * Only the columns named in `keep` are kept, so a 130 MB file does not become a 130 MB list of objects.
 * @param {string} text @param {string[]} keep
 * @returns {Array<Record<string, string>>}
 */
export function parseCsv(text, keep) {
  const rows = [];
  let header = /** @type {string[] | null} */ (null);
  let want = /** @type {number[]} */ ([]);
  let field = '', row = /** @type {string[]} */ ([]), q = false;
  const endRow = () => {
    row.push(field); field = '';
    if (!header) { header = row; want = header.map((h, i) => (keep.includes(h) ? i : -1)); }
    else if (row.length > 1 || row[0] !== '') { /** @type {Record<string, string>} */ const o = {}; for (let i = 0; i < header.length; i++) if (want[i] >= 0) o[header[i]] = row[i] ?? ''; rows.push(o); }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

export const KEEP_COLUMNS = Object.freeze(['id', 'property_type', 'room_type', 'bedrooms', 'bathrooms', 'bathrooms_text', 'accommodates', 'price', 'amenities', 'latitude', 'longitude', 'neighbourhood_cleansed', 'estimated_occupancy_l365d']);
