// Host Console: "Receipts". The host adds a photo or PDF of a receipt for a property; a function reads it (/api/receipt-extract), the
// fields it found are shown in an editable row for the host to check, and only then saved. Totals by category and by property for a
// chosen year, a CSV for the year, and a clean page to print or save as PDF. This is a record-keeping aid, not tax advice.
//
// Mount:  const panel = mountReceipts(el, { properties, store, api, today })
//   properties  [{id, name}]                  the host's properties
//   store       {list(), save(receipt), remove(id)}   sync or async. Default: localStore() (this browser only, fields only)
//   api         {receiptExtract, fetch?, headers?}   URL (default /api/receipt-extract); null = no reading, add by hand
//   today       'YYYY-MM-DD'                  no clock is read here
// Returns { destroy(), reload() }.
// The file itself is never stored: only the fields the host confirmed. Everything on screen is inserted as text.
import { normalizeReceipt, categorize, totals, toCsv, exportSummary, dollarsToCents, NOT_TAX_ADVICE, MAX_TOTAL_CENTS, MIN_DATE } from '../core/receipts.js';
import { RECEIPT_CATEGORIES } from '../core/data/receipt-categories.js';

export const MAX_FILE_BYTES = 3 * 1024 * 1024; // the server takes 4.5 MB a request; base64 adds a third
export const FILE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);
const ACCEPT = FILE_TYPES.join(',');
const DEFAULT_API = Object.freeze({ receiptExtract: '/api/receipt-extract' });
const KEYS = ['id', 'date', 'vendor', 'description', 'amountCents', 'currency', 'category', 'tags', 'propertyId', 'source', 'confidence', 'needsReview', 'reasons', 'demo', 'reviewed'];
let mounts = 0;

/** Receipts kept in this browser (localStorage), fields only. Falls back to memory when storage is switched off. */
export function localStore(key = 'everyspace.receipts', storage) {
  let st = storage;
  if (st === undefined) { try { st = window.localStorage; } catch { st = null; } }
  let memory = [];
  const read = () => { try { const v = JSON.parse(st.getItem(key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return memory; } };
  const write = (list) => { memory = list; try { st.setItem(key, JSON.stringify(list)); } catch { /* storage full or off: kept in memory for this visit */ } };
  const pick = (r) => Object.fromEntries(KEYS.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
  return {
    list: () => read(),
    save(r) { const rec = pick(r); const all = read().filter((x) => x.id !== rec.id); all.push(rec); write(all); },
    remove(id) { write(read().filter((x) => x.id !== id)); },
  };
}

function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? '' : String(v));
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
const catLabel = (k) => RECEIPT_CATEGORIES.find((c) => c.key === k)?.label ?? 'Other';
const plain = (why) => String(why ?? '').replace(/\s*May qualify: ask your accountant\.$/, '').trim();

export function moneyText(cents, currency = 'USD') {
  if (!Number.isSafeInteger(cents)) return '';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${currency}`; }
}
const dateText = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
  ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T12:00:00Z`)) : 'No date');
const plus = (cents) => (cents / 100).toFixed(2);

