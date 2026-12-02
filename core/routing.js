// @ts-check
// Routing adapters: one small interface per target platform, so a real booking API can be plugged in later. Today every adapter
// only PREPARES a draft and a link to the site's own "start a listing" page. The host publishes it themselves on the site.
// Pure and deterministic: no I/O, no clock, inputs never mutated. Titles and limits come from core/listing-kit.js and the
// confirmed facts in core/data/channel-capabilities.js; start URLs come from that data, else the site's public home page.
//
// Hard rules (tests enforce them): every adapter has capability.publish === false and capability.manageBookings === false,
// every result has publishes === false, and the note always says the host publishes it themselves.

import { buildListingKit } from './listing-kit.js';
import { CHANNEL_CAPABILITIES, connectSentence } from './data/channel-capabilities.js';
import { CATEGORIES } from './data/categories.js';

export const ADAPTER_CONTRACT_VERSION = 1;

/**
 * Public home pages for sites whose "start a listing" page is not confirmed in channel-capabilities.js. Root pages only.
 * The page is not claimed to be the listing form: the steps say "open the site and start a new listing".
 * @type {Readonly<Record<string, string>>}
 */
export const HOME_PAGES = Object.freeze({
  peerspace: 'https://www.peerspace.com',
  neighbor: 'https://www.neighbor.com',
  vrbo: 'https://www.vrbo.com',
  booking_com: 'https://www.booking.com',
});

const own = (/** @type {object} */ o, /** @type {string} */ k) => Object.prototype.hasOwnProperty.call(o, k);
/** @param {string} channel */
const site = (channel) => (own(CHANNEL_CAPABILITIES, channel) ? CHANNEL_CAPABILITIES[channel] : null);
/** @param {string} channel @returns {string|null} confirmed start-listing URL */
const verifiedStart = (channel) => { const v = site(channel)?.startListingUrl?.value; return typeof v === 'string' && v ? v : null; };

/** @typedef {{space?: {title?: string, category?: string, quantity?: number}, place?: {city?: string|null, state?: string|null},
 *   details?: {headline?: string, description?: string, priceCents?: number|null, priceUnit?: 'hour'|'day'|'night'|'week'|'month'|null, rules?: string[], availability?: string}}} DraftInput */
/** @typedef {{channel: string, label: string, capability: {draft: true, deepLink: boolean, publish: false, manageBookings: false},
 *   needsForApi: string, buildDraft: (input: DraftInput) => ReturnType<typeof buildListingKit>['drafts'][number],
 *   startUrl: (input?: DraftInput) => string|null}} RoutingAdapter */

/** What partner access an API would need, from the confirmed `listingByApi` fact. @param {string} channel @param {string} label */
function needsFor(channel, label) {
  const v = site(channel)?.listingByApi?.value;
  if (v === 'partner-only') return `Approval into ${label}'s partner or API programme (documented as partner-only). Without it there is no way to create or change a listing for a host.`;
  if (v === 'no') return `${label} documents no listing API. A partnership with ${label} would be needed.`;
  return `Not confirmed: Everyspace found no public listing API for ${label}. It would need a partnership or a documented API from ${label}.`;
}

/**
 * @param {string} channel @param {string} label
 * @returns {RoutingAdapter}
 */
function makeAdapter(channel, label) {
  const home = own(HOME_PAGES, channel) ? HOME_PAGES[channel] : null;
  const start = () => verifiedStart(channel) ?? home;
  return Object.freeze({
    channel, label,
    capability: Object.freeze({ draft: /** @type {const} */ (true), deepLink: verifiedStart(channel) !== null, publish: /** @type {const} */ (false), manageBookings: /** @type {const} */ (false) }),
    needsForApi: needsFor(channel, label),
    buildDraft(input) {
      const kit = buildListingKit({ space: { title: '', category: 'other', ...(input?.space ?? {}) }, place: input?.place ?? {}, details: input?.details ?? {}, channels: [channel] }, CHANNEL_CAPABILITIES);
      return { ...kit.drafts[0], startUrl: start() };
    },
    startUrl: () => start(),
  });
}

