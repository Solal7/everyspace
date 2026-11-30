import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHOTO_LABELS, PHOTO_LABEL_IDS, SURE_ENOUGH, isPhotoLabel, labelName, normalizeTag, effectiveLabel, needsReview, photoCoverage, spacesSeenInPhotos, bestSpaceFor,
  PHOTO_FEATURES, PHOTO_FEATURE_IDS, PHOTO_ISSUES, PHOTO_ISSUE_IDS, MODEL_ISSUE_IDS, featuresSeen, retakes, photoSetFor, photoTour, tourName,
} from '../photo-tags.js';
import { FEATURE_KEYS } from '../airbnb-amenities.js';
import { SITE_FIT } from '../listing-kit.js';

test('every label has a name, and every space kind it points at or helps is a real kind', () => {
  const kinds = new Set(Object.keys(SITE_FIT));
  for (const [id, l] of Object.entries(PHOTO_LABELS)) {
    assert.ok(l.label.length > 2, id);
    if (l.space) assert.ok(kinds.has(l.space), `${id} -> ${l.space}`);
    for (const k of [...l.helps, ...(l.fits ?? [])]) assert.ok(kinds.has(k), `${id} helps or fits ${k}`);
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
  assert.deepEqual(normalizeTag({ label: 'pool', confidence: 0.9, caption: 'A pool' }, 'ai'), { label: 'pool', confidence: 0.9, caption: 'A pool', source: 'ai', features: [], issues: [] });
  assert.deepEqual(normalizeTag({ label: 'a spaceship', confidence: 0.99 }, 'ai'), { label: 'other', confidence: 0, caption: '', source: 'ai', features: [], issues: [] });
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

test('every amenity a photo can show is one the asking-rate table knows; every issue says what to do', () => {
  for (const id of PHOTO_FEATURE_IDS) { assert.ok(FEATURE_KEYS.includes(id), id); assert.ok(PHOTO_FEATURES[id].length > 2); }
  for (const id of PHOTO_ISSUE_IDS) { assert.ok(PHOTO_ISSUES[id].label && PHOTO_ISSUES[id].fix.length > 10, id); }
  assert.deepEqual(PHOTO_ISSUE_IDS.filter((id) => !MODEL_ISSUE_IDS.includes(id)), ['small', 'duplicate'], 'the page measures these itself');
});

test('normalizeTag keeps only known features and issues, once each, and none when the label is not known', () => {
  const t = normalizeTag({ label: 'backyard', confidence: 0.9, features: ['fire_pit', 'hot_tub', 'hot_tub', 'moat', 3], issues: ['small', 'dark', 'nope'] }, 'ai');
  assert.deepEqual(t.features, ['hot_tub', 'fire_pit']);
  assert.deepEqual(t.issues, ['dark'], 'a model cannot set "small"');
  const bad = normalizeTag({ label: 'moat', confidence: 0.9, features: ['hot_tub'], issues: ['dark'] }, 'ai');
  assert.deepEqual([bad.label, bad.features, bad.issues], ['other', [], []]);
  assert.deepEqual(normalizeTag({ label: 'pool' }, 'owner').features, []);
});

test('featuresSeen counts settled photos only, and a pool, yard or patio photo counts as that amenity', () => {
  const photos = [
    { id: 'a', ai_label: 'backyard', ai_confidence: 0.9, features: ['hot_tub'] },
    { id: 'b', ai_label: 'pool', ai_confidence: 0.3, features: ['sauna'] }, // unsure: counts for nothing
    { id: 'c', owner_label: 'patio', ai_label: 'kitchen', ai_confidence: 0.2, features: ['bbq', 'helipad'] },
  ];
  assert.deepEqual(featuresSeen(photos), ['hot_tub', 'bbq', 'private_patio', 'private_backyard']);
  assert.deepEqual(featuresSeen([]), []);
  assert.deepEqual(featuresSeen(null), []);
});

test('retakes lists only photos with a known issue', () => {
  assert.deepEqual(retakes([{ id: 'a', issues: ['dark', 'zzz'] }, { id: 'b', issues: [] }, { id: 'c' }]), [{ id: 'a', issues: ['dark'] }]);
});

test('photoSetFor: the shot of the space itself leads, then the other helpful shots; other spaces\' and unlabelled photos stay out', () => {
  const photos = [
    { id: 'k', name: 'k.jpg', ai_label: 'kitchen', ai_confidence: 0.9 },
    { id: 'p2', name: 'p2.jpg', ai_label: 'patio', ai_confidence: 0.9, issues: ['dark'] },
    { id: 'pool', name: 'pool.jpg', owner_label: 'pool', caption: 'The pool' },
    { id: 'u', name: 'u.jpg' },
    { id: 'g', name: 'g.jpg', ai_label: 'garage', ai_confidence: 0.9, space_id: 'garage-1' },
    { id: 'unsure', name: 'm.jpg', ai_label: 'pool', ai_confidence: 0.2 },
    { id: 'mine', name: 'v.jpg', owner_label: 'view', space_id: 'pool-1' },
  ];
  const pool = photoSetFor('pool', 'pool-1', photos);
  assert.deepEqual(pool.photos.map((x) => [x.id, x.cover]), [['pool', true], ['mine', false]], 'a kitchen photo is not for a pool listing; a view put on the pool by the host is');
  assert.deepEqual(pool.missing, []);
  const home = photoSetFor('entire_home', 'home-1', photos);
  assert.deepEqual(home.photos.map((x) => x.id), ['k', 'p2']);
  assert.deepEqual(home.photos[1].issues, ['dark']);
  assert.deepEqual(home.missing, ['front_exterior', 'living_room', 'bedroom', 'bathroom']);
  assert.deepEqual(photoSetFor('other', 'x', photos), { photos: [], missing: [] });
});

// A guest house as its host photographed it for Airbnb: living room, kitchenette, the main room with the bed (four shots),
// bathroom (two), the washer and dryer, then the patio and the hot tub.
const GUEST_HOUSE = [
  { id: 'tub2', name: 'tub-close.jpg', ai_label: 'hot_tub', ai_confidence: 0.95, features: ['hot_tub'] },
  { id: 'lau', name: 'laundry.jpg', ai_label: 'laundry', ai_confidence: 0.9 },
  { id: 'bed1', name: 'bed-1.jpg', ai_label: 'bedroom', ai_confidence: 0.9 },
  { id: 'pat', name: 'patio.jpg', ai_label: 'patio', ai_confidence: 0.9, features: ['hot_tub', 'private_patio'] },
  { id: 'liv', name: 'living.jpg', ai_label: 'living_room', ai_confidence: 0.9 },
  { id: 'bath1', name: 'bath-1.jpg', ai_label: 'bathroom', ai_confidence: 0.9 },
  { id: 'kit', name: 'kitchenette.jpg', ai_label: 'kitchen', ai_confidence: 0.9 },
  { id: 'bed2', name: 'bed-2.jpg', ai_label: 'bedroom', ai_confidence: 0.9 },
  { id: 'misc', name: 'sky.jpg', owner_label: 'other', space_id: 'adu-1' },
  { id: 'bath2', name: 'bath-2.jpg', ai_label: 'bathroom', ai_confidence: 0.9 },
];

test('photoTour groups a listing\'s photos by room in a fixed order, with "Additional photos" last', () => {
  const t = photoTour('adu', 'adu-1', GUEST_HOUSE);
  assert.deepEqual(t.rooms.map((r) => [r.name, r.photos.map((p) => p.id)]), [
    ['Living room', ['liv']], ['Kitchen', ['kit']], ['Bedroom', ['bed1', 'bed2']], ['Bathroom', ['bath1', 'bath2']], ['Laundry area', ['lau']],
    ['Patio or deck', ['pat']], ['Hot tub', ['tub2']], ['Additional photos', ['misc']],
  ]);
  assert.equal(t.count, 10);
  assert.equal(t.rooms[0].photos[0].cover, true, 'the first photo of the tour is the listing\'s first photo');
  assert.equal(t.rooms.flatMap((r) => r.photos).filter((p) => p.cover).length, 1);
  assert.deepEqual(t.missing, ['front_exterior'], 'the front of the home is still worth adding; a patio is shown when there is one but not asked for on a guest house');
  assert.equal(tourName('other'), 'Additional photos'); assert.equal(tourName('laundry'), 'Laundry area'); assert.equal(tourName('nonsense'), 'Additional photos');
  assert.deepEqual(photoTour('adu', 'adu-1', []), { rooms: [], count: 0, missing: ['front_exterior', 'living_room', 'kitchen', 'bedroom', 'bathroom'] });
});

test('a laundry area, a dining area and a hot tub belong on a home\'s listing when there is a photo, but are never asked for', () => {
  for (const id of ['laundry', 'dining_area', 'hot_tub']) { assert.deepEqual(PHOTO_LABELS[id].helps, [], id); assert.ok(PHOTO_LABELS[id].fits.includes('entire_home'), id); }
  const none = photoCoverage('entire_home', 'h', []);
  for (const id of ['laundry', 'dining_area', 'hot_tub']) assert.ok(!none.wanted.includes(id) && !none.missing.includes(id), id);
  assert.equal(bestSpaceFor('laundry', [{ id: 'p', category: 'pool' }, { id: 'h', category: 'entire_home' }]), 'h');
  assert.equal(bestSpaceFor('hot_tub', [{ id: 'g', category: 'garage' }]), null);
  assert.deepEqual(featuresSeen(GUEST_HOUSE), ['hot_tub', 'private_patio'], 'a close-up labelled hot tub counts as having one');
  assert.deepEqual(featuresSeen([{ id: 'x', owner_label: 'hot_tub' }]), ['hot_tub']);
});
