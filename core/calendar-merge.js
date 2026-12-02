// @ts-check
// Calendar merge: one calendar per property, built from the spaces and from the reservations of every channel.
// Pure and deterministic: no clock, no network, inputs are never mutated. Time zones go through Intl.DateTimeFormat only.
//
// Rules:
//  - The unit of the calendar is the property's local day (YYYY-MM-DD in `timeZone`). The range is half-open:
//    `from` is included, `to` is not.
//  - Only status 'confirmed' (the default) counts. Cancelled reservations never do.
//  - Stays (not hourly): a stay [start, end) occupies the nights from the start date to the day before the end date.
//    Booking Monday to Wednesday occupies Monday night and Tuesday night; Wednesday night is free (back-to-back stays
//    leave no gap). An `allDay` reservation carries floating calendar dates, as iCal DATE values do: the date is the
//    property's local date of the instant (the platform stores an all-day date as local midnight in UTC), or the string itself
//    when it is "YYYY-MM-DD". Any other
//    reservation is converted to the property's local time first.
//  - Hourly (not allDay, starts and ends on the same local day, or ends at local midnight): it occupies no night. It
//    is listed in `busyHours` for the day(s) it falls on and the day state stays 'free' unless a stay or block covers it.
//  - Occupancy follows blockingSpaces() from availability.js: a reservation on space R occupies space S when R is S,
//    an ancestor or descendant of S, or related to S. Siblings with no relation are independent.
//  - State per space and day: 'booked' (a stay with kind 'booking'), else 'blocked' (kinds 'block' / 'owner_block'),
//    else 'free'. `kinds` lists the reservation kinds behind the state so callers can tell an owner block from a
//    channel block.

import { blockingSpaces } from './availability.js';

/**
 * @typedef {{id: string, title?: string, category?: string, parentId?: string|null}} CalSpace
 * @typedef {{id: string, spaceId: string, channel?: string, startsAt: string|number|Date, endsAt: string|number|Date,
 *   status?: string, kind?: string, allDay?: boolean}} CalReservation
 * @typedef {{reservationId: string, channel: string, kind: string, spaceId: string, startMinute: number, endMinute: number,
 *   start: string, end: string}} BusyHour minutes since local midnight, 0..1440
 * @typedef {{state: 'booked'|'blocked'|'free', channels: string[], reservationIds: string[], kinds: string[],
 *   busyHours: BusyHour[]}} CalSpaceDay
 * @typedef {{date: string, spaces: Record<string, CalSpaceDay>}} CalDay
 * @typedef {{timeZone: string, from: string, to: string, spaces: CalSpace[], days: CalDay[],
 *   reservations: {id: string, spaceId: string, channel: string, kind: string, startsAt: number, endsAt: number}[]}} PropertyCalendar
 */

export const MAX_RANGE_DAYS = 1100;
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- date helpers (exported for gaps.js) ----------

