// @ts-check
// Feature-value providers: "what is a feature worth for renting in this area?" behind one small interface, so a licensed data
// source can be plugged in later without touching the pages. Pure: no I/O, no clock, inputs never mutated.
//
//  - insideAirbnbLA  the one real provider. It only READS the existing table (core/data/feature-values-la.js, built from Inside
//                    Airbnb, CC BY 4.0) the same way core/value-cards.js does. The statistics are not repeated here.
//  - mock            clearly fake, deterministic numbers. Every row has `demo: true` so a page can label it "Demo data".
//  - airdna, pricelabs, mashvisor, platform_partner   declared and DISABLED. They say what access they would need and never
//                    return a number.
// A feature the data does not have gets `percent: null` and the reason "not in the data". Nothing is guessed.
// Figures are what comparable listings ASK per night (association, not cause); they are not earnings.

import { FEATURE_VALUES_LA } from './data/feature-values-la.js';
import { bandOf } from './airbnb-amenities.js';
import { covers, nearestNeighbourhoodRate } from './value-cards.js';
import { sourced } from './provenance.js';

/** @typedef {import('./types.js').Sourced<number>} SourcedNumber */
/** @typedef {{lat?: number|null, lng?: number|null, name?: string|null}} Area */
/** @typedef {{feature: string, label: string, percent: {low: number, estimate: number, high: number}|null, clear: boolean|null,
 *   perNight: SourcedNumber|null, basis: {withCount: number|null, withoutCount: number|null},
 *   source: {name: string, url: string|null, licence: string|null, snapshot: string|null}, caveat: string, reason: string|null, demo: boolean}} FeatureRow */
/** @typedef {{available: boolean, reason: string|null}} Status */
/** @typedef {{id: string, label: string, licence: string|null, needs: null|'api_key'|'partnership', demo: boolean,
 *   status: (ctx?: {keys?: Record<string, unknown>}) => Status,
 *   coverage: (area: Area) => {covered: boolean, reason: string|null},
 *   featureValues: (q: {area: Area, propertyType?: string, bedrooms?: number|null, features?: string[], nightlyRate?: number|null}) => FeatureRow[]}} FeatureProvider */

/** The features the product asks about, in display order. */
export const SUPPORTED_FEATURES = Object.freeze(['hot_tub', 'sauna', 'pool', 'extra_bedroom', 'sofa_bed', 'parking', 'storage', 'backyard']);
export const FEATURE_LABELS = Object.freeze({
  hot_tub: 'Hot tub', sauna: 'Sauna', pool: 'Private pool', extra_bedroom: 'Extra bedroom', sofa_bed: 'Sofa bed',
  parking: 'Parking', storage: 'Storage', backyard: 'Private backyard',
});
/** Product feature -> key in the Inside Airbnb table. Features with no key are not in that data. */
export const LA_KEYS = Object.freeze({ hot_tub: 'hot_tub', sauna: 'sauna', pool: 'private_pool', backyard: 'private_backyard' });

export const NOT_IN_DATA = 'not in the data';
export const CAVEAT = 'This compares what listings with and without the feature ask per night. It is not proof that adding it would earn that, and it leaves out what it costs to buy, install, insure and run.';

const own = (/** @type {object} */ o, /** @type {string} */ k) => Object.prototype.hasOwnProperty.call(o, k);
const round = (/** @type {number} */ n) => Math.round(n);
const posRate = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/** @param {string} f */
const labelOf = (f) => (own(FEATURE_LABELS, f) ? /** @type {Record<string, string>} */ (FEATURE_LABELS)[f] : f);
/** Requested features: a list of keys; default is all supported. Unknown keys are kept (and reported as not in the data). @param {unknown} f */
const wanted = (f) => (Array.isArray(f) && f.length ? [...new Set(f.filter((x) => typeof x === 'string'))] : [...SUPPORTED_FEATURES]);

/** @param {string} name @param {string|null} url @param {string|null} licence @param {string|null} snapshot */
const src = (name, url, licence, snapshot) => ({ name, url, licence, snapshot });
const NO_BASIS = Object.freeze({ withCount: null, withoutCount: null });

/**
 * A row with no figure: percent and perNight are null, and `reason` says why.
 * @param {string} feature @param {string} reason @param {ReturnType<typeof src>} source @param {boolean} [demo]
 * @returns {FeatureRow}
 */
function emptyRow(feature, reason, source, demo = false) {
  return { feature, label: labelOf(feature), percent: null, clear: null, perNight: null, basis: { ...NO_BASIS }, source, caveat: CAVEAT, reason, demo };
}

/**
 * Per-night dollars range as one Sourced value in whole cents (the middle), with the range in the note.
 * @param {{low: number, estimate: number, high: number}} share fractions @param {number} rateDollars @param {string} source @param {string} note
 * @param {{tag: 'owner-confirmed'|'estimated', confidence: number, rateFrom: string}} how
 */
