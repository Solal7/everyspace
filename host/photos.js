// Host Console: photos for a place. The host picks photos; each one is shrunk in the page and (when the photo-tag function is
// switched on) a model suggests what it shows ("Backyard"). The owner's choice always wins. A photo is then put on the space it
// helps, and the panel says which helpful shots are still missing and which spaces the photos show that are not added yet
// (a photo of a pool offers "Add Pool", which is how a pool ends up suggested for Swimply).
//
// State lives in a store, not in the DOM, so the page can redraw around the panel without losing a photo.
// Everything shown is inserted as text. Nothing here talks to the network itself: `classify` and `shrink` are passed in.
import { PHOTO_LABELS, PHOTO_LABEL_IDS, PHOTO_ISSUES, SMALL_SIDE_PX, normalizeTag, effectiveLabel, needsReview, photoCoverage, spacesSeenInPhotos, bestSpaceFor, labelName, isPhotoLabel, SURE_ENOUGH } from '../core/photo-tags.js';

export const MAX_PHOTOS = 30;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const BATCH = 6;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * A shrunk copy of a photo for the model: longest side 1024 px, JPEG. Runs in the browser.
 * @param {Blob} file
 * @returns {Promise<{media_type: 'image/jpeg', data: string, width: number, height: number}>} width and height are the original's
 */
export async function shrinkInBrowser(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const width = bmp.width, height = bmp.height;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const url = canvas.toDataURL('image/jpeg', 0.8);
  const data = url.slice(url.indexOf(',') + 1);
  if (!data) throw new Error('empty');
  return { media_type: 'image/jpeg', data, width, height };
}

/**
 * @typedef {{id: string, name: string, src: string, space_id: string | null, ai_label: string | null, ai_confidence: number | null,
 *   owner_label: string | null, caption: string, status: 'reading' | 'ready' | 'manual', features: string[], issues: string[]}} Photo
 * @typedef {{unavailable?: boolean, error?: string, tags?: Array<{id: string, label: string, confidence: number, caption: string, features?: string[], issues?: string[]}>}} ClassifyResult
 * @param {{
 *   spaces: () => Array<{id: string, category: string, title: string}>,
 *   classify?: (images: Array<{id: string, media_type: string, data: string}>) => Promise<ClassifyResult>,
 *   shrink?: (file: Blob) => Promise<{media_type: string, data: string, width?: number, height?: number}>,
 *   makeUrl?: (file: Blob) => string, freeUrl?: (url: string) => void,
 * }} deps
 */
