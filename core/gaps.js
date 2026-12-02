// @ts-check
// Gap detector: finds dead calendar gaps on stay listings, scores them, and suggests what else could earn on those
// dates. Pure and deterministic: no clock (callers pass `today` as 'YYYY-MM-DD'), no network, inputs never mutated.
// Nothing here publishes anything: a suggestion is text and numbers for the owner to read.
//
// Gap = a run of consecutive FREE nights of a stay space (entire_home, apartment_unit, adu, private_room).
//  - Owner blocks and channel blocks are not free: the owner closed those nights on purpose, so they end a run.
//  - Nights before `today` are never part of a gap.
//  - `start` is the first free night, `end` the date after the last free night (the next check-in); half-open.
//  - before / after: what bounds the run: 'booked', 'blocked', 'edge' (the range edge) or 'past' (cut at today).
//    `openEnded` is true when either side is the range edge: the real gap may be longer.
//  - Night weekdays: weekend nights are Friday and Saturday (WEEKEND_NIGHTS); all other nights are weekday nights.
//  - kind, in this order: 'long' (more than maxNights), 'orphan' (1 or 2 nights with a booking on both sides),
//    'midweek' (every night is Monday to Thursday), otherwise 'weekend' (the run includes a Friday, Saturday or
//    Sunday night).
//
// Score (0..100), the sum of four parts, rounded to a whole number:
//  1. Soon:       SCORE_WEIGHTS.soon x (1 - min(daysUntilStart, SOON_HORIZON_DAYS) / SOON_HORIZON_DAYS)
//  2. Midweek:    SCORE_WEIGHTS.midweek x weekdayNights / nights
//  3. Short:      SHORT_LENGTH_POINTS[nights] (a short gap is one that stays platforms rarely fill; 0 past 6 nights)
//  4. Bounded:    SCORE_WEIGHTS.bounded when booked/blocked on both sides, BOUNDED_ONE_SIDE on one side, 0 on none
// These weights are Everyspace modelling choices for ordering gaps, not market data.

import { blockingSpaces, findConflicts } from './availability.js';
import { addDays, daysBetween, weekdayOf, startOfLocalDay, checkDate } from './calendar-merge.js';
import { SITE_FIT, suggestSites } from './listing-kit.js';
import { defaultPrice, defaultVolume } from './data/assumptions.js';
import { SPREAD_SETS } from './data/scenarios.js';
import { CATEGORIES } from './data/categories.js';
import { CHANNEL_CAPABILITIES, connectSentence } from './data/channel-capabilities.js';
import { sourced, unavailable, confidenceLabel } from './provenance.js';
import { roundCents, DAYS_PER_MONTH, OWNER_CONFIDENCE } from './revenue.js';

/** @typedef {import('./calendar-merge.js').PropertyCalendar} PropertyCalendar */
/** @typedef {import('./types.js').Sourced<number>} SourcedNumber */
/** @typedef {'booked'|'blocked'|'edge'|'past'} Bound */
/** @typedef {{spaceId: string, start: string, end: string, nights: number, weekdayNights: number, weekendNights: number,
 *   kind: 'midweek'|'weekend'|'orphan'|'long', daysUntilStart: number|null, before: Bound, after: Bound, openEnded: boolean}} Gap */

export const STAY_CATEGORIES = Object.freeze(['entire_home', 'apartment_unit', 'adu', 'private_room']);
export const WEEKEND_NIGHTS = Object.freeze([5, 6]); // Date.getUTCDay(): Friday, Saturday
export const ORPHAN_MAX_NIGHTS = 2;
export const SOON_HORIZON_DAYS = 60;
export const SCORE_WEIGHTS = Object.freeze({ soon: 30, midweek: 20, bounded: 25 });
export const BOUNDED_ONE_SIDE = 10;
/** Points by number of nights (index = nights). Short gaps score higher. */
export const SHORT_LENGTH_POINTS = Object.freeze([0, 25, 25, 18, 12, 6, 3]);
export const DEFAULT_MIN_NIGHTS = 1;
export const DEFAULT_MAX_NIGHTS = 6;
export const DAY_USE_SITE = 'peerspace';

/**
 * What each kind of non-stay space can be offered as. `fit` is the SITE_FIT key, `unit` the unit it is priced in.
 * Everyspace's own grouping, not a fact about the sites. Monthly offers are only made for 'long' gaps.
 * @type {Readonly<Record<string, {fit: string, unit: 'hour'|'day'|'month'}>>}
 */
