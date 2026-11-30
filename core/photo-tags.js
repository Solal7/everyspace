// @ts-check
// What a photo shows. One fixed list of labels is shared by the page, the photo-reading function and the tests, so a label
// that comes back from an AI model is only ever one of these. The owner's choice always wins over the model's.
// Pure and deterministic: nothing is fetched, the clock is not read, inputs are not mutated.
//
// The "shots that help" lists below are Everyspace's own suggestions of what to photograph. They are not any site's rules.

/**
 * `space` is the kind of space a photo of this label points at (so a photo of a pool can offer "add the pool"); null when it points at none.
 * `helps` lists the kinds of space whose listing is better with such a photo.
 * `fits` lists further kinds of space the photo belongs on when the host has one, without ever being asked for (a laundry area, a hot tub).
 * @type {Readonly<Record<string, {label: string, hint: string, space: string | null, helps: readonly string[], fits?: readonly string[]}>>}
 */
export const PHOTO_LABELS = Object.freeze({
  front_exterior: { label: 'Front of the home', hint: 'The street view guests arrive to', space: null, helps: ['entire_home', 'adu'] },
  living_room: { label: 'Living room', hint: 'Where guests sit', space: null, helps: ['entire_home', 'private_room', 'adu', 'studio'] },
  kitchen: { label: 'Kitchen', hint: 'Counters, stove and fridge (a kitchenette counts)', space: null, helps: ['entire_home', 'adu'] },
  dining_area: { label: 'Dining area', hint: 'The table and chairs', space: null, helps: [], fits: ['entire_home', 'adu'] },
  bedroom: { label: 'Bedroom', hint: 'The bed and the room around it', space: null, helps: ['entire_home', 'private_room', 'adu'] },
  bathroom: { label: 'Bathroom', hint: 'Shower or tub, sink', space: null, helps: ['entire_home', 'private_room', 'adu'] },
  laundry: { label: 'Laundry area', hint: 'Washer and dryer', space: null, helps: [], fits: ['entire_home', 'adu'] },
  backyard: { label: 'Backyard', hint: 'The open yard, lawn or garden', space: 'backyard', helps: ['backyard'] },
  patio: { label: 'Patio or deck', hint: 'Seating, shade, a grill', space: null, helps: ['backyard', 'entire_home'], fits: ['adu', 'private_room'] },
  pool: { label: 'Pool', hint: 'The whole pool and the deck around it', space: 'pool', helps: ['pool'] },
  hot_tub: { label: 'Hot tub', hint: 'The tub and the space around it', space: null, helps: [], fits: ['entire_home', 'adu', 'backyard', 'pool'] },
  garage: { label: 'Garage', hint: 'Walls, door and floor, with the room it gives', space: 'garage', helps: ['garage'] },
  driveway_parking: { label: 'Driveway or parking spot', hint: 'The spot and how a car gets in', space: 'parking_spot', helps: ['parking_spot'] },
  storage: { label: 'Storage space', hint: 'The room itself, empty, with the door', space: 'storage', helps: ['storage'] },
  studio: { label: 'Studio or open room', hint: 'The whole room, from two corners', space: 'studio', helps: ['studio'] },
  view: { label: 'View', hint: 'What guests can see from the space', space: null, helps: [] },
  other: { label: 'Something else', hint: '', space: null, helps: [] },
});

export const PHOTO_LABEL_IDS = Object.freeze(Object.keys(PHOTO_LABELS));

/**
 * Things a photo can plainly show that a guest may pay more for. The ids are the ones the asking-rate table uses
 * (core/airbnb-amenities.js), so "your photos already show a fire pit" and "listings with a fire pit ask more" talk about the same thing.
 * A photo cannot show that something is private or that it works: seeing one only stops Everyspace suggesting the host build it.
 * @type {Readonly<Record<string, string>>}
 */
export const PHOTO_FEATURES = Object.freeze({
  hot_tub: 'Hot tub', private_pool: 'Pool', sauna: 'Sauna', ev_charger: 'EV charger', fire_pit: 'Fire pit', bbq: 'BBQ grill',
  gym: 'Home gym', game_room: 'Games (pool table, ping pong, arcade)', workspace: 'Desk to work at', fireplace: 'Indoor fireplace',
  private_patio: 'Patio or balcony', private_backyard: 'Backyard',
});
export const PHOTO_FEATURE_IDS = Object.freeze(Object.keys(PHOTO_FEATURES));

