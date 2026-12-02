import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCalendars } from '../calendar-merge.js';
import { findGaps, scoreGap, suggestForGap, gapReport, SCORE_WEIGHTS, SHORT_LENGTH_POINTS, SOON_HORIZON_DAYS, OFFERS } from '../gaps.js';
import { defaultPrice } from '../data/assumptions.js';
import { roundCents } from '../revenue.js';

const LA = 'America/Los_Angeles';
// 2026-06-01 is a Monday.
const TODAY = '2026-06-01';
const spaces = [
  { id: 'house', title: 'Main house', category: 'entire_home' },
  { id: 'pool', title: 'Pool', category: 'pool', parentId: 'house' },
  { id: 'yard', title: 'Backyard', category: 'backyard', parentId: 'house' },
  { id: 'drive', title: 'Driveway', category: 'parking_spot' },
  { id: 'garage', title: 'Garage', category: 'garage_storage' },
];
const stay = (id, spaceId, a, b, extra = {}) => ({ id, spaceId, channel: 'airbnb', startsAt: a, endsAt: b, status: 'confirmed', kind: 'booking', allDay: true, ...extra });
const cal = (reservations, over = {}) => mergeCalendars({ spaces, reservations, timeZone: LA, from: '2026-06-01', to: '2026-07-01', ...over });
const gapsOf = (reservations, opts = {}) => findGaps(cal(reservations), { today: TODAY, ...opts });
const BAN = /!|will earn|guarantee|worth \$|everyspace (will |can )?(post|publish)/i;

test('the test calendar starts on a Monday', () => {
  const c = cal([]);
  assert.equal(new Date('2026-06-01T00:00:00Z').getUTCDay(), 1);
  assert.equal(c.days.length, 30);
});

test('back-to-back bookings leave no gap', () => {
  const g = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-05'), stay('b', 'house', '2026-06-05', '2026-07-01', { channel: 'vrbo' })]);
  assert.deepEqual(g, []);
});

test('an orphan night: two free nights squeezed between two bookings', () => {
  const [g] = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-10', '2026-07-01')]);
  assert.deepEqual({ ...g }, { spaceId: 'house', start: '2026-06-08', end: '2026-06-10', nights: 2, weekdayNights: 2, weekendNights: 0,
    kind: 'orphan', daysUntilStart: 7, before: 'booked', after: 'booked', openEnded: false });
});

test('a midweek gap: three Monday to Wednesday nights between bookings', () => {
  const [g] = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-11', '2026-07-01')]);
  assert.equal(g.kind, 'midweek');
  assert.equal(g.nights, 3);
  assert.equal(g.weekdayNights, 3);
});

test('a weekend gap counts Friday and Saturday nights', () => {
  const [g] = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-12'), stay('b', 'house', '2026-06-15', '2026-07-01')]);
  assert.equal(g.kind, 'weekend');
  assert.deepEqual([g.start, g.end, g.nights, g.weekendNights, g.weekdayNights], ['2026-06-12', '2026-06-15', 3, 2, 1]);
});

test('a gap longer than maxNights is "long"', () => {
  const [g] = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-20', '2026-07-01')]);
  assert.equal(g.kind, 'long');
  assert.equal(g.nights, 12);
});

test('owner blocks are not gaps and do not make an orphan', () => {
  const g = gapsOf([stay('o', 'house', '2026-06-08', '2026-06-20', { kind: 'owner_block', channel: 'owner' }),
    stay('a', 'house', '2026-06-01', '2026-06-05'), stay('b', 'house', '2026-06-22', '2026-07-01')]);
  // free: Jun 5-8 (3 nights, blocked after), Jun 20-22 (2 nights, blocked before)
  assert.deepEqual(g.map((x) => [x.start, x.nights, x.before, x.after, x.kind]), [
    ['2026-06-05', 3, 'booked', 'blocked', 'weekend'], ['2026-06-20', 2, 'blocked', 'booked', 'weekend']]);
  assert.ok(g.every((x) => x.start >= '2026-06-08' ? x.start >= '2026-06-20' : x.end <= '2026-06-08'));
});

test('an open-ended gap runs to the range edge and is flagged', () => {
  const g = gapsOf([stay('a', 'house', '2026-06-01', '2026-06-27')]);
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].start, g[0].end, g[0].nights, g[0].after, g[0].openEnded, g[0].kind], ['2026-06-27', '2026-07-01', 4, 'edge', true, 'weekend']);
});

