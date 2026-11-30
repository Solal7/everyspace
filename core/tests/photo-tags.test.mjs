import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHOTO_LABELS, PHOTO_LABEL_IDS, SURE_ENOUGH, isPhotoLabel, labelName, normalizeTag, effectiveLabel, needsReview, photoCoverage, spacesSeenInPhotos, bestSpaceFor,
} from '../photo-tags.js';
import { SITE_FIT } from '../listing-kit.js';

test('every label has a name, and every space kind it points at or helps is a real kind', () => {
  const kinds = new Set(Object.keys(SITE_FIT));
  for (const [id, l] of Object.entries(PHOTO_LABELS)) {
    assert.ok(l.label.length > 2, id);
    if (l.space) assert.ok(kinds.has(l.space), `${id} -> ${l.space}`);
    for (const k of l.helps) assert.ok(kinds.has(k), `${id} helps ${k}`);
  }
  assert.ok(PHOTO_LABEL_IDS.includes('other'));
});

test('isPhotoLabel and labelName accept only known labels', () => {
  assert.equal(isPhotoLabel('pool'), true);
  for (const v of ['Pool', 'toString', '__proto__', '', null, undefined, 7, {}]) assert.equal(isPhotoLabel(v), false, String(v));
  assert.equal(labelName('backyard'), 'Backyard');
  assert.equal(labelName('nope'), 'Something else');
});

test('normalizeTag: unknown labels become "other" with no confidence; numbers are clamped; text is cleaned and capped', () => {
  assert.deepEqual(normalizeTag({ label: 'pool', confidence: 0.9, caption: 'A pool' }, 'ai'), { label: 'pool', confidence: 0.9, caption: 'A pool', source: 'ai' });
  assert.deepEqual(normalizeTag({ label: 'a spaceship', confidence: 0.99 }, 'ai'), { label: 'other', confidence: 0, caption: '', source: 'ai' });
  assert.equal(normalizeTag({ label: 'pool', confidence: 7 }, 'ai').confidence, 1);
  assert.equal(normalizeTag({ label: 'pool', confidence: -3 }, 'ai').confidence, 0);
  assert.equal(normalizeTag({ label: 'pool', confidence: 'high' }, 'ai').confidence, 0);
  assert.equal(normalizeTag({ label: 'pool', confidence: 0.2 }, 'owner').confidence, 1, 'the owner is always sure');
  const c = normalizeTag({ label: 'pool', confidence: 1, caption: `x\n\u0000  ${'y'.repeat(500)}` }, 'ai').caption;
  assert.ok(c.length <= 140 && !/[\n\u0000]/.test(c));
  for (const raw of [null, undefined, 5, 'pool', []]) assert.equal(normalizeTag(raw, 'ai').label, 'other');
});

test('the owner always wins over the model', () => {
  assert.equal(effectiveLabel({ id: 'a', ai_label: 'pool', owner_label: 'backyard' }), 'backyard');
  assert.equal(effectiveLabel({ id: 'a', ai_label: 'pool' }), 'pool');
  assert.equal(effectiveLabel({ id: 'a', ai_label: 'junk' }), null);
  assert.equal(effectiveLabel({ id: 'a' }), null);
  assert.equal(needsReview({ id: 'a', ai_label: 'pool', ai_confidence: 0.2, owner_label: 'pool' }), false);
});

test('needsReview: a model guess below the line, or no guess at all, asks the owner', () => {
  assert.equal(needsReview({ id: 'a', ai_label: 'pool', ai_confidence: SURE_ENOUGH }), false);
  assert.equal(needsReview({ id: 'a', ai_label: 'pool', ai_confidence: SURE_ENOUGH - 0.01 }), true);
  assert.equal(needsReview({ id: 'a' }), true);
  assert.equal(needsReview({ id: 'a', ai_label: 'pool' }), true, 'no confidence is not confidence');
});

test('photoCoverage: what helps a pool listing, what is there, what is missing; unassigned photos count for every space', () => {
  const none = photoCoverage('pool', 's1', []);
  assert.deepEqual(none.wanted, ['pool']); assert.deepEqual(none.missing, ['pool']);
  const some = photoCoverage('pool', 's1', [{ id: 'p', owner_label: 'pool' }]);
  assert.deepEqual(some.missing, []); assert.deepEqual(some.have, ['pool']);
  const other = photoCoverage('pool', 's1', [{ id: 'p', space_id: 's2', owner_label: 'pool' }]);
  assert.deepEqual(other.missing, ['pool'], "another space's photo does not count");
  const home = photoCoverage('entire_home', 's1', [{ id: 'p', owner_label: 'kitchen' }, { id: 'q', ai_label: 'bedroom', ai_confidence: 0.1 }]);
  assert.ok(home.have.includes('kitchen') && home.have.includes('bedroom') && home.missing.includes('bathroom'));
  assert.deepEqual(photoCoverage('other', 's1', []).wanted, []);
  assert.deepEqual(photoCoverage('nope', 's1', null).wanted, []);
});

test('spacesSeenInPhotos: a sure photo of a pool offers a pool; unsure ones, kinds already added, and rooms do not', () => {
  const photos = [
    { id: '1', ai_label: 'pool', ai_confidence: 0.95 },
    { id: '2', ai_label: 'pool', ai_confidence: 0.9 },
    { id: '3', ai_label: 'backyard', ai_confidence: 0.3 },
    { id: '4', owner_label: 'garage' },
    { id: '5', ai_label: 'kitchen', ai_confidence: 0.99 },
  ];
  const seen = spacesSeenInPhotos(photos, [{ category: 'garage' }]);
  assert.deepEqual(seen, [{ category: 'pool', label: 'pool', photoIds: ['1', '2'] }]);
  assert.deepEqual(spacesSeenInPhotos(photos, [{ category: 'garage' }, { category: 'pool' }]), []);
  assert.deepEqual(spacesSeenInPhotos(null, null), []);
});

test('inputs are never mutated', () => {
  const photos = Object.freeze([Object.freeze({ id: '1', ai_label: 'pool', ai_confidence: 0.9 })]);
  const spaces = Object.freeze([Object.freeze({ category: 'garage' })]);
  assert.doesNotThrow(() => { spacesSeenInPhotos(photos, spaces); photoCoverage('pool', 's', photos); });
});

test('bestSpaceFor: the first space the label helps; nothing is guessed when none fits', () => {
  const spaces = [{ id: 'h', category: 'entire_home' }, { id: 'p', category: 'pool' }, { id: 'b', category: 'backyard' }];
  assert.equal(bestSpaceFor('pool', spaces), 'p');
  assert.equal(bestSpaceFor('kitchen', spaces), 'h');
  assert.equal(bestSpaceFor('patio', spaces), 'b', 'a patio helps a backyard first');
  assert.equal(bestSpaceFor('garage', spaces), null);
  assert.equal(bestSpaceFor('view', spaces), null);
  assert.equal(bestSpaceFor('nope', spaces), null);
  assert.equal(bestSpaceFor('pool', null), null);
});
