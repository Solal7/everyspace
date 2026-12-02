import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCalendars, startOfLocalDay, localDate, addDays, daysBetween, weekdayOf, MAX_RANGE_DAYS } from '../calendar-merge.js';

const LA = 'America/Los_Angeles';
const spaces = [
  { id: 'house', title: 'House', category: 'entire_home' },
  { id: 'room', title: 'Guest room', category: 'private_room', parentId: 'house' },
  { id: 'room2', title: 'Second room', category: 'private_room', parentId: 'house' },
  { id: 'pool', title: 'Pool', category: 'pool', parentId: 'house' },
  { id: 'drive', title: 'Driveway', category: 'parking_spot' },
];
const stay = (id, spaceId, a, b, extra = {}) => ({ id, spaceId, channel: 'airbnb', startsAt: a, endsAt: b, status: 'confirmed', kind: 'booking', allDay: true, ...extra });
const merge = (reservations, over = {}) => mergeCalendars({ spaces, reservations, timeZone: LA, from: '2026-06-01', to: '2026-06-15', ...over });
const day = (cal, date) => cal.days.find((d) => d.date === date);
const state = (cal, date, id) => day(cal, date).spaces[id].state;

test('an all-day stay occupies the nights from start to end minus one', () => {
  const cal = merge([stay('r1', 'house', '2026-06-02', '2026-06-05')]);
  assert.deepEqual(['06-01', '06-02', '06-03', '06-04', '06-05'].map((d) => state(cal, `2026-${d}`, 'house')), ['free', 'booked', 'booked', 'booked', 'free']);
});

test('back-to-back stays leave no free night between them', () => {
  const cal = merge([stay('r1', 'house', '2026-06-02', '2026-06-05'), stay('r2', 'house', '2026-06-05', '2026-06-07', { channel: 'vrbo' })]);
  for (const d of ['02', '03', '04', '05', '06']) assert.equal(state(cal, `2026-06-${d}`, 'house'), 'booked');
  assert.deepEqual(day(cal, '2026-06-05').spaces.house.channels, ['vrbo']);
});

test('the range is from-inclusive and to-exclusive, one day entry per date', () => {
  const cal = merge([]);
  assert.equal(cal.days.length, 14);
  assert.equal(cal.days[0].date, '2026-06-01');
  assert.equal(cal.days.at(-1).date, '2026-06-14');
});

test('cancelled reservations never count', () => {
  const cal = merge([stay('r1', 'house', '2026-06-02', '2026-06-05', { status: 'cancelled' })]);
  assert.ok(cal.days.every((d) => d.spaces.house.state === 'free'));
  assert.equal(cal.reservations.length, 0);
});

test('a booking on the parent occupies its children, and the reverse', () => {
  const a = merge([stay('r1', 'house', '2026-06-02', '2026-06-04')]);
  for (const id of ['room', 'room2', 'pool']) assert.equal(state(a, '2026-06-02', id), 'booked');
  assert.equal(state(a, '2026-06-02', 'drive'), 'free');
  const b = merge([stay('r2', 'room', '2026-06-02', '2026-06-04')]);
  assert.equal(state(b, '2026-06-03', 'house'), 'booked');
});

test('siblings with no relation are independent, a relation blocks both ways', () => {
  const a = merge([stay('r1', 'room', '2026-06-02', '2026-06-04')]);
  assert.equal(state(a, '2026-06-02', 'room2'), 'free');
  const b = merge([stay('r1', 'pool', '2026-06-02', '2026-06-04')], { relations: [{ spaceId: 'pool', blocksSpaceId: 'drive' }] });
  assert.equal(state(b, '2026-06-02', 'drive'), 'booked');
  const c = merge([stay('r1', 'drive', '2026-06-02', '2026-06-04')], { relations: [{ spaceId: 'pool', blocksSpaceId: 'drive' }] });
  assert.equal(state(c, '2026-06-02', 'pool'), 'booked');
});

test('owner blocks and channel blocks are "blocked", and a booking wins over a block', () => {
  const cal = merge([stay('b1', 'house', '2026-06-02', '2026-06-04', { kind: 'owner_block', channel: 'owner' }),
    stay('b2', 'house', '2026-06-03', '2026-06-06', { kind: 'block' }), stay('r1', 'house', '2026-06-05', '2026-06-06')]);
  assert.equal(state(cal, '2026-06-02', 'house'), 'blocked');
  assert.deepEqual(day(cal, '2026-06-02').spaces.house.kinds, ['owner_block']);
  assert.equal(state(cal, '2026-06-05', 'house'), 'booked');
  assert.deepEqual(day(cal, '2026-06-05').spaces.house.kinds, ['block', 'booking']);
});

