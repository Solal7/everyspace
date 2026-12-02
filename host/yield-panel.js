// Host Console: "Open nights" for one property. Reads the calendars the host has connected, finds the open stretches in the
// next 60 days, ranks them, and for each one lists what else could be offered on those dates (another space, or day guests in
// the home) with its price, its range and what is needed first. One action per idea: "Prepare a draft for <site>" opens a draft
// the host copies and publishes themselves. Nothing here posts, books or sends anything to a listing site.
//
// Mount:  const panel = mountYield(el, { property, spaces, relations, reservations, timeZone, today, prices, already, api, features,
//                                         listings, comparables, owners, connected, loading })
//   property      {id?, name?, city?, state?}           what the drafts say about the place
//   spaces        [{id, title, category, parentId?}]    the property's spaces (stay spaces are the ones that get open nights)
//   reservations  [{id, spaceId, channel, startsAt, endsAt, kind?, status?, allDay?}]   core/calendar-merge.js shape
//   prices        {spaceId: cents | {unit: cents}}      the host's own prices; without one a planning default is used and labelled
//   already       {spaceId: [site keys]}                sites a space is already on (not suggested again)
//   api           {gapExplain, listingOptimizer, competitors, fetch?, headers?}   URLs (default /api/...); null = no calls
//   features      {area: {lat, lng, name}, propertyType, bedrooms, nightlyRate, features?, keys?, allowMock?}   for the feature values
//   listings      {spaceId: {title, description, channels, features, photos: [{label, issues}], city, category}}   for "Improve this listing"
//   comparables   {spaceId: {listing, source: {label, kind}, comparables: [...]}}   for "Compare with similar listings" (never fetched here)
//   connected     false shows the "connect a calendar" state (default: true when there are reservations)
//   loading       true shows placeholders while the console is still fetching
//   onActivity    (kind, meta) => void   told when a gap list is shown ('gap_detected') or a draft is prepared ('listing_draft'); counts only, never text
// Returns { update(opts), destroy() }. Fires `yp:connect` (bubbles) from the empty state's button; the console handles it.
// Everything on screen is inserted as text. The only network calls are the three POSTs named in `api`, each started by a button.
import { mergeCalendars, addDays, startOfLocalDay, checkDate } from '../core/calendar-merge.js';
import { gapReport } from '../core/gaps.js';
import { routeSuggestion, adapterFor } from '../core/routing.js';
import { insuranceCard } from '../core/insurance.js';
import { pickProvider } from '../core/feature-providers.js';
import { confidenceLabel } from '../core/provenance.js';

export const WINDOW_DAYS = 60;
export const SHOW_FIRST = 6;
const DEFAULT_API = Object.freeze({ gapExplain: '/api/gap-explain', listingOptimizer: '/api/listing-optimizer', competitors: '/api/competitors' });
const KIND_WORDS = Object.freeze({
  midweek: 'Midweek nights (Monday to Thursday)',
  weekend: 'Includes a weekend night',
  orphan: 'One or two nights between bookings',
  long: 'A longer open stretch',
});
const TOPICS = Object.freeze({ price: 'Price', photos: 'Photos', features: 'Features', min_stay: 'Minimum stay', response_time: 'Reply time' });
const UNITS = Object.freeze({ hour: 'hour', day: 'day', night: 'night', month: 'month' });
let mounts = 0;

/** Small DOM builder: strings become text nodes, so nothing from data is ever parsed as markup. */
function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? '' : String(v));
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
const isHttps = (u) => typeof u === 'string' && /^https:\/\//i.test(u);
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

