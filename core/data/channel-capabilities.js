// @ts-check
// What each rental site really offers for calendar links (.ics) and for listings made by
// outside software. Every non-'unknown' cell comes from a page on the site's own domain,
// fetched on the date in `retrieved`, with a short verbatim quote. A cell that could not be
// confirmed is 'unknown' (or null) with source null. Never fill a gap from memory.
//
// Fetch notes (2026-11-29): many hosts were blocked by the network allow-list or by the
// site's own bot protection. Those sites stay 'unknown'. See docs/integrations.md.

/** @typedef {{value:'yes'|'no'|'unknown', source:string|null, quote:string|null, retrieved:string|null}} Fact */
/** @typedef {{value:'partner-only'|'no'|'unknown', source:string|null, quote:string|null, retrieved:string|null}} ApiFact */
/** @typedef {{value:string|null, source:string|null, retrieved:string|null}} UrlFact */
/** @typedef {{value:number|null, source:string|null, quote:string|null, retrieved:string|null}} LimitFact */
/** @typedef {{quote:string|null, source:string|null, retrieved:string|null}} RuleFact */
/** @typedef {{name:string, calendarExport:Fact, calendarImport:Fact, listingByApi:ApiFact, startListingUrl:UrlFact, titleMax:LimitFact, descriptionMax:LimitFact, automationRule:RuleFact}} Channel */

/** @returns {Fact} */
const unk = () => ({ value: 'unknown', source: null, quote: null, retrieved: null });
/** @returns {ApiFact} */
const unkApi = () => ({ value: 'unknown', source: null, quote: null, retrieved: null });
/** @returns {UrlFact} */
const noUrl = () => ({ value: null, source: null, retrieved: null });
/** @returns {LimitFact} */
const noLimit = () => ({ value: null, source: null, quote: null, retrieved: null });
/** @returns {RuleFact} */
const noRule = () => ({ quote: null, source: null, retrieved: null });

