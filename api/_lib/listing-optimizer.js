// Listing optimizer: per platform, a photo score and a text score with reasons, a shot list, and a rewritten title and description.
// Length limits come from core/data/channel-capabilities.js. Where a site's limit is not confirmed there, a conservative cap is used and
// the answer says so (limits.known = false). The style lines below are Everyspace's own guidance, not facts about the sites.
import { CHANNEL_CAPABILITIES } from '../../core/data/channel-capabilities.js';
import { PHOTO_LABELS, PHOTO_LABEL_IDS, PHOTO_ISSUES, PHOTO_ISSUE_IDS } from '../../core/photo-tags.js';
import { SITE_FIT } from '../../core/listing-kit.js';
import { fileError } from './guard.js';
import { RULES, clean, cutAtWord, allowedNumbers, checker, dataBlock, parseJsonReply, get } from './text.js';

export const PLATFORMS = Object.freeze(['airbnb', 'vrbo', 'booking_com', 'peerspace', 'swimply', 'spothero', 'neighbor']);
export const UNKNOWN_LIMITS = Object.freeze({ title: 50, description: 500 });
export const STYLE = Object.freeze({
  airbnb: 'warm and specific: the feel of the stay and the neighbourhood',
  vrbo: 'trips with family or groups: space, bedrooms, outdoor areas',
  booking_com: 'factual and clear: facilities, location, what is included',
  peerspace: 'events and shoots: capacity, light, what is included, house rules',
  swimply: 'a private pool or yard by the hour: size, shade, capacity, rules',
  spothero: 'parking: how to get in, size limits, nearby landmarks',
  neighbor: 'storage or parking: size, access, security',
});
const KINDS = ['take', 'retake'];
const CATEGORIES = Object.keys(SITE_FIT);

/** Limits for one platform: the confirmed numbers, or the conservative cap. @param {string} channel */
export function limitsFor(channel) {
  const c = /** @type {any} */ (CHANNEL_CAPABILITIES)[channel];
  const t = c?.titleMax?.value, d = c?.descriptionMax?.value;
  return { titleMax: typeof t === 'number' && t > 0 ? t : UNKNOWN_LIMITS.title, descriptionMax: typeof d === 'number' && d > 0 ? d : UNKNOWN_LIMITS.description,
    known: typeof t === 'number' && t > 0 && typeof d === 'number' && d > 0 };
}

/** @param {any} body */
export function normalize(body) {
  const errors = [];
  const channels = Array.isArray(body?.channels) ? [...new Set(body.channels)] : [];
  if (!channels.length || channels.length > PLATFORMS.length || channels.some((c) => !PLATFORMS.includes(c))) errors.push(`channels must be 1 to ${PLATFORMS.length} of ${PLATFORMS.join(', ')}`);
  const title = clean(body?.title), description = clean(body?.description, { newlines: true });
  if (title.length > 200) errors.push('title is longer than 200 characters');
  if (description.length > 3000) errors.push('description is longer than 3000 characters');
  const category = typeof body?.category === 'string' && CATEGORIES.includes(body.category) ? body.category : null;
  if (!category) errors.push(`category must be one of ${CATEGORIES.join(', ')}`);
  const city = clean(body?.city).slice(0, 80);
  const features = (Array.isArray(body?.features) ? body.features : []).slice(0, 25).map((f) => clean(f).slice(0, 60)).filter(Boolean);
  const photos = [];
  for (const p of (Array.isArray(body?.photos) ? body.photos : []).slice(0, 60)) {
    if (!PHOTO_LABEL_IDS.includes(p?.label)) { errors.push('each photo needs a label from the photo label list'); break; }
    photos.push({ label: p.label, issues: (Array.isArray(p.issues) ? p.issues : []).filter((i) => PHOTO_ISSUE_IDS.includes(i)).slice(0, 7) });
  }
  const images = [];
  if (body?.images !== undefined) {
    if (!Array.isArray(body.images) || body.images.length > 6) errors.push('images must be a list of at most 6');
    else for (const f of body.images) { const e = fileError(f); if (e) { errors.push(`image: ${e}`); break; } images.push({ mediaType: f.mediaType, data: f.data }); }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { channels, title, description, category, city, features, photos, images } };
}

