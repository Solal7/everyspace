// @ts-check
// "What adding X is worth": for each amenity a host could add, a range per night and per year, from comparable listings.
// Pure and deterministic. The figures come from core/data/feature-values-la.js (built by scripts/build-feature-values.mjs from Inside
// Airbnb), passed in as `data`. Nothing is invented: with no baseline or no comparison there is no card, never a made-up figure.
//
// How the numbers are made, in plain words:
//   per night   a share of the host's own nightly rate (or, with none given, the area's typical asking rate for that many bedrooms),
//               using the low / best / high ends of the 95% range for that amenity. A range that dips below zero counts as zero.
//   per year    per night x nights booked (the host's own, or the area's modelled typical). Extra bookings are added only when the data
//               shows a clear gain in modelled nights; otherwise none are counted.
// It is a comparison of listings, not an experiment: it says what the amenity goes with, not what adding it causes. It leaves out
// what the amenity costs to buy, install, insure and run.

/** Amenities that, in a condo or apartment, are almost always the building's: the listing data cannot tell, so no card is made. */
export const NOT_FOR_UNITS = Object.freeze(['hot_tub', 'private_pool', 'sauna', 'gym']);

/** Things a host could actually add. Views, beach access and the like are not in the table at all. */
const round = (n) => Math.round(n);

/**
 * @typedef {{estimate: number, low: number, high: number, withCount: number, withoutCount: number}} Effect
 * @typedef {{
 *   kind: 'house' | 'unit', bedrooms: number, neighbourhood?: string | null, has?: string[],
 *   nightlyRate?: number | null, nightsBooked?: number | null,
 * }} Subject
 * @typedef {{low: number, estimate: number, high: number}} Range
 * @typedef {{
 *   key: string, label: string, clear: boolean, perNight: Range, extraNights: Range | null, perYear: Range,
 *   comparedWith: {with: number, without: number}, notes: string[],
 * }} Card
 */

/**
 * @param {Subject} subject
 * @param {any} data the FEATURE_VALUES_LA shape
 * @returns {{ok: true, baseline: {rate: number, nights: number | null, rateFrom: 'yours' | 'area', nightsFrom: 'yours' | 'area' | null, comparables: number | null}, cards: Card[], source: {name: string, area: string, snapshot: string, licence: string, priceKind: string, occupancyKind: string}}
 *   | {ok: false, reason: string}}
 */
export function valueCards(subject, data) {
  const kind = subject?.kind;
  const block = data?.kinds?.[kind];
  const beds = Number(subject?.bedrooms);
  if (!block || !Number.isFinite(beds) || beds < 0) return { ok: false, reason: 'no comparable listings for this kind of place' };
  const bedsKey = String(Math.min(Math.round(beds), 8));
  const area = subject.neighbourhood ? block.baselines?.byArea?.[subject.neighbourhood]?.[bedsKey] : null;
  const wide = block.baselines?.all?.[bedsKey];
  const cell = area ?? wide ?? null;
  const yourRate = Number(subject.nightlyRate), yourNights = Number(subject.nightsBooked);
  const rate = Number.isFinite(yourRate) && yourRate > 0 ? yourRate : cell?.price ?? null;
  if (rate == null) return { ok: false, reason: 'no typical nightly rate for this many bedrooms' };
  const nights = Number.isFinite(yourNights) && yourNights >= 0 ? yourNights : cell?.nights ?? null;
  const have = new Set(Array.isArray(subject.has) ? subject.has : []);

  /** @type {Card[]} */ const cards = [];
  for (const [key, f] of Object.entries(block.features ?? {})) {
    if (have.has(key) || (kind === 'unit' && NOT_FOR_UNITS.includes(key))) continue;
    const p = /** @type {Effect} */ (f.price);
    if (!p) continue;
    const share = (x) => Math.max(0, x);
    const perNight = { low: round(share(p.low) * rate), estimate: round(share(p.estimate) * rate), high: round(share(p.high) * rate) };
    const clear = p.low > 0;
    const n = /** @type {Effect | null} */ (f.nights);
    const clearNights = Boolean(n && n.low > 0);
    const extraNights = nights != null && n ? { low: round(share(n.low)), estimate: clearNights ? round(share(n.estimate)) : 0, high: round(share(n.high)) } : null;
    const base = nights ?? 0;
    // low end: only the gain in price, no new bookings. High end: the top of both ranges.
    const perYear = {
      low: round(perNight.low * base),
      estimate: round(perNight.estimate * (base + (extraNights?.estimate ?? 0))),
      high: round(perNight.high * (base + (extraNights?.high ?? 0))),
    };
    /** @type {string[]} */ const notes = [];
    if (!clear) notes.push('Comparable listings with it do not ask clearly more once size and area are matched, so no gain is counted.');
    if (n && !clearNights) notes.push('Comparable listings with it do not show clearly more bookings, so none are counted in the middle figure.');
    if (!n) notes.push('Not enough listings to say anything about bookings.');
    cards.push({ key, label: data.labels?.[key] ?? key, clear, perNight, extraNights, perYear, comparedWith: { with: p.withCount, without: p.withoutCount }, notes });
  }
  cards.sort((a, b) => Number(b.clear) - Number(a.clear) || b.perYear.estimate - a.perYear.estimate);
  return {
    ok: true,
    baseline: { rate: round(rate), nights: nights == null ? null : round(nights), rateFrom: rate === yourRate ? 'yours' : 'area', nightsFrom: nights == null ? null : nights === yourNights ? 'yours' : 'area', comparables: cell?.n ?? null },
    cards,
    source: { name: data.source, area: data.area, snapshot: data.snapshot, licence: data.licence, priceKind: data.priceKind, occupancyKind: data.occupancyKind },
  };
}
