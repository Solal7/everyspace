// Owner dashboard. All data comes from the server function; every value is put on the page as text, never as HTML.
import { config, accessToken } from './config.js';

const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));
const app = $('#app'); const statusEl = $('#status');
const NS = 'http://www.w3.org/2000/svg';

/** @param {string} tag @param {Record<string, any>} [attrs] @param {...(Node|string|null|undefined|false)} kids */
function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === null || v === undefined || v === false) continue; if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v === true ? '' : String(v)); }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
  return n;
}
const say = (/** @type {string} */ msg) => { statusEl.textContent = ''; setTimeout(() => { statusEl.textContent = msg; }, 30); };
const fmtDate = (/** @type {string|null} */ s) => (s ? new Date(s).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const plural = (/** @type {number} */ n, /** @type {string} */ w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const nice = (/** @type {string} */ s) => (s || '').replace(/_/g, ' ');
const KIND = { gap_detected: 'Gap found', listing_draft: 'Listing draft', receipt_uploaded: 'Receipt uploaded', ai_call: 'AI feature used' };

// ---------------------------------------------------------------- talking to the server
class NotFound extends Error {}
let demo = false; let token = null; let tokenLoaded = false;
async function api(/** @type {string} */ query) {
  if (!tokenLoaded) { token = await accessToken(); tokenLoaded = true; }
  let r;
  try { r = await fetch(`${config.apiPath}?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' }); }
  catch { throw new Error('network'); }
  if (r.status === 404) throw new NotFound();
  return r;
}
async function getJson(/** @type {string} */ query) {
  const r = await api(query);
  let j = null; try { j = await r.json(); } catch { /* handled below */ }
  if (!r.ok || !j?.ok) throw Object.assign(new Error('server'), { message: j?.error?.message });
  if (j.demo) { demo = true; $('#demoBadge').hidden = false; }
  return j.data;
}

// ---------------------------------------------------------------- the site's 404 page, shown to anyone without access
async function showNotFound() {
  document.title = 'Page not found';
  try {
    const url = new URL(config.notFoundPath, location.href);
    const html = await (await fetch(url, { cache: 'no-store' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script').forEach((s) => s.remove());
    doc.querySelectorAll('a[href^="./"]').forEach((a) => a.setAttribute('href', new URL(/** @type {string} */ (a.getAttribute('href')), url).pathname));
    document.head.querySelectorAll('link[rel=stylesheet]').forEach((l) => l.remove());
    document.head.append(...doc.head.querySelectorAll('style'));
    document.body.replaceChildren(...doc.body.childNodes);
    document.body.className = '';
  } catch {
    document.body.replaceChildren(h('main', { style: 'padding:2rem' }, h('h1', { text: "That page isn't here" }), h('p', {}, h('a', { href: '../', text: 'Start with your address' }))));
  }
}

// ---------------------------------------------------------------- pieces
function skeleton(rows = 6) {
  return h('div', { class: 'skel-block', 'aria-hidden': 'true' }, h('div', { class: 'skel skel-title' }),
    h('div', { class: 'skel-row' }, h('div', { class: 'skel skel-card' }), h('div', { class: 'skel skel-card' }), h('div', { class: 'skel skel-card' })),
    ...Array.from({ length: rows }, () => h('div', { class: 'skel skel-line' })));
}
function problem(/** @type {string} */ what, /** @type {() => void} */ retry) {
  const btn = h('button', { type: 'button', class: 'btn', text: 'Try again' }); btn.addEventListener('click', retry);
  return h('div', { class: 'note note-bad', role: 'alert' }, h('p', { class: 'note-title', text: what }), btn);
}
const stat = (/** @type {string} */ label, /** @type {number} */ n, /** @type {string} */ hint) => h('div', { class: 'stat' }, h('dt', { text: label }), h('dd', {}, h('span', { class: 'num', text: n.toLocaleString('en-US') }), hint ? h('span', { class: 'hint', text: hint }) : null));

/** Sign-ups per day as bars. Drawn at the real width so text stays 14px or more. */
function chart(/** @type {{date: string, count: number}[]} */ days) {
  const wrap = h('div', { class: 'chart' });
  const draw = () => {
    const W = Math.max(280, Math.floor(wrap.clientWidth || 640)); const H = 260; const m = { l: 44, r: 22, t: 12, b: 56 };
    const max = Math.max(1, ...days.map((d) => d.count)); const top = max <= 4 ? max : Math.ceil(max / 2) * 2;
    const iw = W - m.l - m.r; const ih = H - m.t - m.b; const bw = iw / days.length;
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', String(W)); svg.setAttribute('height', String(H));
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-labelledby', 'chart-title chart-desc');
    const add = (/** @type {string} */ t, /** @type {Record<string, string|number>} */ a, /** @type {string} */ [text] = ['']) => { const e = document.createElementNS(NS, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); if (text) e.textContent = text; svg.append(e); return e; };
    const t1 = add('title', { id: 'chart-title' }, ['Sign-ups per day, last 90 days']); void t1;
    add('desc', { id: 'chart-desc' }, [`${days.reduce((n, d) => n + d.count, 0)} sign-ups between ${days[0].date} and ${days.at(-1)?.date}. A table with the same numbers follows.`]);
    const ticks = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, top / 2, top];
    for (const v of ticks) { const y = m.t + ih - (v / top) * ih; add('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: 'grid' }); add('text', { x: m.l - 8, y: y + 5, 'text-anchor': 'end', class: 'tick' }, [String(v)]); }
    days.forEach((d, i) => { if (!d.count) return; const bh = (d.count / top) * ih; add('rect', { x: m.l + i * bw + Math.min(1, bw / 4), y: m.t + ih - bh, width: Math.max(1, bw - Math.min(2, bw / 2)), height: bh, rx: 1, class: 'bar' }); });
    add('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'axis' });
    const every = Math.ceil(days.length / Math.max(2, Math.floor(iw / 90)));
    days.forEach((d, i) => { if ((days.length - 1 - i) % every) return; const x = m.l + i * bw + bw / 2; add('line', { x1: x, x2: x, y1: m.t + ih, y2: m.t + ih + 5, class: 'axis' });
      add('text', { x, y: m.t + ih + 24, 'text-anchor': 'middle', class: 'tick' }, [new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })]); });
    add('text', { x: m.l + iw / 2, y: H - 8, 'text-anchor': 'middle', class: 'axis-title' }, ['Day of sign-up']);
    wrap.replaceChildren(svg);
  };
  const yTitle = h('p', { class: 'axis-label', text: 'Sign-ups per day (vertical axis)' });
  const table = h('table', { class: 'data' }, h('caption', { text: 'Sign-ups per day, last 90 days (days with none are included)' }),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Day' }), h('th', { scope: 'col', class: 'n', text: 'Sign-ups' }))),
    h('tbody', {}, ...days.map((d) => h('tr', {}, h('th', { scope: 'row', text: fmtDate(d.date + 'T00:00:00Z') }), h('td', { class: 'n', text: String(d.count) })))));
  const details = h('details', { class: 'more' }, h('summary', { text: 'Show the same numbers as a table' }), h('div', { class: 'scroll', role: 'region', 'aria-label': 'Sign-ups per day table', tabindex: 0 }, table));
  const box = h('div', {}, yTitle, wrap, details);
  queueMicrotask(draw);
  let last = 0; new ResizeObserver(() => { const w = wrap.clientWidth; if (w && w !== last) { last = w; draw(); } }).observe(wrap);
  return box;
}

// ---------------------------------------------------------------- accounts list
const state = { q: '', since: '', until: '', hasProperties: '', source: '', sort: 'created_at', dir: 'desc', page: 1 };
const COLS = [['email', 'Email', ''], ['created_at', 'Signed up', ''], ['last_sign_in_at', 'Last sign-in', ''], ['source', 'Source', ''], ['properties', 'Properties', 'n'], ['spaces', 'Spaces', 'n'],
  ['calendars', 'Calendars', 'n'], ['gaps', 'Gaps', 'n'], ['drafts', 'Drafts', 'n'], ['receipts', 'Receipts', 'n'], ['ai_calls', 'AI calls', 'n']];
const qs = (/** @type {boolean} */ all) => { const p = new URLSearchParams({ view: all ? 'export' : 'accounts', sort: state.sort, dir: state.dir });
  if (state.q) p.set('q', state.q); if (state.since) p.set('since', state.since); if (state.until) p.set('until', state.until); if (state.hasProperties) p.set('has_properties', state.hasProperties); if (state.source) p.set('source', state.source);
  if (!all) p.set('page', String(state.page)); return p.toString(); };

async function showList() {
  document.title = 'Accounts and activity';
  app.setAttribute('aria-busy', 'true'); app.replaceChildren(skeleton()); say('Loading accounts.');
  let sum;
  try { sum = await getJson('view=summary'); } catch (e) { if (e instanceof NotFound) return showNotFound(); app.setAttribute('aria-busy', 'false'); app.replaceChildren(problem('The numbers could not be loaded. Check your connection, then try again.', showList)); say('The numbers could not be loaded.'); return; }

  const heading = h('h1', { tabindex: -1, text: 'Accounts and activity' });
  const stats = h('dl', { class: 'stats' }, stat('Accounts', sum.total_accounts, 'All sign-ups'), stat('New this week', sum.new_this_week, 'Signed up in the last 7 days'), stat('Active this week', sum.active_this_week, 'Signed in during the last 7 days'),
    stat('Properties', sum.properties, 'Added by hosts'), stat('Spaces', sum.spaces, 'Parts of those properties'));
  const truncated = sum.truncated ? h('p', { class: 'note note-warn', text: 'There is more data than this page reads at once, so some numbers are low. Use the CSV export or narrow the filters.' }) : null;

  // filters
  const field = (/** @type {string} */ id, /** @type {string} */ label, /** @type {Node} */ input) => h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
  const fq = h('input', { id: 'f-q', type: 'search', name: 'q', value: state.q, autocomplete: 'off', maxlength: 100, placeholder: 'part of an email' });
  const fsince = h('input', { id: 'f-since', type: 'date', name: 'since', value: state.since }); const funtil = h('input', { id: 'f-until', type: 'date', name: 'until', value: state.until });
  const fhp = h('select', { id: 'f-hp', name: 'has_properties' }, h('option', { value: '', text: 'Any' }), h('option', { value: 'yes', text: 'Has properties' }), h('option', { value: 'no', text: 'No properties yet' }));
  const fsrc = h('select', { id: 'f-src', name: 'source' }, h('option', { value: '', text: 'Any source' }));
  fhp.value = state.hasProperties;
  const apply = h('button', { type: 'submit', class: 'btn', text: 'Apply filters' }); const clear = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Clear filters' });
  const form = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter accounts' }, field('f-q', 'Email contains', fq), field('f-since', 'Signed up from', fsince), field('f-until', 'Signed up until', funtil), field('f-hp', 'Properties', fhp), field('f-src', 'Source', fsrc),
    h('div', { class: 'actions' }, apply, clear));
  const results = h('div', { id: 'results' });
  const exportBtn = h('button', { type: 'button', class: 'btn btn-action', text: 'Download CSV' });

  const body = h('div', { class: 'stack' }, heading, truncated, stats,
    h('section', { 'aria-labelledby': 'h-chart', class: 'panel' }, h('h2', { id: 'h-chart', text: 'Sign-ups over time' }), h('p', { class: 'hint', text: 'Accounts created per day over the last 90 days.' }), chart(sum.signups_per_day)),
    h('section', { 'aria-labelledby': 'h-acc', class: 'panel' }, h('div', { class: 'row-between' }, h('h2', { id: 'h-acc', text: 'Accounts' }), exportBtn), form, results));
  app.replaceChildren(body); app.setAttribute('aria-busy', 'false'); heading.focus({ preventScroll: true });

  let timer = 0; let seq = 0;
  const readForm = () => { state.q = fq.value.trim(); state.since = fsince.value; state.until = funtil.value; state.hasProperties = fhp.value; state.source = fsrc.value; };
  async function load(/** @type {boolean} */ announce = true) {
    const mine = ++seq; results.setAttribute('aria-busy', 'true'); if (!results.firstChild) results.replaceChildren(skeleton(5));
    let data;
    try { data = await getJson(qs(false)); } catch (e) { if (mine !== seq) return; if (e instanceof NotFound) return showNotFound();
      results.replaceChildren(problem(e.message && e.message !== 'server' && e.message !== 'network' ? e.message : 'The accounts could not be loaded. Check your connection, then try again.', () => load())); say('The accounts could not be loaded.'); return; }
    if (mine !== seq) return;
    state.page = data.page;
    const have = new Set([...fsrc.options].map((o) => o.value));
    for (const s of data.sources) if (!have.has(s)) fsrc.append(h('option', { value: s, text: nice(s) })); fsrc.value = state.source;
    results.setAttribute('aria-busy', 'false'); results.replaceChildren(renderTable(data, load)); if (announce) say(`${plural(data.total, 'account')} match. Page ${data.page} of ${data.pages}.`);
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); readForm(); state.page = 1; load(); });
  for (const el of [fsince, funtil, fhp, fsrc]) el.addEventListener('change', () => { readForm(); state.page = 1; load(); });
  fq.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { readForm(); state.page = 1; load(); }, 300); });
  clear.addEventListener('click', () => { Object.assign(state, { q: '', since: '', until: '', hasProperties: '', source: '', page: 1 }); fq.value = fsince.value = funtil.value = fhp.value = fsrc.value = ''; load(); fq.focus(); });
  exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true; say('Preparing the CSV file.');
    try { const r = await api(qs(true)); if (!r.ok) throw new Error('x'); const url = URL.createObjectURL(await r.blob()); const a = h('a', { href: url, download: 'accounts.csv' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); say('The CSV file was downloaded.'); }
    catch (e) { if (e instanceof NotFound) return showNotFound(); say('The CSV file could not be made. Try again in a minute.'); }
    finally { exportBtn.disabled = false; }
  });
  await load();
}

function renderTable(/** @type {any} */ data, /** @type {() => void} */ reload) {
  if (!data.total) return h('div', { class: 'empty' }, h('p', { class: 'note-title', text: 'No accounts match.' }), h('p', { text: 'Try a shorter search, a wider date range, or clear the filters.' }));
  const head = h('tr', {}, ...COLS.map(([key, label, cls]) => {
    const on = state.sort === key; const btn = h('button', { type: 'button', class: 'sort', 'data-sort': key }, label, h('span', { class: 'arrow', 'aria-hidden': 'true', text: on ? (state.dir === 'asc' ? '▲' : '▼') : '' }));
    btn.addEventListener('click', async () => { if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc'; else { state.sort = key; state.dir = key === 'email' || key === 'source' ? 'asc' : 'desc'; } state.page = 1; await reload(); document.querySelector(`[data-sort="${key}"]`)?.focus(); });
    return h('th', { scope: 'col', class: cls, 'aria-sort': on ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none' }, btn);
  }));
  const rows = data.accounts.map((/** @type {any} */ a) => h('tr', {}, h('th', { scope: 'row', class: 'email' }, h('a', { href: `#account/${encodeURIComponent(a.id)}`, text: a.email || '(no email)' })),
    h('td', { text: fmtDate(a.created_at) }), h('td', { text: a.last_sign_in_at ? fmtDate(a.last_sign_in_at) : 'Never' }), h('td', { text: nice(a.source) + (a.signup_source ? ` (${a.signup_source})` : '') }),
    ...['properties', 'spaces', 'calendars', 'gaps', 'drafts', 'receipts', 'ai_calls'].map((k) => h('td', { class: 'n', text: String(a[k]) }))));
  const table = h('table', { class: 'data wide' }, h('caption', { class: 'sr-only', text: `Accounts, sorted by ${COLS.find((c) => c[0] === state.sort)?.[1]} ${state.dir === 'asc' ? 'ascending' : 'descending'}` }), h('thead', {}, head), h('tbody', {}, ...rows));
  const prev = h('button', { type: 'button', class: 'btn', text: 'Previous', disabled: data.page <= 1 }); const next = h('button', { type: 'button', class: 'btn', text: 'Next', disabled: data.page >= data.pages });
  prev.addEventListener('click', () => { state.page = data.page - 1; reload(); }); next.addEventListener('click', () => { state.page = data.page + 1; reload(); });
  return h('div', {}, h('p', { class: 'count', text: `${plural(data.total, 'account')}` }), h('div', { class: 'scroll', role: 'region', 'aria-label': 'Accounts table, scrolls sideways on small screens', tabindex: 0 }, table),
    h('nav', { class: 'pager', 'aria-label': 'Pages' }, prev, h('span', { class: 'page-of', text: `Page ${data.page} of ${data.pages}` }), next));
}

// ---------------------------------------------------------------- one account
async function showAccount(/** @type {string} */ id) {
  app.setAttribute('aria-busy', 'true'); app.replaceChildren(skeleton(4)); say('Loading the account.');
  let d;
  try { d = await getJson(`view=account&id=${encodeURIComponent(id)}`); } catch (e) {
    if (e instanceof NotFound) return showNotFound(); app.setAttribute('aria-busy', 'false');
    const back = h('a', { class: 'btn', href: '#', text: 'Back to all accounts' });
    app.replaceChildren(h('div', { class: 'stack' }, h('div', { class: 'note note-bad', role: 'alert' }, h('p', { class: 'note-title', text: e.message && e.message !== 'server' && e.message !== 'network' ? e.message : 'This account could not be loaded. Check your connection, then try again.' }), back))); say('The account could not be loaded.'); return; }
  const a = d.account; document.title = `${a.email} - Accounts`;
  const spaceName = new Map(d.spaces.map((/** @type {any} */ s) => [s.id, s.title])); const propName = new Map(d.properties.map((/** @type {any} */ p) => [p.id, p.title]));
  const heading = h('h1', { tabindex: -1, class: 'break', text: a.email });
  const section = (/** @type {string} */ title, /** @type {string[]} */ cols, /** @type {Node[][]} */ rows, /** @type {string} */ empty) => {
    const id = 'h-' + title.toLowerCase().replace(/\W+/g, '-');
    return h('section', { class: 'panel', 'aria-labelledby': id }, h('h2', { id, text: `${title} (${rows.length})` }), rows.length
      ? h('div', { class: 'scroll', role: 'region', 'aria-label': `${title} table`, tabindex: 0 }, h('table', { class: 'data' }, h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', { scope: 'col', text: c })))),
        h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))))
      : h('p', { class: 'empty-line', text: empty }));
  };
  const t = (/** @type {any} */ s) => document.createTextNode(s == null || s === '' ? 'Not set' : String(s));
  const badge = (/** @type {string} */ s) => h('span', { class: `badge badge-${s === 'ok' || s === 'live' ? 'ok' : s === 'error' ? 'bad' : 'warn'}`, text: nice(s) });
  const meta = h('dl', { class: 'meta' }, ...[['Signed up', fmtDate(a.created_at)], ['Last sign-in', a.last_sign_in_at ? fmtDate(a.last_sign_in_at) : 'Never'], ['Source', nice(a.source)], ['Sign-up source', a.signup_source || 'Not recorded']].map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v }))));
  const c = d.counts; const counts = h('dl', { class: 'stats small' }, stat('Properties', c.properties, ''), stat('Spaces', c.spaces, ''), stat('Calendars', c.calendars, ''), stat('Gaps found', c.gaps, ''), stat('Listing drafts', c.drafts, ''), stat('Receipts', c.receipts, ''), stat('AI calls', c.ai_calls, ''));
  const ai = Object.entries(d.ai_by_feature);
  const body = h('div', { class: 'stack' }, h('a', { class: 'btn back', href: '#', text: '← All accounts' }), heading, meta, counts,
    section('Properties', ['Title', 'Address', 'City', 'Added'], d.properties.map((/** @type {any} */ p) => [t(p.title), t(p.address), t(p.city), t(fmtDate(p.created_at))]), 'No properties yet.'),
    section('Spaces', ['Space', 'Type', 'Property', 'Added'], d.spaces.map((/** @type {any} */ s) => [t(s.title), t(nice(s.category)), t(propName.get(s.property_id)), t(fmtDate(s.created_at))]), 'No spaces yet.'),
    section('Listings', ['Space', 'Site', 'Status'], d.listings.map((/** @type {any} */ l) => [t(spaceName.get(l.space_id)), t(nice(l.channel)), badge(l.status)]), 'No listings yet.'),
    section('Calendars', ['Space', 'Site', 'Status', 'Last synced', 'Events'], d.calendars.map((/** @type {any} */ k) => [t(spaceName.get(k.space_id)), t(nice(k.channel)), badge(k.status), t(k.last_synced_at ? fmtDate(k.last_synced_at) : 'Never'), t(k.event_count ?? '')]), 'No calendars connected yet.'),
    section('AI features used', ['Feature', 'Calls'], ai.map(([f, n]) => [t(f), t(n)]), 'No AI features used yet.'),
    section('Recent activity', ['What', 'Feature', 'When'], d.recent_events.map((/** @type {any} */ e) => [t(KIND[/** @type {keyof typeof KIND} */ (e.kind)] ?? e.kind), t(e.feature ?? ''), t(fmtDate(e.created_at))]), 'No activity yet.'));
  app.replaceChildren(body); app.setAttribute('aria-busy', 'false'); heading.focus({ preventScroll: true }); window.scrollTo(0, 0); say(`${a.email}. Account details loaded.`);
}

// ---------------------------------------------------------------- routing: #account/<id> so Back works
function route() {
  const m = /^#account\/([^/?]+)$/.exec(location.hash);
  if (m) return showAccount(decodeURIComponent(m[1]));
  return showList();
}
addEventListener('hashchange', route);
route();