function perNightOf(share, rateDollars, source, note, how) {
  const c = (/** @type {number} */ s) => Math.round(s * rateDollars * 100);
  return sourced(c(share.estimate), { tag: 'estimated', source, confidence: how.confidence, retrievedAt: null, unit: 'cents per night',
    method: `share of the asking rate x ${how.rateFrom}`, note: `${note} Roughly $${c(share.low) / 100} to $${c(share.high) / 100} a night. ${CAVEAT}` });
}

// ---------------------------------------------------------------- Inside Airbnb, Los Angeles

const LA_SOURCE = src(FEATURE_VALUES_LA.source, FEATURE_VALUES_LA.url, FEATURE_VALUES_LA.licence, FEATURE_VALUES_LA.snapshot);
const LA_ASKING = 'Asking rates, not booked rates: this is not what guests paid or what a host earned. Listings with the feature differ in ways the data cannot see, so it is an association, not a cause.';

/** @type {FeatureProvider} */
export const insideAirbnbLA = Object.freeze({
  id: 'inside_airbnb_la',
  label: 'Inside Airbnb, Los Angeles (public data)',
  licence: FEATURE_VALUES_LA.licence,
  needs: null,
  demo: false,
  status: () => ({ available: true, reason: null }),
  coverage(area) {
    const lat = area?.lat, lng = area?.lng;
    if (typeof lat === 'number' && typeof lng === 'number') {
      return covers(lat, lng, FEATURE_VALUES_LA) ? { covered: true, reason: null } : { covered: false, reason: 'This place is outside the area the data covers (Los Angeles County).' };
    }
    return { covered: false, reason: 'No position given, so Everyspace cannot tell whether the data covers this place.' };
  },
  featureValues({ area, propertyType, bedrooms, features, nightlyRate }) {
    const list = wanted(features);
    const cov = this.coverage(area);
    if (!cov.covered) return list.map((f) => emptyRow(f, cov.reason ?? 'outside the area', LA_SOURCE));
    const kind = propertyType === 'house' || propertyType === 'unit' ? propertyType : null;
    const beds = typeof bedrooms === 'number' && Number.isFinite(bedrooms) && bedrooms >= 0 ? Math.round(bedrooms) : null;
    const band = beds === null ? null : bandOf(beds);
    const block = kind ? /** @type {any} */ (FEATURE_VALUES_LA.kinds)[kind]?.bands?.[band ?? ''] : null;
    if (!kind || !band || !block || !Object.keys(block.features ?? {}).length) {
      const why = !kind ? 'The kind of place (house or condo/apartment) is not known.' : band === null ? 'The number of bedrooms is not known.' : 'Not enough comparable listings of this kind and size.';
      return list.map((f) => emptyRow(f, why, LA_SOURCE));
    }
    const yours = posRate(nightlyRate);
    const near = yours === null && beds !== null ? nearestNeighbourhoodRate(kind, beds, area.lat, area.lng, FEATURE_VALUES_LA) : null;
    return list.map((f) => {
      if (!own(LA_KEYS, f)) return emptyRow(f, NOT_IN_DATA, LA_SOURCE);
      const key = /** @type {Record<string, string>} */ (LA_KEYS)[f];
      const row = block.features[key];
      if (!row) return emptyRow(f, kind === 'unit' ? 'Left out for condos and apartments: the listing data cannot tell the unit\'s own from the building\'s.' : NOT_IN_DATA, LA_SOURCE);
      const s = row.share;
      let perNight = null;
      if (yours !== null) perNight = perNightOf(s, yours, 'Owner nightly rate with Inside Airbnb share', LA_ASKING, { tag: 'owner-confirmed', confidence: 0.3, rateFrom: 'your nightly rate' });
      else if (near) perNight = perNightOf(s, near.price, 'Inside Airbnb', LA_ASKING, { tag: 'estimated', confidence: 0.25, rateFrom: `median asking rate in ${near.neighbourhood} (${near.comparables} listings)` });
      return {
        feature: f, label: labelOf(f),
        percent: { low: round(s.low * 100), estimate: round(s.estimate * 100), high: round(s.high * 100) },
        clear: row.clear === true && s.low > 0, perNight,
        basis: { withCount: row.withCount, withoutCount: row.withoutCount },
        source: LA_SOURCE,
        caveat: `${LA_ASKING} ${row.clear === true && s.low > 0 ? '' : 'The range includes zero: no clear difference. '}${CAVEAT}`.replace(/\s+/g, ' ').trim(),
        reason: null, demo: false,
      };
    });
  },
});

// ---------------------------------------------------------------- mock (clearly fake)

