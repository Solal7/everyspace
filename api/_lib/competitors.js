// Competitor advice from comparable listings SUPPLIED IN THE REQUEST (Inside Airbnb rows, or rows the host pasted).
// This code never fetches or scrapes any listing site. Prepare the list with core/comparables.js selectComparables.
import { RULES, clean, allowedNumbers, checker, dataBlock, parseJsonReply, get } from './text.js';
import { parsePrice } from '../../core/comparables.js';

export const TOPICS = Object.freeze(['price', 'features', 'photos', 'min_stay', 'response_time']);
export const MAX_COMPARABLES = 60;
export const MIN_COMPARABLES = 3;
const SOURCE_KINDS = ['inside_airbnb', 'host_supplied'];

const num = (/** @type {unknown} */ v) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null; };
/** Response time text (Inside Airbnb wording) -> rough hours. Null when not stated. @param {string|null} t */
export function responseHours(t) {
  const s = (t ?? '').toLowerCase();
  if (s.includes('within an hour')) return 1;
  if (s.includes('within a few hours')) return 4;
  if (s.includes('within a day')) return 24;
  if (s.includes('a few days')) return 72;
  return null;
}

/** @param {any} body */
export function normalize(body) {
  const errors = [];
  const L = body?.listing;
  if (!L || typeof L !== 'object') errors.push('listing is missing');
  const listing = {
    roomType: clean(L?.roomType).slice(0, 40), bedrooms: num(L?.bedrooms), price: parsePrice(L?.price), minNights: num(L?.minNights),
    responseHours: num(L?.responseHours), photoCount: num(L?.photoCount), rating: num(L?.rating),
    features: (Array.isArray(L?.features) ? L.features : []).slice(0, 40).map((f) => clean(f).slice(0, 60)).filter(Boolean),
  };
  if (L && typeof L === 'object' && !listing.roomType) errors.push('listing.roomType is missing');
  const source = clean(body?.source?.label).slice(0, 120);
  const sourceKind = body?.source?.kind;
  if (!source) errors.push('source.label is missing (where the comparable listings came from)');
  if (!SOURCE_KINDS.includes(sourceKind)) errors.push(`source.kind must be one of ${SOURCE_KINDS.join(', ')}`);
  const rows = Array.isArray(body?.comparables) ? body.comparables : [];
  if (rows.length < MIN_COMPARABLES || rows.length > MAX_COMPARABLES) errors.push(`comparables must have ${MIN_COMPARABLES} to ${MAX_COMPARABLES} listings`);
  /** @type {any[]} */ const comparables = [];
  rows.slice(0, MAX_COMPARABLES).forEach((r, i) => {
    const rt = clean(r?.responseTime ?? r?.host_response_time).slice(0, 60) || null;
    comparables.push({
      id: clean(String(r?.id ?? `c${i + 1}`)).slice(0, 40) || `c${i + 1}`,
      price: parsePrice(r?.price), bedrooms: num(r?.bedrooms), minNights: num(r?.minNights ?? r?.minimum_nights), rating: num(r?.rating ?? r?.review_scores_rating),
      photoCount: num(r?.photoCount), responseHours: num(r?.responseHours) ?? responseHours(rt), distanceKm: num(r?.distanceKm),
      amenities: (Array.isArray(r?.amenities) ? r.amenities : []).filter((a) => typeof a === 'string').slice(0, 60).map((a) => clean(a).slice(0, 60)).filter(Boolean),
    });
  });
  if (new Set(comparables.map((c) => c.id)).size !== comparables.length) errors.push('comparable ids must be different from each other');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { listing, source: { label: source, kind: sourceKind }, comparables } };
}

const sorted = (/** @type {number[]} */ a) => [...a].sort((x, y) => x - y);
/** Linear-interpolated quantile. @param {number[]} a @param {number} q */
function quantile(a, q) {
  if (!a.length) return null;
  const s = sorted(a), pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return Math.round((s[lo] + (s[hi] - s[lo]) * (pos - lo)) * 100) / 100;
}

