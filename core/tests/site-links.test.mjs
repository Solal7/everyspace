import test from 'node:test';
import assert from 'node:assert/strict';
import { recogniseLink, splitPasted } from '../site-links.js';

const listings = [
  ['airbnb', 'https://www.airbnb.com/rooms/123456789012345678?source_impression_id=example', '123456789012345678'],
  ['vrbo', 'https://www.vrbo.com/123456ha', '123456'],
  ['booking_com', 'https://www.booking.com/hotel/us/example-guest-house.en-gb.html?aid=123', 'example-guest-house'],
  ['expedia', 'https://www.expedia.com/Example-Hotels-Guest-House.h123456.Hotel-Information', '123456'],
  ['furnished_finder', 'https://www.furnishedfinder.com/property/123456_2', '123456_2'],
  ['swimply', 'https://swimply.com/pooldetails/12345', '12345'],
  ['peerspace', 'https://www.peerspace.com/pages/listings/0123456789abcdef01234567', '0123456789abcdef01234567'],
  ['neighbor', 'https://www.neighbor.com/storage-units/rentals/12345', '12345'],
  ['spothero', 'https://spothero.com/facility/12345', '12345'],
  ['sniffspot', 'https://www.sniffspot.com/listings/example-ca/example-private-dog-park-12345', '12345'],
  ['hipcamp', 'https://www.hipcamp.com/en-US/land/california-example-camp-a1b2c3d4', 'a1b2c3d4'],
  ['getmyboat', 'https://www.getmyboat.com/trips/aB12cD34/', 'aB12cD34'],
  ['outdoorsy', 'https://www.outdoorsy.com/rv-rental/example_ca/2020_example_camper_12345-listing', '12345'],
  ['rvshare', 'https://rvshare.com/rvs/details/123456', '123456'],
  ['craigslist', 'https://losangeles.craigslist.org/wst/prk/d/example-parking-spot/7123456789.html', '7123456789'],
  ['facebook', 'https://m.facebook.com/marketplace/item/123456789012345/?ref=share', '123456789012345'],
];

for (const [channel, url, listingId] of listings) {
  test('recognises a listing for ' + channel, () => {
    assert.deepEqual(recogniseLink(url), { kind: 'listing', channel, listingId, url });
  });
}

test('recognises regional, custom and alternate direct listing links', () => {
  const cases = [
    ['  WWW.Airbnb.CO.UK/rooms/12345/  ', 'airbnb', '12345', 'https://www.airbnb.co.uk/rooms/12345/'],
    ['https://airbnb.com/h/example-guesthouse', 'airbnb', 'example-guesthouse'],
    ['https://vrbo.com/en-ca/p12345vb', 'vrbo', '12345'],
    ['https://booking.com/hotel/fr/example.html', 'booking_com', 'example'],
    ['https://www.expedia.ca/Hotel.h12345.Hotel-Information', 'expedia', '12345'],
    ['https://peerspace.com/l/example-space', 'peerspace', 'example-space'],
    ['https://peerspace.com/fr/pages/listings/0123456789abcdef01234567', 'peerspace', '0123456789abcdef01234567'],
    ['https://spothero.com/search?spot-id=12345', 'spothero', '12345'],
    ['https://neighbor.com/listing/12345', 'neighbor', '12345'],
    ['https://losangeles.craigslist.org/apa/d/example-home/7123456789.html', 'craigslist', '7123456789'],
  ];
  for (const [text, channel, listingId, url = text] of cases) {
    assert.deepEqual(recogniseLink(text), { kind: 'listing', channel, listingId, url });
  }
});

test('recognises calendar links and preserves their query tokens', () => {
  const cases = [
    ['https://www.airbnb.com/calendar/ical/12345.ics?s=example%2Btoken&x=1', 'airbnb', '12345'],
    ['https://www.vrbo.com/icalendar/abc.ICS?nonTentative', 'vrbo', null],
    ['https://ical.booking.com/v1/export?t=example', 'booking_com', null],
    ['webcal://example.test/calendar/opaque-feed?token=abc%2F123', null, null],
    ['https://example.test/dates.ics?use=host', null, null],
  ];
  for (const [url, channel, listingId] of cases) {
    assert.deepEqual(recogniseLink(url), { kind: 'calendar', channel, listingId, url });
  }
  const url = 'https://www.airbnb.com/rooms/12345?next=%2Fcalendar.ics';
  assert.deepEqual(recogniseLink(url), { kind: 'listing', channel: 'airbnb', listingId: '12345', url });
});