test('an hourly booking keeps the day free and lists its hours', () => {
  const cal = merge([{ id: 'h1', spaceId: 'pool', channel: 'swimply', startsAt: '2026-06-03T10:00:00-07:00', endsAt: '2026-06-03T13:30:00-07:00', kind: 'booking' }]);
  const d = day(cal, '2026-06-03').spaces.pool;
  assert.equal(d.state, 'free');
  assert.deepEqual(d.busyHours.map((h) => [h.start, h.end, h.channel]), [['10:00', '13:30', 'swimply']]);
  assert.deepEqual(d.channels, ['swimply']);
  assert.deepEqual(day(cal, '2026-06-03').spaces.house.busyHours.map((h) => h.spaceId), ['pool']); // parent sees the busy hours
  assert.equal(day(cal, '2026-06-03').spaces.drive.busyHours.length, 0);
});

test('an hourly booking that ends at local midnight stays on its own day', () => {
  const cal = merge([{ id: 'h1', spaceId: 'pool', channel: 'swimply', startsAt: '2026-06-03T20:00:00-07:00', endsAt: '2026-06-04T00:00:00-07:00' }]);
  assert.equal(day(cal, '2026-06-03').spaces.pool.busyHours[0].end, '24:00');
  assert.equal(day(cal, '2026-06-04').spaces.pool.busyHours.length, 0);
});

test('time zone: a late evening Pacific booking lands on the Pacific day, not the UTC day', () => {
  // 2026-06-04T03:00Z is 8 pm on June 3 in Los Angeles
  const cal = merge([{ id: 'h1', spaceId: 'pool', channel: 'swimply', startsAt: '2026-06-04T03:00:00Z', endsAt: '2026-06-04T05:00:00Z' }]);
  assert.equal(day(cal, '2026-06-03').spaces.pool.busyHours[0].start, '20:00');
  assert.equal(day(cal, '2026-06-04').spaces.pool.busyHours.length, 0);
});

test('time zone across the March 2026 DST change: a stay in instants maps to local nights', () => {
  // 12:00 PST on Mar 7 to 12:00 PDT on Mar 9: nights of Mar 7 and Mar 8
  const cal = mergeCalendars({ spaces, timeZone: LA, from: '2026-03-05', to: '2026-03-12',
    reservations: [{ id: 'r1', spaceId: 'house', channel: 'airbnb', startsAt: '2026-03-07T20:00:00Z', endsAt: '2026-03-09T19:00:00Z', kind: 'booking' }] });
  assert.deepEqual(cal.days.map((d) => d.spaces.house.state === 'booked' ? d.date : null).filter(Boolean), ['2026-03-07', '2026-03-08']);
});

test('time zone: an all-day instant is the property\'s local midnight; a plain date stays as it is', () => {
  // LA, PDT from Mar 8: Mar 9 starts at 07:00Z, Mar 11 at 07:00Z. Unchanged by the fix (west of UTC).
  const cal = mergeCalendars({ spaces, timeZone: LA, from: '2026-03-05', to: '2026-03-12',
    reservations: [stay('r1', 'house', '2026-03-09T07:00:00Z', '2026-03-11T07:00:00Z'), stay('r2', 'room2', '2026-03-06', '2026-03-07')] });
  assert.deepEqual(cal.days.filter((d) => d.spaces.house.state === 'booked').map((d) => d.date), ['2026-03-06', '2026-03-09', '2026-03-10']);
});

const booked = (cal, id = 'house') => cal.days.filter((d) => d.spaces[id].state === 'booked').map((d) => d.date);
for (const [tz, from, to, a, b, nights] of [
  ['Europe/Paris', '2026-12-01', '2026-12-15', '2026-12-06T23:00:00Z', '2026-12-08T23:00:00Z', ['2026-12-07', '2026-12-08']], // Dec 7 to Dec 9, stored as the day before at 23:00Z
  ['Asia/Tokyo', '2026-12-01', '2026-12-15', '2026-12-06T15:00:00Z', '2026-12-08T15:00:00Z', ['2026-12-07', '2026-12-08']],
  ['Pacific/Auckland', '2026-09-20', '2026-10-05', '2026-09-24T12:00:00Z', '2026-09-28T11:00:00Z', ['2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']], // NZ DST starts Sep 27: +12 then +13
  ['America/Los_Angeles', '2026-12-01', '2026-12-15', '2026-12-07T08:00:00Z', '2026-12-09T08:00:00Z', ['2026-12-07', '2026-12-08']],
]) {
  test(`time zone: an all-day stay keeps its local dates in ${tz}`, () => {
    const cal = mergeCalendars({ spaces, timeZone: tz, from, to, reservations: [stay('r1', 'house', a, b)] });
    assert.deepEqual(booked(cal), nights);
    assert.equal(cal.reservations[0].startsAt, startOfLocalDay(nights[0], tz)); // the stored instant is that zone's local midnight
    assert.equal(cal.days.find((d) => d.date === addDays(nights.at(-1), 1)).spaces.house.state, 'free', 'the end day is free');
    // the same dates as plain strings give the same result
    assert.deepEqual(booked(mergeCalendars({ spaces, timeZone: tz, from, to, reservations: [stay('r1', 'house', nights[0], addDays(nights.at(-1), 1))] })), nights);
  });
}