/** Numbers worked out here, in code, so the model never has to. @param {any} input */
export function stats(input) {
  const col = (/** @type {string} */ k) => input.comparables.map((/** @type {any} */ c) => c[k]).filter((/** @type {any} */ v) => v !== null);
  const prices = col('price'), mins = col('minNights'), photos = col('photoCount'), resp = col('responseHours');
  const n = input.comparables.length;
  /** @type {Record<string, number>} */ const count = {};
  for (const c of input.comparables) for (const a of new Set(c.amenities.map((/** @type {string} */ x) => x.toLowerCase()))) count[/** @type {string} */ (a)] = (count[/** @type {string} */ (a)] ?? 0) + 1;
  const mine = new Set(input.listing.features.map((/** @type {string} */ f) => f.toLowerCase()));
  const common = Object.entries(count).filter(([a, k]) => k * 2 >= n && !mine.has(a)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5)
    .map(([feature, k]) => ({ feature, have: k, of: n, ids: input.comparables.filter((/** @type {any} */ c) => c.amenities.some((/** @type {string} */ x) => x.toLowerCase() === feature)).slice(0, 3).map((/** @type {any} */ c) => c.id) }));
  const mid = quantile(prices, 0.5);
  const nearest = (/** @type {string} */ k, /** @type {number|null} */ v) => (v === null ? [] : input.comparables.filter((/** @type {any} */ c) => c[k] !== null)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => Math.abs(a[k] - v) - Math.abs(b[k] - v) || (a.id < b.id ? -1 : 1)).slice(0, 3).map((/** @type {any} */ c) => c.id));
  return {
    count: n, price: { n: prices.length, p25: quantile(prices, 0.25), median: mid, p75: quantile(prices, 0.75), nearestIds: nearest('price', mid) },
    minNights: { n: mins.length, median: quantile(mins, 0.5), nearestIds: nearest('minNights', quantile(mins, 0.5)) },
    photoCount: { n: photos.length, median: quantile(photos, 0.5), nearestIds: nearest('photoCount', quantile(photos, 0.5)) },
    responseHours: { n: resp.length, median: quantile(resp, 0.5), nearestIds: nearest('responseHours', quantile(resp, 0.5)) },
    commonFeaturesYouLack: common,
  };
}

/** @param {any} input */
export const basis = (input) => `Based on ${input.comparables.length} comparable ${input.comparables.length === 1 ? 'listing' : 'listings'} from ${input.source.label}.`;

/** @param {any} input */
export function buildPrompt(input) {
  const system = [RULES, '',
    'You give a host ranked advice by comparing their listing with comparable listings supplied in the request. You have no other data and you must not look anything up.',
    'Return {"advice": [...]} with up to 5 items, best first. Each item: {"topic": one of price, features, photos, min_stay, response_time,',
    '  "advice": 1 or 2 short sentences, at most 300 characters, "evidence": [ids of the comparable listings the advice rests on, at least 1]}.',
    'Every piece of advice must be tied to specific comparables by id. Use the worked-out numbers in "stats". Prices are USD per night.',
    'Talk about asking prices as a range, for example the middle half of comparables. Do not say what the host will earn.',
    'Say when there is too little data for a topic and skip it.',
  ].join('\n');
  return { system, user: `Advise this host.\n${dataBlock({ listing: input.listing, source: input.source, comparables: input.comparables, stats: stats(input) })}` };
}