export const OFFERS = Object.freeze({
  pool: { fit: 'pool', unit: 'hour' },
  backyard: { fit: 'backyard', unit: 'hour' },
  workspace: { fit: 'studio', unit: 'hour' },
  meeting_room: { fit: 'studio', unit: 'hour' },
  film_location: { fit: 'studio', unit: 'hour' },
  parking_spot: { fit: 'parking_spot', unit: 'day' },
  lot_parking: { fit: 'parking_spot', unit: 'day' },
  garage_storage: { fit: 'storage', unit: 'month' },
  basement_storage: { fit: 'storage', unit: 'month' },
  attic_storage: { fit: 'storage', unit: 'month' },
  warehouse_storage: { fit: 'storage', unit: 'month' },
});

/** Stay spaces that can also be offered for day use, on days inside the gap only. */
export const DAY_USE = Object.freeze({ entire_home: { unit: 'hour' }, adu: { unit: 'hour' } });

/** @param {string} a @param {string} b */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** @param {object} o @param {string} k */
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---------- findGaps ----------

/**
 * @param {PropertyCalendar} calendar from mergeCalendars
 * @param {{from?: string, to?: string, minNights?: number, maxNights?: number, today?: string}} [opts] from inclusive, to exclusive
 * @returns {Gap[]} sorted by start, then spaceId
 */
export function findGaps(calendar, opts = {}) {
  const { minNights = DEFAULT_MIN_NIGHTS, maxNights = DEFAULT_MAX_NIGHTS, today } = opts;
  if (!Number.isInteger(minNights) || minNights < 1) throw new RangeError('minNights must be a whole number, 1 or more.');
  if (!Number.isInteger(maxNights) || maxNights < minNights) throw new RangeError('maxNights must be a whole number, at least minNights.');
  if (today !== undefined) checkDate(today, 'today');
  const from = opts.from ?? calendar.from, to = opts.to ?? calendar.to;
  checkDate(from, 'from'); checkDate(to, 'to');
  const effFrom = today && today > from ? today : from;
  const days = calendar.days.filter((d) => d.date >= from && d.date < to);
  /** @type {Gap[]} */
  const gaps = [];
  for (const space of calendar.spaces) {
    if (!STAY_CATEGORIES.includes(/** @type {string} */ (space.category))) continue;
    const state = (/** @type {number} */ i) => days[i].spaces[space.id].state;
    let i = 0;
    while (i < days.length) {
      if (days[i].date < effFrom || state(i) !== 'free') { i++; continue; }
      let j = i;
      while (j + 1 < days.length && state(j + 1) === 'free') j++;
      const startDate = days[i].date, endDate = addDays(days[j].date, 1);
      /** @type {Bound} */
      let before;
      if (i === 0) before = 'edge';
      else if (state(i - 1) === 'free') before = 'past'; // cut at today
      else before = state(i - 1) === 'booked' ? 'booked' : 'blocked';
      /** @type {Bound} */
      const after = j === days.length - 1 ? 'edge' : state(j + 1) === 'booked' ? 'booked' : 'blocked';
      const nights = j - i + 1;
      let weekend = 0;
      for (let k = i; k <= j; k++) if (WEEKEND_NIGHTS.includes(weekdayOf(days[k].date))) weekend++;
      let allMidweek = true;
      for (let k = i; k <= j; k++) { const w = weekdayOf(days[k].date); if (w < 1 || w > 4) allMidweek = false; }
      /** @type {Gap['kind']} */
      const kind = nights > maxNights ? 'long'
        : nights <= ORPHAN_MAX_NIGHTS && before === 'booked' && after === 'booked' ? 'orphan'
          : allMidweek ? 'midweek' : 'weekend';
      if (nights >= minNights) {
        gaps.push({ spaceId: space.id, start: startDate, end: endDate, nights, weekdayNights: nights - weekend, weekendNights: weekend,
          kind, daysUntilStart: today ? daysBetween(today, startDate) : null, before, after,
          openEnded: before === 'edge' || after === 'edge' });
      }
      i = j + 1;
    }
  }
  return gaps.sort((a, b) => cmp(a.start, b.start) || cmp(a.spaceId, b.spaceId));
}

// ---------- scoreGap ----------

/**
 * @param {Gap} gap
 * @param {{today?: string}} [opts] when given, daysUntilStart is recomputed from it
 * @returns {{score: number, reasons: string[]}}
 */
