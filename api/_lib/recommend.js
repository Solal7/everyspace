// Multi-step recommendation: what to rent out, when, at what price. Every price must trace to an input number (an owner price, a planning
// default or a provider value) and unknowns are listed, not filled in. Nothing is published or booked by Everyspace.
import { RULES, clean, allowedNumbers, checker, dataBlock, parseJsonReply, get } from './text.js';

export const BASES = Object.freeze(['owner', 'planning_default', 'provider_value']);
export const MAX_ITEMS = 8;
const int = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000_000 ? v : null);
const date = (/** @type {unknown} */ v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const UNITS = ['hour', 'day', 'night', 'week', 'month'];

/** @param {any} body */
export function normalize(body) {
  const errors = [];
  const spaces = (Array.isArray(body?.spaces) ? body.spaces : []).slice(0, 40).map((s) => ({
    id: clean(String(s?.id ?? '')).slice(0, 80), title: clean(s?.title).slice(0, 80), category: clean(s?.category).slice(0, 40),
    unit: UNITS.includes(s?.unit) ? s.unit : null, ownerPriceCents: int(s?.ownerPriceCents),
  }));
  if (!spaces.length || spaces.some((s) => !s.id || !s.category)) errors.push('spaces must be a list of 1 to 40 items, each with id and category');
  const gaps = (Array.isArray(body?.gaps) ? body.gaps : []).slice(0, 30).map((g) => ({ spaceId: clean(String(g?.spaceId ?? '')).slice(0, 80), start: date(g?.start), end: date(g?.end), nights: int(g?.nights), kind: clean(g?.kind).slice(0, 20), score: int(g?.score) }));
  if (gaps.some((g) => !g.spaceId || !g.start || !g.end || g.nights === null)) errors.push('each gap needs spaceId, start, end and nights');
  const planningDefaults = (Array.isArray(body?.planningDefaults) ? body.planningDefaults : []).slice(0, 60).map((d) => ({ category: clean(d?.category).slice(0, 40), unit: UNITS.includes(d?.unit) ? d.unit : null, priceCents: int(d?.priceCents) }))
    .filter((d) => d.category && d.unit && d.priceCents !== null);
  const featureValues = (Array.isArray(body?.featureValues) ? body.featureValues : []).slice(0, 40).map((f) => ({
    feature: clean(f?.feature).slice(0, 40), source: clean(f?.source).slice(0, 80), priceCents: int(f?.priceCents), lowPct: typeof f?.lowPct === 'number' && Number.isFinite(f.lowPct) ? f.lowPct : null,
    highPct: typeof f?.highPct === 'number' && Number.isFinite(f.highPct) ? f.highPct : null })).filter((f) => f.feature);
  const goals = { text: clean(body?.goals?.text).slice(0, 300), minPriceCents: int(body?.goals?.minPriceCents) };
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { spaces, gaps, planningDefaults, featureValues, goals } };
}

/** Every price the model may use, with where it came from. @param {any} input */
export function priceBook(input) {
  /** @type {Array<{cents: number, basis: string, ref: string}>} */ const book = [];
  for (const s of input.spaces) if (s.ownerPriceCents !== null) book.push({ cents: s.ownerPriceCents, basis: 'owner', ref: s.id });
  for (const d of input.planningDefaults) book.push({ cents: d.priceCents, basis: 'planning_default', ref: `${d.category}/${d.unit}` });
  for (const f of input.featureValues) if (f.priceCents !== null) book.push({ cents: f.priceCents, basis: 'provider_value', ref: f.feature });
  return book;
}

/** @param {any} input */
export function buildPrompt(input) {
  const system = [RULES, '',
    'You build a ranked plan for a host: what to rent out, when, and at what price. Use only the spaces, gaps, prices and values in the request.',
    'Return {"summary": "one or two sentences", "unknowns": [what is missing, short sentences], "plan": [up to 8 items, best first]}.',
    'Each plan item: {"spaceId": an id from spaces, "action": "what the host could offer, one sentence", "when": {"start": date, "end": date} inside one of the gaps, or null,',
    '  "unit": hour, day, night, week or month, "price": {"lowCents": number, "highCents": number, "basis": owner, planning_default or provider_value} or null, "why": one sentence, "unknowns": [short sentences]}.',
    'Every price must be a number from the request: an ownerPriceCents, a planningDefaults priceCents or a featureValues priceCents, and basis must say which. Never calculate a new price.',
    'If a space has no price in the request, set price to null and list it in unknowns. Planning defaults are not market data: say so when you use one.',
    'Do not say what the host will earn. Do not suggest anything that overlaps a booking: use only the gaps given.',
  ].join('\n');
  return { system, user: `Make the plan.\n${dataBlock(input)}` };
}