/** Facts the model is given. Images go as attachments, not in the data block. @param {any} input */
function facts(input) {
  return {
    channels: input.channels.map((/** @type {string} */ c) => ({ channel: c, style: /** @type {any} */ (STYLE)[c], ...limitsFor(c) })),
    category: input.category, city: input.city || null, currentTitle: input.title, currentDescription: input.description, features: input.features,
    photos: input.photos.map((/** @type {any} */ p) => ({ label: p.label, issues: p.issues })),
    photoLabelsWanted: wanted(input.category),
    issueMeaning: Object.fromEntries(PHOTO_ISSUE_IDS.map((i) => [i, /** @type {any} */ (PHOTO_ISSUES)[i].label])),
  };
}

/** Photo labels that help this kind of space (core/photo-tags.js). @param {string} category */
function wanted(category) {
  return PHOTO_LABEL_IDS.filter((id) => (/** @type {any} */ (PHOTO_LABELS)[id].helps ?? []).includes(category) || (/** @type {any} */ (PHOTO_LABELS)[id].fits ?? []).includes(category));
}

/** @param {any} input */
export function buildPrompt(input) {
  const system = [RULES, '',
    'You help a host improve one listing for each site listed in the request. For each site return:',
    '  "channel", "photos": {"score": 0-100, "reasons": [1 to 4 short sentences]}, "text": {"score": 0-100, "reasons": [1 to 4 short sentences]},',
    '  "shotList": [up to 8 of {"kind": "take" or "retake", "subject", "framing", "light", "timeOfDay", "why"}] (which photo to take or retake, and how),',
    '  "title" and "description": a rewrite in that site\'s style. Keep within titleMax and descriptionMax characters for that site.',
    'Return {"platforms": [...]} with one entry per requested site, in the order given.',
    'Score photos from the labels and issues given (and the attached pictures if any). Score text from the current title and description.',
    'Do not invent facts about the place. Use only the features listed. Do not put a street address, a phone number or a link in the text.',
    'Each reason and shot field is one short sentence of at most 200 characters. Subject, framing, light and timeOfDay are at most 120 characters each.',
  ].join('\n');
  return { system, user: `Improve this listing for each site.\n${dataBlock(facts(input))}`,
    attachments: input.images.map((/** @type {any} */ f) => ({ type: 'image', mediaType: f.mediaType, data: f.data })) };
}

/** @param {unknown} raw @param {any} input */
export function parseOutput(raw, input) {
  const j = parseJsonReply(raw);
  if (!j.ok) return { ok: false, errors: [j.error] };
  const allowed = allowedNumbers(facts(input), Array.from({ length: 101 }, (_, i) => i));
  const c = checker(allowed);
  const list = c.list(get(j.value, 'platforms'), 'platforms', PLATFORMS.length, 1);
  if (list.length !== input.channels.length) c.errors.push('platforms must have one entry per requested site');
  const seen = new Set();
  const platforms = [];
  for (let i = 0; i < list.length && c.errors.length < 8; i++) {
    const p = list[i];
    const channel = get(p, 'channel');
    if (channel !== input.channels[i] || seen.has(channel)) { c.errors.push(`platform ${i + 1} must be ${input.channels[i]}`); continue; }
    seen.add(channel);
    const lim = limitsFor(channel);
    const score = (/** @type {string} */ k) => {
      const o = get(p, k);
      return { score: c.int(get(o, 'score'), `${channel} ${k} score`), reasons: c.list(get(o, 'reasons'), `${channel} ${k} reasons`, 4, 1).map((r, n) => c.str(r, `${channel} ${k} reason ${n + 1}`, 200)) };
    };
    const photos = score('photos'), text = score('text');
    const shotList = c.list(get(p, 'shotList'), `${channel} shotList`, 8).map((s, n) => {
      const w = `${channel} shot ${n + 1}`;
      return { kind: c.oneOf(get(s, 'kind'), `${w} kind`, KINDS), subject: c.str(get(s, 'subject'), `${w} subject`, 120), framing: c.str(get(s, 'framing'), `${w} framing`, 120),
        light: c.str(get(s, 'light'), `${w} light`, 120), timeOfDay: c.str(get(s, 'timeOfDay'), `${w} timeOfDay`, 120), why: c.str(get(s, 'why'), `${w} why`, 200) };
    });
    // Title and description over the limit are cut at a word boundary rather than refused.
    let title = c.str(get(p, 'title'), `${channel} title`, 400, { numbers: true });
    let description = c.str(get(p, 'description'), `${channel} description`, 6000, { numbers: true, newlines: true });
    const cutTitle = title.length > lim.titleMax, cutDescription = description.length > lim.descriptionMax;
    if (cutTitle) title = cutAtWord(title, lim.titleMax);
    if (cutDescription) description = cutAtWord(description, lim.descriptionMax);
    platforms.push({ channel, name: /** @type {any} */ (CHANNEL_CAPABILITIES)[channel]?.name ?? channel, photos, text, shotList, title, description,
      limits: { titleMax: lim.titleMax, descriptionMax: lim.descriptionMax, known: lim.known }, cut: cutTitle || cutDescription });
  }
  if (c.errors.length) return { ok: false, errors: c.errors };
  return { ok: true, data: wrap(platforms) };
}

