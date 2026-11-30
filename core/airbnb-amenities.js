// @ts-check
// Turns one row of an Inside Airbnb `listings.csv` into a listing that can be compared, and the whole file into a small table of
// "what do listings with this amenity ask, next to ones without it?" figures. Pure and deterministic: no files, no network, no clock.
//
// Source: Inside Airbnb (insideairbnb.com), CC BY 4.0. Prices are Airbnb ASKING nightly rates, not booked rates. Nothing here uses
// Inside Airbnb's modelled nights: they are a model from review counts, not bookings, so no figure is built on them.
//
// THE RULE FOR EVERY FIGURE (plain words; docs/feature-values.md has the reasons):
//   1. Listings are compared only with listings of the same kind (house, or unit), in the same neighbourhood, with the same number of
//      bedrooms, and only inside one size band: 0 to 2 bedrooms, 3 bedrooms, or 4 to 8 bedrooms. There is no pooled figure.
//   2. The amenities, bathrooms and how many it sleeps are fitted together on the log of the asking rate. The result for an amenity
//      is a coefficient in log points; the share shown to people is exp(coefficient) - 1, a true percentage.
//   3. The same fit is run again with ten "placebo" amenities added that cannot move a nightly rate on their own (hair dryer,
//      hangers, an iron...). Whatever they come out as is what this kind of comparison says when the true answer is nothing: it is
//      the trace of things the data cannot see (a better kept, better equipped or more carefully listed home). `noise` is the
//      root-mean-square of the ten placebo coefficients.
//   4. Every amenity's standard error is widened to sqrt(se^2 + noise^2) and the range is estimate +/- 1.96 x that.
//   5. An amenity is `clear` only when the low end of that widened range is above zero. Anything else is "no clear difference".
//   6. An amenity needs 30 listings with it and 30 without in the band, and all ten placebos must be measurable there. Otherwise the
//      band has no figure for it: absent, never a guess.
//   7. Units (condos, apartments) get no figure for hot tub, pool, sauna or gym: there the listing data cannot tell the listing's
//      own from the building's. They stay in the fit so the other amenities are not credited with them.
// It is a comparison of listings, not an experiment: it says what listings with the amenity ask, not what adding it would earn.

/** Amenities a host could add (or already has) that are worth a figure. Views and beach access are not on the list: they cannot be added. `phrase` is how a sentence names it. */
export const FEATURES = Object.freeze({
  hot_tub: { label: 'Hot tub', phrase: 'a hot tub', test: (a) => /(hot tub|jacuzzi)/.test(a) && !/^shared /.test(a) },
  private_pool: { label: 'Private pool', phrase: 'a private pool', test: (a) => /^(private )?(outdoor |indoor |heated )*pool\b(?! table| view| toys| float| access)/.test(a) && !/^shared /.test(a) },
  sauna: { label: 'Sauna', phrase: 'a sauna', test: (a) => /^(private )?sauna/.test(a) },
  ev_charger: { label: 'EV charger', phrase: 'an EV charger', test: (a) => /^ev charger/.test(a) },
  fire_pit: { label: 'Fire pit', phrase: 'a fire pit', test: (a) => /^(private )?fire pit/.test(a) },
  bbq: { label: 'BBQ grill', phrase: 'a BBQ grill', test: (a) => /bbq grill/.test(a) && !/^shared /.test(a) },
  gym: { label: 'Home gym', phrase: 'a home gym', test: (a) => /^(private )?gym\b/.test(a) && !/(nearby|shared|in building)/.test(a) },
  game_room: { label: 'Game room', phrase: 'a game room', test: (a) => /(pool table|arcade|life size games|ping pong|foosball|air hockey)/.test(a) },
  workspace: { label: 'Dedicated workspace', phrase: 'a dedicated workspace', test: (a) => /dedicated workspace/.test(a) },
  // "window ac unit" is air conditioning too (612 houses in the 2026-09-14 file say only that)
  air_conditioning: { label: 'Air conditioning', phrase: 'air conditioning', test: (a) => /(air conditioning|^ac - |^window ac unit)/.test(a) },
  fireplace: { label: 'Indoor fireplace', phrase: 'an indoor fireplace', test: (a) => /indoor fireplace/.test(a) },
  private_patio: { label: 'Private patio or balcony', phrase: 'a private patio or balcony', test: (a) => /(private patio|^patio or balcony)/.test(a) && !/shared/.test(a) },
  private_backyard: { label: 'Private backyard', phrase: 'a private backyard', test: (a) => /(^private backyard|^backyard)/.test(a) },
});
export const FEATURE_KEYS = Object.freeze(Object.keys(FEATURES));

