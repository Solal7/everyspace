import test from 'node:test';
import assert from 'node:assert/strict';
import * as receipt from '../_lib/receipt-extract.js';
import * as optimizer from '../_lib/listing-optimizer.js';
import * as competitors from '../_lib/competitors.js';
import * as gap from '../_lib/gap-explain.js';
import * as recommend from '../_lib/recommend.js';
import { clean, foreignNumbers, allowedNumbers, BANNED } from '../_lib/text.js';
import { inputs, TODAY } from './helpers.mjs';

const norm = (mod, body) => { const r = mod.normalize(body, { today: TODAY }); assert.ok(r.ok, JSON.stringify(r.errors)); return r.value; };
const json = (o) => JSON.stringify(o);
const bad = (mod, raw, input, re) => { const r = mod.parseOutput(typeof raw === 'string' ? raw : json(raw), input); assert.equal(r.ok, false, 'should be rejected'); if (re) assert.match(r.errors.join(' | '), re); };

test('text: markup, links and exclamation marks are removed', () => {
  assert.equal(clean('<b>Hi</b> <script>x()</script> there!'), 'Hi x() there.');
  assert.equal(clean('See [this](https://evil.example) and https://x.example/y now'), 'See this and now');
  assert.equal(clean('**bold** `code`'), 'bold code');
  assert.equal(clean('a\u0000b‮c'), 'a b c');
});

test('text: numbers not in the request are found', () => {
  const allowed = allowedNumbers({ priceCents: 12500, nights: 3, when: '2026-12-05' });
  assert.deepEqual(foreignNumbers('$125 for 3 nights from 2026-12-05', allowed), []);
  assert.deepEqual(foreignNumbers('$130 a night', allowed), [130]);
  assert.deepEqual(foreignNumbers('about 40% more', allowed), [40]);
  assert.deepEqual(foreignNumbers('up to 5000 guests', allowed), [5000]);
  assert.deepEqual(foreignNumbers('2 photos', allowed), []);
});

// ---------------------------------------------------------------- receipt
test('receipt: good answer, then hostile ones', () => {
  const input = norm(receipt, inputs.receipt);
  const good = { date: '2026-11-20', vendor: 'Acme Plumbing', total: 120.5, tax: 9.5, currency: 'usd', lineItems: [{ description: 'pipe', amount: 100 }], confidence: 0.9 };
  const r = receipt.parseOutput(json(good), input);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(r.data.receipt.amountCents, 12050);
  assert.equal(r.data.receipt.source, 'extracted');
  assert.equal(typeof r.data.category.key, 'string');
  assert.equal(receipt.parseOutput(json({ ...good, confidence: 0.2 }), input).data.needsReview, true);
  bad(receipt, { ...good, date: '2027-01-01' }, input, /future/);
  bad(receipt, { ...good, total: -5 }, input);
  bad(receipt, { ...good, total: 1e12 }, input);
  bad(receipt, { ...good, currency: 'dollars' }, input);
  bad(receipt, { ...good, vendor: '' }, input);
  bad(receipt, 'not json', input);
  bad(receipt, '[1,2]', input);
  const ext = receipt.parseOutput(json({ ...good, vendor: '<img src=x onerror=1>Shop', admin: true }), input);
  assert.ok(ext.ok);
  assert.equal('admin' in ext.data.receipt, false);
});

test('receipt: input needs an allowed file type', () => {
  assert.equal(receipt.normalize({ file: { mediaType: 'text/html', data: inputs.receipt.file.data } }, { today: TODAY }).ok, false);
  assert.equal(receipt.normalize({}, { today: TODAY }).ok, false);
  assert.equal(receipt.normalize({ ...inputs.receipt, today: 'tomorrow' }, { today: TODAY }).ok, false);
});

// ---------------------------------------------------------------- optimizer
const goodPlatform = (channel) => ({ channel, photos: { score: 60, reasons: ['Two photos are dark.'] }, text: { score: 55, reasons: ['The description is short.'] },
  shotList: [{ kind: 'retake', subject: 'Kitchen', framing: 'From the doorway', light: 'Daylight', timeOfDay: 'Late morning', why: 'It looks dark now.' }],
  title: 'Sunny guest house with hot tub', description: 'A quiet guest house with a garden and a hot tub.' });
