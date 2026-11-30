import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTruth, score, report, setOf, SURE } from '../../scripts/eval-photo-reader.mjs';
import { PHOTO_LABEL_IDS, PHOTO_FEATURE_IDS, MODEL_ISSUE_IDS } from '../photo-tags.js';

const LISTS = { labels: PHOTO_LABEL_IDS, features: PHOTO_FEATURE_IDS, issues: MODEL_ISSUE_IDS };

test('parseTruth reads a person\'s answers and names every problem instead of guessing', () => {
  const ok = parseTruth('file,label,features,issues\npool-1.jpg,pool,private_pool|hot_tub,\r\nden.jpg, living_room ,fireplace,dark\n\n', LISTS);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.rows, [{ file: 'pool-1.jpg', label: 'pool', features: ['private_pool', 'hot_tub'], issues: [] }, { file: 'den.jpg', label: 'living_room', features: ['fireplace'], issues: ['dark'] }]);
  const bad = parseTruth('file,label,features,issues\na.jpg,castle,,\nb.jpg,pool,moat,\nb.jpg,pool,,\nc.jpg,pool,,,extra\nd.jpg,kitchen,,sticky', LISTS);
  assert.deepEqual(bad.rows.map((r) => r.file), ['b.jpg', 'd.jpg']);
  assert.deepEqual(bad.problems, ['a.jpg: "castle" is not a known label', 'b.jpg: "moat" is not a known feature', 'b.jpg: listed twice', 'could not read the row: c.jpg,pool,,,extra', 'd.jpg: "sticky" is not a known issue']);
  assert.deepEqual(parseTruth('name,what\nx,y', LISTS).problems, ['the first line must be: file,label,features,issues']);
});

test('the two halves are decided by the file name alone, the same every time, and both get photos', () => {
  const names = Array.from({ length: 200 }, (_, i) => `photo-${i}.jpg`);
  const sets = names.map(setOf);
  assert.deepEqual(sets, names.map(setOf));
  const tune = sets.filter((s) => s === 'tune').length;
  assert.ok(tune > 70 && tune < 130, String(tune));
});

test('score: right answers, sure-and-wrong answers, what was mixed up, and amenities said against really there', () => {
  const truth = [
    { file: 'a', label: 'pool', features: ['private_pool', 'hot_tub'], issues: [] },
    { file: 'b', label: 'kitchen', features: [], issues: ['dark'] },
    { file: 'c', label: 'patio', features: ['bbq'], issues: [] },
    { file: 'd', label: 'bedroom', features: [], issues: [] },
    { file: 'not-run', label: 'garage', features: [], issues: [] },
  ];
  const answers = new Map([
    ['a', { label: 'pool', confidence: 0.95, features: ['private_pool'], issues: [] }],
    ['b', { label: 'kitchen', confidence: 0.4, features: [], issues: ['dark', 'cluttered'] }],
    ['c', { label: 'backyard', confidence: 0.9, features: ['bbq', 'fire_pit'], issues: [] }],
    ['d', { label: 'living_room', confidence: 0.3, features: [], issues: [] }],
  ]);
  const s = score(truth, answers);
  assert.equal(s.photos, 4); assert.equal(s.right, 2); assert.equal(s.accuracy, 0.5);
  assert.deepEqual([s.sure, s.sureRight, s.sureWrong], [2, 1, 1], `a guess at ${SURE} or more is "sure"`);
  assert.deepEqual(s.byLabel, { pool: { photos: 1, right: 1 }, kitchen: { photos: 1, right: 1 }, patio: { photos: 1, right: 0 }, bedroom: { photos: 1, right: 0 } });
  assert.deepEqual(s.confusions, [['patio -> backyard', 1], ['bedroom -> living_room', 1]]);
  assert.deepEqual(s.features, { private_pool: { said: 1, there: 1, both: 1 }, hot_tub: { said: 0, there: 1, both: 0 }, bbq: { said: 1, there: 1, both: 1 }, fire_pit: { said: 1, there: 0, both: 0 } });
  assert.deepEqual(s.issues, { dark: { said: 1, there: 1, both: 1 }, cluttered: { said: 1, there: 0, both: 0 } });
  const text = report(s, { input_tokens: 6000, output_tokens: 1000 });
  assert.match(text, /What it shows: 2 of 4 right \(50%\)/);
  assert.match(text, /Sure of itself .* on 2: 1 right, 1 wrong/);
  assert.match(text, /Cost at list price: \$0\.0011, \$0\.00028 a photo/);
  assert.equal(score([], new Map()).accuracy, null);
});
