// @ts-check
// "What to do next" after a property is added. One short list, always in the same order:
//   1. connect  sites the host already uses (Airbnb first), before anything else is added
//   2. photos   add photos; each is labelled (by the owner, or suggested by a model) so it lands on the right space
//   3. sites    other sites that suit each kind of space
// Pure and deterministic: nothing is fetched, the clock is not read, inputs are not mutated.
import { suggestSites } from './listing-kit.js';
import { photoCoverage } from './photo-tags.js';

/** Sites are connected in this order when a host has several; any other site follows in the order it was added. */
export const CONNECT_ORDER = Object.freeze(['airbnb', 'vrbo', 'booking_com', 'expedia', 'furnished_finder']);

/**
 * connect: state 'todo' lists listings with no calendar link yet; 'ask' means nothing is known to be listed, so the host is asked once;
 *          'done' means every listing has its calendar link (or the host said it is not listed anywhere).
 * @typedef {{spaceId: string, channel: string}} ConnectItem
 * @typedef {{id: 'connect', state: 'todo' | 'ask' | 'done', items: ConnectItem[]}} ConnectStep
 * @typedef {{spaceId: string, missing: string[]}} PhotoItem
 * @typedef {{id: 'photos', state: 'todo' | 'partial' | 'done', items: PhotoItem[], photoCount: number}} PhotosStep
 * @typedef {{spaceId: string, sites: string[]}} SiteItem
 * @typedef {{id: 'sites', state: 'todo' | 'done', items: SiteItem[]}} SitesStep
 * @typedef {{steps: [ConnectStep, PhotosStep, SitesStep], current: 'connect' | 'photos' | 'sites' | null, doneCount: number}} SetupPlan
 */

/** @param {string} channel */
const rank = (channel) => { const i = CONNECT_ORDER.indexOf(channel); return i < 0 ? CONNECT_ORDER.length : i; };

/**
 * @param {{
 *   spaces: Array<{id: string, category: string}>,
 *   listings: Array<{space_id: string, channel: string, status?: string}>,
 *   imports: Array<{space_id: string, channel: string}>,
 *   photos: Array<{id: string, space_id?: string | null, ai_label?: string | null, ai_confidence?: number | null, owner_label?: string | null}>,
 *   skipped?: Iterable<string>,
 * }} input `skipped`: steps the host said "not now" or "not listed" to
 * @returns {SetupPlan}
 */
export function planSetup(input) {
  const spaces = Array.isArray(input?.spaces) ? input.spaces : [];
  const ids = new Set(spaces.map((s) => s.id));
  const listings = (Array.isArray(input?.listings) ? input.listings : []).filter((l) => ids.has(l.space_id) && l.status !== 'archived');
  const imports = Array.isArray(input?.imports) ? input.imports : [];
  const photos = Array.isArray(input?.photos) ? input.photos : [];
  const skipped = new Set(input?.skipped ?? []);

  // 1. connect
  const unlinked = listings.filter((l) => !imports.some((i) => i.space_id === l.space_id && i.channel === l.channel))
    .map((l, order) => ({ spaceId: l.space_id, channel: l.channel, order }))
    .sort((a, b) => rank(a.channel) - rank(b.channel) || a.order - b.order)
    .map(({ spaceId, channel }) => ({ spaceId, channel }));
  /** @type {ConnectStep} */
  const connect = unlinked.length ? { id: 'connect', state: 'todo', items: unlinked }
    : listings.length || skipped.has('connect') ? { id: 'connect', state: 'done', items: [] }
    : { id: 'connect', state: 'ask', items: [] };

  // 2. photos
  const items = spaces.map((s) => ({ spaceId: s.id, missing: photoCoverage(s.category, s.id, photos).missing })).filter((x) => x.missing.length);
  /** @type {PhotosStep} */
  const photosStep = skipped.has('photos') ? { id: 'photos', state: 'done', items: [], photoCount: photos.length }
    : !photos.length ? { id: 'photos', state: 'todo', items, photoCount: 0 }
    : items.length ? { id: 'photos', state: 'partial', items, photoCount: photos.length }
    : { id: 'photos', state: 'done', items: [], photoCount: photos.length };

  // 3. sites: kinds of space with no site yet get suggestions
  const siteItems = spaces.filter((s) => !listings.some((l) => l.space_id === s.id))
    .map((s) => ({ spaceId: s.id, sites: suggestSites(s.category, []).slice(0, 3) })).filter((x) => x.sites.length);
  /** @type {SitesStep} */
  const sites = skipped.has('sites') || !siteItems.length ? { id: 'sites', state: 'done', items: [] } : { id: 'sites', state: 'todo', items: siteItems };

  const steps = /** @type {SetupPlan['steps']} */ ([connect, photosStep, sites]);
  const current = steps.find((s) => s.state !== 'done')?.id ?? null;
  return { steps, current, doneCount: steps.filter((s) => s.state === 'done').length };
}
