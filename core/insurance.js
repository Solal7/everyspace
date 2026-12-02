// @ts-check
// Specialty insurance information card. Information only: it names no insurer as a partner, recommendation or "best", gives no
// price, never says a host is covered, and gives no insurance advice. Pure and deterministic: no I/O, no clock.
// Links are general public pages, marked `verified: false, checkedOn: null` until a person checks them.

import { USE_KINDS, CATEGORY_USE, UNIT_USE, PLATFORM_HELP, NAIC_LINK, III_LINK, DISCLAIMER } from './data/insurance-referrals.js';

export { DISCLAIMER };
const own = (/** @type {object} */ o, /** @type {string} */ k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * @param {{category?: string|null, unit?: string|null, channel?: string|null}} [input]
 * @returns {{title: string, body: string, points: string[], links: import('./data/insurance-referrals.js').InsuranceLink[], disclaimer: string}}
 */
export function insuranceCard({ category, unit, channel } = {}) {
  const kind = typeof category === 'string' && own(CATEGORY_USE, category) ? /** @type {Record<string, string>} */ (CATEGORY_USE)[category]
    : typeof unit === 'string' && own(UNIT_USE, unit) ? /** @type {Record<string, string>} */ (UNIT_USE)[unit] : 'other';
  const use = /** @type {Record<string, {title: string, body: string, points: string[]}>} */ (USE_KINDS)[kind];
  const links = [];
  if (typeof channel === 'string' && own(PLATFORM_HELP, channel)) links.push({ .../** @type {Record<string, any>} */ (PLATFORM_HELP)[channel] });
  links.push({ ...NAIC_LINK }, { ...III_LINK });
  return { title: use.title, body: use.body, points: [...use.points], links, disclaimer: DISCLAIMER };
}