/**
 * What can make a photo worth retaking, with what to do about it. These are Everyspace's own suggestions, not any site's rules.
 * The page measures `small`, `duplicate`, and (cautiously) `dark` and `blurry` from the pixels, for free. When a model has looked
 * at the photo its word on dark and blurry replaces the page's; the other three only a model can see.
 * @type {Readonly<Record<string, {label: string, fix: string}>>}
 */
export const PHOTO_ISSUES = Object.freeze({
  dark: { label: 'Looks dark', fix: 'Retake it in daylight, or with every light on.' },
  blurry: { label: 'Looks blurry', fix: 'Hold the phone still, or rest it on something, and retake it.' },
  cluttered: { label: 'Looks cluttered', fix: 'Clear the surfaces and the floor, then retake it.' },
  people: { label: 'People are in it', fix: 'Retake it with nobody in the shot.' },
  private_details: { label: 'Shows something private', fix: 'A number plate, a house number, a screen or a document can be read. Crop it out or retake it.' },
  small: { label: 'Small photo', fix: 'It may look soft on a big screen. Use the original from your phone if you have it.' },
  duplicate: { label: 'Same shot as another photo', fix: 'Keep the better one and remove the other.' },
});
/** Issues only the page can know (it measures them from the pixels: core/photo-measure.js). A model's answer never sets these. */
export const PAGE_ISSUE_IDS = Object.freeze(['small', 'duplicate']);
export const PHOTO_ISSUE_IDS = Object.freeze(Object.keys(PHOTO_ISSUES));
/** The issues a model is asked about (the page measures the others itself). */
export const MODEL_ISSUE_IDS = Object.freeze(PHOTO_ISSUE_IDS.filter((id) => !PAGE_ISSUE_IDS.includes(id)));
/** A photo whose longer side is under this many pixels is marked small. */
export const SMALL_SIDE_PX = 1024;

/** @param {unknown} list @param {readonly string[]} allowed @returns {string[]} the known ids in `list`, once each, in the fixed order */
const pick = (list, allowed) => (Array.isArray(list) ? allowed.filter((id) => list.includes(id)) : []);

/** A model's guess below this is shown as "check this one", never as settled. */
export const SURE_ENOUGH = 0.6;

/** @param {unknown} id @returns {id is string} */
export const isPhotoLabel = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PHOTO_LABELS, id);

/** @param {string} id */
export const labelName = (id) => (isPhotoLabel(id) ? PHOTO_LABELS[id].label : PHOTO_LABELS.other.label);

/**
 * @typedef {{label: string, confidence: number, caption: string, source: 'ai' | 'owner', features: string[], issues: string[]}} PhotoTag
 * @typedef {{id: string, space_id?: string | null, ai_label?: string | null, ai_confidence?: number | null, owner_label?: string | null,
 *   features?: string[], issues?: string[], name?: string, caption?: string}} PhotoRow
 */

/**
 * Make anything a model (or a form) hands back safe: a known label, a confidence from 0 to 1, a short plain caption.
 * An unknown label becomes "other" with zero confidence, so it is shown as unsure.
 * @param {unknown} raw
 * @param {'ai' | 'owner'} source
 * @returns {PhotoTag}
 */
export function normalizeTag(raw, source) {
  const r = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const known = isPhotoLabel(r.label);
  const c = Number(r.confidence);
  const confidence = source === 'owner' ? 1 : known && Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0;
  const caption = typeof r.caption === 'string' ? r.caption.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) : '';
  // Features and issues count only alongside a label the model was sure enough of to name: an unreadable answer carries nothing.
  const features = known ? pick(r.features, PHOTO_FEATURE_IDS) : [];
  const issues = known ? pick(r.issues, MODEL_ISSUE_IDS) : [];
  return { label: known ? /** @type {string} */ (r.label) : 'other', confidence, caption, source, features, issues };
}

