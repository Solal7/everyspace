// @ts-check
// "What comparable listings ask": for each amenity a host could add, how much more listings with it ask per night than matching
// listings without it. Pure and deterministic. The figures come from core/data/feature-values-la.js (built by
// scripts/build-feature-values.mjs from Inside Airbnb), passed in as `data`. Nothing is invented: a figure the data does not
// support is absent, never softened. docs/feature-values.md explains the method and its limits.
//
// How a card is made, in plain words:
//   percentage  the share for the subject's own kind (house or unit) and size band (0-2, 3 or 4-8 bedrooms). Never a figure pooled
//               over sizes. The range already allows for what the comparison cannot see (the placebo noise of that band).
//   clear       only an amenity whose range is entirely above zero gets a card. The others are listed by name as "no clear difference".
//   per night   dollars are shown only from the host's own nightly rate, or from the median asking rate of listings of the same kind
//               and bedroom count in the nearest neighbourhood that has at least 10 of them and whose middle is within 5 km of the
//               subject. With neither, the card is the percentage alone. There is no rate for the whole of Los Angeles.
//   per year    only when the host gives their own booked nights: the per-night low, middle and high times those nights. Nothing else.
//               Modelled nights are not used anywhere.
// It is a comparison of listings, not an experiment: it says what listings with the amenity ask, not what adding it would earn.
// It leaves out what the amenity costs to buy, install, insure and run.
import { distanceM } from './geometry.js';

/** A neighbourhood's rate is used only when its middle is this near the subject. */
export const MAX_NEIGHBOURHOOD_KM = 5;
/** ...and only when it has at least this many listings of the subject's kind and bedroom count. */
export const MIN_NEIGHBOURHOOD_LISTINGS = 10;

const round = (n) => Math.round(n);
const positive = (v) => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n > 0 ? n : null; };

/**
 * @typedef {{
 *   kind: 'house' | 'unit', bedrooms: number, lat?: number | null, lng?: number | null, has?: readonly string[],
 *   nightlyRate?: number | null, nightsBooked?: number | null,
 * }} Subject
 * @typedef {{low: number, estimate: number, high: number}} Range
 * @typedef {{amount: number, from: 'yours'} | {amount: number, from: 'neighbourhood', neighbourhood: string, comparables: number, distanceKm: number}} Rate
 * @typedef {{
 *   key: string, label: string, phrase: string, clear: true, share: Range, percent: Range,
 *   perNight: Range | null, perYear: Range | null, comparedWith: {with: number, without: number},
 * }} Card
 * @typedef {{
 *   ok: true, kind: 'house' | 'unit', bedrooms: number, band: string, rate: Rate | null, nights: number | null,
 *   cards: Card[], notClear: Array<{key: string, label: string, name: string}>,
 *   source: {name: string, area: string, snapshot: string, licence: string, priceKind: string},
 * }} Result
 */

/**
 * The nearest neighbourhood that can lend a rate, or null. `data.neighbourhoods[name]` is the middle of its listings.
 * @param {string} kind @param {number} bedrooms @param {unknown} lat @param {unknown} lng @param {any} data
 * @returns {{neighbourhood: string, price: number, comparables: number, distanceKm: number} | null}
 */
export function nearestNeighbourhoodRate(kind, bedrooms, lat, lng, data) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const baselines = data?.kinds?.[kind]?.baselines ?? {};
  /** @type {{neighbourhood: string, price: number, comparables: number, distanceKm: number} | null} */ let best = null;
  for (const [name, byBeds] of Object.entries(baselines)) {
    const cell = /** @type {any} */ (byBeds)?.[String(bedrooms)];
    const at = data?.neighbourhoods?.[name];
    if (!cell || !(cell.n >= MIN_NEIGHBOURHOOD_LISTINGS) || !(cell.price > 0) || !at) continue;
    const km = distanceM({ lat, lng }, { lat: at.lat, lng: at.lng }) / 1000;
    if (!(km <= MAX_NEIGHBOURHOOD_KM)) continue;
    if (!best || km < best.distanceKm || (km === best.distanceKm && name < best.neighbourhood)) best = { neighbourhood: name, price: cell.price, comparables: cell.n, distanceKm: km };
  }
  return best && { ...best, distanceKm: Math.round(best.distanceKm * 10) / 10 };
}

/**
 * @param {Subject} subject
 * @param {any} data the FEATURE_VALUES_LA shape
 * @returns {Result | {ok: false, reason: string}}
 */