export function scoreGap(gap, opts = {}) {
  const until = opts.today ? daysBetween(checkDate(opts.today, 'today'), gap.start) : gap.daysUntilStart;
  /** @type {string[]} */
  const reasons = [];
  let total = 0;
  if (until !== null && until !== undefined) {
    const d = Math.max(0, until);
    total += SCORE_WEIGHTS.soon * (1 - Math.min(d, SOON_HORIZON_DAYS) / SOON_HORIZON_DAYS);
    reasons.push(d === 0 ? 'It starts today, so there is little time to fill it.'
      : d <= 14 ? `It starts in ${d} ${d === 1 ? 'day' : 'days'}, so there is little time to fill it.`
        : `It starts in ${d} days, so there is still time to fill it.`);
  }
  const midweek = gap.nights > 0 ? gap.weekdayNights / gap.nights : 0;
  total += SCORE_WEIGHTS.midweek * midweek;
  if (midweek === 1) reasons.push('Every night is a weekday night, which stays platforms fill less often.');
  else if (midweek > 0) reasons.push('Some of the nights are weekday nights, which stays platforms fill less often.');
  const short = gap.nights < SHORT_LENGTH_POINTS.length ? SHORT_LENGTH_POINTS[gap.nights] : 0;
  total += short;
  if (short > 0) reasons.push(gap.nights === 1 ? 'It is a single night, which stays platforms rarely fill.'
    : `It is only ${gap.nights} nights long, which stays platforms rarely fill.`);
  const bounded = (gap.before === 'booked' || gap.before === 'blocked' ? 1 : 0) + (gap.after === 'booked' || gap.after === 'blocked' ? 1 : 0);
  total += bounded === 2 ? SCORE_WEIGHTS.bounded : bounded === 1 ? BOUNDED_ONE_SIDE : 0;
  if (bounded === 2) reasons.push('Guests or closed dates are on both sides, so the gap has a clear end.');
  else if (bounded === 1) reasons.push('It is bounded on one side only, so its real length may differ.');
  else reasons.push('Nothing marks either end of it, so its real length is not known.');
  return { score: Math.max(0, Math.min(100, Math.round(total))), reasons };
}

// ---------- suggestForGap ----------

/** @param {number} cents */
function dollars(cents) { return `$${(cents / 100).toFixed(cents % 100 !== 0 && cents < 10000 ? 2 : 0)}`; }
/** @param {string} key */
function siteName(key) {
  const c = own(CHANNEL_CAPABILITIES, key) ? /** @type {Record<string, any>} */ (CHANNEL_CAPABILITIES)[key] : null;
  return c && c.name ? String(c.name) : key;
}
/** @param {string} category */
function categoryLabel(category) { return CATEGORIES.find((c) => c.key === category)?.label ?? category; }

/**
 * Price for a space and unit: the owner's own when given in `prices`, else the planning default, else unavailable.
 * `prices[spaceId]` is a whole-cents number per the offered unit, or an object keyed by unit.
 * @param {Record<string, any>} prices @param {string} spaceId @param {string} category @param {string} unit
 * @returns {SourcedNumber}
 */
function priceFor(prices, spaceId, category, unit) {
  const raw = own(prices, spaceId) ? prices[spaceId] : undefined;
  const given = raw !== null && typeof raw === 'object' ? (own(raw, unit) ? raw[unit] : undefined) : raw;
  if (given !== undefined && given !== null) {
    if (!Number.isInteger(given) || given <= 0) throw new RangeError(`The price for ${spaceId} must be a whole number of cents above zero.`);
    return sourced(given, { tag: 'owner-confirmed', source: 'Owner', confidence: OWNER_CONFIDENCE, retrievedAt: null, unit: `cents per ${unit}` });
  }
  const d = defaultPrice(category, unit);
  if (!d) return unavailable(`No price for ${categoryLabel(category).toLowerCase()} per ${unit}: add yours`, 'none');
  return sourced(d.valueCents, { tag: 'estimated', source: d.source, confidence: d.confidence, retrievedAt: null,
    unit: `cents per ${unit}`, method: d.method, note: `Everyspace planning default, not market data (${d.sourceRef}).` });
}

/**
 * What could earn during a gap without conflicting with the bookings around it.
 * @param {Gap} gap
 * @param {{spaces: {id: string, title?: string, category?: string, parentId?: string|null}[],
 *   already?: Record<string, string[]>, prices?: Record<string, any>,
 *   rules?: {relations?: {spaceId: string, blocksSpaceId: string}[], reservations?: any[], timeZone?: string}}} ctx
 *   rules.reservations: calendar.reservations (instants; all-day stays already at local midnight). Without it no
 *   booking is known, so none can conflict. rules.timeZone: calendar.timeZone (default UTC).
 *   already: channel keys each space is already listed on (those are not suggested again).
 * @returns {Suggestion[]} best first
 */