/**
 * Ten amenities that cannot move a nightly rate on their own. They are added to a second fit only to measure how far this kind of
 * comparison strays when the true answer is zero (rule 3 above). Exact amenity names, so "Hair dryer" matches and "Dyson hair dryer" does not.
 */
export const PLACEBOS = Object.freeze({
  hair_dryer: { label: 'Hair dryer', test: (a) => a.startsWith('hair dryer') },
  coffee_maker: { label: 'Coffee maker', test: (a) => a.startsWith('coffee maker') || a === 'coffee' },
  iron: { label: 'Iron', test: (a) => a === 'iron' },
  hangers: { label: 'Hangers', test: (a) => a === 'hangers' },
  first_aid_kit: { label: 'First aid kit', test: (a) => a === 'first aid kit' },
  extra_pillows: { label: 'Extra pillows and blankets', test: (a) => a.startsWith('extra pillows') },
  wine_glasses: { label: 'Wine glasses', test: (a) => a === 'wine glasses' },
  books: { label: 'Books and reading material', test: (a) => a.startsWith('books and reading') },
  board_games: { label: 'Board games', test: (a) => a === 'board games' },
  baking_sheet: { label: 'Baking sheet', test: (a) => a === 'baking sheet' },
});
export const PLACEBO_KEYS = Object.freeze(Object.keys(PLACEBOS));

/** The size bands. A figure is made inside one band and used only for a place in that band. */
export const BANDS = Object.freeze([
  Object.freeze({ key: '0-2', min: 0, max: 2, label: '0 to 2 bedrooms' }),
  Object.freeze({ key: '3', min: 3, max: 3, label: '3 bedrooms' }),
  Object.freeze({ key: '4-8', min: 4, max: 8, label: '4 to 8 bedrooms' }),
]);
/** @param {unknown} bedrooms @returns {string | null} the band's key, or null when no band holds that many bedrooms */
export function bandOf(bedrooms) {
  const b = typeof bedrooms === 'number' ? bedrooms : NaN;
  return BANDS.find((x) => b >= x.min && b <= x.max)?.key ?? null;
}

/** In a condo or apartment these are almost always the building's (2,363 unit listings say "pool", 28 say "private"), so units get no figure for them. */
export const NO_FIGURE_FOR_UNITS = Object.freeze(['hot_tub', 'private_pool', 'sauna', 'gym']);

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