export function valueCards(subject, data) {
  const kind = subject?.kind;
  const block = data?.kinds?.[kind];
  const beds = typeof subject?.bedrooms === 'number' ? Math.round(subject.bedrooms) : NaN;
  if (!block || !Number.isFinite(beds) || beds < 0) return { ok: false, reason: 'no comparable listings for this kind of place' };
  const bandDef = (Array.isArray(data.bands) ? data.bands : []).find((b) => beds >= b.min && beds <= b.max);
  const band = bandDef ? block.bands?.[bandDef.key] : null;
  if (!band || !Object.keys(band.features ?? {}).length) return { ok: false, reason: 'not enough comparable listings of this size to say anything' };

  const yourRate = positive(subject.nightlyRate);
  const near = yourRate == null ? nearestNeighbourhoodRate(kind, beds, subject.lat, subject.lng, data) : null;
  /** @type {Rate | null} */
  const rate = yourRate != null ? { amount: round(yourRate), from: 'yours' }
    : near ? { amount: near.price, from: 'neighbourhood', neighbourhood: near.neighbourhood, comparables: near.comparables, distanceKm: near.distanceKm } : null;
  const nights = positive(subject.nightsBooked); // the host's own booked nights, or nothing
  const have = new Set(Array.isArray(subject.has) ? subject.has : []);

  /** @type {Card[]} */ const cards = [];
  /** @type {Result['notClear']} */ const notClear = [];
  for (const [key, f] of Object.entries(/** @type {Record<string, any>} */ (band.features))) {
    if (have.has(key)) continue;
    const label = data.labels?.[key] ?? key, phrase = data.phrases?.[key] ?? label.toLowerCase();
    const s = f?.share;
    if (!s || f.clear !== true || !(s.low > 0)) { notClear.push({ key, label, name: phrase.replace(/^(a|an) /, '') }); continue; }
    const perNight = rate ? { low: round(s.low * rate.amount), estimate: round(s.estimate * rate.amount), high: round(s.high * rate.amount) } : null;
    const perYear = perNight && nights != null ? { low: perNight.low * nights, estimate: perNight.estimate * nights, high: perNight.high * nights } : null;
    cards.push({
      key, label, phrase, clear: true,
      share: { low: s.low, estimate: s.estimate, high: s.high },
      percent: { low: round(s.low * 100), estimate: round(s.estimate * 100), high: round(s.high * 100) },
      perNight, perYear, comparedWith: { with: f.withCount, without: f.withoutCount },
    });
  }
  cards.sort((a, b) => b.share.estimate - a.share.estimate || (a.key < b.key ? -1 : 1));
  return {
    ok: true, kind, bedrooms: beds, band: bandDef.key, rate, nights, cards, notClear,
    source: { name: data.source, area: data.area, snapshot: data.snapshot, licence: data.licence, priceKind: data.priceKind },
  };
}

// ---------------------------------------------------------------- the words (one place, so every page says the same thing)

const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const span = (r, f) => (r.low === r.high ? f(r.estimate) : `${f(r.low)} to ${f(r.high)}`);
const bedroomsText = (b) => (b === 0 ? 'a studio' : `${b} bedroom${b === 1 ? '' : 's'}`);
/** A whole percentage. A clear low end that rounds to nothing is "under 1%", never "0%". */
const pct = (p, share) => (p === 0 && share > 0 ? 'under 1%' : `${p}%`);

export const CAVEAT = 'This compares listings with and without each amenity. It is not proof that adding one would earn this, the range allows for what the comparison cannot see, and it leaves out what the amenity costs to buy, install and run.';
export const HEADING = 'What comparable listings ask';

/**
 * The sentences of one card. `dollars` is null when no rate is allowed; `yearly` is null unless the host gave their own booked nights.
 * @param {Result} result @param {Card} card
 * @returns {{headline: string, dollars: string | null, yearly: string | null}}
 */
export function cardText(result, card) {
  const who = result.kind === 'house' ? 'Houses' : 'Homes';
  const headline = `${who} like yours with ${card.phrase} ask about ${card.percent.estimate}% more a night (roughly ${pct(card.percent.low, card.share.low)} to ${pct(card.percent.high, card.share.high)}).`;
  const r = result.rate;
  let dollars = null;
  if (r && card.perNight) {
    const basis = r.from === 'yours' ? `At your own nightly rate (${money(r.amount)})`
      : `At the typical asking rate near you (${money(r.amount)} for ${bedroomsText(result.bedrooms)} in ${r.neighbourhood})`;
    dollars = `${basis} that is about ${span(card.perNight, money)} a night.`;
  }
  const yearly = card.perYear && result.nights != null
    ? `Over the ${result.nights.toLocaleString('en-US')} nights you booked that is about ${span(card.perYear, money)} a year.` : null;
  return { headline, dollars, yearly };
}

/** One line naming the amenities with no clear difference, or null when there are none. @param {Result} result */
export function notClearText(result) {
  return result.notClear.length ? `No clear difference in asking rates: ${result.notClear.map((x) => x.name).join(', ')}.` : null;
}
