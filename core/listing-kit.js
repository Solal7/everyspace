// @ts-check
// Listing kit: take ONE listing a host writes once and prepare a ready-to-copy version for each rental site.
// Everyspace cannot post to these sites, so nothing here claims to: it prepares text and says what the host does next.
// Pure and deterministic: no clock, no network, inputs are never mutated. The per-site facts are a parameter.

/** Which sites suit a kind of space, best first. Everyspace's own grouping (not a fact about the sites). */
export const SITE_FIT = Object.freeze({
  entire_home: Object.freeze(['airbnb', 'vrbo', 'booking_com', 'furnished_finder']),
  private_room: Object.freeze(['airbnb', 'furnished_finder', 'booking_com']),
  adu: Object.freeze(['airbnb', 'vrbo', 'furnished_finder']),
  pool: Object.freeze(['swimply']),
  backyard: Object.freeze(['peerspace', 'sniffspot', 'hipcamp', 'swimply']),
  parking_spot: Object.freeze(['spothero', 'neighbor']),
  garage: Object.freeze(['neighbor', 'peerspace']),
  storage: Object.freeze(['neighbor']),
  studio: Object.freeze(['peerspace']),
  other: Object.freeze([]),
});

const CLASSIFIEDS = ['craigslist', 'facebook'];

/**
 * Sites to suggest for a kind of space: SITE_FIT for the category, then the general classifieds, no repeats.
 * @param {string} category
 * @param {string[]} [already] channel keys the space is already listed on (left out)
 * @returns {string[]}
 */
export function suggestSites(category, already = []) {
  const own = Object.prototype.hasOwnProperty.call(SITE_FIT, category) ? SITE_FIT[/** @type {keyof typeof SITE_FIT} */ (category)] : [];
  const skip = new Set(already ?? []);
  const out = [];
  for (const key of [...own, ...CLASSIFIEDS]) if (!skip.has(key) && !out.includes(key)) out.push(key);
  return out;
}

const ADDRESS_WARNING = 'The text seems to include a street address. Most sites ask you not to put it in a public listing.';