/** The label a photo is treated as having: what the owner chose, else the model's guess, else nothing. @param {PhotoRow} p */
export function effectiveLabel(p) {
  if (isPhotoLabel(p?.owner_label)) return /** @type {string} */ (p.owner_label);
  if (isPhotoLabel(p?.ai_label)) return /** @type {string} */ (p.ai_label);
  return null;
}

/** True when a model's guess is all there is and it is not sure: the page marks these "check this one". @param {PhotoRow} p */
export function needsReview(p) {
  if (isPhotoLabel(p?.owner_label)) return false;
  if (!isPhotoLabel(p?.ai_label)) return true;
  return !(Number(p.ai_confidence) >= SURE_ENOUGH);
}

/** The photos that count toward a space: its own, plus (for any space) photos not yet given to one. @param {PhotoRow[]} photos @param {string | null} spaceId */
const photosFor = (photos, spaceId) => photos.filter((p) => !p.space_id || p.space_id === spaceId);

/**
 * Which helpful shots a space has and which are still missing. Photos not yet assigned to a space count for every space.
 * A kind with no helpful shots (other) is never "missing" anything.
 * @param {string} category the space's kind
 * @param {string | null} spaceId
 * @param {PhotoRow[]} photos
 * @returns {{wanted: string[], have: string[], missing: string[]}}
 */
export function photoCoverage(category, spaceId, photos) {
  const wanted = PHOTO_LABEL_IDS.filter((id) => PHOTO_LABELS[id].helps.includes(category));
  const seen = new Set(photosFor(Array.isArray(photos) ? photos : [], spaceId).map(effectiveLabel).filter(Boolean));
  return { wanted, have: wanted.filter((id) => seen.has(id)), missing: wanted.filter((id) => !seen.has(id)) };
}

/**
 * Spaces the photos show that the owner has not added. A photo of a pool with no pool space offers "Add the pool".
 * Only the owner's labels and sure model guesses count.
 * @param {PhotoRow[]} photos
 * @param {Array<{category: string}>} spaces
 * @returns {Array<{category: string, label: string, photoIds: string[]}>}
 */
export function spacesSeenInPhotos(photos, spaces) {
  const have = new Set((Array.isArray(spaces) ? spaces : []).map((s) => s.category));
  /** @type {Map<string, {category: string, label: string, photoIds: string[]}>} */
  const out = new Map();
  for (const p of Array.isArray(photos) ? photos : []) {
    if (needsReview(p)) continue;
    const label = effectiveLabel(p);
    const category = label ? PHOTO_LABELS[label].space : null;
    if (!label || !category || have.has(category)) continue;
    const row = out.get(category) ?? { category, label, photoIds: [] };
    row.photoIds.push(p.id);
    out.set(category, row);
  }
  return [...out.values()];
}

/**
 * Which space a photo with this label belongs on: the space whose kind comes first in the label's own `helps` list, then its `fits` list, else none.
 * Nothing is guessed when no space fits: the photo stays unassigned and counts for every space.
 * @param {string | null} label
 * @param {Array<{id: string, category: string}>} spaces
 * @returns {string | null} the space's id
 */
export function bestSpaceFor(label, spaces) {
  if (!isPhotoLabel(label)) return null;
  const list = Array.isArray(spaces) ? spaces : [];
  for (const kind of [...PHOTO_LABELS[label].helps, ...(PHOTO_LABELS[label].fits ?? [])]) {
    const hit = list.find((s) => s.category === kind);
    if (hit) return hit.id;
  }
  return null;
}

/**
 * The amenities the photos plainly show (only from photos whose label is settled: the owner's, or a sure guess).
 * @param {PhotoRow[]} photos
 * @returns {string[]} ids from PHOTO_FEATURE_IDS, in the fixed order
 */
export function featuresSeen(photos) {
  const seen = new Set();
  for (const p of Array.isArray(photos) ? photos : []) {
    if (needsReview(p)) continue;
    for (const f of pick(p.features, PHOTO_FEATURE_IDS)) seen.add(f);
    const label = effectiveLabel(p);
    if (label === 'pool') seen.add('private_pool');
    if (label === 'hot_tub') seen.add('hot_tub');
    if (label === 'backyard') seen.add('private_backyard');
    if (label === 'patio') seen.add('private_patio');
  }
  return PHOTO_FEATURE_IDS.filter((id) => seen.has(id));
}

