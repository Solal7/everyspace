// Fake request, response and fetch for the handler tests. No test ever makes a real network call.
export function fakeReq({ method = 'POST', headers = {}, body, ip = '1.2.3.4' } = {}) {
  return { method, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), body, socket: { remoteAddress: ip } };
}
export function fakeRes() {
  const res = { statusCode: 200, headers: {}, body: '', ended: false,
    setHeader(k, v) { res.headers[k.toLowerCase()] = v; },
    end(b) { res.body = b ?? ''; res.ended = true; } };
  Object.defineProperty(res, 'json', { get: () => (res.body ? JSON.parse(res.body) : null) });
  return res;
}
/** A fetch that records calls and answers from a function. @param {(url: string, init: any) => any} answer */
export function fakeFetch(answer) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    const a = await answer(String(url), init);
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body, text: async () => JSON.stringify(a.body) };
  };
  f.calls = calls;
  return f;
}
export const B64 = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo'; // base64 text with no padding, so it can be repeated
export const claudeReply = (obj, extra = {}) => ({ status: 200, body: { id: 'msg_x', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }], ...extra } });
export const TODAY = '2026-12-01';

export const inputs = {
  receipt: { file: { mediaType: 'image/png', data: B64 + B64 }, propertyId: 'p1' },
  optimizer: { channels: ['airbnb', 'peerspace'], category: 'entire_home', city: 'Los Angeles', title: 'Sunny guest house', description: 'A quiet guest house with a garden. Sleeps 4 and has a hot tub.',
    features: ['hot tub', 'garden'], photos: [{ label: 'kitchen', issues: ['dark'] }, { label: 'bedroom', issues: [] }, { label: 'living_room', issues: ['blurry'] }] },
  competitors: { listing: { roomType: 'Entire home/apt', bedrooms: 2, price: 180, minNights: 3, photoCount: 8, features: ['Wifi'], responseHours: 24 },
    source: { label: 'Inside Airbnb, Los Angeles, 2026-09', kind: 'inside_airbnb' },
    comparables: [0, 1, 2, 3, 4].map((i) => ({ id: `r${i}`, price: 120 + i * 15, bedrooms: 2, minNights: 2 + (i % 2), photoCount: 12 + i, responseTime: 'within an hour', amenities: ['Wifi', 'Hot tub'], distanceKm: 0.5 + i / 10 })) },
  gap: { gap: { start: '2026-12-05', end: '2026-12-08', nights: 3, kind: 'midweek', spaceId: 's1' },
    suggestions: [{ site: 'peerspace', category: 'workspace', unit: 'hour', price: { value: 2500, tag: 'estimated', source: 'Everyspace planning default (uncited)' }, estimate: { lowCents: 12000, baseCents: 20000, highCents: 31050 } },
      { site: 'swimply', category: 'pool', unit: 'hour' }] },
  recommend: { spaces: [{ id: 's1', category: 'entire_home', title: 'Main house' }, { id: 's2', category: 'pool', title: 'Pool', ownerPriceCents: 6000, unit: 'hour' }, { id: 's3', category: 'workspace', title: 'Studio' }],
    gaps: [{ spaceId: 's1', start: '2026-12-05', end: '2026-12-08', nights: 3, kind: 'midweek', score: 70 }], planningDefaults: [{ category: 'workspace', unit: 'hour', priceCents: 3500 }, { category: 'pool', unit: 'hour', priceCents: 4000 }],
    featureValues: [{ feature: 'hot_tub', source: 'Inside Airbnb LA', lowPct: 6, highPct: 12 }], goals: { text: 'fill midweek gaps' } },
};
