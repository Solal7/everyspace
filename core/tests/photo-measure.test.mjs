import test from 'node:test';
import assert from 'node:assert/strict';
import { measurePixels, issuesFromMeasure, hashDistance, sameShot, DARK_MEAN, BLURRY_BELOW } from '../photo-measure.js';

/** A w x h RGBA picture from a function giving each pixel's grey level. */
const picture = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const g = f(x, y), i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = g; data[i + 3] = 255; } return { data, width: w, height: h }; };
const checks = picture(256, 192, (x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 210 : 70));
const smooth = picture(256, 192, (x, y) => 90 + (x + y) / 6);

test('a picture with crisp edges is sharp; a smooth one is blurry; brightness is the average', () => {
  const a = measurePixels(checks), b = measurePixels(smooth);
  assert.ok(a.sharpness > BLURRY_BELOW * 10, String(a.sharpness));
  assert.ok(b.sharpness < BLURRY_BELOW, String(b.sharpness));
  assert.ok(Math.abs(a.brightness - 140) < 2);
  assert.deepEqual(issuesFromMeasure(a), []);
  assert.deepEqual(issuesFromMeasure(b), ['blurry']);
});

test('the calibrated threshold catches soft detail while keeping the clearest edges of a plain room', () => {
  const wellLit = { brightness: 125, darkShare: 0.05, hash: '0000000000000000' };
  assert.deepEqual(issuesFromMeasure({ ...wellLit, sharpness: 135 }), ['blurry']);
  assert.deepEqual(issuesFromMeasure({ ...wellLit, sharpness: 181 }), []);
});

test('a nearly black picture is dark, and is not also called blurry; a dim but readable one is neither', () => {
  const black = measurePixels(picture(256, 192, (x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 22 : 6)));
  assert.ok(black.brightness < DARK_MEAN && black.darkShare > 0.9);
  assert.deepEqual(issuesFromMeasure(black), ['dark']);
  const dim = measurePixels(picture(256, 192, (x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 120 : 45)));
  assert.deepEqual(issuesFromMeasure(dim), []);
  const lit = measurePixels(picture(256, 192, (x, y) => (x < 170 && y < 130 ? ((x + y) % 16 < 8 ? 240 : 150) : 10)));
  assert.deepEqual(issuesFromMeasure(lit), [], 'a night shot whose lit part fills almost half the frame is not called dark');
  const speck = measurePixels(picture(256, 192, (x, y) => (x < 100 && y < 80 ? ((x + y) % 16 < 8 ? 240 : 150) : 10)));
  assert.deepEqual(issuesFromMeasure(speck), ['dark'], 'one whose lit part is a sixth of the frame is');
});

test('one sharp corner in a plain picture still counts as in focus only when a second part is sharp too', () => {
  const oneTile = measurePixels(picture(256, 192, (x, y) => (x < 60 && y < 44 ? ((x + y) % 4 < 2 ? 220 : 60) : 128)));
  assert.deepEqual(issuesFromMeasure(oneTile), ['blurry'], 'a single noisy patch does not pass for focus');
  const twoTiles = measurePixels(picture(256, 192, (x, y) => (x < 120 && y < 44 ? ((x + y) % 4 < 2 ? 220 : 60) : 128)));
  assert.deepEqual(issuesFromMeasure(twoTiles), []);
});

test('fingerprints: the same picture a little brighter matches; a different picture does not', () => {
  const half = picture(256, 192, (x) => (x < 128 ? 60 : 200));
  const brighter = picture(256, 192, (x) => (x < 128 ? 75 : 215));
  const other = picture(256, 192, (x, y) => (y < 96 ? 60 : 200));
  const [a, b, c] = [half, brighter, other].map((p) => measurePixels(p).hash);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(hashDistance(a, b), 0); assert.equal(sameShot(a, b), true);
  assert.equal(hashDistance(a, c), 32); assert.equal(sameShot(a, c), false);
  for (const bad of [null, '', 'xyz', a.slice(1)]) { assert.equal(hashDistance(a, bad), 64); assert.equal(sameShot(bad, bad), false); }
});

test('too few pixels, or a broken picture, is not judged at all', () => {
  for (const bad of [null, {}, picture(8, 8, () => 0), { data: new Uint8ClampedArray(10), width: 64, height: 64 }]) assert.equal(measurePixels(bad), null);
  assert.deepEqual(issuesFromMeasure(null), []);
});

test('inputs are not changed and the answer is the same every time', () => {
  const before = checks.data.slice();
  assert.deepEqual(measurePixels(checks), measurePixels(checks));
  assert.deepEqual(checks.data, before);
});