test('recognises profiles without treating a profile ID as a listing ID', () => {
  for (const [url, channel] of [
    ['https://www.airbnb.com/users/show/12345', 'airbnb'],
    ['https://www.airbnb.com/users/host/12345', 'airbnb'],
    ['https://www.facebook.com/profile.php?id=12345', 'facebook'],
    ['https://facebook.com/marketplace/profile/12345/', 'facebook'],
    ['https://facebook.com/people/Example-Host/12345', 'facebook'],
  ]) {
    assert.deepEqual(recogniseLink(url), { kind: 'profile', channel, listingId: null, url });
  }
});

test('leaves directory pages, dashboards and unresolved share links unknown', () => {
  for (const [url, channel] of [
    ['https://www.airbnb.com/slink/example', 'airbnb'],
    ['https://www.airbnb.com/rooms/123/edit', 'airbnb'],
    ['https://www.vrbo.com/en-gb/', 'vrbo'],
    ['https://www.spothero.com/search?query=example', 'spothero'],
    ['https://www.sniffspot.com/listings/example-ca', 'sniffspot'],
    ['https://www.facebook.com/marketplace/losangeles/', 'facebook'],
    ['https://www.facebook.com/share/example', 'facebook'],
    ['https://www.example.test/rooms/12345', null],
    ['https://airbnb.com.example.test/rooms/12345', null],
    ['https://fakeairbnb.com/rooms/12345', null],
    ['https://example.test/?url=https://www.airbnb.com/rooms/1', null],
  ]) {
    assert.deepEqual(recogniseLink(url), { kind: 'unknown', channel, listingId: null, url });
  }
});

test('rejects invalid URLs, credentials and non-web schemes', () => {
  for (const input of [
    '', undefined, null, 'a listing', 'https://', 'https:///airbnb.com/rooms/1',
    'https://airbnb.com:99999/rooms/1', 'https://airbnb.com/rooms/\n1',
    'https://airbnb.com\\rooms\\1', 'https://airbnb.com@outside.test/rooms/1',
    'https://user:password@airbnb.com/rooms/1', 'https://@airbnb.com/rooms/1',
    'javascript:alert(1)', 'ftp://facebook.com/marketplace/item/12345',
  ]) {
    assert.deepEqual(recogniseLink(input), { kind: 'unknown', channel: null, listingId: null, url: null });
  }
});

test('finds links in prose, adjacent comma-separated lists and Markdown', () => {
  const text = [
    'Parking <https://spothero.com/facility/42>.',
    'Cabin:https://vrbo.com/12345,https://www.airbnb.com/rooms/12',
    '[Other yard](https://www.sniffspot.com/listings/example-ca/example-yard-12345).',
    'Quoted “www.booking.com/hotel/us/example.en-us.html”, or (rvshare.com/rvs/details/100).',
    'www.rvshare.com/rvs/details/100,www.neighbor.com/listing/42',
    'Repeat https://vrbo.com/12345.',
  ].join('\r\n');
  assert.deepEqual(splitPasted(text), [
    'https://spothero.com/facility/42',
    'https://vrbo.com/12345',
    'https://www.airbnb.com/rooms/12',
    'https://www.sniffspot.com/listings/example-ca/example-yard-12345',
    'www.booking.com/hotel/us/example.en-us.html',
    'rvshare.com/rvs/details/100',
    'www.rvshare.com/rvs/details/100',
    'www.neighbor.com/listing/42',
    'https://vrbo.com/12345',
  ]);
});

test('keeps balanced parentheses, escaped text and commas inside a feed URL', () => {
  const feed = 'webcal://calendar.example/tenant(1).ics?token=a+b%2Fc==&ids=1,2,3';
  assert.deepEqual(splitPasted('Feed (' + feed + '), thanks.'), [feed]);
  const punctuatedToken = 'https://example.test/calendar.ics?token=example!,';
  assert.deepEqual(splitPasted(punctuatedToken), [punctuatedToken]);
});

test('ignores emails, prose and rejected protocols when splitting', () => {
  assert.deepEqual(splitPasted('Email owner@airbnb.com. ftp://www.vrbo.com/1 and https:///invalid. https://name@airbnb.com/rooms/1'), []);
  assert.deepEqual(splitPasted('  '), []);
  assert.deepEqual(splitPasted(null), []);
});

test('classifies inputs synchronously without fetching them', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('pasted links must never be fetched');
  });
  for (const [, url] of listings) {
    assert.equal(recogniseLink(url).kind, 'listing');
    assert.deepEqual(splitPasted('Listing ' + url), [url]);
  }
  assert.equal(fetch.mock.callCount(), 0);
});
