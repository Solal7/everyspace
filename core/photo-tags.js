// @ts-check
// What a photo shows. One fixed list of labels is shared by the page, the photo-reading function and the tests, so a label
// that comes back from an AI model is only ever one of these. The owner's choice always wins over the model's.
// Pure and deterministic: nothing is fetched, the clock is not read, inputs are not mutated.
//
// The "shots that help" lists below are Everyspace's own suggestions of what to photograph. They are not any site's rules.

/**
 * `space` is the kind of space a photo of this label points at (so a photo of a pool can offer "add the pool"); null when it points at none.
 * `helps` lists the kinds of space whose listing is better with such a photo.
 * @type {Readonly<Record<string, {label: string, hint: string, space: string | null, helps: readonly string[]}>>}
 */
export const PHOTO_LABELS = Object.freeze({
  front_exterior: { label: 'Front of the home', hint: 'The street view guests arrive to', space: null, helps: ['entire_home', 'adu'] },
  living_room: { label: 'Living room', hint: 'Where guests sit', space: null, helps: ['entire_home', 'private_room', 'adu', 'studio'] },
  kitchen: { label: 'Kitchen', hint: 'Counters, stove and fridge', space: null, helps: ['entire_home', 'adu'] },
  bedroom: { label: 'Bedroom', hint: 'The bed and the room around it', space: null, helps: ['entire_home', 'private_room', 'adu'] },
  bathroom: { label: 'Bathroom', hint: 'Shower or tub, sink', space: null, helps: ['entire_home', 'private_room', 'adu'] },
  backyard: { label: 'Backyard', hint: 'The open yard, lawn or garden', space: 'backyard', helps: ['backyard'] },
  patio: { label: 'Patio or deck', hint: 'Seating, shade, a grill', space: null, helps: ['backyard', 'entire_home'] },
  pool: { label: 'Pool', hint: 'The whole pool and the deck around it', space: 'pool', helps: ['pool'] },
  garage: { label: 'Garage', hint: 'Walls, door and floor, with the room it gives', space: 'garage', helps: ['garage'] },
  driveway_parking: { label: 'Driveway or parking spot', hint: 'The spot and how a car gets in', space: 'parking_spot', helps: ['parking_spot'] },
  storage: { label: 'Storage space', hint: 'The room itself, empty, with the door', space: 'storage', helps: ['storage'] },
  studio: { label: 'Studio or open room', hint: 'The whole room, from two corners', space: 'studio', helps: ['studio'] },
  view: { label: 'View', hint: 'What guests can see from the space', space: null, helps: [] },
  other: { label: 'Something else', hint: '', space: null, helps: [] },
});

export const PHOTO_LABEL_IDS = Object.freeze(Object.keys(PHOTO_LABELS));

/** A model's guess below this is shown as "check this one", never as settled. */
export const SURE_ENOUGH = 0.6;

/** @param {unknown} id @returns {id is string} */
export const isPhotoLabel = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PHOTO_LABELS, id);

/** @param {string} id */
export const labelName = (id) => (isPhotoLabel(id) ? PHOTO_LABELS[id].label : PHOTO_LABELS.other.label);

/**
 * @typedef {{label: string, confidence: number, caption: string, source: 'ai' | 'owner'}} PhotoTag
 * @typedef {{id: string, space_id?: string | null, ai_label?: string | null, ai_confidence?: number | null, owner_label?: string | null}} PhotoRow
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
  return { label: known ? /** @type {string} */ (r.label) : 'other', confidence, caption, source };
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
 * Which space a photo with this label belongs on: the space whose kind comes first in the label's own `helps` list, else none.
 * Nothing is guessed when no space fits: the photo stays unassigned and counts for every space.
 * @param {string | null} label
 * @param {Array<{id: string, category: string}>} spaces
 * @returns {string | null} the space's id
 */
export function bestSpaceFor(label, spaces) {
  if (!isPhotoLabel(label)) return null;
  const list = Array.isArray(spaces) ? spaces : [];
  for (const kind of PHOTO_LABELS[label].helps) {
    const hit = list.find((s) => s.category === kind);
    if (hit) return hit.id;
  }
  return null;
}