export function createPhotoStore(deps) {
  /** @type {Photo[]} */ let items = [];
  const listeners = new Set();
  const info = { ai: /** @type {'unknown' | 'on' | 'off'} */ ('unknown'), note: '' };
  let seq = 0;
  const notify = () => { for (const f of [...listeners]) f(); };
  const shrink = deps.shrink ?? shrinkInBrowser;
  const makeUrl = deps.makeUrl ?? ((f) => URL.createObjectURL(f));
  const freeUrl = deps.freeUrl ?? ((u) => { try { URL.revokeObjectURL(u); } catch { /* already gone */ } });
  const patch = (id, p) => { items = items.map((x) => (x.id === id ? { ...x, ...p } : x)); };

  async function read(batch) {
    const sent = [];
    for (const { id, file } of batch) {
      try {
        const { media_type, data, width, height } = await shrink(file);
        // The page measures size itself: a photo whose longer side is short is marked small whether or not labels are switched on.
        if (Number.isFinite(width) && Number.isFinite(height) && Math.max(width, height) < SMALL_SIDE_PX) patch(id, { issues: ['small'] });
        sent.push({ id, media_type, data });
      } catch { patch(id, { status: 'manual' }); } // a photo the browser cannot decode is labelled by hand
    }
    notify();
    if (!sent.length) return;
    let out;
    if (typeof deps.classify !== 'function') out = { unavailable: true };
    else { try { out = await deps.classify(sent); } catch { out = { error: 'The labels could not be read.' }; } }
    if (out?.unavailable) { info.ai = 'off'; info.note = ''; for (const s of sent) patch(s.id, { status: 'manual' }); return notify(); }
    if (out?.error || !Array.isArray(out?.tags)) { info.note = out?.error || 'The labels could not be read. Choose what each photo shows.'; for (const s of sent) patch(s.id, { status: 'manual' }); return notify(); }
    info.ai = 'on'; info.note = '';
    const byId = new Map(out.tags.map((t) => [t?.id, t]));
    for (const s of sent) {
      const cur = items.find((x) => x.id === s.id);
      if (!cur) continue; // removed while it was being read
      const t = normalizeTag(byId.get(s.id), 'ai');
      const sure = t.confidence >= SURE_ENOUGH;
      patch(s.id, { ai_label: t.label, ai_confidence: t.confidence, caption: t.caption, status: 'ready', features: t.features,
        issues: [...t.issues, ...cur.issues.filter((x) => x === 'small')],
        space_id: cur.space_id ?? (sure ? bestSpaceFor(t.label, deps.spaces()) : null) });
    }
    notify();
  }

  return {
    get items() { return items; },
    info,
    subscribe(f) { listeners.add(f); return () => listeners.delete(f); },
    /** @param {Iterable<File>} files @returns {Promise<{added: number, refused: string[]}>} */
    async addFiles(files) {
      const refused = [];
      /** @type {Array<{id: string, file: Blob}>} */ const batch = [];
      for (const file of files) {
        if (items.length >= MAX_PHOTOS) { refused.push(`${file.name}: a place holds up to ${MAX_PHOTOS} photos`); continue; }
        if (!TYPES.includes(file.type)) { refused.push(`${file.name}: use a JPEG, PNG or WebP photo`); continue; }
        if (file.size > MAX_FILE_BYTES) { refused.push(`${file.name}: larger than 20 MB`); continue; }
        const id = `ph${++seq}`;
        items = [...items, { id, name: String(file.name ?? 'photo').slice(0, 80), src: makeUrl(file), space_id: null, ai_label: null, ai_confidence: null, owner_label: null, caption: '', status: 'reading', features: [], issues: [] }];
        batch.push({ id, file });
      }
      notify();
      const chunks = []; for (let i = 0; i < batch.length; i += BATCH) chunks.push(batch.slice(i, i + BATCH));
      for (const c of chunks) await read(c);
      return { added: batch.length, refused };
    },
    /** The owner's choice. An empty label clears it (the model's guess, if any, is used again). */
    setLabel(id, label) {
      const cur = items.find((x) => x.id === id); if (!cur) return;
      const owner = isPhotoLabel(label) ? label : null;
      patch(id, { owner_label: owner, status: cur.status === 'reading' ? 'reading' : 'ready',
        space_id: cur.space_id ?? (owner ? bestSpaceFor(owner, deps.spaces()) : null) });
      notify();
    },
    setSpace(id, spaceId) {
      if (spaceId && !deps.spaces().some((s) => s.id === spaceId)) return;
      patch(id, { space_id: spaceId || null }); notify();
    },
    remove(id) { const cur = items.find((x) => x.id === id); if (cur) freeUrl(cur.src); items = items.filter((x) => x.id !== id); notify(); },
    destroy() { for (const x of items) freeUrl(x.src); items = []; listeners.clear(); },
  };
}

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'value') n.value = v;
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
}

/**
 * @param {HTMLElement} root
 * @param {ReturnType<typeof createPhotoStore>} store
 * @param {{ spaces: () => Array<{id: string, category: string, title: string}>, kindNames?: Record<string, string>, onAddSpace?: (category: string) => void, cloud?: boolean }} deps
 * @returns {{destroy(): void}}
 */
