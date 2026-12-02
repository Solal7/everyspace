import test from 'node:test';
import assert from 'node:assert/strict';
import { insuranceCard, DISCLAIMER } from '../insurance.js';
import { CATEGORY_USE, PLATFORM_HELP } from '../data/insurance-referrals.js';

const BANNED = /(\bpartner|recommend|\bbest\b|endorse|approved|preferred|you are covered|you're covered|is covered|will be covered|guarantee|!|\$\d|per month|per year|cheapest|save \d+)/i;
const text = (c) => [c.title, c.body, ...c.points, ...c.links.map((l) => l.label)].join('\n');
const combos = [
  { category: 'entire_home', unit: 'night', channel: 'airbnb' }, { category: 'pool', unit: 'hour', channel: 'swimply' },
  { category: 'parking_spot', unit: 'day', channel: 'spothero' }, { category: 'garage_storage', unit: 'month', channel: 'neighbor' },
  { category: 'backyard', unit: 'hour', channel: 'peerspace' }, { category: 'adu', channel: 'vrbo' }, { category: 'private_room', channel: 'booking_com' },
  { unit: 'hour' }, { unit: 'month' }, {}, { category: 'nonsense', channel: 'nonsense' }, undefined,
];

test('every card has the disclaimer and no partner, advice or price wording', () => {
  for (const i of combos) {
    const c = insuranceCard(i);
    assert.equal(c.disclaimer, DISCLAIMER);
    assert.match(c.disclaimer, /not insurance advice/i);
    assert.match(c.disclaimer, /receives nothing/i);
    assert.match(c.disclaimer, /general information/i);
    assert.doesNotMatch(text(c), BANNED, JSON.stringify(i));
    assert.ok(c.title && c.body && c.points.length >= 3);
    for (const p of c.points) assert.doesNotMatch(p, /^(you should|you must|buy|get a policy)/i);
  }
});

test('links are https, unverified, and carry no insurer names or tracking', () => {
  for (const i of combos) {
    for (const l of insuranceCard(i).links) {
      assert.match(l.url, /^https:\/\/[a-z0-9.-]+(\/[\w\-/]*)?$/i, l.url);
      assert.equal(l.verified, false); assert.equal(l.checkedOn, null);
      assert.ok(['platform_help', 'regulator_info', 'consumer_info'].includes(l.kind));
      assert.ok(!/[?#]/.test(l.url));
    }
  }
  for (const l of Object.values(PLATFORM_HELP)) { assert.equal(l.verified, false); assert.equal(l.checkedOn, null); }
});

test('the platform link appears first for a known channel, and the regulator page is always there', () => {
  const c = insuranceCard({ category: 'pool', channel: 'swimply' });
  assert.equal(c.links[0].kind, 'platform_help');
  assert.ok(c.links.some((l) => /naic\.org/.test(l.url)));
  assert.ok(insuranceCard({}).links.every((l) => l.kind !== 'platform_help'));
});

test('the card fits the kind of use', () => {
  assert.match(insuranceCard({ category: 'entire_home' }).title, /guest stays/i);
  assert.match(insuranceCard({ category: 'pool' }).title, /day use/i);
  assert.match(insuranceCard({ category: 'garage_storage' }).title, /parking and storage/i);
  assert.match(insuranceCard({ unit: 'hour' }).title, /day use/i);
  for (const k of Object.keys(CATEGORY_USE)) assert.ok(insuranceCard({ category: k }).title);
});

test('output is a copy: changing it does not change later cards', () => {
  const a = insuranceCard({ category: 'pool', channel: 'swimply' });
  a.points.push('x'); a.links[0].url = 'https://evil.test'; a.links.pop();
  const b = insuranceCard({ category: 'pool', channel: 'swimply' });
  assert.ok(!b.points.includes('x')); assert.notEqual(b.links[0].url, 'https://evil.test'); assert.equal(b.links.length, 3);
});