export function suggestForGap(gap, { spaces, already = {}, prices = {}, rules = {} }) {
  const tz = rules.timeZone ?? 'UTC';
  const model = { spaces: spaces.map((s) => ({ id: s.id, parentId: s.parentId ?? null })), relations: rules.relations ?? [],
    reservations: (rules.reservations ?? []).map((r) => ({ ...r, status: 'confirmed' })) };
  const window = { startsAt: startOfLocalDay(gap.start, tz), endsAt: startOfLocalDay(gap.end, tz) };
  const days = daysBetween(gap.start, gap.end);
  const set = SPREAD_SETS.uncalibrated;
  /** @type {Suggestion[]} */
  const out = [];

  for (const space of spaces) {
    const category = space.category ?? 'other';
    const isOwn = space.id === gap.spaceId;
    /** @type {{fit?: string, unit: 'hour'|'day'|'month'}|null} */
    let offer = null;
    if (isOwn) offer = own(DAY_USE, category) ? /** @type {any} */ (DAY_USE)[category] : null;
    else if (!STAY_CATEGORIES.includes(category) && own(OFFERS, category)) offer = OFFERS[category];
    if (!offer) continue;
    const unit = offer.unit;
    if (unit === 'month' && gap.kind !== 'long') continue; // monthly rentals need a long gap

    const skip = already[space.id] ?? [];
    const site = isOwn ? (skip.includes(DAY_USE_SITE) ? null : DAY_USE_SITE)
      : (suggestSites(/** @type {string} */ (offer.fit), skip).find((k) => own(SITE_FIT, offer.fit ?? '') && /** @type {readonly string[]} */ (/** @type {any} */ (SITE_FIT)[offer.fit ?? '']).includes(k)) ?? null);
    if (!site) continue;

    // never conflict with the bookings around the gap (the space, its parents and children, related spaces)
    if (findConflicts(model, { spaceId: space.id, ...window }).length) continue;

    const price = priceFor(prices, space.id, category, unit);
    const vol = defaultVolume(category, unit) ?? (isOwn ? defaultVolume('film_location', unit) : null);
    /** @type {import('./types.js').Sourced<number>} */
    let units;
    if (!vol) units = unavailable(`No usage assumption for ${categoryLabel(category).toLowerCase()} per ${unit}`, 'none');
    else {
      // 'units': billable units per month. 'occupancy': fraction of the month rented. Both scale by days / 30.4.
      const total = vol.value * (days / DAYS_PER_MONTH);
      units = sourced(Math.round(total * 100) / 100, { tag: 'estimated', source: 'Everyspace planning default (uncited)', confidence: 0.15,
        retrievedAt: null, unit: unit === 'month' ? 'months rented' : `${unit}s rented`, method: `${vol.value} per month x ${days} days / ${DAYS_PER_MONTH}`,
        note: vol.sourceRef });
    }
    const hoursPerDay = unit === 'hour' && units.value !== null
      ? sourced(Math.round((units.value / days) * 100) / 100, { tag: 'estimated', source: units.source, confidence: units.confidence, retrievedAt: null, unit: 'hours per day' })
      : null;

    const ok = price.value !== null && units.value !== null;
    const f = (/** @type {'conservative'|'baseline'|'optimistic'} */ n) => roundCents(/** @type {number} */ (price.value) * set[n].price * /** @type {number} */ (units.value) * set[n].volume);
    const estimate = ok ? { lowCents: f('conservative'), baseCents: f('baseline'), highCents: f('optimistic') } : null;
    const confidence = ok ? Math.min(price.confidence, units.confidence) : 0;

    const label = space.title || categoryLabel(category);
    const where = siteName(site);
    const priceText = price.value === null ? '' : price.tag === 'owner-confirmed'
      ? `your price of ${dollars(price.value)} per ${unit}` : `an Everyspace planning default of ${dollars(price.value)} per ${unit}, not market data`;
    const span = `${days} ${days === 1 ? 'day' : 'days'}`;
    const explanation = estimate
      ? `${isOwn ? `Your ${label.toLowerCase()} could take day guests on ${where}` : `Your ${label.toLowerCase()} could be offered on ${where}`} during these ${span}, for about ${dollars(estimate.lowCents)} to ${dollars(estimate.highCents)} over the whole gap, using ${priceText}. ${price.tag === 'owner-confirmed' ? 'The number of bookings is still a rough assumption.' : 'Add your own price to firm up the range.'}`
      : `Your ${label.toLowerCase()} is free during these ${span} and could be offered on ${where}, but there is no price to base an estimate on yet. Add your own price to see a range.`;

    /** @type {string[]} */
    const needs = [`Create your own ${where} listing for the ${label.toLowerCase()}, and set these dates there yourself.`, connectSentence(site)];
    if (price.tag !== 'owner-confirmed') needs.push('Enter your own price.');
    if (isOwn) needs.push('Check your insurance and local rules for day guests before you offer day use.');
    out.push({ spaceId: space.id, category, site, unit, price, units, hoursPerDay, estimate, explanation,
      confidence, confidenceLabel: confidenceLabel(confidence), needs, dayUseOfStaySpace: isOwn });
  }
  return out.sort((a, b) => (b.estimate?.baseCents ?? -1) - (a.estimate?.baseCents ?? -1) || cmp(a.spaceId, b.spaceId) || cmp(a.category, b.category));
}