export function mountPhotos(root, store, deps) {
  const kindNames = deps.kindNames ?? {};
  const live = h('p', { class: 'ph-status', role: 'status', 'aria-live': 'polite' });
  const grid = h('ul', { class: 'ph-grid', 'aria-label': 'Your photos' });
  const advice = h('div', { class: 'ph-advice' });
  const input = h('input', { type: 'file', class: 'ph-file', accept: TYPES.join(','), multiple: true, id: `ph-file-${Math.random().toString(36).slice(2, 8)}`, 'data-ph': 'file' });
  input.addEventListener('change', async () => {
    const files = [...(input.files ?? [])]; input.value = '';
    if (!files.length) return;
    live.textContent = `Reading ${files.length} photo${files.length === 1 ? '' : 's'}…`;
    const { added, refused } = await store.addFiles(files);
    live.textContent = [added ? `Added ${added} photo${added === 1 ? '' : 's'}.` : '', ...refused].filter(Boolean).join(' ');
  });
  const pick = h('label', { class: 'btn primary ph-pick', for: input.id }, 'Choose photos');
  const notes = [
    h('p', { class: 'ph-note tiny muted', 'data-ph': 'privacy' }, 'To suggest what each photo shows, Everyspace sends a smaller copy to Claude. It is not kept. You can change any label.'),
    deps.cloud ? null : h('p', { class: 'ph-note tiny muted', 'data-ph': 'local' }, 'For now photos stay on this page. They are not saved to your account yet, so add them again if you reload.'),
  ];
  const aiLine = h('p', { class: 'ph-note tiny muted', 'data-ph': 'ai', hidden: true });

  function tile(p) {
    const spaces = deps.spaces();
    const label = effectiveLabel(p);
    const review = p.status !== 'reading' && needsReview(p);
    const select = h('select', { class: 'ph-label', 'aria-label': `What is ${p.name}?`, 'data-ph': 'label' },
      h('option', { value: '' }, label ? `${labelName(label)}${p.owner_label ? '' : ' (suggested)'}` : 'What is this?'),
      PHOTO_LABEL_IDS.map((id) => h('option', { value: id, selected: p.owner_label === id }, PHOTO_LABELS[id].label)));
    select.value = p.owner_label ?? '';
    select.addEventListener('change', () => store.setLabel(p.id, select.value));
    const kids = [
      h('img', { src: p.src, alt: p.caption || (label ? `${labelName(label)}: ${p.name}` : p.name), loading: 'lazy' }),
      p.status === 'reading' ? h('span', { class: 'chip', 'data-ph': 'badge' }, 'Reading…')
        : p.owner_label ? h('span', { class: 'chip ok', 'data-ph': 'badge' }, 'You chose this')
        : label && !review ? h('span', { class: 'chip', 'data-ph': 'badge' }, `Suggested: ${labelName(label)}`)
        : h('span', { class: 'chip warn', 'data-ph': 'badge' }, label ? 'Check this one' : 'Choose a label'),
      select,
    ];
    if (p.issues.length) {
      kids.push(h('p', { class: 'ph-issue tiny', 'data-ph': 'issue' }, p.issues.map((id) => `${PHOTO_ISSUES[id].label}. ${PHOTO_ISSUES[id].fix}`).join(' ')));
    }
    if (spaces.length > 1) {
      const sp = h('select', { class: 'ph-space', 'aria-label': `Which space is ${p.name} for?`, 'data-ph': 'space' },
        h('option', { value: '' }, 'All spaces'), spaces.map((s) => h('option', { value: s.id }, s.title)));
      sp.value = p.space_id ?? '';
      sp.addEventListener('change', () => store.setSpace(p.id, sp.value));
      kids.push(sp);
    }
    kids.push(h('button', { type: 'button', class: 'btn sm ghost', 'data-ph': 'remove', 'aria-label': `Remove ${p.name}`, onclick: () => store.remove(p.id) }, 'Remove'));
    return h('li', { class: 'ph-tile', 'data-photo': p.id, 'data-state': p.status === 'reading' ? 'reading' : review ? 'review' : 'ok' }, kids);
  }

  function draw() {
    const items = store.items, spaces = deps.spaces();
    grid.replaceChildren(...items.map(tile));
    grid.hidden = !items.length;
    aiLine.hidden = !(store.info.ai === 'off' || store.info.note);
    aiLine.textContent = store.info.note || (store.info.ai === 'off' ? "Automatic labels aren't switched on yet. Choose what each photo shows." : '');
    const out = [];
    const seen = spacesSeenInPhotos(items, spaces);
    for (const s of seen) {
      const name = kindNames[s.category] ?? s.category;
      out.push(h('div', { class: 'ph-seen', 'data-ph': 'seen', 'data-kind': s.category },
        h('span', {}, `Your photos show a ${labelName(s.label).toLowerCase()}. Add it as a space to see where it could be listed.`),
        deps.onAddSpace ? h('button', { type: 'button', class: 'btn sm primary', onclick: () => deps.onAddSpace(s.category) }, `Add ${name}`) : null));
    }
    const missing = spaces.map((sp) => ({ sp, m: photoCoverage(sp.category, sp.id, items).missing })).filter((x) => x.m.length);
    if (items.length && missing.length) {
      out.push(h('div', { class: 'ph-missing', 'data-ph': 'missing' }, h('b', {}, 'Photos that would help'),
        h('ul', {}, missing.map(({ sp, m }) => h('li', {}, `${sp.title}: ${m.map((id) => PHOTO_LABELS[id].label.toLowerCase()).join(', ')}`)))));
    }
    advice.replaceChildren(...out);
  }
  const off = store.subscribe(draw);
  root.replaceChildren(h('div', { class: 'ph' }, h('div', { class: 'ph-bar' }, pick, input), ...notes, aiLine, live, grid, advice));
  draw();
  return { destroy() { off(); root.replaceChildren(); } };
}