/** The amenity names of a listing, trimmed and lowercased. Junk gives an empty list, never a throw. @param {unknown} amenitiesJson @returns {string[]} */
function amenityNames(amenitiesJson) {
  let list;
  try { list = JSON.parse(String(amenitiesJson ?? '[]')); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((a) => typeof a === 'string').map((a) => a.trim().toLowerCase());
}

/** Which of FEATURE_KEYS a listing's amenity text has. @param {unknown} amenitiesJson */
export function featuresOf(amenitiesJson) {
  const names = amenityNames(amenitiesJson);
  return FEATURE_KEYS.filter((k) => names.some((a) => FEATURES[k].test(a)));
}

/** Which of PLACEBO_KEYS a listing's amenity text has. @param {unknown} amenitiesJson */
export function placebosOf(amenitiesJson) {
  const names = amenityNames(amenitiesJson);
  return PLACEBO_KEYS.filter((k) => names.some((a) => PLACEBOS[k].test(a)));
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
  const baths = bathsOf(row.bathrooms, row.bathrooms_text);
  const sleeps = Number(row.accommodates);
  if (!Number.isFinite(sleeps) || sleeps < 1 || sleeps > 30) return null; // a listing that does not say how many it sleeps cannot be compared on size
  return {
    id: row.id, kind, bedrooms, price, lat, lng, bathrooms: Number.isFinite(baths) && baths >= 0 && baths <= 12 ? baths : null, sleeps,
    neighbourhood: String(row.neighbourhood_cleansed ?? '').trim(),
    features: featuresOf(row.amenities),
    placebos: placebosOf(row.amenities),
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
 * What each amenity goes with, holding the others fixed. The result is in LOG POINTS when the outcome is a log price: it is a
 * regression coefficient, not a percentage. `shareOf` turns it into one.
 * Every listing is compared only with listings of the same kind, in the same neighbourhood, with the same number of bedrooms
 * (the group's average is taken out of every column), and the amenities, bathrooms and how many it sleeps are fitted together,
 * so a hot tub is not credited with the luxury home it usually sits in. Standard errors are clustered by neighbourhood.
 * `low` and `high` here are the plain 95% range (estimate +/- 1.96 x se). They do NOT allow for hidden differences between
 * listings; `bandEffects` widens them. With `withPlacebos` the ten placebo amenities are fitted too and reported under their own keys.
 * @param {Array<NonNullable<ReturnType<typeof listingFromRow>>>} rows
 * @param {(l: any) => number | null} outcome the number to explain (log price)
 * @param {{minCount: number, withPlacebos?: boolean}} opts
 * @returns {Record<string, {estimate: number, se: number, low: number, high: number, withCount: number, withoutCount: number} | null>}
 */
export function adjustedEffects(rows, outcome, { minCount, withPlacebos = false }) {
  const used = rows.filter((l) => outcome(l) != null && l.bathrooms != null);
  /** @type {Array<{key: string, has: (l: any) => boolean}>} */
  const all = [
    ...FEATURE_KEYS.map((k) => ({ key: k, has: (l) => l.features.includes(k) })),
    ...(withPlacebos ? PLACEBO_KEYS.map((k) => ({ key: k, has: (l) => Array.isArray(l.placebos) && l.placebos.includes(k) })) : []),
  ];
  /** @type {Record<string, any>} */ const out = {};
  /** @type {Map<string, number>} */ const withN = new Map();
  for (const d of all) { out[d.key] = null; withN.set(d.key, used.filter(d.has).length); }
  const dummies = all.filter((d) => { const w = /** @type {number} */ (withN.get(d.key)); return w >= minCount && used.length - w >= minCount; });
  if (!dummies.length) return out;
  const cols = [...dummies.map((d) => (l) => (d.has(l) ? 1 : 0)), (l) => l.bathrooms, (l) => Math.log(l.sleeps)];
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
  dummies.forEach((d, jj) => {
    const j = liveKeyAt.get(jj); if (j === undefined) return; // this amenity does not vary inside the groups
    let v = 0; for (let a = 0; a < P; a++) for (let b = 0; b < P; b++) v += inv[j][a] * meat[a][b] * inv[b][j];
    const se = Math.sqrt(Math.max(0, v * scale));
    const w = /** @type {number} */ (withN.get(d.key));
    out[d.key] = { estimate: beta[j], se, low: beta[j] - 1.96 * se, high: beta[j] + 1.96 * se, withCount: w, withoutCount: used.length - w };
  });
  return out;
}

/** A coefficient on a log price, in log points, as a true share: exp(b) - 1. 0.188 log points is 20.7% more, not 18.8%. @param {number} logPoints */
export function shareOf(logPoints) { return Math.exp(logPoints) - 1; }

/**
 * The figures for one kind and one size band (rules 2 to 6 in the file header).
 * @param {Array<NonNullable<ReturnType<typeof listingFromRow>>>} rows the listings of one kind inside one band
 * @param {{minCount: number}} opts
 * @returns {{noise: number | null, placebo: Record<string, number | null>, features: Record<string, {
 *   logCoefficient: {estimate: number, se: number, widenedSe: number, low: number, high: number},
 *   share: {estimate: number, low: number, high: number}, clear: boolean, withCount: number, withoutCount: number}>}}
 */
export function bandEffects(rows, { minCount }) {
  const logPrice = (l) => Math.log(l.price);
  const main = adjustedEffects(rows, logPrice, { minCount });
  const withPlacebos = adjustedEffects(rows, logPrice, { minCount, withPlacebos: true });
  /** @type {Record<string, number | null>} */ const placebo = {};
  for (const k of PLACEBO_KEYS) placebo[k] = withPlacebos[k] ? withPlacebos[k].estimate : null;
  const coefs = Object.values(placebo);
  // every one of the ten must be measurable here; with fewer the noise would be a different, weaker yardstick, so there is no figure at all
  if (coefs.some((c) => c == null)) return { noise: null, placebo, features: {} };
  const noise = Math.sqrt(mean(coefs.map((c) => /** @type {number} */ (c) ** 2)));
  /** @type {Record<string, any>} */ const features = {};
  for (const k of FEATURE_KEYS) {
    const e = main[k]; if (!e) continue;
    const widenedSe = Math.sqrt(e.se ** 2 + noise ** 2);
    const low = e.estimate - 1.96 * widenedSe, high = e.estimate + 1.96 * widenedSe;
    const share = { estimate: round(shareOf(e.estimate), 4), low: round(shareOf(low), 4), high: round(shareOf(high), 4) };
    features[k] = {
      logCoefficient: { estimate: round(e.estimate, 4), se: round(e.se, 4), widenedSe: round(widenedSe, 4), low: round(low, 4), high: round(high, 4) },
      share, clear: share.low > 0, withCount: e.withCount, withoutCount: e.withoutCount,
    };
  }
  return { noise: round(noise, 4), placebo: Object.fromEntries(Object.entries(placebo).map(([k, v]) => [k, v == null ? null : round(v, 4)])), features };
}

/**
 * The table the pages read.
 *   kinds[kind].bands[band]            { listings, noise, placebo, features } from `bandEffects`; units carry no hot tub, pool, sauna or gym
 *   kinds[kind].baselines[area][beds]  { n, price }: the median asking rate of the listings of that kind with that many bedrooms in
 *                                      that neighbourhood, only where there are at least `minBaseline` of them
 *   neighbourhoods[area]               { lat, lng }: the mean position of the neighbourhood's used listings, to 3 decimals, kept only
 *                                      for neighbourhoods that have a baseline (so a position is never one listing's)
 * There is no figure for all sizes together and no rate for the whole area: a card uses the subject's band and a rate from nearby.
 * @param {Array<NonNullable<ReturnType<typeof listingFromRow>>>} listings
 * @param {{minCount?: number, minBaseline?: number}} [opts]
 */
export function buildFeatureTable(listings, opts = {}) {
  const minCount = opts.minCount ?? 30, minBaseline = opts.minBaseline ?? 10;
  /** @type {Record<string, any>} */ const kinds = {};
  /** @type {Set<string>} */ const withBaseline = new Set();
  for (const kind of ['house', 'unit']) {
    const set = listings.filter((l) => l.kind === kind);
    /** @type {Record<string, any>} */ const bands = {};
    for (const band of BANDS) {
      const rows = set.filter((l) => l.bedrooms >= band.min && l.bedrooms <= band.max);
      const e = bandEffects(rows, { minCount });
      if (kind === 'unit') for (const k of NO_FIGURE_FOR_UNITS) delete e.features[k];
      bands[band.key] = { listings: rows.length, ...e };
    }
    /** @type {Record<string, typeof set>} */ const cells = {};
    for (const l of set) if (l.neighbourhood) (cells[`${l.neighbourhood}|${l.bedrooms}`] ??= []).push(l);
    /** @type {Record<string, any>} */ const baselines = {};
    for (const [key, rows] of Object.entries(cells).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (rows.length < minBaseline) continue;
      const [area, beds] = [key.slice(0, key.lastIndexOf('|')), key.slice(key.lastIndexOf('|') + 1)];
      (baselines[area] ??= {})[beds] = { n: rows.length, price: round(median(rows.map((l) => l.price)), 0) };
      withBaseline.add(area);
    }
    kinds[kind] = { listings: set.length, bands, baselines };
  }
  /** @type {Record<string, {lat: number, lng: number}>} */ const neighbourhoods = {};
  for (const area of [...withBaseline].sort()) {
    const rows = listings.filter((l) => l.neighbourhood === area);
    neighbourhoods[area] = { lat: round(mean(rows.map((l) => l.lat)), 3), lng: round(mean(rows.map((l) => l.lng)), 3) };
  }
  return { kinds, neighbourhoods };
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

export const KEEP_COLUMNS = Object.freeze(['id', 'property_type', 'room_type', 'bedrooms', 'bathrooms', 'bathrooms_text', 'accommodates', 'price', 'amenities', 'latitude', 'longitude', 'neighbourhood_cleansed']);
