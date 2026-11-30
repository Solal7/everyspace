// @ts-check
// "Is it already listed?" Decided from links the owner pastes, never from searching the web.
// Searching by street address cannot tell (Airbnb hides exact addresses, so a miss proves nothing); a pasted link can.
// Pure and deterministic: nothing is fetched, the clock is not read, inputs are not mutated.
import { recogniseLink, splitPasted } from './site-links.js';

/**
 * listed          at least one pasted link is a listing page on a known site (certain)
 * calendar_only   only calendar links: the place is on that site, but there is no listing page to show
 * unrecognised    links were pasted but none is a known site's listing page (the owner may still be listed there)
 * none            nothing was pasted. "Not detected" means exactly that: nobody told us, not that it is unlisted.
 * @typedef {'listed' | 'calendar_only' | 'unrecognised' | 'none'} ListingState
 * @typedef {{channel: string, kind: 'listing' | 'calendar', url: string, listingId: string | null}} FoundLink
 * @typedef {{state: ListingState, found: FoundLink[], ignored: number, headline: string, detail: string}} ListingStatus
 */

const MAX_LINKS = 12;

/**
 * @param {unknown} text what the owner pasted (one link or several, separated by lines, spaces or commas)
 * @param {Record<string, string>} [siteNames] channel key -> display name; the key itself is shown when missing
 * @returns {ListingStatus}
 */
export function listingStatus(text, siteNames = {}) {
  const raw = typeof text === 'string' ? text.slice(0, 8000) : '';
  const pieces = splitPasted(raw).slice(0, MAX_LINKS);
  /** @type {FoundLink[]} */
  const found = [];
  let ignored = 0;
  for (const piece of pieces) {
    const r = recogniseLink(piece);
    if (!r.channel || !r.url || (r.kind !== 'listing' && r.kind !== 'calendar')) { ignored++; continue; }
    // the same page pasted twice counts once
    if (found.some((f) => f.url === r.url)) continue;
    found.push({ channel: r.channel, kind: r.kind, url: r.url, listingId: r.listingId });
  }
  const name = (/** @type {string} */ c) => siteNames[c] || c;
  const names = (/** @type {FoundLink[]} */ list) => {
    const uniq = [...new Set(list.map((f) => name(f.channel)))];
    return uniq.length <= 1 ? (uniq[0] ?? '') : `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
  };

  const listings = found.filter((f) => f.kind === 'listing');
  if (listings.length) {
    return { state: 'listed', found, ignored, headline: `Already listed on ${names(listings)}`,
      detail: 'Confirmed from the link you pasted. Everyspace did not search the web for it.' };
  }
  if (found.length) {
    return { state: 'calendar_only', found, ignored, headline: `Connected to ${names(found)}`,
      detail: 'That is a calendar link, which shows the place is rented there. Paste the listing page too if you want it on file.' };
  }
  if (pieces.length) {
    return { state: 'unrecognised', found, ignored, headline: 'We did not recognise that link',
      detail: 'It is not a listing page on a site we know yet. Check that you pasted the page for one listing.' };
  }
  return { state: 'none', found, ignored: 0, headline: 'Not detected',
    detail: 'We only know about a listing if you tell us. Paste its link if you already rent this place out.' };
}
