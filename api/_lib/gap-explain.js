// Plain explanation (two sentences) for each suggestion core/gaps.js made for one gap. The text may only restate numbers in the request.
import { RULES, clean, allowedNumbers, checker, dataBlock, parseJsonReply, get } from './text.js';

export const MAX_SUGGESTIONS = 8;
const money = (/** @type {number} */ cents) => { const d = cents / 100; return `$${Number.isInteger(d) ? d : d.toFixed(2)}`; };
const int = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const date = (/** @type {unknown} */ v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** @param {any} body */
export function normalize(body) {
  const errors = [];
  const g = body?.gap;
  const gap = { start: date(g?.start), end: date(g?.end), nights: int(g?.nights), kind: clean(g?.kind).slice(0, 20), spaceId: clean(String(g?.spaceId ?? '')).slice(0, 80) };
  if (!gap.start || !gap.end || gap.nights === null || !gap.kind) errors.push('gap needs start, end, nights and kind');
  const raw = Array.isArray(body?.suggestions) ? body.suggestions : [];
  if (!raw.length || raw.length > MAX_SUGGESTIONS) errors.push(`suggestions must have 1 to ${MAX_SUGGESTIONS} items`);
  const suggestions = raw.slice(0, MAX_SUGGESTIONS).map((s) => {
    const e = s?.estimate && typeof s.estimate === 'object' ? { lowCents: int(s.estimate.lowCents), baseCents: int(s.estimate.baseCents), highCents: int(s.estimate.highCents) } : null;
    return {
      site: clean(s?.site).slice(0, 40), category: clean(s?.category).slice(0, 40), unit: clean(s?.unit).slice(0, 10), dayUseOfStaySpace: s?.dayUseOfStaySpace === true,
      price: s?.price && typeof s.price === 'object' ? { cents: int(s.price.value), basis: clean(s.price.tag).slice(0, 30), source: clean(s.price.source).slice(0, 80) } : null,
      estimate: e && e.lowCents !== null && e.highCents !== null ? e : null,
    };
  });
  if (suggestions.some((s) => !s.site || !s.category)) errors.push('each suggestion needs site and category');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { gap, suggestions } };
}

/** @param {any} input */
export function buildPrompt(input) {
  const system = [RULES, '',
    'You explain, for a host, why each suggestion could suit a gap in their calendar. Return {"explanations": [{"index": 0, "text": "..."}]} with one entry per suggestion, in order.',
    'Each text is exactly two sentences, at most 400 characters in all.',
    'You may only repeat numbers that are in the request. Amounts ending in Cents are in cents: write them as dollars, for example 12500 cents is $125. Give a money range, low to high, never a single figure, when an estimate is given.',
    'If a suggestion has no estimate, say there is no price to base one on and the host can add their own. Say these are ideas, not promises.',
  ].join('\n');
  return { system, user: `Explain each suggestion.\n${dataBlock(input)}` };
}

/** @param {unknown} raw @param {any} input */
export function parseOutput(raw, input) {
  const j = parseJsonReply(raw);
  if (!j.ok) return { ok: false, errors: [j.error] };
  const c = checker(allowedNumbers(input, Array.from({ length: 11 }, (_, i) => i)));
  const list = c.list(get(j.value, 'explanations'), 'explanations', MAX_SUGGESTIONS, 1);
  if (list.length !== input.suggestions.length) c.errors.push('explanations must have one entry per suggestion');
  const explanations = list.map((e, i) => {
    if (get(e, 'index') !== i) c.errors.push(`explanation ${i + 1} has the wrong index`);
    const text = c.str(get(e, 'text'), `explanation ${i + 1}`, 400);
    if (text && text.split(/(?<=[.?])\s+/).length !== 2) c.errors.push(`explanation ${i + 1} must be two sentences`);
    return { index: i, text };
  });
  if (c.errors.length) return { ok: false, errors: c.errors };
  return { ok: true, data: wrap(explanations) };
}

/** @param {any[]} explanations */
const wrap = (explanations) => ({ explanations, notes: ['These are ideas from your own numbers and Everyspace planning defaults. They are not promises, and Everyspace does not list anything for you.'] });

/** @param {any} input */
export function mock(input) {
  const g = input.gap;
  return wrap(input.suggestions.map((/** @type {any} */ s, index) => {
    const span = `${g.nights} ${g.nights === 1 ? 'night' : 'nights'} from ${g.start}`;
    const first = s.estimate
      ? `Demo data: offering the ${s.category.replace(/_/g, ' ')} on ${s.site.replace(/_/g, ' ')} for these ${span} could bring in about ${money(s.estimate.lowCents)} to ${money(s.estimate.highCents)}.`
      : `Demo data: the ${s.category.replace(/_/g, ' ')} could be offered on ${s.site.replace(/_/g, ' ')} for these ${span}.`;
    const second = s.estimate
      ? `That range uses ${s.price?.basis === 'owner-confirmed' ? 'your own price' : 'a planning default'}, so it is an idea and not a promise.`
      : 'There is no price to base an estimate on yet, so add your own price to see a range.';
    return { index, text: `${first} ${second}` };
  }));
}
