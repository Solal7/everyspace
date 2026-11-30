import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_CAPABILITIES } from '../data/channel-capabilities.js';
import { SITE_HELP, helpFor } from '../data/site-help.js';

const HELP_HOSTS = {
  airbnb: 'www.airbnb.com',
  vrbo: 'help.vrbo.com',
  booking_com: 'partner.booking.com',
  swimply: 'swimply.zendesk.com',
  peerspace: 'support.peerspace.com',
  hipcamp: 'support.hipcamp.com',
  outdoorsy: 'support.outdoorsy.com',
  rvshare: 'rvshare.my.site.com',
};

test('provides steps for each confirmed calendar direction', () => {
  const coveredChannels = Object.entries(CHANNEL_CAPABILITIES)
    .filter(([, cap]) => cap.calendarExport.value === 'yes' || cap.calendarImport.value === 'yes')
    .map(([channel]) => channel);
  assert.deepEqual(Object.keys(SITE_HELP).sort(), coveredChannels.sort());

  for (const [channel, help] of Object.entries(SITE_HELP)) {
    const cap = CHANNEL_CAPABILITIES[channel];
    assert.equal(help.exportSteps.length > 0, cap.calendarExport.value === 'yes', channel + ' export');
    assert.equal(help.importSteps.length > 0, cap.calendarImport.value === 'yes', channel + ' import');
  }
});

test('each entry has written steps and a dated official source', () => {
  for (const [channel, help] of Object.entries(SITE_HELP)) {
    for (const entries of [help.exportSteps, help.importSteps, help.notes]) {
      assert.ok(Array.isArray(entries), channel);
      for (const sentence of entries) {
        assert.equal(typeof sentence, 'string', channel);
        assert.ok(sentence.trim().length > 0, channel);
      }
    }

    const source = new URL(help.source);
    assert.equal(source.protocol, 'https:', channel);
    assert.equal(source.hostname, HELP_HOSTS[channel], channel);
    assert.match(help.retrieved, /^\d{4}-\d{2}-\d{2}$/, channel);
  }
});

test('helpFor returns the matching entry', () => {
  for (const [channel, help] of Object.entries(SITE_HELP)) {
    assert.equal(helpFor(channel), help);
  }
});

test('helpFor returns null for channels without instructions', () => {
  for (const channel of ['airbnb.example', 'expedia', 'furnished_finder', 'direct', 'other', '__proto__', 'constructor', 'toString', '', null, undefined]) {
    assert.equal(helpFor(channel), null);
  }
});