/** @type {Record<string, Channel>} */
export const CHANNEL_CAPABILITIES = {
  airbnb: {
    name: 'Airbnb',
    calendarExport: {
      value: 'yes',
      source: 'https://www.airbnb.com/help/article/99',
      quote: 'To export, we’ll give you a URL that you’ll paste into the other website’s calendar',
      retrieved: '2026-11-29',
    },
    calendarImport: {
      value: 'yes',
      source: 'https://www.airbnb.com/help/article/99',
      quote: 'Make sure the URL ends in .ics, because other URLs won’t work.',
      retrieved: '2026-11-24',
    },
    listingByApi: {
      value: 'partner-only',
      source: 'https://www.airbnb.com/help/article/3418',
      quote: 'Which Scopes are available as part of an API Program or are made available to your organization is determined by Airbnb',
      retrieved: '2026-11-24',
    },
    startListingUrl: {
      value: 'https://www.airbnb.com/host/homes',
      source: 'https://www.airbnb.com/host/homes',
      retrieved: '2026-11-29',
    },
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: {
      quote: 'Do not use bots, crawlers, scrapers, or other automated means to access or collect data or other content',
      source: 'https://www.airbnb.com/terms',
      retrieved: '2026-11-24',
    },
  },
  vrbo: {
    // www.vrbo.com answered HTTP 429 and help.vrbo.com was blocked. Nothing confirmed.
    name: 'Vrbo',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  booking_com: {
    // Only developers.booking.com could be read; its help and extranet hosts were blocked.
    name: 'Booking.com',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: {
      value: 'partner-only',
      source: 'https://developers.booking.com/connectivity/docs',
      quote: 'To become Booking.com Connectivity Partners, companies must meet specific onboarding requirements',
      retrieved: '2026-11-29',
    },
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  expedia: {
    // Only the Expedia Group developer pages could be read; expedia.com help pages were blocked.
    name: 'Expedia',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: {
      value: 'partner-only',
      source: 'https://developers.expediagroup.com/supply/lodging',
      quote: 'At this time we’re not accepting direct connections from individual properties.',
      retrieved: '2026-11-29',
    },
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  furnished_finder: {
    // www.furnishedfinder.com was blocked.
    name: 'Furnished Finder',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  swimply: {
    // Only /become-a-host and the home page could be read. No terms or help page was found.
    name: 'Swimply',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: {
      value: 'https://swimply.com/become-a-host',
      source: 'https://swimply.com/become-a-host',
      retrieved: '2026-11-29',
    },
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  peerspace: {
    // www.peerspace.com answered HTTP 403 (publisher bot protection) on every page tried.
    name: 'Peerspace',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  neighbor: {
    // www.neighbor.com answered HTTP 403 (publisher bot challenge) on every page tried.
    name: 'Neighbor',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  spothero: {
    // The terms page and the "sell parking" pages loaded. None of them mentions calendar links.
    name: 'SpotHero',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: {
      value: 'https://spothero.com/sell-parking/independent-sellers',
      source: 'https://spothero.com/sell-parking/independent-sellers',
      retrieved: '2026-11-29',
    },
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: {
      quote: 'using or attempting to use any data mining, “robot,” “spider,” or similar automated or manual data gathering and extraction tools to access the Site for any purpose',
      source: 'https://spothero.com/legal/terms-of-use',
      retrieved: '2026-11-29',
    },
  },
  sniffspot: {
    // www.sniffspot.com was blocked.
    name: 'Sniffspot',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  hipcamp: {
    // The host page says calendars can be synced with other sites but does not say how
    // (no .ics link is named), so export and import stay 'unknown'.
    name: 'Hipcamp',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: {
      value: 'https://www.hipcamp.com/en-US/host',
      source: 'https://www.hipcamp.com/en-US/host',
      retrieved: '2026-11-29',
    },
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: {
      quote: 'you shall not use any manual or automated software, devices or other processes (including but not limited to spiders, robots, scrapers, crawlers,',
      source: 'https://www.hipcamp.com/terms',
      retrieved: '2026-11-29',
    },
  },
  getmyboat: {
    // www.getmyboat.com was blocked.
    name: 'Getmyboat',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  outdoorsy: {
    // www.outdoorsy.com was blocked.
    name: 'Outdoorsy',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  rvshare: {
    // rvshare.com was blocked.
    name: 'RVshare',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  craigslist: {
    // www.craigslist.org was blocked.
    name: 'Craigslist',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  facebook: {
    // www.facebook.com was blocked.
    name: 'Facebook Marketplace',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  direct: {
    // Not a website: bookings the host takes themselves have no calendar link.
    name: 'Direct bookings',
    calendarExport: { value: 'no', source: null, quote: null, retrieved: null },
    calendarImport: { value: 'no', source: null, quote: null, retrieved: null },
    listingByApi: { value: 'no', source: null, quote: null, retrieved: null },
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
  other: {
    // Not a website: any site not listed above. Nothing is known.
    name: 'Other site',
    calendarExport: unk(),
    calendarImport: unk(),
    listingByApi: unkApi(),
    startListingUrl: noUrl(),
    titleMax: noLimit(),
    descriptionMax: noLimit(),
    automationRule: noRule(),
  },
};

/**
 * How Everyspace and a site can share a calendar, going only by what is confirmed.
 * 'two-way'    export yes and import yes
 * 'reads-site' export yes (the site's link can be read by Everyspace); import is not 'yes'
 * 'site-reads' import yes (the site can read Everyspace's link); export is not 'yes'
 * 'by-hand'    export no and import no
 * 'unknown'    anything else, including an unknown channel
 * @param {string} channel
 * @param {Record<string, any>} [caps]
 * @returns {'two-way'|'reads-site'|'site-reads'|'by-hand'|'unknown'}
 */
export function connectLevel(channel, caps = CHANNEL_CAPABILITIES) {
  const c = caps && Object.prototype.hasOwnProperty.call(caps, channel) ? caps[channel] : null;
  if (!c) return 'unknown';
  const exp = c.calendarExport && c.calendarExport.value;
  const imp = c.calendarImport && c.calendarImport.value;
  if (exp === 'yes' && imp === 'yes') return 'two-way';
  if (exp === 'yes') return 'reads-site';
  if (imp === 'yes') return 'site-reads';
  if (exp === 'no' && imp === 'no') return 'by-hand';
  return 'unknown';
}

/**
 * One plain sentence for a host about calendar links with this site.
 * @param {string} channel
 * @param {Record<string, any>} [caps]
 * @returns {string}
 */
export function connectSentence(channel, caps = CHANNEL_CAPABILITIES) {
  const c = caps && Object.prototype.hasOwnProperty.call(caps, channel) ? caps[channel] : null;
  const name = c && c.name && channel !== 'other' ? String(c.name) : 'this site';
  switch (connectLevel(channel, caps)) {
    case 'two-way':
      return `${name} and Everyspace can read each other's calendars by link.`;
    case 'reads-site':
      return c.calendarImport.value === 'no'
        ? `Everyspace can read ${name}'s calendar by link, but ${name} cannot read Everyspace's; add Everyspace bookings there by hand.`
        : `Everyspace can read ${name}'s calendar by link; Everyspace could not confirm that ${name} can read Everyspace's.`;
    case 'site-reads':
      return c.calendarExport.value === 'no'
        ? `${name} can read Everyspace's calendar by link, but Everyspace cannot read ${name}'s; add its bookings by hand.`
        : `${name} can read Everyspace's calendar by link; Everyspace could not confirm that it can read ${name}'s.`;
    case 'by-hand':
      return `Everyspace and ${name} cannot share calendars by link; add bookings by hand.`;
    default:
      // not confirmed is not the same as "does not have one": point the host at where to look
      return `Everyspace has not confirmed whether ${name} offers calendar links. Look in its calendar settings: if it has one, connect it here; if not, add its bookings by hand.`;
  }
}
