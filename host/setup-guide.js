// Host Console: "Set up <place>". Three steps in a fixed order, only the current one open:
//   1. Connect the sites you already use (Airbnb first), before anything else is added
//   2. Add photos (labelled by the owner or suggested by a model)
//   3. Choose where else to list it
// This file only turns a plan (core/setup-plan.js) into markup. The page owns the clicks (data-act values below).
// Every value that came from the host or a database is escaped here.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const GUIDE_TITLES = Object.freeze({
  connect: 'Connect the sites you already use',
  photos: 'Add photos',
  sites: 'Choose where else to list it',
});

/** Sites offered when nothing is known to be listed, in this order. */
export const ASK_SITES = Object.freeze(['airbnb', 'vrbo', 'booking_com']);

/**
 * @param {import('../core/setup-plan.js').SetupPlan} plan
 * @param {{
 *   place: {id: string, title: string},
 *   spaceTitle: (id: string) => string,
 *   siteName: (channel: string) => string,
 *   firstSpaceId: string | null,
 *   photoCount: number,
 *   photosCloud?: boolean,
 * }} ctx
 * @returns {string}
 */
export function guideHtml(plan, ctx) {
  const { place, spaceTitle, siteName } = ctx;
  const stateText = (s) => (s.state === 'done' ? 'Done' : plan.current === s.id ? 'Now' : 'Next');
  const body = {
    connect(s) {
      if (s.state === 'ask') {
        return `<p class="small">Is <b>${esc(place.title)}</b> already on a site? Connect it first so a booking there closes the dates everywhere else.</p>
          <div class="row" data-guide-ask>${ASK_SITES.map((c) => `<button class="btn sm primary" data-act="guideask" data-site="${esc(c)}" data-id="${esc(ctx.firstSpaceId ?? '')}">${esc(siteName(c))}</button>`).join('')}
            <button class="btn sm" data-act="guideask" data-site="" data-id="${esc(ctx.firstSpaceId ?? '')}">Another site</button>
            <button class="btn sm ghost" data-act="guideskip" data-step="connect">No, it is not listed yet</button></div>`;
      }
      if (s.state === 'todo') {
        return `<p class="small">These are already listed. Connect each one before adding anything else.</p>
          <ul class="guide-list" data-guide-connect>${s.items.map((i) => `<li><span class="site">${esc(siteName(i.channel))}</span> <span class="grow small">${esc(spaceTitle(i.spaceId))}</span>
            <button class="btn sm primary" data-act="guideconnect" data-id="${esc(i.spaceId)}" data-site="${esc(i.channel)}">Connect ${esc(siteName(i.channel))}</button></li>`).join('')}</ul>`;
      }
      return '';
    },
    photos(s) {
      return `<p class="small">${s.photoCount ? 'Add more, or check the labels.' : 'Add a few photos of what you rent. Everyspace suggests what each one shows, and you can change it.'}</p>
        <div data-photos-mount="${esc(place.id)}"></div>
        <div class="row" style="margin-top:8px"><button class="btn sm ghost" data-act="guideskip" data-step="photos">${s.photoCount ? 'Done with photos' : 'Skip photos for now'}</button></div>`;
    },
    sites(s) {
      return `<p class="small">Everyspace prepares the listing for each site. You publish it there.</p>
        ${s.items.map((i) => `<div class="where-item" data-where="${esc(i.spaceId)}"><b>${esc(spaceTitle(i.spaceId))}</b>
          <ul class="where-sites" aria-label="Sites that suit it">${i.sites.map((c) => `<li data-site="${esc(c)}"><span class="site">${esc(siteName(c))}</span></li>`).join('')}</ul>
          <div class="row"><button class="btn sm primary" data-act="whereprep" data-id="${esc(i.spaceId)}">Prepare the listing</button><button class="btn sm" data-act="whereadd" data-id="${esc(i.spaceId)}">Already on one of these</button></div></div>`).join('')}
        <div class="row" style="margin-top:8px"><button class="btn sm ghost" data-act="guideskip" data-step="sites">Not now</button></div>`;
    },
  };
  const rows = plan.steps.map((s, n) => {
    const open = plan.current === s.id;
    return `<li class="guide-step" data-step="${s.id}" data-state="${s.state}" ${open ? 'aria-current="step"' : ''}>
      <div class="guide-head"><span class="guide-n" aria-hidden="true">${s.state === 'done' ? '✓' : n + 1}</span><h3>${esc(GUIDE_TITLES[s.id])}</h3><span class="chip ${s.state === 'done' ? 'ok' : open ? 'accent' : ''}">${stateText(s)}</span></div>
      ${open ? `<div class="guide-body">${body[s.id](s)}</div>` : ''}</li>`;
  }).join('');
  return `<section class="card guide" id="guide" data-place="${esc(place.id)}" aria-labelledby="guide-h">
    <div class="row between"><div><h2 id="guide-h">Set up ${esc(place.title)}</h2><p class="tiny muted" style="margin:2px 0 0">${plan.doneCount} of 3 done</p></div>
      <button class="btn sm" data-act="guidedismiss">Not now</button></div>
    <ol class="guide-steps">${rows}</ol></section>`;
}
