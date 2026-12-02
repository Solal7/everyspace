# Yield gaps: finding dead calendar nights and what could earn on them

Code: `core/calendar-merge.js`, `core/gaps.js`. Tests: `core/tests/calendar-merge.test.mjs`, `core/tests/gaps.test.mjs`. Pure functions, no clock: callers pass `today`. Money is whole cents.

## Merge (STEP 4.2)
`mergeCalendars({spaces, reservations, timeZone, from, to, relations})` returns one calendar per property: a list of local days (`to` is exclusive), and for each space on each day a state `booked`, `blocked` or `free`, the channels and reservation ids behind it, and `busyHours` for hourly bookings.
- Cancelled reservations never count.
- A stay [start, end) occupies the nights from start to the day before end, so back-to-back stays leave no gap.
- An hourly booking occupies no night: the day stays `free` and its hours are listed in `busyHours`.
- Occupancy follows `blockingSpaces` in `core/availability.js`: a booking on a parent space occupies its children and the reverse; related spaces block each other; siblings are independent.
- Days are in the property's time zone (`Intl.DateTimeFormat`). All-day dates are floating calendar dates and are never shifted by the zone.

## What a gap is (STEP 4.3)
A gap is a run of consecutive free nights of a stay space (whole home, apartment, ADU, room), bounded by bookings or by the range edge (`openEnded`). Nights closed by the owner (`owner_block`) or a channel block are not free, so they are never gaps. Kinds, in order: `long` (more than `maxNights`, default 6), `orphan` (1 to 2 nights with a booking on both sides), `midweek` (every night Monday to Thursday), otherwise `weekend` (includes a Friday, Saturday or Sunday night).

## Score (0 to 100)
Sum of four parts, rounded; the constants are exported from `core/gaps.js`.
| part | points |
|---|---|
| soon | 30 x (1 - min(days until start, 60) / 60) |
| weekday | 20 x weekday nights / nights |
| short | 25 for 1 to 2 nights, then 18, 12, 6, 3 for 3 to 6 nights, 0 after |
| bounded | 25 if booked or closed on both sides, 10 on one side, 0 on none |

These are Everyspace choices to order gaps, not market data. Each score comes with plain-sentence reasons.

## Suggestions
Per gap, other spaces of the property (pool, backyard, driveway, workspace, storage) are suggested on the site `SITE_FIT` ranks first for them (Swimply, Peerspace, SpotHero, Neighbor), skipping sites the space is already on. A whole home or ADU can be offered for day use on Peerspace, on days inside the gap only. A suggestion is dropped when `findConflicts` finds any booking on that space, its parents, children or related spaces during the gap days. Monthly categories (storage) are only suggested for `long` gaps.

## Where prices and volumes come from
- Price: the owner's own price when given (tag owner-confirmed, confidence 0.9), else the planning default in `core/data/assumptions.js` (tag estimated, confidence 0.2, source "Everyspace planning default (uncited)", not market data), else unavailable. Unavailable gives no estimate, never 0.
- Volume: `defaultVolume` (units per month, confidence 0.15) scaled by gap days / 30.4.
- Estimate: the uncalibrated spread of `core/data/scenarios.js` (low, base, high) for the whole gap, always shown as "about low to high".
- Report totals add only the best idea of each gap, once per space and day.

## Not done
- No UI yet; nothing is published or posted anywhere. The owner creates any listing themselves.
- No live pricing or demand data: every default is uncited, so confidence stays low.
- Hourly bookings on a gap day block a day-use suggestion (day granularity, conservative).
- Reservations outside the range are not used to judge gap edges; the range edge is flagged `openEnded`.
- Day-use of a home reuses the film-location hourly usage assumption and has no default price, so it needs the owner's price.