/** Adapters by channel key. 'generic' covers any other site and has no start URL of its own. */
export const ADAPTERS = Object.freeze({
  swimply: makeAdapter('swimply', 'Swimply'),
  peerspace: makeAdapter('peerspace', 'Peerspace'),
  spothero: makeAdapter('spothero', 'SpotHero'),
  neighbor: makeAdapter('neighbor', 'Neighbor'),
  airbnb: makeAdapter('airbnb', 'Airbnb'),
  vrbo: makeAdapter('vrbo', 'Vrbo'),
  booking_com: makeAdapter('booking_com', 'Booking.com'),
  generic: Object.freeze({
    channel: 'generic', label: 'Other site',
    capability: Object.freeze({ draft: /** @type {const} */ (true), deepLink: false, publish: /** @type {const} */ (false), manageBookings: /** @type {const} */ (false) }),
    needsForApi: 'Not confirmed: each site would need its own documented API or a partnership with that site.',
    buildDraft(/** @type {DraftInput} */ input) {
      const kit = buildListingKit({ space: { title: '', category: 'other', ...(input?.space ?? {}) }, place: input?.place ?? {}, details: input?.details ?? {}, channels: ['generic'] }, CHANNEL_CAPABILITIES);
      return { ...kit.drafts[0], startUrl: null };
    },
    startUrl: () => null,
  }),
});

/** @param {string} channel @returns {RoutingAdapter} the channel's adapter, else a generic one named after the channel (with its confirmed start URL, if any) */
export function adapterFor(channel) {
  if (own(ADAPTERS, channel)) return /** @type {Record<string, RoutingAdapter>} */ (ADAPTERS)[channel];
  const name = site(channel)?.name;
  return makeAdapter(typeof channel === 'string' && channel ? channel : 'generic', typeof name === 'string' && name ? name : 'Other site');
}

// ---------------------------------------------------------------- validation

const BANNED_WORDING = /(will earn|guarantee|worth \$|!|official partner|endorse|we post|we publish|posts it for you|publishes it for you)/i;

/**
 * Honesty checks, mirroring platform/supabase/functions/_shared/providers/adapter.ts: what the adapter really does is declared
 * truthfully, an operation it cannot do is absent or false (never a stub that pretends), and caveats are plain.
 * @param {any} a
 * @returns {{ok: boolean, problems: string[]}}
 */