// A house number, up to three capitalised/numbered name words, then a street suffix ("123 N Main St", "5 Oak Park Ave").
// Name words must start with a capital or digit, so "5 minutes from the beach" and "2 min on the way" do not match.
const ADDRESS_RE = /\b\d{1,6}[A-Za-z]?\s+(?:[A-Z0-9][A-Za-z0-9.'-]*\s+){1,3}(?:(?:[Ss]t|[Ss]treet|[Aa]ve|[Aa]venue|[Bb]lvd|[Bb]oulevard|[Rr]d|[Rr]oad|[Dd]r|[Dd]rive|[Ll]n|[Ll]ane|[Cc]t|[Cc]ourt|[Pp]l|[Pp]lace)|Way)\b/;

/** @param {string} text */
function looksLikeAddress(text) { return ADDRESS_RE.test(text); }

/** @param {unknown} s */
function clean(s) { return typeof s === 'string' ? s.trim() : ''; }

/** @param {string} s */
function collapse(s) { return s.replace(/\s+/g, ' ').trim(); }

/** Trailing space and punctuation removed (no ellipsis is ever added). @param {string} s */
function stripTail(s) { return s.replace(/[\s,;:.\-–—!?]+$/u, ''); }

/** Cut `text` to at most `max` characters at a word boundary. @param {string} text @param {number} max */
function cutAtWord(text, max) {
  if (text.length <= max) return text;
  let head = text.slice(0, max);
  const nextIsBreak = /\s/.test(text[max]);
  if (!nextIsBreak) {
    const i = head.search(/\s\S*$/);
    if (i > 0) head = head.slice(0, i);
  }
  return stripTail(head);
}

/** Split a paragraph into sentences, keeping their end punctuation. @param {string} p */
function sentences(p) { return p.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [p]; }

/**
 * Cut a description to `max` characters at a paragraph, else sentence, boundary (word boundary only if one sentence is too long).
 * @param {string[]} paragraphs @param {number} max
 */
function cutDescription(paragraphs, max) {
  let out = '';
  const sep = '\n\n';
  for (const p of paragraphs) {
    const next = out ? out + sep + p : p;
    if (next.length <= max) { out = next; continue; }
    let part = '';
    for (const s of sentences(p)) {
      const cand = part ? part + ' ' + s : s;
      const total = out ? out + sep + cand : cand;
      if (total.length > max) break;
      part = cand;
    }
    if (part) out = out ? out + sep + part : part;
    break;
  }
  if (!out) out = cutAtWord(paragraphs[0] ?? '', max);
  return out;
}

/** @param {unknown} cents */
function formatMoney(cents) {
  const c = /** @type {number} */ (cents);
  const whole = Math.floor(c / 100);
  const rem = c % 100;
  const dollars = whole.toLocaleString('en-US');
  return rem === 0 ? `$${dollars}` : `$${dollars}.${String(Math.round(rem)).padStart(2, '0')}`;
}

const UNITS = ['hour', 'day', 'night', 'week', 'month'];

/** @param {{priceCents?: number|null, priceUnit?: string|null}} d */
function priceLineOf(d) {
  const c = d.priceCents;
  if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) return null;
  if (!d.priceUnit || !UNITS.includes(d.priceUnit)) return null;
  // Fractional cents are rounded to whole cents first, so "$0.00" cannot appear.
  const rounded = Math.round(c);
  if (rounded <= 0) return null;
  return `${formatMoney(rounded)} per ${d.priceUnit}`;
}

/** @param {string} key */
function capitalise(key) { return key ? key[0].toUpperCase() + key.slice(1) : key; }

/** @param {any} f */
function val(f) { return f && typeof f === 'object' ? f.value : undefined; }

/** @param {string} name @param {string} exp @param {string} imp */
function afterPostingFor(name, exp, imp) {
  const lead = "Then paste the listing's web address here";
  if (exp === 'yes' && imp === 'yes') return `${lead} and connect its calendar, so both calendars stay in step.`;
  if (exp === 'yes' && imp !== 'yes') return `${lead} and add its calendar link, so Everyspace can see its bookings.`;
  if (imp === 'yes' && exp !== 'yes') return `${lead} and give ${name} the Everyspace calendar link.`;
  if (exp === 'no' && imp === 'no') return `${lead}. ${name} has no calendar link, so add its bookings here by hand.`;
  return `${lead}. Check ${name}'s calendar settings for a calendar link.`;
}

/**
 * Prepare a ready-to-copy version of one listing for each chosen site. Nothing is sent anywhere.
 * `warnings` holds the code 'address' when the host's text seems to include a street address; `warningMessages` has the sentence for each code.
 * @param {{
 *   space: {title: string, category: string, quantity?: number},
 *   place: {city?: string|null, state?: string|null},
 *   details: {headline?: string, description?: string, priceCents?: number|null, priceUnit?: 'hour'|'day'|'night'|'week'|'month'|null, rules?: string[], availability?: string},
 *   channels: string[],
 * }} input
 * @param {Record<string, any>} caps
 * @returns {{ ready: boolean, missing: Array<'headline'|'description'|'price'>, warnings: string[], warningMessages: Record<string, string>, drafts: Array<{channel: string, name: string, title: string, titleCut: boolean, description: string, descriptionCut: boolean, priceLine: string|null, startUrl: string|null, steps: string[], afterPosting: string}> }}
 */
export function buildListingKit(input, caps) {
  const space = input?.space ?? /** @type {any} */ ({});
  const place = input?.place ?? {};
  const d = input?.details ?? {};
  const sites = caps ?? {};

  const headline = collapse(clean(d.headline));
  const description = clean(d.description);
  const priceLine = priceLineOf(d);
  const city = clean(place.city);
  const state = clean(place.state);

  /** @type {Array<'headline'|'description'|'price'>} */
  const missing = [];
  if (!headline) missing.push('headline');
  if (!description) missing.push('description');
  if (!priceLine) missing.push('price');

  const spaceTitle = collapse(clean(space.title));
  const fullTitle = headline || (city ? `${spaceTitle} in ${city}` : spaceTitle);

  /** @type {string[]} */
  const paras = [];
  if (description) paras.push(description);
  if (city) paras.push(`Where: ${state ? `${city}, ${state}` : city}`);
  const rules = (Array.isArray(d.rules) ? d.rules : []).map(clean).filter(Boolean);
  if (rules.length) paras.push(['Good to know:', ...rules.map((r) => `- ${r}`)].join('\n'));
  const when = clean(d.availability);
  if (when) paras.push(`When: ${when}`);
  if (typeof space.quantity === 'number' && space.quantity > 1) paras.push(`${space.quantity} available`);
  const fullDescription = paras.join('\n\n');

  const warnings = [];
  const warningMessages = {};
  if (looksLikeAddress(headline) || looksLikeAddress(description)) {
    warnings.push('address');
    /** @type {Record<string, string>} */ (warningMessages).address = ADDRESS_WARNING;
  }

  const drafts = (Array.isArray(input?.channels) ? input.channels : []).map((channel) => {
    const site = Object.prototype.hasOwnProperty.call(sites, channel) ? sites[channel] : undefined;
    const name = (site && typeof site.name === 'string' && site.name) || capitalise(channel);
    const startUrl = site && typeof val(site.startListingUrl) === 'string' && val(site.startListingUrl) ? val(site.startListingUrl) : null;
    const tMax = site ? val(site.titleMax) : null;
    const dMax = site ? val(site.descriptionMax) : null;

    let title = fullTitle;
    let titleCut = false;
    if (typeof tMax === 'number' && tMax > 0 && title.length > tMax) { title = cutAtWord(title, tMax); titleCut = true; }

    let text = fullDescription;
    let descriptionCut = false;
    if (typeof dMax === 'number' && dMax > 0 && text.length > dMax) { text = cutDescription(paras, dMax); descriptionCut = true; }

    const steps = [
      startUrl ? `Open ${name} and start a new listing.` : `Go to ${name} and start a new listing.`,
      'Paste the title and description from here.',
    ];
    if (priceLine) steps.push(`Set the price: ${priceLine}.`);
    steps.push(`Add your photos on ${name}.`, 'Publish it there.');

    return {
      channel, name, title, titleCut, description: text, descriptionCut, priceLine, startUrl, steps,
      afterPosting: afterPostingFor(name, site ? val(site.calendarExport) : undefined, site ? val(site.calendarImport) : undefined),
    };
  });

  return { ready: missing.length === 0, missing, warnings, warningMessages, drafts };
}
