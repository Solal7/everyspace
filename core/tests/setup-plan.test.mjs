import test from 'node:test';
import assert from 'node:assert/strict';
import { planSetup, CONNECT_ORDER } from '../setup-plan.js';

const home = { id: 'h', category: 'entire_home' };
const pool = { id: 'p', category: 'pool' };
const step = (plan, id) => plan.steps.find((s) => s.id === id);

test('a brand new place with nothing known: ask about existing sites first, then photos, then sites', () => {
  const plan = planSetup({ spaces: [home], listings: [], imports: [], photos: [] });
  assert.deepEqual(plan.steps.map((s) => s.id), ['connect', 'photos', 'sites']);
  assert.equal(step(plan, 'connect').state, 'ask');
  assert.equal(plan.current, 'connect');
});

test('an existing Airbnb listing is connected before anything else, whatever the order it was added in', () => {
  const plan = planSetup({
    spaces: [home, pool],
    listings: [{ space_id: 'p', channel: 'swimply' }, { space_id: 'h', channel: 'vrbo' }, { space_id: 'h', channel: 'airbnb' }],
    imports: [], photos: [],
  });
  const c = step(plan, 'connect');
  assert.equal(c.state, 'todo');
  assert.deepEqual(c.items.map((i) => i.channel), ['airbnb', 'vrbo', 'swimply'], 'Airbnb, then Vrbo, then the rest');
  assert.equal(plan.current, 'connect');
  assert.equal(CONNECT_ORDER[0], 'airbnb');
});

test('a listing with its calendar link is connected; the next step is photos', () => {
  const plan = planSetup({ spaces: [home], listings: [{ space_id: 'h', channel: 'airbnb' }], imports: [{ space_id: 'h', channel: 'airbnb' }], photos: [] });
  assert.equal(step(plan, 'connect').state, 'done');
  assert.equal(plan.current, 'photos');
  assert.equal(step(plan, 'photos').state, 'todo');
});

test('saying "not listed anywhere" ends the connect step, and only that one', () => {
  const plan = planSetup({ spaces: [home], listings: [], imports: [], photos: [], skipped: ['connect'] });
  assert.equal(step(plan, 'connect').state, 'done');
  assert.equal(plan.current, 'photos');
  assert.equal(step(planSetup({ spaces: [home], listings: [], imports: [], photos: [], skipped: ['photos'] }), 'connect').state, 'ask');
});

test('photos: todo with none, partial while a helpful shot is missing, done when covered', () => {
  const base = { spaces: [pool], listings: [{ space_id: 'p', channel: 'swimply' }], imports: [{ space_id: 'p', channel: 'swimply' }] };
  assert.equal(step(planSetup({ ...base, photos: [] }), 'photos').state, 'todo');
  const partial = planSetup({ ...base, spaces: [home, pool], photos: [{ id: '1', owner_label: 'pool' }] });
  assert.equal(step(partial, 'photos').state, 'partial');
  assert.equal(partial.current, 'photos');
  assert.ok(step(partial, 'photos').items.some((i) => i.spaceId === 'h' && i.missing.includes('kitchen')));
  const done = planSetup({ ...base, photos: [{ id: '1', owner_label: 'pool' }] });
  assert.equal(step(done, 'photos').state, 'done');
});

test('sites: spaces on no site get up to three suggestions that suit them (a pool suggests Swimply)', () => {
  const plan = planSetup({ spaces: [pool], listings: [], imports: [], photos: [], skipped: ['connect'] });
  const s = step(plan, 'sites');
  assert.equal(s.state, 'todo');
  assert.equal(s.items[0].sites[0], 'swimply');
  assert.ok(s.items[0].sites.length <= 3);
});

test('everything finished: no current step, all three done', () => {
  const plan = planSetup({
    spaces: [pool], listings: [{ space_id: 'p', channel: 'swimply' }], imports: [{ space_id: 'p', channel: 'swimply' }], photos: [{ id: '1', owner_label: 'pool' }],
  });
  assert.equal(plan.current, null); assert.equal(plan.doneCount, 3);
});

test('listings of removed spaces, archived listings, and junk input are ignored', () => {
  const plan = planSetup({ spaces: [home], listings: [{ space_id: 'gone', channel: 'airbnb' }, { space_id: 'h', channel: 'vrbo', status: 'archived' }], imports: null, photos: undefined });
  assert.equal(step(plan, 'connect').state, 'ask');
  assert.doesNotThrow(() => planSetup(null));
  assert.equal(planSetup(undefined).current, 'connect');
});

test('inputs are never mutated', () => {
  const input = Object.freeze({ spaces: Object.freeze([home]), listings: Object.freeze([Object.freeze({ space_id: 'h', channel: 'airbnb' })]), imports: Object.freeze([]), photos: Object.freeze([]) });
  assert.doesNotThrow(() => planSetup(input));
});
