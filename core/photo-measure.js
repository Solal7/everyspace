// @ts-check
// What plain arithmetic on a photo's pixels can tell, with no model and no network: how bright it is, whether anything in it is in
// focus, and a fingerprint for spotting the same shot twice. It cannot tell what a photo shows (a kitchen from a bathroom): that
// needs a model, see platform/supabase/functions/photo-tag.
// Pure and deterministic. The thresholds were set on test pictures made darker and blurrier on purpose, not on real hosts' photos
// (docs/photos.md), so they are kept cautious: a photo is called dark or blurry only when it is plainly so.

/** The page measures a copy whose longer side is this many pixels. The thresholds below assume it. */
export const MEASURE_SIDE_PX = 512;
/** Dark: the average brightness (0 to 255) is under DARK_MEAN and more than DARK_SHARE of the picture is nearly black. */
export const DARK_MEAN = 50;
export const DARK_SHARE = 0.6;
/** Blurry: even the picture's most detailed parts have edge strength under this. */
export const BLURRY_BELOW = 12;
/** Two fingerprints this many bits apart, or fewer, are treated as the same shot. */
export const SAME_SHOT_BITS = 4;
const TILES = 4;

/**
 * @param {{data: ArrayLike<number>, width: number, height: number}} img RGBA pixels, row by row
 * @returns {{brightness: number, darkShare: number, sharpness: number, hash: string} | null} null when there are too few pixels to say anything
 */
export function measurePixels(img) {
  const w = Math.floor(Number(img?.width)), h = Math.floor(Number(img?.height)), d = img?.data;
  if (!d || !(w >= 16) || !(h >= 16) || d.length < w * h * 4) return null;
  const gray = new Float32Array(w * h);
  let sum = 0, dark = 0;
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const g = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    gray[i] = g; sum += g; if (g < 40) dark++;
  }
  // Edge strength in each of 4 x 4 tiles: the variance of the Laplacian (each pixel against its four neighbours).
  // A sharp photo has crisp edges somewhere, even if most of it is a plain wall; a blurry one has none anywhere.
  const tiles = [];
  for (let ty = 0; ty < TILES; ty++) for (let tx = 0; tx < TILES; tx++) {
    const x0 = Math.max(1, Math.floor((tx * w) / TILES)), x1 = Math.min(w - 1, Math.floor(((tx + 1) * w) / TILES));
    const y0 = Math.max(1, Math.floor((ty * h) / TILES)), y1 = Math.min(h - 1, Math.floor(((ty + 1) * h) / TILES));
    let n = 0, s = 0, s2 = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, l = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i];
      n++; s += l; s2 += l * l;
    }
    tiles.push(n ? s2 / n - (s / n) ** 2 : 0);
  }
  tiles.sort((a, b) => b - a);
  // 8 x 8 average hash: each cell brighter or darker than the whole picture.
  const cells = [];
  for (let cy = 0; cy < 8; cy++) for (let cx = 0; cx < 8; cx++) {
    const x0 = Math.floor((cx * w) / 8), x1 = Math.floor(((cx + 1) * w) / 8), y0 = Math.floor((cy * h) / 8), y1 = Math.floor(((cy + 1) * h) / 8);
    let n = 0, s = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += gray[y * w + x]; n++; }
    cells.push(n ? s / n : 0);
  }
  const mean = cells.reduce((a, b) => a + b, 0) / 64;
  let hash = '';
  for (let i = 0; i < 64; i += 4) hash += ((cells[i] > mean ? 8 : 0) | (cells[i + 1] > mean ? 4 : 0) | (cells[i + 2] > mean ? 2 : 0) | (cells[i + 3] > mean ? 1 : 0)).toString(16);
  // The second most detailed tile, so one tile of sensor noise or a single bright lamp does not pass for focus.
  return { brightness: sum / (w * h), darkShare: dark / (w * h), sharpness: tiles[1], hash };
}

/** @param {ReturnType<typeof measurePixels>} m @returns {string[]} 'dark' and/or 'blurry' (ids from PHOTO_ISSUES) */
export function issuesFromMeasure(m) {
  if (!m) return [];
  const out = [];
  if (m.brightness < DARK_MEAN && m.darkShare > DARK_SHARE) out.push('dark');
  // A nearly black picture has no edges to judge focus by: it is called dark, not blurry.
  if (m.sharpness < BLURRY_BELOW && !out.length) out.push('blurry');
  return out;
}

/** How many of the 64 bits differ, or 64 when either fingerprint is not one. @param {unknown} a @param {unknown} b */
export function hashDistance(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 64;
  let n = 0;
  for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } }
  return n;
}

/** @param {unknown} a @param {unknown} b */
export const sameShot = (a, b) => hashDistance(a, b) <= SAME_SHOT_BITS;