async function toBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** @param {HTMLElement} root */
export function mountReceipts(root, deps = {}) {
  if (!root || typeof root.append !== 'function') throw new TypeError('mountReceipts needs an element to mount into');
  const id = `rp${++mounts}`;
  const properties = Array.isArray(deps.properties) ? deps.properties.filter((p) => p && p.id) : [];
  const store = deps.store ?? localStore();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(deps.today ?? '') ? deps.today : new Date().toISOString().slice(0, 10);
  const api = deps.api === null ? null : { ...DEFAULT_API, ...(deps.api ?? {}) };
  let items = [], year = Number(today.slice(0, 4)), destroyed = false, uid = 0, lastRemoved = null;
  const nameOf = (pid) => properties.find((p) => p.id === pid)?.name ?? (pid ? 'Another property' : 'No property');
  const controllers = new Set();
  const sorted = () => [...items].sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : (a.date ?? '') > (b.date ?? '') ? -1 : 0));

  root.classList.add('rp');
  root.setAttribute('role', 'region'); root.setAttribute('aria-labelledby', `${id}-h`);

  // ------------------------------------------------------------------ fixed parts
  const status = h('p', { class: 'rp-status', role: 'status', 'aria-live': 'polite', 'data-rp': 'status' });
  const say = (msg, undo) => {
    status.replaceChildren(msg);
    if (undo) { const b = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'undo' }, 'Undo'); b.addEventListener('click', undo); status.append(' ', b); }
  };
  const badge = () => h('span', { class: 'rp-badge', 'data-rp': 'demo' }, 'Demo data');
  const flag = () => h('span', { class: 'rp-flag', 'data-rp': 'check' }, 'Check this one');

  const propSelect = (sid) => {
    const s = h('select', { id: sid, 'data-rp': 'property' }, properties.map((p) => h('option', { value: p.id }, p.name ?? p.id)));
    if (!properties.length) s.append(h('option', { value: '' }, 'No property yet'));
    return s;
  };
  const addProp = propSelect(`${id}-prop`);
  const fileInput = h('input', { type: 'file', id: `${id}-file`, class: 'rp-file', accept: ACCEPT, multiple: true, 'data-rp': 'file' });
  const pickLabel = h('label', { for: `${id}-file`, class: 'rp-btn rp-primary', 'data-rp': 'pick' }, 'Choose a photo or PDF of a receipt');
  const manual = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'manual' }, 'Add a receipt by hand');
  const messages = h('ul', { class: 'rp-messages', 'data-rp': 'messages', 'aria-label': 'Receipts that need attention' });
  const drop = h('div', { class: 'rp-drop', 'data-rp': 'drop' },
    h('div', { class: 'rp-field' }, h('label', { for: `${id}-prop` }, 'Property'), addProp),
    h('div', { class: 'rp-pickrow' }, fileInput, pickLabel, manual),
    h('p', { class: 'rp-muted' }, 'A JPEG, PNG, WebP or GIF photo, or a PDF, up to 3 MB each. You can also drop files here.'),
    h('p', { class: 'rp-muted', 'data-rp': 'local' }, 'Kept on this device for now. Only the details you confirm are saved, never the photo or PDF itself.'));
  const drafts = h('ul', { class: 'rp-drafts', 'data-rp': 'drafts' });
  const totalsBox = h('section', { class: 'rp-section', 'aria-labelledby': `${id}-th`, 'data-rp': 'totals' });
  const listHead = h('h3', { class: 'rp-h3', id: `${id}-lh`, tabindex: '-1' }, 'Your receipts');
  const list = h('ul', { class: 'rp-list', 'data-rp': 'list', 'aria-labelledby': `${id}-lh` });
  const empty = h('p', { class: 'rp-muted', 'data-rp': 'none' }, 'No receipts yet. Add a photo or a PDF, or add one by hand.');
  const printBox = h('div', { class: 'rp-print', 'data-rp': 'print' });
  const dlgHost = h('div');

  root.append(
    h('div', { class: 'rp-head' }, h('h2', { class: 'rp-h2', id: `${id}-h` }, 'Receipts'),
      h('p', { class: 'rp-note', 'data-rp': 'notax' }, NOT_TAX_ADVICE)),
    status,
    h('section', { class: 'rp-section', 'aria-labelledby': `${id}-ah` }, h('h3', { class: 'rp-h3', id: `${id}-ah` }, 'Add a receipt'), drop, messages, drafts),
    totalsBox,
    h('section', { class: 'rp-section' }, listHead, list, empty),
    printBox, dlgHost);

  // ------------------------------------------------------------------ the editable row
  function editor(draft, { isNew, onSave, onCancel, heading }) {
    const n = ++uid; const fid = (k) => `${id}-e${n}-${k}`;
    const li = h('li', { class: 'rp-edit', 'data-rp': 'editor', tabindex: '-1' });
    const form = h('form', { novalidate: true, 'aria-labelledby': fid('h') });
    const err = {}; const input = {};
    const field = (key, label, el, hint) => {
      input[key] = el; el.id = fid(key);
      const p = h('p', { class: 'rp-err', id: fid(`${key}-err`), 'data-rp': `err-${key}` }); err[key] = p;
      el.setAttribute('aria-describedby', hint ? `${fid(`${key}-hint`)} ${p.id}` : p.id);
      return h('div', { class: 'rp-field' }, h('label', { for: el.id }, label), el, hint ? h('p', { class: 'rp-hint', id: fid(`${key}-hint`) }, hint) : null, p);
    };
    const cat = h('select', { 'data-rp': 'f-category' }, RECEIPT_CATEGORIES.map((c) => h('option', { value: c.key }, c.label)));
    const prop = propSelect(fid('property')); prop.setAttribute('data-rp', 'f-property');
    const f = {
      date: h('input', { type: 'date', 'data-rp': 'f-date', min: MIN_DATE, max: today, value: draft.date ?? '' }),
      vendor: h('input', { type: 'text', 'data-rp': 'f-vendor', maxlength: 200, autocomplete: 'off', value: draft.vendor ?? '' }),
      amount: h('input', { type: 'text', inputmode: 'decimal', 'data-rp': 'f-amount', autocomplete: 'off', value: Number.isSafeInteger(draft.amountCents) ? plus(draft.amountCents) : '' }),
      currency: h('input', { type: 'text', 'data-rp': 'f-currency', maxlength: 3, autocomplete: 'off', value: draft.currency ?? 'USD' }),
      description: h('input', { type: 'text', 'data-rp': 'f-description', maxlength: 200, autocomplete: 'off', value: draft.description ?? '' }),
      tags: h('input', { type: 'text', 'data-rp': 'f-tags', autocomplete: 'off', value: (draft.tags ?? []).join(', ') }),
    };
    cat.value = draft.category ?? 'other';
    if (draft.propertyId && properties.some((p) => p.id === draft.propertyId)) prop.value = draft.propertyId;
    const save = h('button', { type: 'submit', class: 'rp-btn rp-solid', 'data-rp': 'save' }, isNew ? 'Save receipt' : 'Save changes');
    const cancel = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'cancel' }, 'Cancel');
    const mq = RECEIPT_CATEGORIES.find((c) => c.key === draft.category)?.mayQualify ?? [];
    form.append(
      h('h4', { class: 'rp-h4', id: fid('h') }, heading, draft.needsReview ? ' ' : null, draft.needsReview ? flag() : null, draft.demo ? ' ' : null, draft.demo ? badge() : null),
      draft.needsReview && draft.reasons?.length ? h('p', { class: 'rp-muted' }, `Please look at: ${draft.reasons.map((r) => ({ date: 'the date', vendor: 'the shop', amount: 'the amount', category: 'the category', property: 'the property', currency: 'the currency', confidence: 'how sure the reading was', lines: 'the line items' }[r] ?? r)).join(', ')}.`) : null,
      h('div', { class: 'rp-grid' },
        field('date', 'Date', f.date), field('vendor', 'Shop or company', f.vendor), field('amount', 'Amount', f.amount, 'The total paid, for example 42.50'),
        field('currency', 'Currency', f.currency, 'Three letters, for example USD'), field('category', 'Category', cat), field('property', 'Property', prop),
        field('description', 'What it was for (optional)', f.description), field('tags', 'Tags (optional)', f.tags, 'Separate with commas')),
      mq.length ? h('p', { class: 'rp-muted', 'data-rp': 'may-qualify' }, `May qualify — ask your accountant: ${plain(mq[0].why)}`) : null,
      h('div', { class: 'rp-actions' }, save, cancel));
    input.category = cat; input.property = prop; Object.assign(input, f);
    cat.addEventListener('change', () => { const c = RECEIPT_CATEGORIES.find((x) => x.key === cat.value); const el = form.querySelector('[data-rp=may-qualify]'); if (el) el.textContent = c?.mayQualify.length ? `May qualify — ask your accountant: ${plain(c.mayQualify[0].why)}` : ''; });

    function check() {
      const e = {};
      const d = f.date.value.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) e.date = 'Enter the date of the purchase, for example 2026-05-31.';
      else if (d > today) e.date = 'That date has not happened yet. Enter the date of the purchase.';
      else if (d < MIN_DATE) e.date = 'Enter a date from the year 2000 on.';
      if (!f.vendor.value.trim()) e.vendor = 'Enter the name of the shop or company.';
      const cents = dollarsToCents(f.amount.value);
      if (cents === null) e.amount = 'Enter the amount as a number, for example 42.50.';
      else if (cents === 0) e.amount = 'The amount has to be more than zero.';
      else if (cents > MAX_TOTAL_CENTS) e.amount = 'That amount is too large to be a receipt. Check the digits.';
      if (!/^[A-Za-z]{3}$/.test(f.currency.value.trim())) e.currency = 'Enter a three-letter currency code, for example USD.';
      if (!prop.value) e.property = 'Choose the property this belongs to.';
      return { e, cents };
    }
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const { e, cents } = check();
      for (const k of Object.keys(err)) { err[k].textContent = e[k] ?? ''; input[k].setAttribute('aria-invalid', e[k] ? 'true' : 'false'); }
      const first = Object.keys(e)[0];
      if (first) { input[first].focus(); say(`Please fix ${Object.keys(e).length === 1 ? 'one thing' : `${Object.keys(e).length} things`} in this receipt.`); return; }
      const base = normalizeReceipt({ id: draft.id ?? newId(), date: f.date.value.trim(), vendor: f.vendor.value, description: f.description.value, amountCents: cents,
        currency: f.currency.value, category: cat.value, propertyId: prop.value, source: draft.source === 'extracted' ? 'extracted' : 'manual', confidence: draft.confidence ?? undefined });
      const tags = f.tags.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12);
      // The host has looked at every field, so the "check this one" flag is cleared. Where it came from is still kept.
      const rec = { ...base, tags, needsReview: false, reasons: [], reviewed: true, ...(draft.demo ? { demo: true } : {}) };
      save.disabled = true;
      try { await onSave(rec); } catch { save.disabled = false; say('That could not be saved on this device. Try again.'); }
    });
    cancel.addEventListener('click', onCancel);
    li.append(form);
    return { li, focus: () => (input.date.focus()) };
  }

  // ------------------------------------------------------------------ list, totals
  const rowNode = (r) => {
    const li = h('li', { class: 'rp-row', 'data-rp': 'row', 'data-id': r.id, tabindex: '-1' });
    const mq = RECEIPT_CATEGORIES.find((c) => c.key === r.category)?.mayQualify ?? [];
    const edit = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'edit', 'aria-label': `Edit ${r.vendor ?? 'receipt'} from ${dateText(r.date)}` }, 'Edit');
    const del = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'remove', 'aria-label': `Remove ${r.vendor ?? 'receipt'} from ${dateText(r.date)}` }, 'Remove');
    edit.addEventListener('click', () => startEdit(r, li, edit));
    del.addEventListener('click', () => askRemove(r, del));
    li.append(
      h('div', { class: 'rp-main' }, h('p', { class: 'rp-vendor' }, r.vendor ?? 'No name'), h('p', { class: 'rp-amount' }, moneyText(r.amountCents, r.currency))),
      h('p', { class: 'rp-meta' }, `${dateText(r.date)} · ${catLabel(r.category)} · ${nameOf(r.propertyId)}`),
      r.description ? h('p', { class: 'rp-meta' }, r.description) : null,
      (r.tags?.length) ? h('p', { class: 'rp-meta' }, `Tags: ${r.tags.join(', ')}`) : null,
      (r.demo || r.needsReview) ? h('p', { class: 'rp-badges' }, r.demo ? badge() : null, r.needsReview ? flag() : null) : null,
      mq.length ? h('p', { class: 'rp-meta rp-mq', 'data-rp': 'may-qualify' }, `May qualify — ask your accountant: ${plain(mq[0].why)}`) : null,
      h('div', { class: 'rp-actions' }, edit, del));
    return li;
  };

  function renderTotals() {
    const years = [...new Set([Number(today.slice(0, 4)), ...items.map((r) => Number((r.date ?? '').slice(0, 4))).filter((y) => y >= 1900)])].sort((a, b) => b - a);
    if (!years.includes(year)) years.unshift(year);
    const t = totals(items, { year });
    const sel = h('select', { id: `${id}-year`, 'data-rp': 'year' }, years.map((y) => h('option', { value: y }, y)));
    sel.value = String(year);
    sel.addEventListener('change', () => { year = Number(sel.value); renderTotals(); renderList(); say(`Showing ${year}.`); document.getElementById(`${id}-year`)?.focus(); });
    const table = (cap, head, rows) => h('table', { class: 'rp-table' }, h('caption', null, cap),
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, head), h('th', { scope: 'col', class: 'rp-r' }, 'Receipts'), h('th', { scope: 'col', class: 'rp-r' }, 'Amount'))),
      h('tbody', null, rows.map((r) => h('tr', null, h('th', { scope: 'row' }, r[0]), h('td', { class: 'rp-r' }, r[1]), h('td', { class: 'rp-r' }, r[2])))));
    const dl = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'csv' }, `Download CSV for ${year}`);
    const pr = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'print-btn' }, 'Print or save as PDF');
    dl.addEventListener('click', downloadCsv); pr.addEventListener('click', printIt);
    totalsBox.replaceChildren(
      h('h3', { class: 'rp-h3', id: `${id}-th` }, 'Totals'),
      h('div', { class: 'rp-field rp-year' }, h('label', { for: `${id}-year` }, 'Year'), sel),
      t.count
        ? h('div', { class: 'rp-totals' },
          h('p', { class: 'rp-lead', 'data-rp': 'total' }, `${t.count} ${t.count === 1 ? 'receipt' : 'receipts'} in ${year}, ${moneyText(t.totalCents)} in all.${leftOut(t)}`),
          table(`${year} by category`, 'Category', t.byCategory.map((c) => [c.label, c.count, moneyText(c.cents)])),
          table(`${year} by property`, 'Property', t.byProperty.map((p) => [nameOf(p.propertyId), p.count, moneyText(p.cents)])),
          t.needsReviewCount ? h('p', { class: 'rp-muted' }, `${t.needsReviewCount} still ${t.needsReviewCount === 1 ? 'needs' : 'need'} a check.`) : null,
          (t.excluded.otherCurrency || t.excluded.noAmount || t.excluded.noDate) ? h('p', { class: 'rp-muted' }, `Left out of the totals: ${[t.excluded.otherCurrency && `${t.excluded.otherCurrency} in another currency`, t.excluded.noAmount && `${t.excluded.noAmount} with no amount`, t.excluded.noDate && `${t.excluded.noDate} with no date`].filter(Boolean).join(', ')}.`) : null)
        : h('p', { class: 'rp-muted', 'data-rp': 'total' }, `No receipts in ${year} yet.`),
      h('div', { class: 'rp-actions' }, dl, pr));
    renderPrint();
  }
  function renderList() {
    const rows = sorted().filter((r) => (r.date ?? '').startsWith(`${year}-`) || !r.date);
    list.replaceChildren(...rows.map(rowNode));
    empty.hidden = rows.length > 0;
    empty.textContent = items.length ? `No receipts in ${year}. Pick another year to see the rest.` : 'No receipts yet. Add a photo or a PDF, or add one by hand.';
  }
  // What the total does not include, said in words: the list below shows every receipt of the year, the total counts one currency.
  function leftOut(t) {
    const oc = t.excluded?.otherCurrency ?? 0; const na = t.excluded?.noAmount ?? 0; const parts = [];
    if (oc) parts.push(`${oc} receipt${oc === 1 ? '' : 's'} in other currencies ${oc === 1 ? 'is' : 'are'} listed below but not in this total, which counts ${t.currency ?? 'USD'} only`);
    if (na) parts.push(`${na} receipt${na === 1 ? ' has' : 's have'} no amount and ${na === 1 ? 'is' : 'are'} not in it`);
    return parts.length ? ` ${parts.join('. ')}.` : '';
  }
  function renderPrint() {
    const named = items.map((r) => ({ ...r, propertyId: r.propertyId }));
    const s = exportSummary(named, { year });
    printBox.replaceChildren(
      h('h1', null, `${s.title}`), h('p', null, `Prepared ${dateText(today)}. ${s.totals.count} receipts, ${moneyText(s.totals.totalCents)} in all.${leftOut(s.totals)}`),
      h('h2', null, 'By category'), h('ul', null, s.totals.byCategory.map((c) => h('li', null, `${c.label}: ${moneyText(c.cents)} (${c.count})`))),
      h('h2', null, 'By property'), h('ul', null, s.totals.byProperty.map((p) => h('li', null, `${nameOf(p.propertyId)}: ${moneyText(p.cents)} (${p.count})`))),
      h('h2', null, 'Receipts'), h('ul', null, sorted().filter((r) => (r.date ?? '').startsWith(`${year}-`)).map((r) => h('li', null, `${dateText(r.date)}, ${r.vendor ?? 'No name'}, ${catLabel(r.category)}, ${nameOf(r.propertyId)}, ${moneyText(r.amountCents, r.currency)}${r.needsReview ? ' (needs a check)' : ''}`))),
      s.mayQualify.length ? h('h2', null, 'May qualify — ask your accountant') : null,
      s.mayQualify.length ? h('ul', null, s.mayQualify.map((m) => h('li', null, `${m.label}: ${plain(m.items[0].why)}`))) : null,
      h('p', { class: 'rp-print-note' }, s.notTaxAdvice));
  }
  function downloadCsv() {
    const csv = toCsv(items.map((r) => ({ ...r, propertyId: nameOf(r.propertyId) })), { year });
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: `receipts-${year}.csv`, class: 'rp-sr' });
    root.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    say(`CSV for ${year} downloaded.`);
  }
  function printIt() {
    const de = document.documentElement;
    const off = () => { de.classList.remove('rp-printing'); window.removeEventListener('afterprint', off); };
    window.addEventListener('afterprint', off);
    de.classList.add('rp-printing');
    try { window.print(); } finally { if (!('onafterprint' in window)) off(); }
  }

  // ------------------------------------------------------------------ add, edit, remove
  async function persist(rec) {
    await store.save(rec);
    const i = items.findIndex((x) => x.id === rec.id);
    if (i >= 0) items[i] = rec; else items.push(rec);
    if ((rec.date ?? '').length === 10) year = Number(rec.date.slice(0, 4));
    renderTotals(); renderList();
  }
  function startEdit(r, rowLi, opener) {
    const ed = editor(r, { isNew: false, heading: 'Edit this receipt',
      onSave: async (rec) => { await persist(rec); say('Receipt saved.'); root.querySelector(`[data-id="${CSS.escape(rec.id)}"]`)?.focus(); },
      onCancel: () => { ed.li.replaceWith(rowLi); opener.focus(); } });
    rowLi.replaceWith(ed.li); ed.focus();
  }
  function addDraft(draft, { heading, opener, replace }) {
    const ed = editor(draft, { isNew: true, heading,
      onSave: async (rec) => { await persist(rec); ed.li.remove(); say('Receipt saved.'); root.querySelector(`[data-id="${CSS.escape(rec.id)}"]`)?.focus(); },
      onCancel: () => { ed.li.remove(); say('Not saved.'); (opener?.isConnected ? opener : manual).focus(); } });
    if (replace) replace.replaceWith(ed.li); else drafts.prepend(ed.li);
    ed.focus();
  }
  manual.addEventListener('click', () => addDraft({ date: today, propertyId: addProp.value, category: 'other', source: 'manual', currency: 'USD' }, { heading: 'New receipt', opener: manual }));

  function message(text, retry) {
    const li = h('li', { class: 'rp-msg', 'data-rp': 'message' }, h('span', null, text));
    if (retry) { const b = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'by-hand' }, 'Add it by hand'); b.addEventListener('click', () => { li.remove(); retry(); }); li.append(b); }
    const x = h('button', { type: 'button', class: 'rp-btn rp-quiet', 'data-rp': 'dismiss' }, 'Dismiss');
    x.addEventListener('click', () => { li.remove(); manual.focus(); });
    li.append(x); messages.append(li); return li;
  }

  async function readOne(file) {
    if (!FILE_TYPES.includes(file.type)) { message(`${file.name} is not a photo or PDF Everyspace can read. Use a JPEG, PNG, WebP or GIF photo, or a PDF.`); return; }
    if (file.size > MAX_FILE_BYTES) { message(`${file.name} is larger than 3 MB. Take the photo again at a lower quality, or scan at a smaller size.`); return; }
    const propertyId = addProp.value || null;
    const row = h('li', { class: 'rp-reading', 'data-rp': 'reading', 'aria-busy': 'true' }, h('p', { class: 'rp-strong' }, `Reading ${file.name}`), h('span', { class: 'rp-skel', 'aria-hidden': 'true' }));
    drafts.prepend(row); say(`Reading ${file.name}.`);
    const byHand = () => addDraft({ date: today, propertyId, category: 'other', source: 'manual', currency: 'USD' }, { heading: 'New receipt', opener: manual });
    const fail = () => { row.remove(); message(`Everyspace could not read ${file.name} just now.`, byHand); say(`Could not read ${file.name}.`); };
    if (!api || !api.receiptExtract) { fail(); return; }
    const ctl = new AbortController(); controllers.add(ctl);
    try {
      const data64 = await toBase64(file);
      const extra = typeof api.headers === 'function' ? await api.headers() : (api.headers ?? {});
      const res = await (api.fetch ?? ((...a) => fetch(...a)))(api.receiptExtract, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, signal: ctl.signal,
        body: JSON.stringify({ file: { mediaType: file.type, data: data64 }, propertyId, today }) });
      const json = await res.json();
      if (destroyed) return;
      if (!res.ok || !json?.ok || !json.data?.receipt) { fail(); return; }
      const d = json.data;
      const guess = d.category?.key ?? categorize({ vendor: d.receipt.vendor }).category;
      const rec = normalizeReceipt({ ...d.receipt, category: guess, propertyId, source: 'extracted', id: newId() });
      rec.tags = d.category?.tags ?? rec.tags; if (json.demo === true) rec.demo = true;
      addDraft(rec, { heading: 'Check what was read', opener: manual, replace: row });
      say(json.capped === true && typeof json.limit === 'string' ? `${json.limit} This is sample data, not your receipt. Fill in the details yourself.` : `Read ${file.name}. Check the details, then save.`);
    } catch { if (!destroyed) fail(); } finally { controllers.delete(ctl); }
  }
  async function handleFiles(files) { for (const f of [...files]) await readOne(f); }
  fileInput.addEventListener('change', async () => { const fs = [...fileInput.files]; fileInput.value = ''; await handleFiles(fs); });
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('rp-over'); });
  for (const ev of ['dragleave', 'dragend']) drop.addEventListener(ev, () => drop.classList.remove('rp-over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('rp-over'); handleFiles(e.dataTransfer?.files ?? []); });

  function askRemove(r, opener) {
    const dlg = h('dialog', { class: 'rp-dialog', 'aria-labelledby': `${id}-rh`, 'data-rp': 'confirm' });
    const keep = h('button', { type: 'button', class: 'rp-btn rp-solid', 'data-rp': 'keep', autofocus: true }, 'Keep it');
    const go = h('button', { type: 'button', class: 'rp-btn', 'data-rp': 'confirm-remove' }, 'Remove it');
    dlg.append(h('h2', { class: 'rp-h3', id: `${id}-rh` }, 'Remove this receipt?'),
      h('p', null, `${r.vendor ?? 'No name'}, ${dateText(r.date)}, ${moneyText(r.amountCents, r.currency)}.`),
      h('p', { class: 'rp-muted' }, 'It is taken off your list and your totals. You can undo it straight after.'),
      h('div', { class: 'rp-actions' }, keep, go));
    let removed = false;
    keep.addEventListener('click', () => dlg.close());
    go.addEventListener('click', async () => {
      go.disabled = true;
      try { await store.remove(r.id); } catch { go.disabled = false; say('That could not be removed just now. Try again.'); return; }
      items = items.filter((x) => x.id !== r.id); removed = true; lastRemoved = r;
      renderTotals(); renderList(); dlg.close();
      say(`Receipt from ${r.vendor ?? 'No name'} removed.`, async () => {
        const back = lastRemoved; if (!back) return;
        try { await persist(back); lastRemoved = null; say('Receipt put back.'); root.querySelector(`[data-id="${CSS.escape(back.id)}"]`)?.focus(); } catch { say('That could not be put back just now.'); }
      });
    });
    dlg.addEventListener('close', () => { dlg.remove(); (removed ? listHead : (opener.isConnected ? opener : listHead)).focus(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlgHost.append(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    keep.focus();
  }

  // ------------------------------------------------------------------ start
  async function reload() {
    totalsBox.replaceChildren(h('div', { 'aria-busy': 'true' }, h('span', { class: 'rp-skel', 'aria-hidden': 'true' }), h('span', { class: 'rp-skel', 'aria-hidden': 'true' })));
    try { const got = await store.list(); items = Array.isArray(got) ? got.map((r) => ({ ...r })) : []; } catch { items = []; }
    if (destroyed) return;
    renderTotals(); renderList();
  }
  reload();
  return {
    reload,
    destroy() { destroyed = true; for (const c of controllers) c.abort(); root.replaceChildren(); root.classList.remove('rp'); root.removeAttribute('role'); root.removeAttribute('aria-labelledby'); document.documentElement.classList.remove('rp-printing'); },
  };
}