const MOCK_SOURCE = src('Demo data (made up, not real)', null, null, null);
/** Fake, fixed numbers (percent low, estimate, high). They are NOT data and are never to be shown without a "demo data" label. */
const MOCK_PERCENT = Object.freeze({
  hot_tub: [4, 9, 14], sauna: [2, 6, 10], pool: [8, 15, 22], extra_bedroom: [10, 18, 26],
  sofa_bed: [1, 3, 5], parking: [2, 4, 6], storage: [0, 1, 2], backyard: [2, 5, 8],
});

/** @type {FeatureProvider} */
export const mock = Object.freeze({
  id: 'mock',
  label: 'Demo data (made up)',
  licence: null,
  needs: null,
  demo: true,
  status: () => ({ available: true, reason: null }),
  coverage: () => ({ covered: true, reason: null }),
  featureValues({ features, nightlyRate }) {
    const rate = posRate(nightlyRate);
    return wanted(features).map((f) => {
      if (!own(MOCK_PERCENT, f)) return { ...emptyRow(f, NOT_IN_DATA, MOCK_SOURCE, true) };
      const [low, estimate, high] = /** @type {Record<string, number[]>} */ (MOCK_PERCENT)[f];
      const perNight = rate === null ? null
        : perNightOf({ low: low / 100, estimate: estimate / 100, high: high / 100 }, rate, 'Demo data (made up, not real)', 'Demo data, not real.', { tag: 'estimated', confidence: 0.05, rateFrom: 'the nightly rate given' });
      return { feature: f, label: labelOf(f), percent: { low, estimate, high }, clear: true, perNight, basis: { withCount: 100, withoutCount: 100 },
        source: MOCK_SOURCE, caveat: `Demo data: these numbers are made up to show the layout. ${CAVEAT}`, reason: null, demo: true };
    });
  },
});

// ---------------------------------------------------------------- declared, disabled stubs

/**
 * A provider that is declared so the contract is visible, and is switched off. It never returns a number.
 * @param {{id: string, label: string, needs: 'api_key'|'partnership', access: string, sourceName: string}} d
 * @returns {FeatureProvider}
 */
function stub({ id, label, needs, access, sourceName }) {
  const reason = `Not connected. ${access} Everyspace has no connector for it yet.`;
  const source = src(sourceName, null, null, null);
  return Object.freeze({
    id, label, licence: null, needs, demo: false,
    status: () => ({ available: false, reason }),
    coverage: () => ({ covered: false, reason }),
    featureValues: ({ features }) => wanted(features).map((f) => emptyRow(f, reason, source)),
  });
}

export const airdna = stub({ id: 'airdna', label: 'AirDNA', needs: 'api_key', sourceName: 'AirDNA',
  access: 'It needs a paid AirDNA data licence and an API key.' });
export const pricelabs = stub({ id: 'pricelabs', label: 'PriceLabs', needs: 'api_key', sourceName: 'PriceLabs',
  access: 'It needs a PriceLabs account with API access and a key.' });
export const mashvisor = stub({ id: 'mashvisor', label: 'Mashvisor', needs: 'api_key', sourceName: 'Mashvisor',
  access: 'It needs a Mashvisor API plan and a key.' });
export const platformPartner = Object.freeze({
  ...stub({ id: 'platform_partner', label: 'Booking platform partner data (Airbnb, Vrbo, Booking.com)', needs: 'partnership', sourceName: 'Booking platform partner programmes',
    access: 'It needs approval into the partner programme of each platform.' }),
  platforms: Object.freeze(['airbnb', 'vrbo', 'booking_com']),
});

/** Every declared provider, real ones first, the mock last. */
export const PROVIDERS = Object.freeze([insideAirbnbLA, airdna, pricelabs, mashvisor, platformPartner, mock]);

/**
 * Choose where numbers come from: the first REAL provider that is available and covers the area; else the mock (flagged as demo)
 * when `allowMock`; else none. `keys` is passed to each provider's status (a stub stays disabled even with a key).
 * @param {Area} area
 * @param {{keys?: Record<string, unknown>, allowMock?: boolean}} [opts]
 * @returns {{provider: FeatureProvider|null, demo: boolean, reason: string|null, skipped: Array<{id: string, reason: string}>}}
 */
export function pickProvider(area, { keys = {}, allowMock = false } = {}) {
  /** @type {Array<{id: string, reason: string}>} */
  const skipped = [];
  for (const p of PROVIDERS) {
    if (p.demo) continue;
    const st = p.status({ keys });
    if (!st.available) { skipped.push({ id: p.id, reason: st.reason ?? 'not available' }); continue; }
    const cov = p.coverage(area);
    if (!cov.covered) { skipped.push({ id: p.id, reason: cov.reason ?? 'does not cover this area' }); continue; }
    return { provider: p, demo: false, reason: null, skipped };
  }
  if (allowMock) return { provider: mock, demo: true, reason: 'No real data covers this place, so demo data is shown. It is made up.', skipped };
  return { provider: null, demo: false, reason: 'No data covers this place.', skipped };
}