/**
 * @typedef {Object} Suggestion
 * @property {string} spaceId
 * @property {string} category
 * @property {string} site channel key
 * @property {'hour'|'day'|'night'|'month'} unit
 * @property {SourcedNumber} price cents per unit
 * @property {SourcedNumber} units units assumed to be sold over the whole gap
 * @property {SourcedNumber|null} hoursPerDay assumed hours per day (hourly offers only)
 * @property {{lowCents: number, baseCents: number, highCents: number}|null} estimate null when the price or usage is unavailable
 * @property {string} explanation
 * @property {number} confidence
 * @property {import('./types.js').ConfidenceLabel} confidenceLabel
 * @property {string[]} needs
 * @property {boolean} dayUseOfStaySpace
 */

// ---------- gapReport ----------

/**
 * Gaps sorted by score (best first), each with its suggestions, plus totals as a range.
 * Totals count only the top suggestion of each gap, and a space-day is counted once even when gaps of different
 * stay spaces overlap, so the range is not inflated.
 * @param {{calendar: PropertyCalendar, from?: string, to?: string, minNights?: number, maxNights?: number, today: string,
 *   already?: Record<string, string[]>, prices?: Record<string, any>, relations?: {spaceId: string, blocksSpaceId: string}[]}} input
 */
export function gapReport({ calendar, from, to, minNights, maxNights, today, already = {}, prices = {}, relations = [] }) {
  const gaps = findGaps(calendar, { from, to, minNights, maxNights, today });
  const rules = { relations, reservations: calendar.reservations, timeZone: calendar.timeZone };
  const scored = gaps.map((g) => ({ ...g, ...scoreGap(g, { today }), suggestions: suggestForGap(g, { spaces: calendar.spaces, already, prices, rules }) }))
    .sort((a, b) => b.score - a.score || cmp(a.start, b.start) || cmp(a.spaceId, b.spaceId));
  const used = new Set();
  let low = 0, high = 0, counted = 0, withoutPrice = 0;
  for (const g of scored) {
    const top = g.suggestions.find((s) => {
      if (!s.estimate) return false;
      for (let d = g.start; d < g.end; d = addDays(d, 1)) if (used.has(`${s.spaceId}|${d}`)) return false;
      return true;
    });
    if (!top) { if (g.suggestions.some((s) => !s.estimate)) withoutPrice++; continue; }
    for (let d = g.start; d < g.end; d = addDays(d, 1)) used.add(`${top.spaceId}|${d}`);
    low += /** @type {any} */ (top.estimate).lowCents; high += /** @type {any} */ (top.estimate).highCents; counted++;
  }
  return {
    gaps: scored,
    totals: {
      count: scored.length,
      nights: scored.reduce((n, g) => n + g.nights, 0),
      gapsWithEstimate: counted,
      gapsWithoutPrice: withoutPrice,
      lowCents: counted ? low : null,
      highCents: counted ? high : null,
      note: counted
        ? `About ${dollars(low)} to ${dollars(high)} across ${counted} ${counted === 1 ? 'gap' : 'gaps'}, counting the best idea for each once. It is a range from planning defaults and your prices, not a promise.`
        : 'There is no estimate yet: add your own prices to see a range.',
    },
  };
}
