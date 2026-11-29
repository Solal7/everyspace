// @ts-check

/** @typedef {{domains: string[], listing: RegExp, profile?: RegExp}} Site */

/** @satisfies {Record<string, Site>} */
const SITES = {
  airbnb: {
    domains: ['airbnb.com', 'airbnb.ca', 'airbnb.co.uk', 'airbnb.com.au', 'airbnb.de', 'airbnb.fr', 'airbnb.nl'],
    listing: /^\/(?:rooms\/(?:plus\/)?(?=\d+\/?$)|h\/)([\w-]+)\/?$/,
    profile: /^\/users\/(?:show|host)\/\d+\/?$/,
  },
  vrbo: {
    domains: ['vrbo.com'],
    listing: /^\/(?:[a-z]{2}-[a-z]{2}\/)?p?(\d+)(?:ha|vb)?\/?$/i,
  },
  booking_com: {
    domains: ['booking.com'],
    listing: /^\/hotel\/[a-z]{2}\/([^/.]+)(?:\.[a-z]{2,3}(?:-[a-z0-9]+)*)?\.html\/?$/i,
  },
  expedia: {
    domains: ['expedia.com', 'expedia.ca', 'expedia.co.uk', 'expedia.com.au', 'expedia.de'],
    listing: /^\/[^/]+\.h(\d+)\.Hotel-Information\/?$/i,
  },
  furnished_finder: { domains: ['furnishedfinder.com'], listing: /^\/property\/(\d+(?:_\d+)?)\/?$/ },
  swimply: { domains: ['swimply.com'], listing: /^\/pooldetails\/(\d+)\/?$/ },
  peerspace: {
    domains: ['peerspace.com'],
    listing: /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pages\/listings\/(?=[a-f\d]{24}\/?$)|l\/)([\w-]+)\/?$/i,
  },
  neighbor: {
    domains: ['neighbor.com'],
    listing: /^\/(?:storage-units\/rentals|listing)\/(\d+)\/?$/,
  },
  spothero: { domains: ['spothero.com'], listing: /^\/facility\/(\d+)\/?$/ },
  sniffspot: { domains: ['sniffspot.com'], listing: /^\/listings\/[^/]+\/[^/]+-(\d+)\/?$/ },
  hipcamp: { domains: ['hipcamp.com'], listing: /^\/(?:[a-z]{2}-[a-z]{2}\/)?land\/[^/]+-([a-z\d]{8})\/?$/i },
  getmyboat: { domains: ['getmyboat.com'], listing: /^\/trips\/([a-z\d]{8})\/?$/i },
  outdoorsy: { domains: ['outdoorsy.com'], listing: /^\/rv-rental\/[^/]+\/[^/]+_(\d+)-listing\/?$/ },
  rvshare: { domains: ['rvshare.com'], listing: /^\/rvs\/details\/(\d+)\/?$/ },
  craigslist: { domains: ['craigslist.org'], listing: /^(?:\/[^/]+){1,2}\/d\/[^/]+\/(\d+)\.html\/?$/ },
  facebook: {
    domains: ['facebook.com'],
    listing: /^\/marketplace\/item\/(\d+)\/?$/,
    profile: /^\/(?:marketplace\/profile\/\d+|people\/[^/]+\/\d+)\/?$/,
  },
};

/** @typedef {keyof typeof SITES} Channel */
/** @typedef {{kind: 'listing' | 'calendar' | 'profile' | 'unknown', channel: Channel | null, listingId: string | null, url: string | null}} SiteLink */