/** The photos worth retaking, each with what is wrong and what to do. @param {PhotoRow[]} photos */
export function retakes(photos) {
  return (Array.isArray(photos) ? photos : []).map((p) => ({ id: p.id, issues: pick(p.issues, PHOTO_ISSUE_IDS) })).filter((x) => x.issues.length);
}

/**
 * The photos to put on a listing of this space, in the order Everyspace suggests: the shot of the space itself first, then the other
 * helpful shots in their fixed order, then anything else given to the space. This order is Everyspace's suggestion, not a site's rule.
 * Photos nobody has labelled, and photos given to another space, are left out. A photo with an issue stays in (the host decides) and is marked.
 * @param {string} category the space's kind
 * @param {string | null} spaceId
 * @param {PhotoRow[]} photos
 * @returns {{photos: Array<{id: string, label: string, name: string, caption: string, cover: boolean, issues: string[]}>, missing: string[]}}
 */
export function photoSetFor(category, spaceId, photos) {
  const wanted = PHOTO_LABEL_IDS.filter((id) => PHOTO_LABELS[id].helps.includes(category)); // the shots worth asking for
  const fits = PHOTO_LABEL_IDS.filter((id) => PHOTO_LABELS[id].helps.includes(category) || PHOTO_LABELS[id].fits?.includes(category)); // every shot that belongs here, in tour order
  // The space's own shot leads: a pool listing opens on the pool, a home on its front.
  const lead = wanted.find((id) => PHOTO_LABELS[id].space === category) ?? wanted[0] ?? null;
  const order = lead ? [lead, ...fits.filter((id) => id !== lead)] : fits;
  // An unsure guess counts only once the host has put the photo on this space themselves.
  const mine = photosFor(Array.isArray(photos) ? photos : [], spaceId).filter((p) => !needsReview(p) || p.space_id === spaceId)
    .map((p) => ({ p, label: effectiveLabel(p) })).filter((x) => x.label);
  const rank = (label) => { const i = order.indexOf(label); return i < 0 ? order.length : i; };
  const kept = mine.filter((x) => rank(x.label) < order.length || x.p.space_id === spaceId)
    .map((x, i) => ({ ...x, i })).sort((a, b) => rank(a.label) - rank(b.label) || a.i - b.i);
  const out = kept.map((x, i) => ({ id: x.p.id, label: /** @type {string} */ (x.label), name: String(x.p.name ?? ''), caption: String(x.p.caption ?? ''), cover: i === 0, issues: pick(x.p.issues, PHOTO_ISSUE_IDS) }));
  const have = new Set(out.map((x) => x.label));
  return { photos: out, missing: wanted.filter((id) => !have.has(id)) };
}

/** What a room is called in a listing's photo tour. Photos that fit no room sit under "Additional photos", as on Airbnb. @param {string} label */
export const tourName = (label) => (label === 'other' || !isPhotoLabel(label) ? 'Additional photos' : PHOTO_LABELS[label].label);

/**
 * A listing's photos as a tour: one group per room, in the order of `photoSetFor`, each group's photos kept in that order too.
 * The very first photo of the tour is the listing's first photo.
 * @param {string} category @param {string | null} spaceId @param {PhotoRow[]} photos
 * @returns {{rooms: Array<{label: string, name: string, photos: ReturnType<typeof photoSetFor>['photos']}>, count: number, missing: string[]}}
 */
export function photoTour(category, spaceId, photos) {
  const set = photoSetFor(category, spaceId, photos);
  /** @type {ReturnType<typeof photoTour>['rooms']} */ const rooms = [];
  for (const p of set.photos) {
    const key = isPhotoLabel(p.label) && p.label !== 'other' ? p.label : 'other';
    let room = rooms.find((r) => r.label === key);
    if (!room) { room = { label: key, name: tourName(key), photos: [] }; rooms.push(room); }
    room.photos.push(p);
  }
  const extra = rooms.findIndex((r) => r.label === 'other'); // "Additional photos" always closes the tour
  if (extra >= 0 && extra < rooms.length - 1) rooms.push(...rooms.splice(extra, 1));
  return { rooms, count: set.photos.length, missing: set.missing };
}
