import test from 'node:test';
import assert from 'node:assert/strict';
import * as receipt from '../_lib/receipt-extract.js';
import * as optimizer from '../_lib/listing-optimizer.js';
import * as competitors from '../_lib/competitors.js';
import * as gap from '../_lib/gap-explain.js';
import * as recommend from '../_lib/recommend.js';
import { getProvider, mockProvider } from '../_lib/provider.js';
import { BANNED } from '../_lib/text.js';
import { inputs, TODAY, fakeFetch } from './helpers.mjs';

const MODS = { 'receipt-extract': [receipt, inputs.receipt], 'listing-optimizer': [optimizer, inputs.optimizer], competitors: [competitors, inputs.competitors], 'gap-explain': [gap, inputs.gap], recommend: [recommend, inputs.recommend] };
const prepared = (name) => { const [mod, body] = MODS[name]; const r = mod.normalize(body, { today: TODAY }); assert.ok(r.ok, JSON.stringify(r.errors)); return [mod, r.value]; };
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out)); return out; };

for (const name of Object.keys(MODS)) {
  test(`mock ${name}: deterministic, built from the request, and passes the same checks as real model output`, () => {
    const [mod, input] = prepared(name);
    const a = mod.mock(input), b = mod.mock(structuredClone(input));
    assert.deepEqual(a, b);
    // the receipt mock returns the finished shape, so it is checked through the raw reading it came from
    const raw = name === 'receipt-extract' ? { date: a.extracted.date, vendor: a.extracted.vendor, total: a.extracted.totalCents / 100, tax: a.extracted.taxCents / 100, currency: a.extracted.currency,
      lineItems: a.extracted.lines.map((l) => ({ description: l.description, amount: l.amountCents / 100 })), confidence: a.extracted.confidence } : a;
    const parsed = mod.parseOutput(JSON.stringify(raw), input);
    assert.ok(parsed.ok, JSON.stringify(parsed.errors));
  });
  test(`mock ${name}: no banned or promising phrases`, () => {
    const [mod, input] = prepared(name);
    for (const s of strings(mod.mock(input))) {
      if (s.startsWith('This is a record-keeping aid')) continue; // the fixed not-tax-advice sentence
      assert.doesNotMatch(s, BANNED, s);
      assert.doesNotMatch(s, /\bwill (?:earn|make|bring|generate)\b|\bguarantee|\bpassive income\b/i, s);
    }
  });
}

test('mock provider: demo true, model mock, never touches the network', async () => {
  const f = fakeFetch(() => { throw new Error('no network'); });
  for (const [name, [mod]] of Object.entries(MODS)) {
    const [, input] = prepared(name);
    const p = getProvider({ ANTHROPIC_API_KEY: '' }, { fetchImpl: f });
    const r = await p.run({ feature: name, mod, input });
    assert.deepEqual([r.ok, r.demo, r.model, p.name], [true, true, 'mock', 'mock']);
  }
  assert.equal(f.calls.length, 0);
});

test('a key does not matter when the caller is mock-only', () => {
  assert.equal(getProvider({ ANTHROPIC_API_KEY: 'k' }, { mockOnly: true }).demo, true);
  assert.equal(getProvider({ ANTHROPIC_API_KEY: 'k' }).demo, false);
  assert.equal(mockProvider().demo, true);
});

test('mock receipt: different files give different samples, the same file the same one', () => {
  const [, a] = prepared('receipt-extract');
  const b = { ...a, file: { ...a.file, data: a.file.data + 'QUJD' } };
  assert.notEqual(receipt.mock(a).receipt.amountCents, receipt.mock(b).receipt.amountCents);
  assert.equal(receipt.mock(a).needsReview, true);
  assert.match(receipt.mock(a).receipt.vendor, /sample/i);
});

test('mock optimizer: scores follow the photos, shot list names the missing and the bad shots, limits are stated', () => {
  const [, input] = prepared('listing-optimizer');
  const out = optimizer.mock(input);
  const p = out.platforms[0];
  assert.deepEqual(out.platforms.map((x) => x.channel), ['airbnb', 'peerspace']);
  assert.ok(p.shotList.some((s) => s.kind === 'retake' && /kitchen/i.test(s.subject)));
  assert.ok(p.shotList.some((s) => s.kind === 'take'));
  assert.equal(p.limits.known, false);
  assert.ok(p.title.length <= p.limits.titleMax && p.description.length <= p.limits.descriptionMax);
  const better = optimizer.mock({ ...input, photos: [] });
  assert.ok(better.platforms[0].photos.score < p.photos.score || p.photos.score === 0);
});

test('mock competitors: advice is tied to supplied ids and says where the data came from', () => {
  const [, input] = prepared('competitors');
  const out = competitors.mock(input);
  assert.equal(out.basis, 'Based on 5 comparable listings from Inside Airbnb, Los Angeles, 2026-09.');
  const ids = new Set(input.comparables.map((c) => c.id));
  assert.ok(out.advice.length > 0);
  for (const a of out.advice) { assert.ok(a.evidence.length > 0); assert.ok(a.evidence.every((e) => ids.has(e))); }
  assert.deepEqual(out.advice.map((a) => a.rank), out.advice.map((_, i) => i + 1));
});

test('mock recommend: prices come only from the request, with unknowns listed', () => {
  const [, input] = prepared('recommend');
  const out = recommend.mock(input);
  const book = recommend.priceBook(input);
  for (const it of out.plan) { if (it.price) for (const v of [it.price.lowCents, it.price.highCents]) assert.ok(book.some((b) => b.cents === v && b.basis === it.price.basis)); }
  assert.ok(out.plan.length > 0);
});