const SITE_ENTRIES = /** @type {[Channel, Site][]} */ (Object.entries(SITES));
const WEB_SCHEME = /^(?:https?|webcal):\/\//i;
const BARE_LINK = /^(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d+)?(?=[/?#]|$)/i;
const PASTED_LINK = /(?<![\w@./%+-])(?:[a-z][a-z\d+.-]*:\/\/|(?:[a-z\d-]+\.)+[a-z]{2,})[^\s<>"“”‘’\[\]{}]*/gi;
const LINK_SEPARATOR = /,(?=\s|[a-z][a-z\d+.-]*:\/\/|(?:[a-z\d-]+\.)+[a-z]{2,}(?:[/:?#,]|$))/i;

/** @param {string} text @returns {URL | null} */
function parseLink(text) {
  const raw = text.trim();
  if (/[\s\\\u0000-\u001f\u007f<>"\x60]/u.test(raw)) return null;
  const candidate = WEB_SCHEME.test(raw) ? raw : BARE_LINK.test(raw) ? 'https://' + raw : '';
  const authority = candidate.match(/^[^:]+:\/\/([^/?#]+)/)?.[1];
  if (!authority || authority.includes('@')) return null;
  try {
    const url = new URL(candidate);
    return url.hostname ? url : null;
  } catch {
    return null;
  }
}

/**
 * Classify one pasted URL using its text. A bare domain is treated as HTTPS.
 * A listing ID is the identifier in the link, which may be a slug. Calendar
 * links carry an ID only when their route includes a known listing identifier.
 * Unknown sites have channel null. Invalid inputs have url null.
 * @param {string} text
 * @returns {SiteLink}
 */
export function recogniseLink(text) {
  const url = typeof text === 'string' ? parseLink(text) : null;
  if (!url) return { kind: 'unknown', channel: null, listingId: null, url: null };

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const entry = SITE_ENTRIES.find(([, site]) =>
    site.domains.some((domain) => host === domain || host.endsWith('.' + domain)));
  const [channel, site] = entry ?? [null, null];
  const path = url.pathname;
  const result = { channel, listingId: null, url: url.href };
  if (url.protocol === 'webcal:' || /\.ics\/?$/i.test(path) ||
      (host === 'ical.booking.com' && /^\/v1\/export\/?$/.test(path))) {
    const airbnbId = channel === 'airbnb' ? path.match(/^\/calendar\/ical\/(\d+)\.ics\/?$/i)?.[1] : undefined;
    return { ...result, kind: 'calendar', listingId: airbnbId ?? null };
  }
  const listingId = site?.listing.exec(path)?.[1] ??
    (channel === 'spothero' && path === '/search' ? numericParam(url, 'spot-id') : null);
  if (listingId) return { ...result, kind: 'listing', listingId };
  if (site?.profile?.test(path) || (channel === 'facebook' && path === '/profile.php' && numericParam(url, 'id'))) {
    return { ...result, kind: 'profile' };
  }
  return { ...result, kind: 'unknown' };
}

/** @param {URL} url @param {string} key @returns {string | null} */
function numericParam(url, key) {
  const value = url.searchParams.get(key);
  return value && /^\d+$/.test(value) ? value : null;
}

/** @param {string} candidate */
function trimProse(candidate) {
  // Query and fragment punctuation can be part of a calendar token.
  const link = /[?#]/.test(candidate)
    ? candidate.replace(/['"\x60]+$/u, '')
    : candidate.replace(/[.,;!?'"\x60:]+$/u, '');
  const opens = (link.match(/\(/g) ?? []).length;
  let closes = (link.match(/\)/g) ?? []).length;
  let end = link.length;
  while (link[end - 1] === ')' && closes > opens) {
    end--;
    closes--;
  }
  return link.slice(0, end);
}

/**
 * Find links in pasted prose in their original order, keeping repeats and URL
 * query strings. Surrounding punctuation and separators are stripped.
 * @param {string} text
 * @returns {string[]}
 */
export function splitPasted(text) {
  if (typeof text !== 'string') return [];
  return text.split(LINK_SEPARATOR).flatMap((part) =>
    Array.from(part.matchAll(PASTED_LINK), ([candidate]) => trimProse(candidate)).filter((link) => parseLink(link)));
}
