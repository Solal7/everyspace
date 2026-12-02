// @ts-check
// General public information pages about insuring a space rented to guests. Information only: no insurer is named as a partner,
// recommended or "best", and nothing here is a price or a statement of cover.
//
// Every link is `verified: false, checkedOn: null`: a person must open each one and set both before launch. Where the exact page
// is not certain, the link goes to the organisation's root domain. Everyspace receives nothing from any of these sites.

/** @typedef {{label: string, url: string, kind: 'platform_help'|'regulator_info'|'consumer_info', verified: false, checkedOn: null}} InsuranceLink */

/** @param {string} label @param {string} url @param {InsuranceLink['kind']} kind @returns {InsuranceLink} */
const link = (label, url, kind) => ({ label, url, kind, verified: false, checkedOn: null });

export const NAIC_LINK = link('National Association of Insurance Commissioners: consumer information', 'https://content.naic.org', 'regulator_info');
export const III_LINK = link('Insurance Information Institute: consumer information', 'https://www.iii.org', 'consumer_info');

/**
 * The platform's own help centre (or host page), by channel key. Root or help-centre home pages, except where the repo already
 * holds the host page URL (core/data/channel-capabilities.js).
 * @type {Readonly<Record<string, InsuranceLink>>}
 */
export const PLATFORM_HELP = Object.freeze({
  airbnb: link('Airbnb help centre', 'https://www.airbnb.com/help', 'platform_help'),
  vrbo: link('Vrbo help centre', 'https://help.vrbo.com', 'platform_help'),
  booking_com: link('Booking.com home page', 'https://www.booking.com', 'platform_help'),
  swimply: link('Swimply host page', 'https://swimply.com/become-a-host', 'platform_help'),
  peerspace: link('Peerspace home page', 'https://www.peerspace.com', 'platform_help'),
  spothero: link('SpotHero seller page', 'https://spothero.com/sell-parking/independent-sellers', 'platform_help'),
  neighbor: link('Neighbor home page', 'https://www.neighbor.com', 'platform_help'),
});

export const DISCLAIMER = 'This is general information, not insurance advice. It does not say what any policy covers. Ask your own insurer or a licensed agent. Everyspace receives nothing from these providers or sites: no fees, commissions or payments.';

/** Kinds of use, with the plain points shown for each. Everyspace's own grouping. */
export const USE_KINDS = Object.freeze({
  stay: {
    title: 'Insurance for guest stays',
    body: 'A standard homeowner or renter policy is often written for a place you live in. Renting it to paying guests can change how an insurer sees it, so it is worth asking before the first booking.',
    points: [
      'Ask your insurer in writing whether short-term guests are allowed under your current policy.',
      'Ask what happens to a claim if the damage or injury happens during a paid stay.',
      'Read what the booking site itself says about host protection, and note what it leaves out.',
      'Landlords, owners with a mortgage and condo owners may also have rules from a lease, a lender or an association.',
    ],
  },
  hourly: {
    title: 'Insurance for day use, events and activities',
    body: 'Letting people use a pool, yard or room by the hour is a different risk from a night\'s stay. Many policies treat it differently, and some have specific rules about pools and gatherings.',
    points: [
      'Ask your insurer in writing whether paid day use, such as pool or yard rentals, is allowed under your policy.',
      'Ask whether a pool, hot tub or trampoline changes anything.',
      'Read what the booking site says about host protection, and note any limits it lists.',
      'A separate liability policy for rentals exists in some places; an agent can explain the choices.',
    ],
  },
  storage_parking: {
    title: 'Insurance for parking and storage',
    body: 'When other people park vehicles or store belongings on your property, questions come up about damage, theft and who is responsible. Policies differ a lot on this.',
    points: [
      'Ask your insurer in writing whether renting out a driveway, garage or storage space is allowed under your policy.',
      'Ask what happens if a renter\'s vehicle or belongings are damaged or stolen on your property.',
      'Many sites say renters should insure their own belongings: read what yours says.',
    ],
  },
  other: {
    title: 'Insurance for renting out a space',
    body: 'Renting any part of your property to other people can change how an insurer sees it. A short conversation with your insurer before you start is a common first step.',
    points: [
      'Ask your insurer in writing whether paid use of this space by others is allowed under your policy.',
      'Ask what a claim would look like if someone is hurt or something is damaged.',
      'Read what the rental site says about host protection, and note what it leaves out.',
    ],
  },
});

/** Space category -> use kind, and unit -> use kind when the category is not known. */
export const CATEGORY_USE = Object.freeze({
  entire_home: 'stay', apartment_unit: 'stay', adu: 'stay', private_room: 'stay',
  pool: 'hourly', backyard: 'hourly', yard_campsite: 'hourly', workspace: 'hourly', film_location: 'hourly', kitchen: 'hourly', sport_court: 'hourly', meeting_room: 'hourly',
  parking_spot: 'storage_parking', rv_parking: 'storage_parking', lot_parking: 'storage_parking', fleet_parking: 'storage_parking', dock_slip: 'storage_parking',
  garage_storage: 'storage_parking', attic_storage: 'storage_parking', basement_storage: 'storage_parking', warehouse_storage: 'storage_parking',
});
export const UNIT_USE = Object.freeze({ night: 'stay', hour: 'hourly', day: 'storage_parking', month: 'storage_parking' });