test('startOfLocalDay handles the DST change: the day of March 8 is 23 hours long', () => {
  const a = startOfLocalDay('2026-03-08', LA), b = startOfLocalDay('2026-03-09', LA);
  assert.equal(new Date(a).toISOString(), '2026-03-08T08:00:00.000Z');
  assert.equal(new Date(b).toISOString(), '2026-03-09T07:00:00.000Z');
  assert.equal((b - a) / 3600000, 23);
  assert.equal(new Date(startOfLocalDay('2026-11-01', LA)).toISOString(), '2026-11-01T07:00:00.000Z'); // PDT until 2 am
  assert.equal(localDate(Date.parse('2026-11-01T08:30:00Z'), LA), '2026-11-01');
});

test('date helpers', () => {
  assert.equal(addDays('2026-02-27', 3), '2026-03-02');
  assert.equal(daysBetween('2026-03-01', '2026-03-09'), 8);
  assert.equal(weekdayOf('2026-06-01'), 1); // Monday
});

test('the output carries the normalized reservations, with all-day stays at local midnight', () => {
  const cal = merge([stay('r1', 'house', '2026-06-02', '2026-06-04'), stay('x', 'house', '2026-06-08', '2026-06-09', { status: 'cancelled' })]);
  assert.equal(cal.reservations.length, 1);
  assert.equal(cal.reservations[0].startsAt, startOfLocalDay('2026-06-02', LA));
  assert.equal(cal.reservations[0].endsAt, startOfLocalDay('2026-06-04', LA));
});

test('reservations outside the range are clipped, and reservations of unknown spaces are ignored', () => {
  const cal = merge([stay('r1', 'house', '2026-05-25', '2026-06-03'), stay('r2', 'nope', '2026-06-05', '2026-06-07'), stay('r3', 'house', '2026-06-13', '2026-06-20')]);
  const booked = cal.days.filter((d) => d.spaces.house.state === 'booked').map((d) => d.date);
  assert.deepEqual(booked, ['2026-06-01', '2026-06-02', '2026-06-13', '2026-06-14']);
});

test('bad input is rejected', () => {
  assert.throws(() => merge([], { timeZone: 'Mars/Olympus' }), /Unknown time zone/);
  assert.throws(() => merge([], { from: '2026-6-1' }), /from must be a date/);
  assert.throws(() => merge([], { from: '2026-06-10', to: '2026-06-01' }), /not be before/);
  assert.throws(() => merge([], { to: addDays('2026-06-01', MAX_RANGE_DAYS + 1) }), /limited/);
  assert.throws(() => merge([stay('r1', 'house', '2026-06-04', '2026-06-04')]), /end has to be after/);
});

test('deterministic, does not mutate its input and does not depend on input order', () => {
  const input = [stay('r2', 'room', '2026-06-08', '2026-06-10', { channel: 'vrbo' }), stay('r1', 'house', '2026-06-02', '2026-06-05')];
  const copy = structuredClone(input);
  const a = merge(input), b = merge([...input].reverse());
  assert.deepEqual(a, b);
  assert.deepEqual(input, copy);
  assert.deepEqual(merge(input), a);
});

test('no function reads the clock', () => {
  const RealDate = Date;
  class NoClock extends RealDate {
    constructor(...args) { if (!args.length) throw new Error('clock read'); super(...args); }
    static now() { throw new Error('clock read'); }
  }
  globalThis.Date = NoClock;
  try {
    const cal = merge([stay('r1', 'house', '2026-06-02', '2026-06-05')]);
    assert.equal(cal.days.length, 14);
    startOfLocalDay('2026-03-08', LA); localDate(0, LA); addDays('2026-01-01', 1);
  } finally { globalThis.Date = RealDate; }
});
