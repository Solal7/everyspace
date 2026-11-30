import test from 'node:test';
import assert from 'node:assert/strict';
import { listingStatus } from '../listing-status.js';

const NAMES = { airbnb: 'Airbnb', vrbo: 'Vrbo', swimply: 'Swimply' };
const AIRBNB = 'https://www.airbnb.com/rooms/123456789';
const VRBO = 'https://www.vrbo.com/123456ha';
const ICAL = 'https://www.airbnb.com/calendar/ical/123456789.ics?s=abc';

test('nothing pasted: "Not detected", which does not claim the place is unlisted', () => {
  for (const v of [undefined, null, '', '   \n ', 42, {}]) {
    const s = listingStatus(v, NAMES);
    assert.equal(s.state, 'none');
    assert.equal(s.headline, 'Not detected');
    assert.deepEqual(s.found, []);
    assert.doesNotMatch(s.detail, /not listed|unlisted|no listing/i);
  }
});

test('a listing link is a certain "listed", named by site', () => {
  const s = listingStatus(AIRBNB, NAMES);
  assert.equal(s.state, 'listed');
  assert.equal(s.headline, 'Already listed on Airbnb');
  assert.equal(s.found[0].channel, 'airbnb');
  assert.equal(s.found[0].listingId, '123456789');
});

test('bare domains and surrounding prose still work', () => {
  assert.equal(listingStatus('airbnb.com/rooms/123456789', NAMES).state, 'listed');
  assert.equal(listingStatus(`Here it is: ${AIRBNB}.`, NAMES).state, 'listed');
});

test('two sites are joined in plain words, repeats counted once', () => {
  const s = listingStatus(`${AIRBNB}\n${VRBO}\n${AIRBNB}`, NAMES);
  assert.equal(s.headline, 'Already listed on Airbnb and Vrbo');
  assert.equal(s.found.length, 2);
});

test('a calendar link alone is "connected", not "listed"', () => {
  const s = listingStatus(ICAL, NAMES);
  assert.equal(s.state, 'calendar_only');
  assert.match(s.headline, /Connected to Airbnb/);
  assert.equal(s.found[0].kind, 'calendar');
});

test('a calendar link next to a listing link is "listed"', () => {
  assert.equal(listingStatus(`${ICAL} ${AIRBNB}`, NAMES).state, 'listed');
});

test('a link we do not know, or a non-listing page, is "unrecognised" and never "listed"', () => {
  for (const v of ['https://example.com/my-place', 'https://www.airbnb.com/', 'https://www.airbnb.com/users/show/123', 'javascript:alert(1)']) {
    const s = listingStatus(v, NAMES);
    assert.notEqual(s.state, 'listed', v);
  }
  assert.equal(listingStatus('https://example.com/my-place', NAMES).state, 'unrecognised');
});

test('a lookalike host is not Airbnb', () => {
  assert.notEqual(listingStatus('https://airbnb.com.evil.example/rooms/123456789', NAMES).state, 'listed');
  assert.notEqual(listingStatus('https://notairbnb.com/rooms/123456789', NAMES).state, 'listed');
});

test('missing site names fall back to the key; huge input is capped; input is not mutated', () => {
  assert.equal(listingStatus(AIRBNB).headline, 'Already listed on airbnb');
  const many = Array.from({ length: 200 }, (_, i) => `https://www.vrbo.com/${100000 + i}ha`).join('\n');
  assert.ok(listingStatus(many, NAMES).found.length <= 12);
  const names = Object.freeze({ ...NAMES });
  assert.doesNotThrow(() => listingStatus(AIRBNB, names));
});