/** Whole-dollar text from cents; cents only when it is under $100 and not a whole dollar. */
export function money(cents) {
  const n = Math.round(Number(cents));
  if (!Number.isFinite(n)) return '';
  const whole = n % 100 === 0 || n >= 10000;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(whole ? Math.round(n / 100) : n / 100);
}
/** A calendar day ('YYYY-MM-DD') as "Mon, Dec 7" in the property's time zone (the year only when it is not this year). */
export function dayText(date, tz, thisYear) {
  const at = startOfLocalDay(date, tz) + 12 * 3600000;
  const y = Number(date.slice(0, 4));
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', ...(thisYear && y !== thisYear ? { year: 'numeric' } : {}) }).format(new Date(at));
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const siteLabel = (key) => adapterFor(key).label;

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through to the older way */ }
  try {
    const t = h('textarea', { readonly: true, 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;top:0;left:0;opacity:0' });
    t.value = text; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch { return false; }
}

/** @param {HTMLElement} root @param {any} first */
export function mountYield(root, first = {}) {
  if (!root || typeof root.append !== 'function') throw new TypeError('mountYield needs an element to mount into');
  const id = `yp${++mounts}`;
  let o = first ?? {};
  let destroyed = false;
  let seq = 0;
  const controllers = new Set();
  root.classList.add('yp');

  // ------------------------------------------------------------------ calls to our own functions
  const activity = (kind, meta) => { try { if (typeof o.onActivity === 'function') o.onActivity(kind, meta); } catch { /* never in the way */ } };
  const apiOf = () => (o.api === null ? null : { ...DEFAULT_API, ...(o.api ?? {}) });
  async function post(name, body) {
    const api = apiOf();
    const url = api?.[name];
    if (!api || !url) throw new Error('not switched on');
    const ctl = new AbortController(); controllers.add(ctl);
    try {
      const doFetch = api.fetch ?? ((...a) => fetch(...a));
      const extra = typeof api.headers === 'function' ? await api.headers() : (api.headers ?? {});
      const res = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(body), signal: ctl.signal });
      const json = await res.json();
      if (!res.ok || !json || json.ok !== true || !json.data) throw new Error('no answer');
      return json;
    } finally { controllers.delete(ctl); }
  }

  // ------------------------------------------------------------------ pieces
  const badge = () => h('span', { class: 'yp-badge', 'data-yp': 'demo' }, 'Demo data');
  const limitNote = (json) => (json?.capped === true && typeof json.limit === 'string' ? h('p', { class: 'yp-note', 'data-yp': 'limit' }, json.limit) : null);
  const skeleton = (lines = 3) => h('div', { class: 'yp-skel', 'aria-hidden': 'true' }, Array.from({ length: lines }, (_, i) => h('span', { class: `yp-skel-line${i === lines - 1 ? ' yp-short' : ''}` })));
  let liveEl = null;
  const say = (msg) => { if (liveEl) liveEl.textContent = msg; };

  function copyField(label, text, status) {
    const btn = h('button', { type: 'button', class: 'yp-btn yp-quiet', 'data-yp': 'copy', 'aria-label': `Copy ${label.toLowerCase()}` }, 'Copy');
    btn.addEventListener('click', async () => {
      const ok = await copyText(text);
      status.textContent = ok ? `Copied: ${label.toLowerCase()}.` : `Select the ${label.toLowerCase()} and copy it by hand.`;
    });
    return btn;
  }

  // ------------------------------------------------------------------ the draft dialog
  function openDraft(opener, sug, gap, tz, thisYear) {
    const space = (o.spaces ?? []).find((s) => s.id === sug.spaceId) ?? { title: '', category: sug.category };
    const routed = routeSuggestion(sug, { space: { title: space.title, category: space.category ?? sug.category },
      property: { city: o.property?.city ?? null, state: o.property?.state ?? null }, owner: o.owners?.[sug.spaceId], gap: { start: gap.start, end: gap.end } });
    const dlg = h('dialog', { class: 'yp-dialog', 'aria-labelledby': `${id}-dh`, 'data-yp': 'draft-dialog' });
    const status = h('p', { class: 'yp-note', role: 'status', 'aria-live': 'polite', 'data-yp': 'copy-status' });
    const dates = routed.draft.dates ? `Open ${dayText(gap.start, tz, thisYear)} up to ${dayText(gap.end, tz, thisYear)}.` : '';
    const field = (label, text, fid) => h('div', { class: 'yp-field' },
      h('p', { class: 'yp-lbl', id: `${id}-${fid}` }, label),
      h('p', { class: 'yp-val', 'aria-labelledby': `${id}-${fid}`, 'data-yp': `draft-${fid}` }, text),
      copyField(label, text, status));
    const close = h('button', { type: 'button', class: 'yp-btn', 'data-yp': 'close' }, 'Close');
    const link = isHttps(routed.startUrl)
      ? h('a', { class: 'yp-btn yp-primary', href: routed.startUrl, target: '_blank', rel: 'noopener noreferrer', 'data-yp': 'open-site' }, `Open ${routed.label}`, h('span', { class: 'yp-sr' }, ' (opens in a new tab)'))
      : null;
    dlg.append(
      h('h2', { id: `${id}-dh`, class: 'yp-dh', tabindex: '-1' }, `Draft for ${routed.label}`),
      h('p', { class: 'yp-muted' }, `For ${dayText(gap.start, tz, thisYear)} to ${dayText(gap.end, tz, thisYear)}.`),
      field('Title', routed.draft.title, 'title'),
      field('Description', routed.draft.description, 'description'),
      field('Price', routed.draft.priceLine ?? 'No price in the draft. Choose your own on the site.', 'price'),
      dates ? field('Dates', dates, 'dates') : null,
      h('h3', { class: 'yp-h3' }, 'Before you publish'),
      h('ul', { class: 'yp-list', 'data-yp': 'checklist' }, routed.draft.checklist.map((c) => h('li', null, c))),
      h('p', { class: 'yp-note-box', 'data-yp': 'draft-note' }, routed.note),
      status,
      h('div', { class: 'yp-actions' }, link, close));
    const done = () => { dlg.remove(); if (opener?.isConnected) opener.focus(); };
    close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', done);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    root.append(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    dlg.querySelector('.yp-dh').focus();
    say(`Draft for ${routed.label} is open.`);
    activity('listing_draft', { site: sug.site });
  }

  // ------------------------------------------------------------------ one idea, one gap
  function ideaNode(sug, gap, tz, thisYear, ids) {
    const space = (o.spaces ?? []).find((s) => s.id === sug.spaceId);
    const name = space?.title || sug.category;
    const site = siteLabel(sug.site);
    const owner = sug.price.tag === 'owner-confirmed';
    const unit = UNITS[sug.unit] ?? sug.unit;
    const title = sug.dayUseOfStaySpace ? `Day guests in ${name}, on ${site}` : `${name}, on ${site}`;
    const li = h('li', { class: 'yp-idea', 'data-yp': 'idea' });
    li.append(h('p', { class: 'yp-idea-t' }, title));
    const facts = h('dl', { class: 'yp-facts' });
    const fact = (k, ...v) => facts.append(h('div', null, h('dt', null, k), h('dd', null, ...v)));
    fact('Price', sug.price.value === null ? 'None yet. Add your own.' : [`${money(sug.price.value)} per ${unit} `, h('span', { class: `yp-tag${owner ? ' yp-own' : ''}`, 'data-yp': 'price-tag' }, owner ? 'Your price' : 'Planning default')]);
    if (!owner && sug.price.value !== null) fact('Where the price is from', 'An Everyspace planning default, not market data.');
    fact(`Range for ${plural(daysIn(gap), 'day', 'days')}`, sug.estimate ? `About ${money(sug.estimate.lowCents)} to ${money(sug.estimate.highCents)}` : 'Not enough to estimate yet');
    if (sug.estimate) fact('How sure', `${sug.confidenceLabel}`);
    li.append(facts);
    const exp = h('p', { class: 'yp-explain', id: `${ids}-e`, hidden: true, 'data-yp': 'explanation' }, sug.explanation);
    li.append(exp);
    li.append(h('details', { class: 'yp-why', 'data-yp': 'needs' }, h('summary', null, 'What you need first'), h('ul', { class: 'yp-list' }, sug.needs.map((n) => h('li', null, n)))));
    const btn = h('button', { type: 'button', class: 'yp-btn', 'data-yp': 'draft' }, `Prepare a draft for ${site}`);
    btn.addEventListener('click', () => openDraft(btn, sug, gap, tz, thisYear));
    li.append(h('div', { class: 'yp-actions' }, btn));
    return { li, exp };
  }
  const daysIn = (g) => g.nights;

  function gapNode(g, rank, tz, thisYear, tops) {
    const gid = `${id}-g${rank}`;
    const space = (o.spaces ?? []).find((s) => s.id === g.spaceId);
    const li = h('li', { class: 'yp-gap', 'data-yp': 'gap' });
    const head = h('div', { class: 'yp-gap-head' },
      h('h4', { class: 'yp-dates', id: `${gid}-h` }, `${dayText(g.start, tz, thisYear)} to ${dayText(g.end, tz, thisYear)}`),
      h('p', { class: 'yp-meta' }, h('span', { class: 'yp-nights' }, plural(g.nights, 'night', 'nights')), ' · ', KIND_WORDS[g.kind] ?? 'Open nights', space ? ` · ${space.title}` : ''));
    const score = h('p', { class: 'yp-score', 'data-yp': 'score' }, rank === 1 ? 'Best first. ' : '', `Score ${g.score} out of 100`);
    const why = h('details', { class: 'yp-why', ...(rank === 1 ? { open: true } : {}) },
      h('summary', null, 'Why it ranks here'),
      h('ul', { class: 'yp-list', 'data-yp': 'reasons' }, g.reasons.map((r) => h('li', null, r))));
    li.append(head, score, why);
    const ideas = g.suggestions;
    if (!ideas.length) {
      li.append(h('p', { class: 'yp-muted', 'data-yp': 'no-ideas' }, 'Nothing else fits these dates yet. Add a pool, driveway or workspace as a space to see ideas.'));
      return li;
    }
    const list = h('ul', { class: 'yp-ideas', 'aria-label': `Ideas for ${dayText(g.start, tz, thisYear)}` });
    const nodes = ideas.map((s, i) => ideaNode(s, g, tz, thisYear, `${gid}-${i}`));
    nodes.slice(0, 1).forEach((n) => list.append(n.li));
    const rest = nodes.slice(1);
    const extra = rest.length ? h('details', { class: 'yp-more', 'data-yp': 'more-ideas' }, h('summary', null, `${plural(rest.length, 'more idea', 'more ideas')} for these dates`), h('ul', { class: 'yp-ideas' }, rest.map((n) => n.li))) : null;
    const status = h('div', { class: 'yp-explain-head' });
    const eb = h('button', { type: 'button', class: 'yp-btn', 'data-yp': 'explain', 'aria-expanded': 'false' }, 'Explain this');
    let shown = false, fetched = false, busy = false;
    const setShown = (v) => { shown = v; eb.setAttribute('aria-expanded', String(v)); for (const n of nodes) n.exp.hidden = !v; };
    eb.addEventListener('click', async () => {
      if (busy) return;
      if (fetched) { setShown(!shown); return; }
      busy = true; eb.disabled = true; eb.setAttribute('aria-busy', 'true');
      const wait = skeleton(2); status.append(wait);
      say('Getting an explanation.');
      try {
        const body = { gap: { start: g.start, end: g.end, nights: g.nights, kind: g.kind, spaceId: g.spaceId },
          suggestions: ideas.slice(0, 8).map((s) => ({ site: s.site, category: s.category, unit: s.unit, dayUseOfStaySpace: s.dayUseOfStaySpace,
            price: { value: s.price.value, tag: s.price.tag, source: s.price.source }, estimate: s.estimate })) };
        const json = await post('gapExplain', body);
        if (destroyed) return;
        for (const e of json.data.explanations ?? []) if (Number.isInteger(e?.index) && nodes[e.index] && typeof e.text === 'string' && e.text.trim()) nodes[e.index].exp.textContent = e.text;
        if (json.demo === true) status.replaceChildren(badge(), ...(limitNote(json) ? [' ', limitNote(json)] : [])); else status.replaceChildren();
      } catch { status.replaceChildren(); /* the built-in explanation is already in place: say nothing about it */ }
      if (destroyed) return;
      fetched = true; busy = false; eb.disabled = false; eb.removeAttribute('aria-busy');
      setShown(true);
      say('Explanation shown.');
    });
    li.append(list); if (extra) li.append(extra); // append(null) would write the word "null" on the page
    li.append(h('div', { class: 'yp-actions' }, eb), status);
    return li;
  }

  // ------------------------------------------------------------------ summary
  function summaryNode(rep, tops) {
    const t = rep.totals;
    const box = h('div', { class: 'yp-summary', 'data-yp': 'summary' });
    if (!t.count) {
      box.append(h('p', { class: 'yp-lead' }, `No open stretches in the next ${WINDOW_DAYS} days. Every night is booked or closed.`));
      return box;
    }
    const sentence = `${plural(t.count, 'open stretch', 'open stretches')} in the next ${WINDOW_DAYS} days (${plural(t.nights, 'night', 'nights')}).`;
    if (t.lowCents === null) {
      box.append(h('p', { class: 'yp-lead' }, sentence, ' Everyspace cannot put a figure on them yet. Add your own prices and it will show a range.'));
      return box;
    }
    box.append(h('p', { class: 'yp-lead' }, sentence, ' ', h('span', { class: 'yp-range' }, `About ${money(t.lowCents)} to ${money(t.highCents)}`), ' if the top idea for each one filled.'));
    const ownCount = tops.filter((s) => s.price.tag === 'owner-confirmed').length;
    const from = ownCount === tops.length ? 'your price' : ownCount === 0 ? 'an Everyspace planning default, not market data' : 'your price where you set one, otherwise an Everyspace planning default, not market data';
    const sure = confidenceLabel(Math.min(...tops.map((s) => s.confidence)));
    box.append(h('p', { class: 'yp-muted', 'data-yp': 'figure-note' }, `This is a range from ${from}. How sure: ${sure}. It is an idea to look at, not a forecast.`));
    return box;
  }

  // ------------------------------------------------------------------ insurance
  function insuranceNode(sug) {
    const card = insuranceCard({ category: sug.category, unit: sug.unit, channel: sug.site });
    return h('section', { class: 'yp-section yp-insure', 'aria-labelledby': `${id}-ih`, 'data-yp': 'insurance' },
      h('h3', { class: 'yp-h3', id: `${id}-ih` }, card.title),
      h('p', null, card.body),
      h('ul', { class: 'yp-list' }, card.points.map((p) => h('li', null, p))),
      h('ul', { class: 'yp-links' }, card.links.filter((l) => isHttps(l.url)).map((l) => h('li', null,
        h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.label, h('span', { class: 'yp-sr' }, ' (opens in a new tab)'))))),
      h('p', { class: 'yp-note-box', 'data-yp': 'insurance-disclaimer' }, card.disclaimer));
  }

  // ------------------------------------------------------------------ feature values
  function featuresNode() {
    const f = o.features;
    if (!f || typeof f !== 'object') return null;
    const area = f.area ?? {};
    const pick = pickProvider(area, { keys: f.keys ?? {}, allowMock: f.allowMock === true });
    const sec = h('section', { class: 'yp-section', 'aria-labelledby': `${id}-fh`, 'data-yp': 'features' });
    sec.append(h('h3', { class: 'yp-h3', id: `${id}-fh` }, 'What features are worth here'));
    if (!pick.provider) { sec.append(h('p', { class: 'yp-muted' }, pick.reason ?? 'No data covers this place yet.')); return sec; }
    const rows = pick.provider.featureValues({ area, propertyType: f.propertyType, bedrooms: f.bedrooms, features: f.features, nightlyRate: f.nightlyRate });
    const demo = pick.demo || rows.some((r) => r.demo);
    if (demo) sec.append(h('p', null, badge(), ' ', h('span', { class: 'yp-muted' }, 'These numbers are made up to show the layout.')));
    const ul = h('ul', { class: 'yp-values' });
    const credits = new Map();
    for (const r of rows) {
      const li = h('li', { class: 'yp-value', 'data-yp': 'feature' }, h('span', { class: 'yp-vname' }, r.label));
      if (r.percent) {
        const lo = r.percent.low, hi = r.percent.high;
        li.append(h('span', { class: 'yp-vfig' }, r.clear ? `Listings with it ask about ${lo}% to ${hi}% more per night` : `No clear difference in what listings ask (about ${lo}% to ${hi}%)`),
          h('span', { class: 'yp-vbasis' }, `Based on ${r.basis.withCount ?? 'some'} listings with it and ${r.basis.withoutCount ?? 'some'} without. Source: ${r.source.name}${r.source.licence ? `, ${r.source.licence}` : ''}.`));
        if (r.perNight?.value) li.append(h('span', { class: 'yp-vbasis' }, `About ${money(r.perNight.value)} a night at the rate used.`));
        if (r.source.licence) credits.set(r.source.name, r.source);
      } else {
        li.append(h('span', { class: 'yp-vfig yp-none', 'data-yp': 'not-in-data' }, r.reason === 'not in the data' ? 'Not in the data' : `Not in the data. ${r.reason ?? ''}`.trim()));
      }
      ul.append(li);
    }
    sec.append(ul);
    const caveat = rows.find((r) => r.percent)?.caveat;
    if (caveat) sec.append(h('p', { class: 'yp-muted' }, caveat));
    for (const s of credits.values()) {
      sec.append(h('p', { class: 'yp-credit', 'data-yp': 'credit' }, 'Data: ', isHttps(s.url) ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.name, h('span', { class: 'yp-sr' }, ' (opens in a new tab)')) : s.name, `, licence ${s.licence}${s.snapshot ? `, snapshot ${s.snapshot}` : ''}.`));
    }
    return sec;
  }

  // ------------------------------------------------------------------ listing helpers: improve and compare
  function copyBlock(label, text, status) {
    return h('div', { class: 'yp-field' }, h('p', { class: 'yp-lbl' }, label), h('p', { class: 'yp-val' }, text), copyField(label, text, status));
  }
  const scoreLine = (label, s) => h('div', { class: 'yp-scoreline' },
    h('p', { class: 'yp-strong' }, `${label}: `, h('span', { class: 'yp-num' }, `${s.score} out of 100`)),
    h('span', { class: 'yp-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.max(0, Math.min(100, s.score))}%` })),
    h('ul', { class: 'yp-list' }, (s.reasons ?? []).map((r) => h('li', null, r))));

  function renderOptimizer(out, json) {
    const status = h('p', { class: 'yp-note', role: 'status', 'aria-live': 'polite' });
    out.replaceChildren();
    if (json.demo === true) out.append(h('p', null, badge()));
    if (limitNote(json)) out.append(limitNote(json));
    for (const p of json.data.platforms ?? []) {
      const blk = h('div', { class: 'yp-platform', 'data-yp': 'platform' }, h('h5', { class: 'yp-h5' }, p.name ?? p.channel));
      blk.append(scoreLine('Photos', p.photos), scoreLine('Title and description', p.text));
      if (p.shotList?.length) blk.append(h('p', { class: 'yp-lbl' }, 'Photos to take'), h('ol', { class: 'yp-list', 'data-yp': 'shots' }, p.shotList.map((s) =>
        h('li', null, h('strong', null, `${s.kind === 'retake' ? 'Retake' : 'Take'}: ${s.subject}. `), `${s.framing}. ${s.light}. ${s.timeOfDay}. `, s.why))));
      if (p.limits?.known) blk.append(h('p', { class: 'yp-muted' }, `${p.name ?? p.channel} allows up to ${p.limits.titleMax} characters in the title and ${p.limits.descriptionMax} in the description.${p.cut ? ' The text below was shortened to fit.' : ''}`));
      blk.append(copyBlock('Title', p.title, status), copyBlock('Description', p.description, status), status);
      out.append(blk);
    }
    if (json.data.notes?.length) out.append(h('ul', { class: 'yp-list yp-muted' }, json.data.notes.map((n) => h('li', null, n))));
  }

  function renderCompare(out, json) {
    out.replaceChildren();
    if (json.demo === true) out.append(h('p', null, badge()));
    if (limitNote(json)) out.append(limitNote(json));
    out.append(h('p', { class: 'yp-strong', 'data-yp': 'basis' }, json.data.basis));
    out.append(h('ol', { class: 'yp-advice', 'data-yp': 'advice' }, (json.data.advice ?? []).map((a) => h('li', null,
      h('p', { class: 'yp-strong' }, TOPICS[a.topic] ?? a.topic), h('p', null, a.advice),
      a.evidence?.length ? h('p', { class: 'yp-muted' }, `Looked at listings ${a.evidence.join(', ')}.`) : null))));
    if (json.sourceKind === 'inside_airbnb' || json.data.sourceKind === 'inside_airbnb') out.append(h('p', { class: 'yp-credit', 'data-yp': 'credit' }, 'Listing data: Inside Airbnb, licence CC BY 4.0.'));
    if (json.data.notes?.length) out.append(h('ul', { class: 'yp-list yp-muted' }, json.data.notes.map((n) => h('li', null, n))));
  }

  function actionBox(label, name, spaceId, run, render) {
    const out = h('div', { class: 'yp-result', 'data-yp': `${name}-result` });
    const btn = h('button', { type: 'button', class: 'yp-btn', 'data-yp': name }, label);
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      out.replaceChildren(skeleton(4)); say(`${label}: working.`);
      try { const json = await run(); if (destroyed) return; render(out, json); say(`${label}: ready.`); }
      catch { if (destroyed) return; out.replaceChildren(h('p', { class: 'yp-muted' }, 'This is not available right now. Try again in a minute.')); say('That is not available right now.'); }
      btn.disabled = false; btn.removeAttribute('aria-busy');
    });
    return h('div', { class: 'yp-tool' }, btn, out);
  }

  function listingsNode() {
    const L = o.listings ?? {}, C = o.comparables ?? {};
    const spaces = (o.spaces ?? []).filter((s) => own(L, s.id) || own(C, s.id));
    if (!spaces.length) return null;
    const sec = h('section', { class: 'yp-section', 'aria-labelledby': `${id}-lh`, 'data-yp': 'listings' }, h('h3', { class: 'yp-h3', id: `${id}-lh` }, 'Your listings'));
    for (const s of spaces) {
      const blk = h('div', { class: 'yp-space' }, h('h4', { class: 'yp-h4' }, s.title));
      if (own(L, s.id)) {
        const l = L[s.id];
        blk.append(actionBox('Improve this listing', 'optimize', s.id, () => post('listingOptimizer', { channels: l.channels, category: l.category ?? s.category, title: l.title ?? '', description: l.description ?? '',
          city: l.city ?? o.property?.city ?? '', features: l.features ?? [], photos: l.photos ?? [], ...(l.images ? { images: l.images } : {}) }), renderOptimizer));
      }
      if (own(C, s.id)) {
        const c = C[s.id];
        blk.append(actionBox('Compare with similar listings', 'compare', s.id, () => post('competitors', { listing: c.listing, source: c.source, comparables: c.comparables }), renderCompare));
      }
      sec.append(blk);
    }
    return sec;
  }

  // ------------------------------------------------------------------ the whole panel
  function build() {
    for (const c of controllers) c.abort();
    controllers.clear();
    root.replaceChildren();
    const mine = ++seq;
    const tz = o.timeZone ?? 'UTC';
    const head = h('div', { class: 'yp-head' }, h('h2', { class: 'yp-h2', id: `${id}-h` }, 'Open nights'),
      o.property?.name ? h('p', { class: 'yp-muted' }, `For ${o.property.name}`) : null);
    liveEl = h('p', { class: 'yp-sr', role: 'status', 'aria-live': 'polite', 'data-yp': 'live' });
    root.setAttribute('role', 'region'); root.setAttribute('aria-labelledby', `${id}-h`);
    root.append(head, liveEl);

    if (o.loading === true) {
      root.setAttribute('aria-busy', 'true');
      root.append(h('div', { 'data-yp': 'loading' }, skeleton(2), skeleton(5), skeleton(5)));
      return;
    }
    root.removeAttribute('aria-busy');

    const connected = o.connected ?? ((o.reservations ?? []).length > 0);
    if (!connected) {
      const btn = h('button', { type: 'button', class: 'yp-btn yp-primary', 'data-yp': 'connect' }, 'Connect a calendar');
      btn.addEventListener('click', () => root.dispatchEvent(new CustomEvent('yp:connect', { bubbles: true, detail: { propertyId: o.property?.id ?? null } })));
      root.append(h('div', { class: 'yp-empty', 'data-yp': 'empty' },
        h('p', { class: 'yp-lead' }, 'Connect a booking calendar to see your open nights.'),
        h('p', null, 'Everyspace finds open nights by reading the calendar link from Airbnb, Vrbo or Booking.com. Without one it cannot tell which nights are free, so it would only be guessing.'),
        h('p', { class: 'yp-muted' }, 'It only reads the dates. It does not book, post or change anything on those sites.'),
        h('div', { class: 'yp-actions' }, btn)));
      const f = featuresNode(); if (f) root.append(f);
      return;
    }

    let rep;
    try {
      const today = checkDate(o.today, 'today');
      const cal = mergeCalendars({ spaces: o.spaces ?? [], reservations: o.reservations ?? [], timeZone: tz, from: today, to: addDays(today, WINDOW_DAYS), relations: o.relations ?? [] });
      rep = gapReport({ calendar: cal, today, already: o.already ?? {}, prices: o.prices ?? {}, relations: o.relations ?? [] });
    } catch {
      root.append(h('p', { class: 'yp-muted', 'data-yp': 'unreadable' }, 'Everyspace could not read this calendar yet. Check the dates and spaces for this property, then try again.'));
      return;
    }
    const thisYear = Number(o.today.slice(0, 4));
    // The top idea of each gap that adds to the total, the way gapReport counts it (a space-day is counted once).
    const used = new Set(), tops = [];
    for (const g of rep.gaps) {
      const top = g.suggestions.find((s) => { if (!s.estimate) return false; for (let d = g.start; d < g.end; d = addDays(d, 1)) if (used.has(`${s.spaceId}|${d}`)) return false; return true; });
      if (!top) continue;
      for (let d = g.start; d < g.end; d = addDays(d, 1)) used.add(`${top.spaceId}|${d}`);
      tops.push(top);
    }
    root.append(summaryNode(rep, tops));
    if (rep.totals.count) activity('gap_detected', { count: rep.totals.count, nights: rep.totals.nights });

    if (rep.gaps.length) {
      const sec = h('section', { class: 'yp-section', 'aria-labelledby': `${id}-gh` }, h('h3', { class: 'yp-h3', id: `${id}-gh` }, 'Open stretches, best first'));
      const ol = h('ol', { class: 'yp-gaps', 'data-yp': 'gaps' });
      rep.gaps.forEach((g, i) => { const n = gapNode(g, i + 1, tz, thisYear, tops); if (i >= SHOW_FIRST) n.hidden = true; ol.append(n); });
      sec.append(ol);
      if (rep.gaps.length > SHOW_FIRST) {
        const more = h('button', { type: 'button', class: 'yp-btn', 'data-yp': 'more', 'aria-expanded': 'false' }, `Show all ${rep.gaps.length} open stretches`);
        more.addEventListener('click', () => {
          const open = more.getAttribute('aria-expanded') === 'true';
          [...ol.children].forEach((li, i) => { if (i >= SHOW_FIRST) li.hidden = open; });
          more.setAttribute('aria-expanded', String(!open));
          more.textContent = open ? `Show all ${rep.gaps.length} open stretches` : `Show only the best ${SHOW_FIRST}`;
        });
        sec.append(h('div', { class: 'yp-actions' }, more));
      }
      root.append(sec);
      const day = rep.gaps.flatMap((g) => g.suggestions).find((s) => s.unit === 'hour' || s.unit === 'day' || s.dayUseOfStaySpace);
      if (day) root.append(insuranceNode(day));
    }
    const f = featuresNode(); if (f) root.append(f);
    const l = listingsNode(); if (l) root.append(l);
    void mine;
  }

  build();
  return {
    update(next) { if (destroyed) return; o = { ...o, ...(next ?? {}) }; build(); },
    destroy() { destroyed = true; for (const c of controllers) c.abort(); controllers.clear(); root.replaceChildren(); root.classList.remove('yp'); root.removeAttribute('role'); root.removeAttribute('aria-labelledby'); root.removeAttribute('aria-busy'); },
  };
}
