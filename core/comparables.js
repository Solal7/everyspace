// @ts-check
// Pick comparable listings from rows shaped like Inside Airbnb's listings.csv (or rows a host pasted with the same column names).
// Pure and deterministic: no network, no clock, inputs never mutated. Same room type, bedrooms within 1, within N km, nearest first.

export const DEFAULT_MAX_KM = 3;
export const DEFAULT_LIMIT = 30;
export const EARTH_RADIUS_KM = 6371.0088;

/** @typedef {{id: string, name: string, roomType: string, bedrooms: number|null, price: number|null, minNights: number|null, rating: number|null, reviews: number|null,
 *   responseTime: string|null, amenities: string[], photoCount: number|null, lat: number, lon: number, distanceKm: number}} Comparable */

const rad = (/** @type {number} */ d) => (d * Math.PI) / 180;

/** Great-circle distance in km. @param {number} lat1 @param {number} lon1 @param {number} lat2 @param {number} lon2 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** "$1,234.00" or 1234 -> 1234. Null for anything else or a price of 0 or less. @param {unknown} v */
export function parsePrice(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\$?\s*\d[\d,]*(\.\d+)?\s*$/.test(v) ? Number(v.replace(/[$,\s]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const num = (/** @type {unknown} */ v) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };
const str = (/** @type {unknown} */ v, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Amenities arrive as a JSON list in a string (Inside Airbnb) or as an array. @param {unknown} v */
function amenityList(v) {
  let a = v;
  if (typeof v === 'string') { try { a = JSON.parse(v); } catch { a = []; } }
  return Array.isArray(a) ? a.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, 150) : [];
}

/**
 * @param {any[]} rows Inside-Airbnb-shaped rows
 * @param {{roomType: string, bedrooms: number, lat: number, lon: number, maxKm?: number, limit?: number, excludeId?: string}} q
 * @returns {Comparable[]} nearest first (ties by id)
 */
export function selectComparables(rows, q) {
  const maxKm = typeof q.maxKm === 'number' && q.maxKm > 0 ? q.maxKm : DEFAULT_MAX_KM;
  const limit = Number.isInteger(q.limit) && /** @type {number} */ (q.limit) > 0 ? /** @type {number} */ (q.limit) : DEFAULT_LIMIT;
  if (!Array.isArray(rows) || !Number.isFinite(q.lat) || !Number.isFinite(q.lon) || !Number.isFinite(q.bedrooms)) return [];
  /** @type {Comparable[]} */ const out = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const lat = num(r.latitude ?? r.lat), lon = num(r.longitude ?? r.lon);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const roomType = str(r.room_type ?? r.roomType);
    if (roomType.toLowerCase() !== String(q.roomType).toLowerCase()) continue;
    const bedrooms = num(r.bedrooms);
    if (bedrooms === null || Math.abs(bedrooms - q.bedrooms) > 1) continue;
    const id = str(String(r.id ?? ''), 40);
    if (!id || id === q.excludeId) continue;
    const distanceKm = haversineKm(q.lat, q.lon, lat, lon);
    if (distanceKm > maxKm) continue;
    out.push({
      id, name: str(r.name), roomType, bedrooms, price: parsePrice(r.price), minNights: num(r.minimum_nights ?? r.minNights),
      rating: num(r.review_scores_rating ?? r.rating), reviews: num(r.number_of_reviews ?? r.reviews), responseTime: str(r.host_response_time ?? r.responseTime, 60) || null,
      amenities: amenityList(r.amenities), photoCount: num(r.photoCount ?? r.photo_count), lat, lon, distanceKm: Math.round(distanceKm * 1000) / 1000,
    });
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, limit);
}