/** @param {any[]} platforms */
function wrap(platforms) {
  return { platforms, notes: ['Everyspace does not post or change anything on these sites. Copy what you want and paste it there yourself.',
    'Scores are a guide to what to improve, not a prediction of bookings or income.'] };
}

const LABELLED = 'Demo data: ';
/** Deterministic sample built from the request's own photos, labels, issues and text. @param {any} input */
export function mock(input) {
  const want = wanted(input.category);
  const have = new Set(input.photos.map((/** @type {any} */ p) => p.label));
  const missing = want.filter((id) => !have.has(id));
  const withIssues = input.photos.filter((/** @type {any} */ p) => p.issues.length);
  const shots = [
    ...withIssues.slice(0, 3).map((/** @type {any} */ p) => ({ kind: 'retake', subject: /** @type {any} */ (PHOTO_LABELS)[p.label].label, framing: 'Straight on, whole room or area in view, phone held level',
      light: 'Daylight with the lights on', timeOfDay: 'Late morning', why: /** @type {any} */ (PHOTO_ISSUES)[p.issues[0]].fix })),
    ...missing.slice(0, 5 - Math.min(3, withIssues.length)).map((id) => ({ kind: 'take', subject: /** @type {any} */ (PHOTO_LABELS)[id].label, framing: 'From a corner, so the whole area is in view',
      light: 'Daylight, curtains open', timeOfDay: 'Late morning', why: /** @type {any} */ (PHOTO_LABELS)[id].hint || 'Guests look for this shot' })),
  ].slice(0, 8);
  const coverage = want.length ? (want.length - missing.length) / want.length : 1;
  const photoScore = Math.max(0, Math.min(100, Math.round(coverage * 70 + 30 - withIssues.length * 8 - (input.photos.length < 5 ? 10 : 0))));
  const tLen = input.title.length, dLen = input.description.length;
  const textScore = Math.max(0, Math.min(100, (tLen >= 20 ? 30 : tLen ? 15 : 0) + (dLen >= 300 ? 40 : Math.round(dLen / 10)) + Math.min(30, input.features.length * 6)));
  return wrap(input.channels.map((/** @type {string} */ channel) => {
    const lim = limitsFor(channel);
    const place = input.city ? ` in ${input.city}` : '';
    const base = input.title || `${input.category.replace(/_/g, ' ')}${place}`;
    const feat = input.features.length ? ` Features: ${input.features.slice(0, 6).join(', ')}.` : '';
    const title = cutAtWord(base, lim.titleMax);
    const description = cutAtWord(`${input.description || `A ${input.category.replace(/_/g, ' ')}${place}.`}${feat}`.trim(), lim.descriptionMax);
    return {
      channel, name: /** @type {any} */ (CHANNEL_CAPABILITIES)[channel]?.name ?? channel,
      photos: { score: photoScore, reasons: [
        `${LABELLED}${input.photos.length} labelled ${input.photos.length === 1 ? 'photo' : 'photos'} so far, and ${missing.length} helpful ${missing.length === 1 ? 'shot is' : 'shots are'} missing for this kind of space.`,
        ...(withIssues.length ? [`${withIssues.length} ${withIssues.length === 1 ? 'photo has' : 'photos have'} a problem to fix, such as dark or blurry.`] : []),
      ] },
      text: { score: textScore, reasons: [`${LABELLED}the score comes from how much the title and description say and how many features are listed.`,
        ...(dLen < 300 ? ['The description is short. Say who the place suits and what is included.'] : [])] },
      shotList: shots, title: title || 'Your listing', description: description || 'Add a description.',
      limits: { titleMax: lim.titleMax, descriptionMax: lim.descriptionMax, known: lim.known }, cut: base.length > lim.titleMax,
    };
  }));
}