/** @param {unknown} raw @param {any} input */
export function parseOutput(raw, input) {
  const j = parseJsonReply(raw);
  if (!j.ok) return { ok: false, errors: [j.error] };
  const st = stats(input);
  const c = checker(allowedNumbers({ input, st }, Array.from({ length: 11 }, (_, i) => i)));
  const ids = new Set(input.comparables.map((/** @type {any} */ x) => x.id));
  const items = c.list(get(j.value, 'advice'), 'advice', 5, 1).map((a, i) => {
    const topic = c.oneOf(get(a, 'topic'), `advice ${i + 1} topic`, TOPICS);
    const text = c.str(get(a, 'advice'), `advice ${i + 1} text`, 300);
    const evidence = c.list(get(a, 'evidence'), `advice ${i + 1} evidence`, 10, 1).filter((e) => typeof e === 'string');
    if (evidence.some((e) => !ids.has(e))) c.errors.push(`advice ${i + 1} cites a listing that is not in the request`);
    return { rank: i + 1, topic, advice: text, evidence };
  });
  if (c.errors.length) return { ok: false, errors: c.errors };
  return { ok: true, data: wrap(input, items) };
}

/** The basis line and the notes come from code, never from the model. @param {any} input @param {any[]} advice */
function wrap(input, advice) {
  return { basis: basis(input), sourceKind: input.source.kind, advice,
    notes: ['This compares asking prices and listing details. It is not a forecast of bookings or income.',
      'Everyspace does not read or copy any listing site. These listings came from the request.'] };
}

const money = (/** @type {number} */ n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
/** Deterministic advice from the supplied rows only. @param {any} input */
export function mock(input) {
  const st = stats(input), L = input.listing, out = [];
  if (L.price !== null && st.price.median !== null && st.price.p25 !== null && st.price.p75 !== null) {
    const where = L.price > st.price.p75 ? 'above' : L.price < st.price.p25 ? 'below' : 'inside';
    out.push({ topic: 'price', evidence: st.price.nearestIds, w: where === 'inside' ? 1 : 3,
      advice: `Demo data: your price of ${money(L.price)} is ${where} the middle half of these listings, ${money(st.price.p25)} to ${money(st.price.p75)} (middle ${money(st.price.median)}). ${where === 'above' ? 'Check that your photos and features back up the higher price.' : where === 'below' ? 'You may have room to test a higher price.' : 'There is no price gap to close.'}` });
  }
  if (st.commonFeaturesYouLack.length) {
    const f = st.commonFeaturesYouLack[0];
    out.push({ topic: 'features', evidence: f.ids, w: 2, advice: `Demo data: ${f.have} of ${f.of} comparable listings mention ${f.feature} and yours does not. If you have it, add it to the listing.` });
  }
  if (L.photoCount !== null && st.photoCount.median !== null)
    out.push({ topic: 'photos', evidence: st.photoCount.nearestIds, w: L.photoCount < st.photoCount.median ? 2.5 : 0.5,
      advice: `Demo data: you have ${L.photoCount} photos and the middle comparable listing has ${st.photoCount.median}. ${L.photoCount < st.photoCount.median ? 'Adding photos of the rooms guests ask about would close the gap.' : 'Your photo count is in line.'}` });
  if (L.minNights !== null && st.minNights.median !== null)
    out.push({ topic: 'min_stay', evidence: st.minNights.nearestIds, w: L.minNights > st.minNights.median ? 2 : 0.5,
      advice: `Demo data: your minimum stay is ${L.minNights} ${L.minNights === 1 ? 'night' : 'nights'} and the middle comparable listing asks ${st.minNights.median}. ${L.minNights > st.minNights.median ? 'A shorter minimum may suit more guests.' : 'Your minimum stay is in line.'}` });
  if (L.responseHours !== null && st.responseHours.median !== null)
    out.push({ topic: 'response_time', evidence: st.responseHours.nearestIds, w: L.responseHours > st.responseHours.median ? 2 : 0.5,
      advice: `Demo data: you answer in about ${L.responseHours} hours and the middle comparable host answers in about ${st.responseHours.median}. ${L.responseHours > st.responseHours.median ? 'Faster replies can help.' : 'Your reply time is in line.'}` });
  const ranked = out.sort((a, b) => b.w - a.w || TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic)).filter((a) => a.evidence.length).slice(0, 5)
    .map((a, i) => ({ rank: i + 1, topic: a.topic, advice: a.advice, evidence: a.evidence }));
  return wrap(input, ranked);
}