/** @param {unknown} raw @param {any} input */
export function parseOutput(raw, input) {
  const j = parseJsonReply(raw);
  if (!j.ok) return { ok: false, errors: [j.error] };
  const book = priceBook(input);
  const c = checker(allowedNumbers(input, Array.from({ length: 11 }, (_, i) => i)));
  const spaceIds = new Set(input.spaces.map((/** @type {any} */ s) => s.id));
  const summary = c.str(get(j.value, 'summary'), 'summary', 400);
  const unknowns = c.list(get(j.value, 'unknowns'), 'unknowns', 12).map((u, i) => c.str(u, `unknown ${i + 1}`, 200));
  const plan = c.list(get(j.value, 'plan'), 'plan', MAX_ITEMS).map((it, i) => {
    const w = `plan item ${i + 1}`;
    const spaceId = get(it, 'spaceId');
    if (typeof spaceId !== 'string' || !spaceIds.has(spaceId)) c.errors.push(`${w} names a space that is not in the request`);
    let when = null;
    const wh = get(it, 'when');
    if (wh !== null && wh !== undefined) {
      const s = get(wh, 'start'), e = get(wh, 'end');
      if (!date(s) || !date(e) || s >= e || !input.gaps.some((/** @type {any} */ g) => s >= g.start && e <= g.end)) c.errors.push(`${w} dates are not inside a gap in the request`);
      else when = { start: s, end: e };
    }
    let price = null;
    const p = get(it, 'price');
    if (p !== null && p !== undefined) {
      const lo = get(p, 'lowCents'), hi = get(p, 'highCents'), basis = c.oneOf(get(p, 'basis'), `${w} price basis`, BASES);
      if (int(lo) === null || int(hi) === null || /** @type {number} */ (lo) > /** @type {number} */ (hi)) c.errors.push(`${w} price needs lowCents and highCents, low not above high`);
      else if (![lo, hi].every((v) => book.some((b) => b.cents === v && b.basis === basis))) c.errors.push(`${w} price is not a ${basis} price from the request`);
      else price = { lowCents: lo, highCents: hi, basis };
    }
    return { rank: i + 1, spaceId, action: c.str(get(it, 'action'), `${w} action`, 240), when, unit: c.oneOf(get(it, 'unit'), `${w} unit`, UNITS), price,
      why: c.str(get(it, 'why'), `${w} why`, 300), unknowns: c.list(get(it, 'unknowns'), `${w} unknowns`, 5).map((u, n) => c.str(u, `${w} unknown ${n + 1}`, 200)) };
  });
  if (c.errors.length) return { ok: false, errors: c.errors };
  return { ok: true, data: wrap(summary, unknowns, plan) };
}

/** @param {string} summary @param {string[]} unknowns @param {any[]} plan */
const wrap = (summary, unknowns, plan) => ({ summary, unknowns, plan,
  notes: ['This is a plan to read, not an instruction. Everyspace does not post, publish or book anything. Prices come from your own numbers or planning defaults, and a range is not a promise.'] });

/** Deterministic: top gaps first, each matched to the spaces that have a price in the request. @param {any} input */
export function mock(input) {
  const unknowns = [];
  /** @type {any[]} */ const plan = [];
  const gaps = [...input.gaps].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  for (const g of gaps) {
    for (const s of input.spaces) {
      if (plan.length >= MAX_ITEMS) break;
      if (s.id === g.spaceId) continue; // never the space whose calendar the gap is on
      const unit = s.unit ?? input.planningDefaults.find((/** @type {any} */ d) => d.category === s.category)?.unit ?? null;
      if (!unit) { const m = `No unit (hour, day or month) is known for ${s.title || s.category}.`; if (!unknowns.includes(m)) unknowns.push(m); continue; }
      const dflt = input.planningDefaults.find((/** @type {any} */ d) => d.category === s.category && d.unit === unit);
      const prices = [];
      if (s.ownerPriceCents !== null) prices.push({ cents: s.ownerPriceCents, basis: 'owner' });
      if (dflt) prices.push({ cents: dflt.priceCents, basis: 'planning_default' });
      if (!prices.length) { const m = `No price is known for ${s.title || s.category}. Add your own price.`; if (!unknowns.includes(m)) unknowns.push(m); continue; }
      const sel = prices[0];
      plan.push({ rank: plan.length + 1, spaceId: s.id, unit,
        action: `Demo data: offer the ${s.title || s.category.replace(/_/g, ' ')} during this gap.`, when: { start: g.start, end: g.end },
        price: { lowCents: sel.cents, highCents: sel.cents, basis: sel.basis },
        why: `The gap is ${g.nights} ${g.nights === 1 ? 'night' : 'nights'} long and the space is not booked then. ${sel.basis === 'owner' ? 'The price is your own.' : 'The price is a planning default, not market data.'}`,
        unknowns: ['Only one price is known, so there is no range yet.'] });
    }
  }
  const summary = plan.length ? `Demo data: ${plan.length} ${plan.length === 1 ? 'idea' : 'ideas'} for your open dates, best first. Prices are your own or planning defaults.` : 'Demo data: no idea could be priced from what was sent. Add prices to see a plan.';
  return wrap(summary, unknowns, plan);
}