test('nights before today are not gaps, and a cut gap is not an orphan', () => {
  const c = cal([stay('a', 'house', '2026-06-01', '2026-06-03'), stay('b', 'house', '2026-06-05', '2026-07-01')]);
  const [g] = findGaps(c, { today: '2026-06-04' });
  assert.deepEqual([g.start, g.nights, g.before, g.kind, g.daysUntilStart], ['2026-06-04', 1, 'past', 'midweek', 0]);
});

test('minNights and maxNights are honoured', () => {
  const r = [stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-09', '2026-06-12'), stay('c', 'house', '2026-06-14', '2026-07-01')];
  assert.deepEqual(gapsOf(r).map((g) => g.nights), [1, 2]);
  assert.deepEqual(gapsOf(r, { minNights: 2 }).map((g) => g.nights), [2]);
  assert.throws(() => gapsOf(r, { minNights: 0 }), /minNights/);
  assert.throws(() => gapsOf(r, { minNights: 3, maxNights: 2 }), /maxNights/);
});

test('only stay spaces have gaps, a child room is checked through its parent', () => {
  const rooms = [{ id: 'h', category: 'entire_home' }, { id: 'r', category: 'private_room', parentId: 'h' }, { id: 'p', category: 'pool', parentId: 'h' }];
  const c = mergeCalendars({ spaces: rooms, timeZone: LA, from: '2026-06-01', to: '2026-06-10',
    reservations: [stay('a', 'h', '2026-06-01', '2026-06-04'), stay('b', 'r', '2026-06-06', '2026-06-08')] });
  const g = findGaps(c, { today: TODAY });
  assert.ok(g.every((x) => x.spaceId !== 'p'));
  assert.deepEqual(g.filter((x) => x.spaceId === 'r').map((x) => [x.start, x.end]), [[ '2026-06-04', '2026-06-06'], ['2026-06-08', '2026-06-10']]);
});

// ---------- score ----------

const base = { spaceId: 'house', nights: 2, weekdayNights: 2, weekendNights: 0, kind: 'midweek', before: 'booked', after: 'booked', openEnded: false, start: '2026-06-10', end: '2026-06-12' };

test('score is a whole number from 0 to 100 and comes with plain reasons', () => {
  const best = scoreGap({ ...base, nights: 1, weekdayNights: 1, daysUntilStart: 0 });
  assert.equal(best.score, SCORE_WEIGHTS.soon + SCORE_WEIGHTS.midweek + SHORT_LENGTH_POINTS[1] + SCORE_WEIGHTS.bounded);
  assert.equal(best.score, 100);
  const worst = scoreGap({ ...base, nights: 30, weekdayNights: 0, weekendNights: 30, daysUntilStart: 400, before: 'edge', after: 'edge' });
  assert.equal(worst.score, 0);
  for (const r of [...best.reasons, ...worst.reasons]) { assert.match(r, /^[A-Z].*\.$/); assert.doesNotMatch(r, BAN); }
});

test('sooner dates score higher', () => {
  assert.ok(scoreGap({ ...base, daysUntilStart: 3 }).score > scoreGap({ ...base, daysUntilStart: 40 }).score);
  assert.equal(scoreGap({ ...base, daysUntilStart: SOON_HORIZON_DAYS }).score, scoreGap({ ...base, daysUntilStart: 500 }).score);
});

test('midweek nights score higher than weekend nights', () => {
  assert.ok(scoreGap({ ...base, daysUntilStart: 10 }).score > scoreGap({ ...base, weekdayNights: 0, weekendNights: 2, daysUntilStart: 10 }).score);
});

test('shorter gaps score higher than longer gaps', () => {
  const s = (n) => scoreGap({ ...base, nights: n, weekdayNights: n, daysUntilStart: 10 }).score;
  assert.ok(s(1) >= s(2) && s(2) > s(3) && s(3) > s(5) && s(5) > s(9));
});

test('bounded on both sides beats one side beats none', () => {
  const s = (before, after) => scoreGap({ ...base, before, after, daysUntilStart: 10 }).score;
  assert.ok(s('booked', 'booked') > s('booked', 'edge'));
  assert.ok(s('booked', 'edge') > s('edge', 'edge'));
});

test('scoreGap with `today` recomputes the days until the start', () => {
  const g = { ...base, daysUntilStart: null };
  assert.equal(scoreGap(g, { today: '2026-06-10' }).score, scoreGap({ ...g, daysUntilStart: 0 }).score);
  assert.ok(scoreGap(g).reasons.every((r) => !/starts/.test(r)));
});

// ---------- suggestions ----------

const midweekGap = { spaceId: 'house', start: '2026-06-08', end: '2026-06-11', nights: 3, weekdayNights: 3, weekendNights: 0, kind: 'midweek',
  daysUntilStart: 7, before: 'booked', after: 'booked', openEnded: false };
const rulesOf = (reservations, extra = {}) => { const c = cal(reservations); return { reservations: c.reservations, timeZone: LA, ...extra }; };
const surrounding = [stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-11', '2026-07-01')];
const ask = (over = {}, reservations = surrounding) => suggestForGap(midweekGap, { spaces, rules: rulesOf(reservations), ...over });
const byCat = (list, c) => list.find((s) => s.category === c);

test('a free pool is suggested on Swimply with a planning default price and an estimate range', () => {
  const s = byCat(ask(), 'pool');
  assert.equal(s.site, 'swimply');
  assert.equal(s.unit, 'hour');
  assert.equal(s.price.tag, 'estimated');
  assert.equal(s.price.value, defaultPrice('pool', 'hour').valueCents);
  assert.equal(s.price.source, 'Everyspace planning default (uncited)');
  assert.equal(s.price.confidence, 0.2);
  assert.equal(s.confidenceLabel, 'low');
  assert.ok(s.estimate.lowCents < s.estimate.baseCents && s.estimate.baseCents < s.estimate.highCents);
  assert.equal(s.estimate.baseCents, roundCents(s.price.value * s.units.value));
  assert.equal(s.hoursPerDay.unit, 'hours per day');
  assert.ok(s.needs.length >= 2);
});

test('the driveway goes to SpotHero by the day, the backyard to Peerspace', () => {
  const l = ask();
  assert.deepEqual([byCat(l, 'parking_spot').site, byCat(l, 'parking_spot').unit], ['spothero', 'day']);
  assert.equal(byCat(l, 'backyard').site, 'peerspace');
});

test('the owner price beats the default and is tagged owner-confirmed', () => {
  const s = byCat(ask({ prices: { pool: 9000 } }), 'pool');
  assert.equal(s.price.value, 9000);
  assert.equal(s.price.tag, 'owner-confirmed');
  assert.equal(s.price.source, 'Owner');
  assert.match(s.explanation, /your price/);
  assert.doesNotMatch(s.explanation, /planning default/);
  assert.ok(s.estimate.baseCents > byCat(ask(), 'pool').estimate.baseCents);
  assert.equal(byCat(ask({ prices: { pool: { hour: 9000 } } }), 'pool').price.value, 9000);
});

test('a default price is explained as a planning default, not market data', () => {
  assert.match(byCat(ask(), 'pool').explanation, /an Everyspace planning default of \$40 per hour, not market data/);
});

test('an invalid owner price is rejected, zero is not treated as a price', () => {
  assert.throws(() => ask({ prices: { pool: 0 } }), /whole number of cents/);
  assert.throws(() => ask({ prices: { pool: 12.5 } }), /whole number of cents/);
});

test('a missing price is unavailable, with no estimate and no zero', () => {
  const s = ask().find((x) => x.spaceId === 'house');
  assert.equal(s.dayUseOfStaySpace, true);
  assert.equal(s.site, 'peerspace');
  assert.equal(s.price.tag, 'unavailable');
  assert.equal(s.price.value, null);
  assert.equal(s.estimate, null);
  assert.equal(s.confidence, 0);
  assert.doesNotMatch(s.explanation, /\$/);
  assert.match(s.needs.join(' '), /Enter your own price/);
  const priced = ask({ prices: { house: 15000 } }).find((x) => x.spaceId === 'house');
  assert.equal(priced.price.tag, 'owner-confirmed');
  assert.ok(priced.estimate.baseCents > 0);
});

test('suggestions without an estimate rank after those with one', () => {
  const l = ask();
  const firstNull = l.findIndex((s) => s.estimate === null);
  assert.ok(firstNull > 0 && l.slice(firstNull).every((s) => s.estimate === null));
  const withEst = l.filter((s) => s.estimate);
  assert.deepEqual(withEst.map((s) => s.estimate.baseCents), [...withEst.map((s) => s.estimate.baseCents)].sort((a, b) => b - a));
});

test('a space booked inside the gap is never suggested', () => {
  const l = ask({}, [...surrounding, stay('p', 'pool', '2026-06-09', '2026-06-10', { channel: 'swimply' })]);
  assert.equal(byCat(l, 'pool'), undefined);
  assert.ok(byCat(l, 'parking_spot'));
});

test('a booking outside the gap does not block a suggestion, even back-to-back', () => {
  const l = ask({}, [...surrounding, stay('p', 'pool', '2026-06-05', '2026-06-08', { channel: 'swimply' }), stay('q', 'pool', '2026-06-11', '2026-06-12', { channel: 'swimply' })]);
  assert.ok(byCat(l, 'pool'));
});

test('a related space booked inside the gap blocks the suggestion (relations)', () => {
  const rel = [{ spaceId: 'pool', blocksSpaceId: 'drive' }];
  const l = ask({ rules: rulesOf([...surrounding, stay('d', 'drive', '2026-06-09', '2026-06-10', { channel: 'spothero' })], { relations: rel }) });
  assert.equal(byCat(l, 'pool'), undefined);
  assert.equal(byCat(l, 'parking_spot'), undefined);
  assert.ok(byCat(l, 'backyard'));
});

test('a parent booked inside the gap blocks its children, but not other spaces', () => {
  const two = [...spaces, { id: 'adu', title: 'Cottage', category: 'adu' }];
  const gap = { ...midweekGap, spaceId: 'adu' };
  const c = mergeCalendars({ spaces: two, timeZone: LA, from: '2026-06-01', to: '2026-07-01', reservations: [stay('h', 'house', '2026-06-09', '2026-06-10')] });
  const l = suggestForGap(gap, { spaces: two, rules: { reservations: c.reservations, timeZone: LA } });
  assert.equal(byCat(l, 'pool'), undefined);
  assert.equal(byCat(l, 'backyard'), undefined);
  assert.ok(byCat(l, 'parking_spot'));
  assert.equal(l.find((s) => s.spaceId === 'house'), undefined); // another stay space is not offered here
});

test('a space already listed on that site is not suggested there again', () => {
  const l = ask({ already: { pool: ['swimply'], house: ['peerspace'], yard: ['peerspace'] } });
  assert.equal(byCat(l, 'pool'), undefined);
  assert.equal(byCat(l, 'backyard').site, 'sniffspot'); // next best site for a backyard
  assert.equal(l.find((s) => s.spaceId === 'house'), undefined);
});

test('storage (monthly) is only suggested for long gaps', () => {
  assert.equal(byCat(ask(), 'garage_storage'), undefined);
  const long = { ...midweekGap, end: '2026-06-28', nights: 20, weekdayNights: 14, weekendNights: 6, kind: 'long' };
  const l = suggestForGap(long, { spaces, rules: rulesOf([stay('a', 'house', '2026-06-01', '2026-06-08')]) });
  const s = byCat(l, 'garage_storage');
  assert.equal(s.site, 'neighbor');
  assert.equal(s.unit, 'month');
  assert.equal(s.price.value, defaultPrice('garage_storage', 'month').valueCents);
  assert.ok(s.estimate.baseCents > 0);
});

test('every price and volume comes from assumptions or the owner: unknown categories are skipped', () => {
  const odd = [{ id: 'house', category: 'entire_home' }, { id: 'x', category: 'something_new' }];
  const l = suggestForGap(midweekGap, { spaces: odd, rules: rulesOf([]) });
  assert.ok(l.every((s) => s.spaceId !== 'x'));
  for (const c of Object.keys(OFFERS)) assert.ok(typeof OFFERS[c].unit === 'string');
});

test('wording rules hold for every explanation, need and reason', () => {
  const all = ask({ prices: { pool: 5500, drive: 1800 } }).concat(ask());
  assert.ok(all.length >= 6);
  for (const s of all) {
    const text = [s.explanation, ...s.needs].join(' ');
    assert.doesNotMatch(text, BAN);
    assert.doesNotMatch(text, /\bposts?\b.*\bfor you\b|automatically/i);
    assert.match(s.explanation, /^[A-Z]/);
    assert.ok(s.explanation.split(/(?<=\.) /).length <= 3, 'a few plain sentences');
    if (s.estimate) {
      assert.match(s.explanation, /about \$[\d.]+ to \$[\d.]+/);
      assert.match(s.explanation, /your price|planning default of \$[\d.]+ per \w+, not market data/);
    }
  }
});

// ---------- report ----------

const reportInput = (reservations, extra = {}) => ({ calendar: cal(reservations), today: TODAY, ...extra });
const busy = [stay('a', 'house', '2026-06-01', '2026-06-08'), stay('b', 'house', '2026-06-10', '2026-06-18'), stay('c', 'house', '2026-06-21', '2026-06-29')];

test('the report lists gaps best score first, each with suggestions', () => {
  const r = gapReport(reportInput(busy));
  assert.deepEqual(r.gaps.map((g) => g.start), ['2026-06-08', '2026-06-18', '2026-06-29'].sort((a, b) => r.gaps.find((g) => g.start === b).score - r.gaps.find((g) => g.start === a).score || (a < b ? -1 : 1)));
  for (let i = 1; i < r.gaps.length; i++) assert.ok(r.gaps[i - 1].score >= r.gaps[i].score);
  assert.ok(r.gaps.every((g) => Array.isArray(g.suggestions) && g.reasons.length >= 3));
  assert.equal(r.gaps[0].start, '2026-06-08'); // soonest, midweek, orphan
});

test('the totals are a low to high range, never one number, and count nights', () => {
  const r = gapReport(reportInput(busy));
  assert.equal(r.totals.count, 3);
  assert.equal(r.totals.nights, r.gaps.reduce((n, g) => n + g.nights, 0));
  assert.ok(r.totals.lowCents > 0 && r.totals.lowCents < r.totals.highCents);
  assert.match(r.totals.note, /^About \$[\d.]+ to \$[\d.]+ across \d+ gaps?/);
  assert.doesNotMatch(r.totals.note, BAN);
});

test('totals count one suggestion per space-day only once', () => {
  const two = [...spaces, { id: 'adu', title: 'Cottage', category: 'adu' }];
  const c = mergeCalendars({ spaces: two, timeZone: LA, from: '2026-06-01', to: '2026-06-12',
    reservations: [stay('a', 'house', '2026-06-01', '2026-06-04'), stay('b', 'house', '2026-06-08', '2026-06-12'), stay('c', 'adu', '2026-06-01', '2026-06-04'), stay('d', 'adu', '2026-06-08', '2026-06-12')] });
  const r = gapReport({ calendar: c, today: TODAY });
  assert.equal(r.gaps.length, 2);
  const naive = r.gaps.reduce((n, g) => n + g.suggestions.find((s) => s.estimate).estimate.highCents, 0);
  assert.equal(r.totals.gapsWithEstimate, 2);
  // both gaps are the same dates; the pool, say, is counted once, so the second gap uses a different space
  assert.ok(r.totals.highCents < naive, `${r.totals.highCents} < ${naive}`);
});

test('with no price anywhere the totals say so instead of showing 0', () => {
  const only = [{ id: 'house', category: 'entire_home' }];
  const c = mergeCalendars({ spaces: only, timeZone: LA, from: '2026-06-01', to: '2026-06-12',
    reservations: [stay('a', 'house', '2026-06-01', '2026-06-04'), stay('b', 'house', '2026-06-08', '2026-06-12')] });
  const r = gapReport({ calendar: c, today: TODAY });
  assert.equal(r.totals.lowCents, null);
  assert.equal(r.totals.highCents, null);
  assert.equal(r.totals.gapsWithoutPrice, 1);
  assert.match(r.totals.note, /no estimate yet/);
});

test('same input gives deep-equal output', () => {
  const a = gapReport(reportInput(busy, { prices: { pool: 5000 } })), b = gapReport(reportInput(busy, { prices: { pool: 5000 } }));
  assert.deepEqual(a, b);
  assert.deepEqual(findGaps(cal(busy), { today: TODAY }), findGaps(cal([...busy].reverse()), { today: TODAY }));
});

test('inputs are not mutated', () => {
  const calendar = cal(busy);
  const copy = structuredClone(calendar);
  const prices = { pool: 5000 }, already = { pool: [] };
  gapReport({ calendar, today: TODAY, prices, already });
  assert.deepEqual(calendar, copy);
  assert.deepEqual(prices, { pool: 5000 });
  assert.deepEqual(already, { pool: [] });
});

test('no function reads the clock', () => {
  const RealDate = Date;
  class NoClock extends RealDate {
    constructor(...args) { if (!args.length) throw new Error('clock read'); super(...args); }
    static now() { throw new Error('clock read'); }
  }
  const input = reportInput(busy);
  globalThis.Date = NoClock;
  try {
    const r = gapReport(input);
    assert.ok(r.gaps.length === 3);
    scoreGap(r.gaps[0], { today: TODAY });
  } finally { globalThis.Date = RealDate; }
});