export function validateAdapter(a) {
  /** @type {string[]} */
  const problems = [];
  if (!a || typeof a !== 'object') return { ok: false, problems: ['not an object'] };
  if (typeof a.channel !== 'string' || !a.channel) problems.push('channel is required');
  if (typeof a.label !== 'string' || !a.label) problems.push('label is required');
  const c = a.capability;
  if (!c || typeof c !== 'object') problems.push('capability is required');
  else {
    if (c.draft !== true) problems.push('capability.draft must be true');
    if (typeof c.deepLink !== 'boolean') problems.push('capability.deepLink must be a boolean');
    if (c.publish !== false) problems.push('capability.publish must be false: Everyspace does not publish for hosts');
    if (c.manageBookings !== false) problems.push('capability.manageBookings must be false: Everyspace does not manage bookings on the site');
  }
  if (typeof a.needsForApi !== 'string' || !a.needsForApi.trim()) problems.push('needsForApi must say what partner access would be required');
  else if (BANNED_WORDING.test(a.needsForApi)) problems.push('needsForApi has banned wording');
  if (typeof a.buildDraft !== 'function') problems.push('buildDraft must be a function');
  if (typeof a.startUrl !== 'function') problems.push('startUrl must be a function');
  else if (c && typeof c === 'object') {
    let url = null;
    try { url = a.startUrl({}); } catch { problems.push('startUrl must not throw'); }
    if (url !== null && typeof url === 'string') {
      if (!/^https:\/\//.test(url)) problems.push('startUrl must be an https URL or null');
    } else if (url !== null && url !== undefined) problems.push('startUrl must return a string or null');
    if (c.deepLink === true && !url) problems.push('capability.deepLink is true but startUrl is empty');
  }
  for (const k of ['publish', 'manageBookings', 'book', 'post']) if (typeof a[k] === 'function') problems.push(`must not have a ${k}() operation`);
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- routeSuggestion

/** @param {string} category */
const categoryLabel = (category) => CATEGORIES.find((c) => c.key === category)?.label ?? category;

/**
 * Turn a gap suggestion (core/gaps.js suggestForGap) into a draft for the suggested site, a link to start the listing there,
 * and steps for the host. The price goes into the draft only when it is the owner's own; a planning default never does.
 * @param {{site: string, spaceId?: string, category?: string, unit?: 'hour'|'day'|'night'|'month', price?: {value: number|null, tag?: string}, needs?: string[]}} suggestion
 * @param {{space?: {title?: string, category?: string, quantity?: number}, property?: {city?: string|null, state?: string|null},
 *   owner?: {headline?: string, description?: string, rules?: string[], availability?: string},
 *   gap?: {start: string, end: string}}} [ctx]
 */
export function routeSuggestion(suggestion, { space, property, owner, gap } = {}) {
  const channel = typeof suggestion?.site === 'string' && suggestion.site ? suggestion.site : 'generic';
  const adapter = adapterFor(channel);
  const category = space?.category ?? suggestion?.category ?? 'other';
  const title = (space?.title ?? '').trim() || categoryLabel(category);
  const p = suggestion?.price;
  const ownPrice = p && p.tag === 'owner-confirmed' && typeof p.value === 'number' && p.value > 0 && suggestion.unit ? Math.round(p.value) : null;
  const dates = gap && typeof gap.start === 'string' && typeof gap.end === 'string'
    ? { start: gap.start, end: gap.end, text: `Open from ${gap.start} up to ${gap.end}.` } : null;
  const draft = adapter.buildDraft({
    space: { title, category, quantity: space?.quantity },
    place: property ?? {},
    details: { headline: owner?.headline, description: owner?.description, rules: owner?.rules,
      availability: owner?.availability ?? (dates ? dates.text : undefined), priceCents: ownPrice, priceUnit: ownPrice !== null ? (suggestion.unit === 'night' || suggestion.unit === 'hour' || suggestion.unit === 'day' || suggestion.unit === 'month' ? suggestion.unit : null) : null },
  });
  const startUrl = adapter.startUrl();
  const name = adapter.label;
  const verified = verifiedStart(channel) !== null;
  /** @type {string[]} */
  const steps = [
    startUrl ? (verified ? `Open ${name} and start a new listing.` : `Open the ${name} site (${startUrl}) and start a new listing.`) : `Go to ${name} and start a new listing.`,
    'Paste the title and description from this draft.',
  ];
  if (draft.priceLine) steps.push(`Set the price: ${draft.priceLine}.`); else steps.push('Set your own price there.');
  if (dates) steps.push(`Set the dates yourself: ${dates.start} up to ${dates.end}.`);
  steps.push(`Add your photos on ${name}.`, `Read ${name}'s own rules, then publish it there yourself.`, draft.afterPosting);
  /** @type {string[]} */
  const checklist = [];
  const push = (/** @type {string} */ s) => { if (s && !checklist.includes(s)) checklist.push(s); };
  push('Read the title and description and change anything that is not right.');
  if (!owner?.description) push('Write a short description in your own words.');
  push(draft.priceLine ? `Check the price (${draft.priceLine}).` : 'Choose your own price.');
  if (dates) push(`Check the dates (${dates.start} up to ${dates.end}).`);
  push('Add your own photos.');
  if (draft.titleCut) push(`The title was shortened to fit ${name}'s limit: check it still reads well.`);
  if (draft.descriptionCut) push(`The description was shortened to fit ${name}'s limit: check it still reads well.`);
  for (const n of Array.isArray(suggestion?.needs) ? suggestion.needs : []) push(n);
  push(connectSentence(channel));
  return {
    channel, label: name,
    draft: { title: draft.title, description: draft.description, priceLine: draft.priceLine, dates, checklist },
    startUrl, steps, publishes: /** @type {const} */ (false),
    capability: adapter.capability,
    note: `This is a draft only. You publish it yourself on ${name}: Everyspace does not post it, publish it or manage its bookings for you.`,
  };
}