/** @param {string} tz */
function formatter(tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** @param {number} ms @param {string} tz @returns {{y:number,m:number,d:number,h:number,mi:number,s:number}} */
function localParts(ms, tz) {
  /** @type {Record<string, number>} */
  const p = {};
  for (const x of formatter(tz).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** Offset of the zone from UTC at an instant, in ms (local = utc + offset). @param {string} tz @param {number} ms */
function offsetMs(tz, ms) {
  const p = localParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** @param {number} y @param {number} m @param {number} d */
const pad = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** @param {string} tz @returns {string} the zone, or throws RangeError when Intl does not know it */
export function checkTimeZone(tz) {
  if (typeof tz !== 'string' || !tz) throw new RangeError('timeZone is required.');
  try { formatter(tz); } catch { throw new RangeError(`Unknown time zone: ${tz}`); }
  return tz;
}

/** @param {string} date 'YYYY-MM-DD' @param {string} label */
export function checkDate(date, label = 'date') {
  if (typeof date !== 'string' || !DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new RangeError(`${label} must be a date like 2026-03-09.`);
  return date;
}

/** @param {string} date @param {number} n */
export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). @param {string} a @param {string} b */
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** 0 = Sunday .. 6 = Saturday. @param {string} date */
export function weekdayOf(date) { return new Date(`${date}T00:00:00Z`).getUTCDay(); }

/** Local calendar date of an instant. @param {number} ms @param {string} tz */
export function localDate(ms, tz) { const p = localParts(ms, tz); return pad(p.y, p.m, p.d); }

/** Minutes since local midnight of an instant. @param {number} ms @param {string} tz */
function localMinute(ms, tz) { const p = localParts(ms, tz); return p.h * 60 + p.mi; }

/** The instant a local day starts (epoch ms), correct across DST changes. @param {string} date @param {string} tz */
export function startOfLocalDay(date, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetMs(tz, guess);
  t = guess - offsetMs(tz, t);
  return t;
}

/** @param {string|number|Date} v @param {string} label */
function toMs(v, label) {
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v));
  if (!Number.isFinite(ms)) throw new RangeError(`${label} is not a valid time.`);
  return ms;
}

/**
 * Calendar date of an all-day value. A plain 'YYYY-MM-DD' is the date itself. An instant is read in the property's time zone,
 * because the platform stores an all-day date as that zone's local midnight converted to UTC (utcToLocalDay in
 * platform/supabase/functions/_shared/sync.ts): reading its UTC date would be a day early east of UTC.
 * @param {string|number|Date} v @param {string} label @param {string} tz
 */
function floatingDate(v, label, tz) {
  if (typeof v === 'string' && DATE_RE.test(v)) return checkDate(v, label);
  return localDate(toMs(v, label), tz);
}

/** @param {number} minute @returns {string} 'HH:MM', 1440 -> '24:00' */
function hhmm(minute) { return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`; }

// ---------- merge ----------

/**
 * One calendar per property.
 * @param {{spaces: CalSpace[], reservations?: CalReservation[], timeZone: string, from: string, to: string,
 *   relations?: {spaceId: string, blocksSpaceId: string}[]}} input `to` is exclusive.
 * @returns {PropertyCalendar}
 */
export function mergeCalendars({ spaces, reservations = [], timeZone, from, to, relations = [] }) {
  checkTimeZone(timeZone);
  checkDate(from, 'from'); checkDate(to, 'to');
  const span = daysBetween(from, to);
  if (span < 0) throw new RangeError('to must not be before from.');
  if (span > MAX_RANGE_DAYS) throw new RangeError(`The range is limited to ${MAX_RANGE_DAYS} days.`);
  if (!Array.isArray(spaces)) throw new TypeError('spaces must be a list.');
  const model = { spaces: spaces.map((s) => ({ id: s.id, parentId: s.parentId ?? null })), relations };
  const ids = new Set(spaces.map((s) => s.id));

  /** For each space: the spaces whose reservations occupy it. */
  const blockers = new Map(spaces.map((s) => [s.id, new Set(blockingSpaces(model, s.id))]));

  /** @type {PropertyCalendar['reservations']} */
  const normalized = [];
  /** @type {Map<string, Map<string, {channels:Set<string>, ids:Set<string>, kinds:Set<string>, stay:boolean, booking:boolean, busy:BusyHour[]}>>} */
  const cells = new Map();
  /** @param {string} spaceId @param {string} date */
  const cell = (spaceId, date) => {
    let row = cells.get(spaceId); if (!row) cells.set(spaceId, row = new Map());
    let c = row.get(date);
    if (!c) row.set(date, c = { channels: new Set(), ids: new Set(), kinds: new Set(), stay: false, booking: false, busy: [] });
    return c;
  };

  for (const r of reservations) {
    if ((r.status ?? 'confirmed') !== 'confirmed') continue;
    if (!ids.has(r.spaceId)) continue; // a reservation on a space of another property is not ours
    const kind = r.kind ?? 'booking';
    const channel = r.channel ?? 'unknown';
    /** @type {{date:string, nights:boolean, startMinute?:number, endMinute?:number}[]} */
    const touched = [];
    let sMs, eMs;
    if (r.allDay) {
      const sd = floatingDate(r.startsAt, 'startsAt', timeZone), ed = floatingDate(r.endsAt, 'endsAt', timeZone);
      if (daysBetween(sd, ed) <= 0) throw new RangeError('The end has to be after the start.');
      sMs = startOfLocalDay(sd, timeZone); eMs = startOfLocalDay(ed, timeZone);
      for (let d = sd; d < ed; d = addDays(d, 1)) touched.push({ date: d, nights: true });
    } else {
      sMs = toMs(r.startsAt, 'startsAt'); eMs = toMs(r.endsAt, 'endsAt');
      if (eMs <= sMs) throw new RangeError('The end has to be after the start.');
      const sd = localDate(sMs, timeZone), ed = localDate(eMs, timeZone);
      const endMin = localMinute(eMs, timeZone);
      const lastDay = endMin === 0 ? addDays(ed, -1) : ed; // an end at local midnight does not touch the next day
      const hourly = sd === ed ? true : (sd === lastDay);
      if (hourly) {
        const sm = localMinute(sMs, timeZone);
        touched.push({ date: sd, nights: false, startMinute: sm, endMinute: endMin === 0 && ed !== sd ? 1440 : endMin });
      } else {
        for (let d = sd; d < ed; d = addDays(d, 1)) touched.push({ date: d, nights: true });
      }
    }
    normalized.push({ id: r.id, spaceId: r.spaceId, channel, kind, startsAt: sMs, endsAt: eMs });
    for (const t of touched) {
      if (t.date < from || t.date >= to) continue;
      for (const s of spaces) {
        if (!blockers.get(s.id)?.has(r.spaceId)) continue;
        const c = cell(s.id, t.date);
        c.channels.add(channel); c.ids.add(r.id); c.kinds.add(kind);
        if (t.nights) { c.stay = true; if (kind === 'booking') c.booking = true; }
        else c.busy.push({ reservationId: r.id, channel, kind, spaceId: r.spaceId, startMinute: /** @type {number} */ (t.startMinute),
          endMinute: /** @type {number} */ (t.endMinute), start: hhmm(/** @type {number} */ (t.startMinute)), end: hhmm(/** @type {number} */ (t.endMinute)) });
      }
    }
  }

  /** @param {string} a @param {string} b */
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  /** @type {CalDay[]} */
  const days = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    /** @type {Record<string, CalSpaceDay>} */
    const out = {};
    for (const s of spaces) {
      const c = cells.get(s.id)?.get(d);
      if (!c) { out[s.id] = { state: 'free', channels: [], reservationIds: [], kinds: [], busyHours: [] }; continue; }
      out[s.id] = {
        state: c.booking ? 'booked' : c.stay ? 'blocked' : 'free',
        channels: [...c.channels].sort(cmp), reservationIds: [...c.ids].sort(cmp), kinds: [...c.kinds].sort(cmp),
        busyHours: c.busy.sort((x, y) => x.startMinute - y.startMinute || cmp(x.reservationId, y.reservationId)),
      };
    }
    days.push({ date: d, spaces: out });
  }
  normalized.sort((a, b) => cmp(a.id, b.id));
  return {
    timeZone, from, to,
    spaces: spaces.map((s) => ({ id: s.id, title: s.title ?? s.id, category: s.category ?? 'other', parentId: s.parentId ?? null })),
    days, reservations: normalized,
  };
}
