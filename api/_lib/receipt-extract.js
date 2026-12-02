// Receipt image or PDF -> a normalised receipt with category tags. The model only reads the receipt; core/receipts.js decides
// what is acceptable (parseExtraction) and how it is categorised (categorize). Not tax advice.
import { extractionPrompt, parseExtraction, categorize, NOT_TAX_ADVICE } from '../../core/receipts.js';
import { fileError } from './guard.js';
import { RULES } from './text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {any} body @param {{today: string}} ctx */
export function normalize(body, { today }) {
  const errors = [];
  const fe = fileError(body?.file, { pdf: true });
  if (fe) errors.push(fe);
  const propertyId = typeof body?.propertyId === 'string' && body.propertyId.trim() ? body.propertyId.trim().slice(0, 100) : null;
  let day = today;
  if (body?.today !== undefined) { if (typeof body.today === 'string' && DATE.test(body.today)) day = body.today; else errors.push('today must be a date like 2026-06-01'); }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { file: { mediaType: body.file.mediaType, data: body.file.data }, propertyId, today: day } };
}

/** @param {{file: {mediaType: string, data: string}}} input */
export function buildPrompt(input) {
  const isPdf = input.file.mediaType === 'application/pdf';
  return {
    system: `${RULES}\n\n${extractionPrompt()}`,
    user: 'Read the attached receipt and return the JSON object described in the instructions.',
    attachments: [{ type: isPdf ? 'document' : 'image', mediaType: input.file.mediaType, data: input.file.data }],
  };
}

/** @param {unknown} raw @param {{today: string, propertyId?: string|null}} input */
export function parseOutput(raw, input) {
  const r = parseExtraction(raw, { today: input.today, propertyId: input.propertyId ?? null });
  if (!r.ok) return { ok: false, errors: r.errors };
  const guess = categorize({ vendor: r.extracted.vendor, lines: r.extracted.lines });
  return { ok: true, data: shape(r, guess) };
}

/** @param {any} r @param {ReturnType<typeof categorize>} guess */
function shape(r, guess) {
  return {
    receipt: r.receipt,
    extracted: r.extracted,
    category: { key: guess.category, label: guess.label, tags: guess.tags, matched: guess.matched },
    needsReview: r.receipt.needsReview,
    reasons: r.receipt.reasons,
    notTaxAdvice: NOT_TAX_ADVICE,
  };
}

/** FNV-1a of the file data: the same file always gives the same sample. @param {string} s */
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i += 7) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }

/** Sample receipt: it does not read the file. Low confidence, so it always asks for review. @param {{file: {data: string}, today: string, propertyId?: string|null}} input */
export function mock(input) {
  const h = fnv(input.file.data) + input.file.data.length;
  const totalCents = 1500 + (h % 8500);
  const taxCents = Math.round(totalCents * 0.08);
  const raw = {
    date: input.today, vendor: 'Demo Hardware Store (sample)', total: totalCents / 100, tax: taxCents / 100, currency: 'USD',
    lineItems: [{ description: 'cleaning supplies', amount: Math.round(totalCents * 0.4) / 100 }, { description: 'light bulbs', amount: Math.round(totalCents * 0.5) / 100 }],
    confidence: 0.3,
  };
  const r = parseExtraction(raw, { today: input.today, propertyId: input.propertyId ?? null });
  if (!r.ok) throw new Error('mock receipt invalid');
  return shape(r, categorize({ vendor: r.extracted.vendor, lines: r.extracted.lines }));
}