test('optimizer: accepts a good answer and cuts text to the limit', () => {
  const input = norm(optimizer, inputs.optimizer);
  const r = optimizer.parseOutput(json({ platforms: input.channels.map(goodPlatform) }), input);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(r.data.platforms[0].limits.known, false); // no confirmed limit in channel data: conservative cap, and it says so
  const long = { ...goodPlatform('airbnb'), title: 'word '.repeat(40).trim(), description: 'sentence here. '.repeat(80).trim() };
  const c = optimizer.parseOutput(json({ platforms: [long, goodPlatform('peerspace')] }), input);
  assert.ok(c.ok, JSON.stringify(c.errors));
  assert.ok(c.data.platforms[0].title.length <= 50);
  assert.ok(c.data.platforms[0].description.length <= 500);
  assert.equal(c.data.platforms[0].cut, true);
});
test('optimizer: rejects hostile or malformed answers', () => {
  const input = norm(optimizer, inputs.optimizer);
  const all = (f) => ({ platforms: input.channels.map((c) => f(goodPlatform(c), c)) });
  bad(optimizer, all((p) => ({ ...p, photos: { ...p.photos, score: 101 } })), input, /score/);
  bad(optimizer, all((p) => ({ ...p, text: { ...p.text, score: 55.5 } })), input, /score/);
  bad(optimizer, all((p) => ({ ...p, shotList: [{ ...p.shotList[0], kind: 'delete' }] })), input, /allowed values/);
  bad(optimizer, all((p) => ({ ...p, title: 'Book now for $350 a night' })), input, /number that is not in the request/);
  bad(optimizer, all((p) => ({ ...p, description: 'You will earn a fortune. Guaranteed.' })), input, /not allowed/);
  const bang = optimizer.parseOutput(json(all((p) => ({ ...p, description: 'Great place!' }))), input); // an exclamation mark is cleaned to a full stop
  assert.ok(bang.ok); assert.doesNotMatch(JSON.stringify(bang.data), /!/);
  bad(optimizer, all((p) => ({ ...p, photos: { score: 50, reasons: ['x'.repeat(201)] } })), input, /longer than/);
  bad(optimizer, all((p) => ({ ...p, shotList: Array(9).fill(p.shotList[0]) })), input, /list of/);
  bad(optimizer, { platforms: [goodPlatform('vrbo'), goodPlatform('peerspace')] }, input, /must be airbnb/);
  bad(optimizer, { platforms: [goodPlatform('airbnb')] }, input, /one entry per/);
  bad(optimizer, all((p) => ({ ...p, title: 'We will post this on Airbnb for you' })), input, /not allowed/);
  const markup = optimizer.parseOutput(json(all((p) => ({ ...p, title: '<script>alert(1)</script>Nice home' }))), input);
  assert.ok(markup.ok); assert.doesNotMatch(markup.data.platforms[0].title, /[<>]/);
});
test('optimizer: input checks', () => {
  assert.equal(optimizer.normalize({ ...inputs.optimizer, channels: ['airbnb', 'myspace'] }).ok, false);
  assert.equal(optimizer.normalize({ ...inputs.optimizer, category: 'castle' }).ok, false);
  assert.equal(optimizer.normalize({ ...inputs.optimizer, photos: [{ label: 'moon' }] }).ok, false);
  assert.equal(optimizer.normalize({ ...inputs.optimizer, images: Array(7).fill({ mediaType: 'image/png', data: 'A'.repeat(40) }) }).ok, false);
  assert.equal(optimizer.normalize({ ...inputs.optimizer, images: [{ mediaType: 'application/pdf', data: 'A'.repeat(40) }] }).ok, false);
});

// ---------------------------------------------------------------- competitors
test('competitors: evidence must be supplied comparables; basis line comes from code', () => {
  const input = norm(competitors, inputs.competitors);
  const good = { advice: [{ topic: 'photos', advice: 'You have 8 photos and nearby listings have more.', evidence: ['r1', 'r2'] }] };
  const r = competitors.parseOutput(json(good), input);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(r.data.basis, 'Based on 5 comparable listings from Inside Airbnb, Los Angeles, 2026-09.');
  assert.equal(competitors.parseOutput(json({ ...good, basis: 'Based on 900 listings' }), input).data.basis.includes('900'), false);
  bad(competitors, { advice: [{ ...good.advice[0], evidence: ['zzz'] }] }, input, /not in the request/);
  bad(competitors, { advice: [{ ...good.advice[0], evidence: [] }] }, input);
  bad(competitors, { advice: [{ ...good.advice[0], topic: 'revenue' }] }, input, /allowed values/);
  bad(competitors, { advice: [{ ...good.advice[0], advice: 'Raise your price to $400 and you will earn more.' }] }, input);
  bad(competitors, { advice: [{ ...good.advice[0], advice: 'Charge $410 a night.' }] }, input, /number that is not/);
  bad(competitors, { advice: [] }, input);
  bad(competitors, { advice: Array(6).fill(good.advice[0]) }, input);
});
test('competitors: input needs a source, 3 to 60 comparables and no repeated ids', () => {
  const b = inputs.competitors;
  assert.equal(competitors.normalize({ ...b, source: undefined }).ok, false);
  assert.equal(competitors.normalize({ ...b, source: { label: 'x', kind: 'scraped' } }).ok, false);
  assert.equal(competitors.normalize({ ...b, comparables: b.comparables.slice(0, 2) }).ok, false);
  assert.equal(competitors.normalize({ ...b, comparables: b.comparables.map((c) => ({ ...c, id: 'same' })) }).ok, false);
  assert.equal(competitors.normalize({ ...b, comparables: Array(61).fill(b.comparables[0]).map((c, i) => ({ ...c, id: `i${i}` })) }).ok, false);
});
test('competitors: stats are computed in code', () => {
  const st = competitors.stats(norm(competitors, inputs.competitors));
  assert.equal(st.price.median, 150);
  assert.equal(st.price.p25, 135);
  assert.equal(st.price.p75, 165);
  assert.equal(st.commonFeaturesYouLack[0].feature, 'hot tub');
});

// ---------------------------------------------------------------- gap-explain
test('gap-explain: two sentences, only numbers from the input', () => {
  const input = norm(gap, inputs.gap);
  const text = 'This gap is 3 nights and the pool could be offered. It could bring in about $120 to $310.50, which is an idea and not a promise.';
  const good = (t) => ({ explanations: [{ index: 0, text: t }, { index: 1, text: 'There is no price yet. Add your own price to see a range.' }] });
  assert.ok(gap.parseOutput(json(good(text)), input).ok);
  bad(gap, good('One sentence only.'), input, /two sentences/);
  bad(gap, good('First. Second. Third.'), input, /two sentences/);
  bad(gap, good('It could bring in $500. That is a lot.'), input, /number that is not/);
  bad(gap, good('It will earn $120. Guaranteed.'), input);
  assert.doesNotMatch(JSON.stringify(gap.parseOutput(json(good('Great gap! Fill it now.')), input).data), /!/);
  bad(gap, { explanations: [{ index: 0, text: text }] }, input, /one entry per/);
  bad(gap, { explanations: [{ index: 1, text: text }, { index: 0, text: text }] }, input, /wrong index/);
  bad(gap, good('a. ' + 'b'.repeat(420)), input, /longer than/);
});

// ---------------------------------------------------------------- recommend
const item = (o = {}) => ({ spaceId: 's2', action: 'Offer the pool by the hour.', when: { start: '2026-12-05', end: '2026-12-07' }, unit: 'hour', price: { lowCents: 4000, highCents: 6000, basis: 'owner' },
  why: 'The gap is 3 nights long.', unknowns: [], ...o });
test('recommend: every price must trace to an input number', () => {
  const input = norm(recommend, inputs.recommend);
  const wrap = (i) => ({ summary: 'One idea for the open dates.', unknowns: ['No price for the studio.'], plan: [i] });
  // 4000 is a planning default (pool/hour), 6000 is an owner price: not both "owner"
  bad(recommend, wrap(item()), input, /owner price/);
  assert.ok(recommend.parseOutput(json(wrap(item({ price: { lowCents: 4000, highCents: 4000, basis: 'planning_default' } }))), input).ok);
  assert.ok(recommend.parseOutput(json(wrap(item({ price: { lowCents: 6000, highCents: 6000, basis: 'owner' } }))), input).ok);
  assert.ok(recommend.parseOutput(json(wrap(item({ price: null, unknowns: ['No price.'] }))), input).ok);
  bad(recommend, wrap(item({ price: { lowCents: 5000, highCents: 5000, basis: 'owner' } })), input, /owner price/);
  bad(recommend, wrap(item({ price: { lowCents: 6000, highCents: 4000, basis: 'owner' } })), input, /low not above high/);
  bad(recommend, wrap(item({ price: { lowCents: 6000, highCents: 6000, basis: 'magic' } })), input, /allowed values/);
  bad(recommend, wrap(item({ spaceId: 'sX' })), input, /not in the request/);
  bad(recommend, wrap(item({ when: { start: '2026-12-04', end: '2026-12-07' } })), input, /inside a gap/);
  bad(recommend, wrap(item({ when: { start: '2026-12-07', end: '2026-12-05' } })), input, /inside a gap/);
  bad(recommend, wrap(item({ why: 'You will earn $9000 a month.' })), input);
  bad(recommend, wrap(item({ unit: 'fortnight' })), input, /allowed values/);
  bad(recommend, { summary: 'x', unknowns: [], plan: Array(9).fill(item()) }, input, /list of/);
});
test('recommend: input checks', () => {
  assert.equal(recommend.normalize({ ...inputs.recommend, spaces: [] }).ok, false);
  assert.equal(recommend.normalize({ ...inputs.recommend, gaps: [{ spaceId: 's1' }] }).ok, false);
});

test('banned pattern catches the phrases it should', () => {
  for (const s of ['You will earn', 'we guarantee it', 'guaranteed', 'passive income', 'risk-free', 'Great!', "we'll post it", 'We will publish it']) assert.match(s, BANNED);
  for (const s of ['could bring in about $50 to $90', 'Everyspace does not post anything']) assert.doesNotMatch(s, BANNED);
});
