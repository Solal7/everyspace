# Yield engine: logic modules (P1)

Plain-JS modules in `core/`, pure and without I/O. Nothing here posts, publishes or books anything for a host.

## Feature-value providers (`core/feature-providers.js`)
What it does: one interface (`id, label, licence, needs, status(), coverage(area), featureValues({area, propertyType, bedrooms, features, nightlyRate})`) for "what do comparable listings ask for a feature in this area". `pickProvider(area, {keys, allowMock})` takes the first real provider that is available and covers the area, else the mock (flagged `demo`), else none.
- Real: `insideAirbnbLA` only reads the existing table (`core/data/feature-values-la.js`, Inside Airbnb, CC BY 4.0), the same way `core/value-cards.js` does. Maps hot tub, sauna, pool (private pool) and backyard. Extra bedroom, sofa bed, parking and storage are not in the data: `percent: null`, reason "not in the data". Units get no pool, hot tub or sauna figure. Figures are asking rates, an association, not earnings.
- Mocked: `mock` has made-up fixed numbers, `demo: true` on every row. Must be labelled "Demo data" in any page.
- Needs a key or partnership (declared, disabled, never return numbers): `airdna` (api_key), `pricelabs` (api_key), `mashvisor` (api_key), `platform_partner` for Airbnb, Vrbo and Booking.com (partnership). A key alone does not enable them: no connector exists.

## Routing adapters (`core/routing.js`)
What it does: one adapter per target platform (Swimply, Peerspace, SpotHero, Neighbor, Airbnb, Vrbo, Booking.com, plus a generic one) with `capability: {draft: true, deepLink, publish: false, manageBookings: false}`, `needsForApi`, `buildDraft(input)` and `startUrl()`. `routeSuggestion(suggestion, {space, property, owner, gap})` turns a `suggestForGap` suggestion into `{channel, draft, startUrl, steps, publishes: false, note}`. Titles, limits and descriptions come from `buildListingKit`; start URLs from `channel-capabilities.js`. `validateAdapter()` mirrors the honesty rules of the backend `adapter.ts` (capabilities declared truthfully, nothing that pretends to publish). `ADAPTER_CONTRACT_VERSION` is 1.
- Confirmed start URLs exist for Airbnb, Swimply and SpotHero only. For Peerspace, Neighbor, Vrbo and Booking.com the adapter uses the site's public home page (`HOME_PAGES`, root domains, not checked by a human) and the step says "open the site and start a new listing".
- Mocked or stubbed: nothing is sent anywhere. No adapter does I/O. The host always publishes themselves.
- Needs a partnership for any real API: Airbnb, Vrbo and Booking.com list APIs are partner-only per `channel-capabilities.js`; for the others no public listing API is confirmed.
- A planning-default price is never put in a draft; only the owner's own price is.

## Specialty insurance referral card (`core/insurance.js`, `core/data/insurance-referrals.js`)
What it does: `insuranceCard({category, unit, channel})` returns `{title, body, points[], links[], disclaimer}`. Three kinds of use (guest stays, day use, parking and storage) plus a general one. Information only: no insurer is named, no price, no "you are covered", no partner or "best" wording. The disclaimer says it is general information, not insurance advice, and that Everyspace receives nothing from these sites.
- Links are general pages, all `verified: false, checkedOn: null`: a person must open and check each one before launch. Platform help pages for Airbnb (`/help`), Vrbo (`help.vrbo.com`), Booking.com (root), Peerspace and Neighbor (roots), Swimply and SpotHero (host pages already in the repo), plus the roots of `content.naic.org` and `www.iii.org`. The exact NAIC home-sharing page was not known with confidence, so the root is used.
- Mocked: nothing. Needs a key or partnership: none, and none is intended (no referral relationship).

## Receipts, categories, totals and yearly export (`core/receipts.js`, `core/data/receipt-categories.js`)
What it does: `normalizeReceipt(raw)` (ISO date, vendor, whole-cent amount, currency, category, property, source, confidence, `needsReview` with `reasons`), `categorize({vendor, description, lines})` from a visible keyword table (12 categories, whole-word matching, ties go to the earlier category), `totals(receipts, {year})` by category, property and month with an `excluded` count so nothing drops quietly, `toCsv` (RFC 4180, every field quoted, CRLF, a leading single quote on cells starting with = + - @, tab or carriage return), `exportSummary` (structured data for a later PDF, no clock), and `extractionPrompt()` + `parseExtraction(json, {today})`.
- Category notes say "May qualify: ask your accountant." and never say something is deductible or qualifies. `NOT_TAX_ADVICE` goes into every summary.
- Model output is untrusted: `parseExtraction` rejects non-finite, negative or zero totals, totals above $1,000,000, future or pre-2000 dates (needs `today`), bad currency, malformed lists; it cleans text, drops unknown keys, and flags line items that sum above the total. An extraction with confidence under 0.6, or none, needs review.
- Mocked: nothing. The model call that reads the image is not part of this module (it needs an AI provider key and is built later). Mixed currencies are not converted: totals count one currency at a time.

## Open nights panel (`host/yield-panel.js`, `host/yield-panel.css`)
How to mount: `import { mountYield } from './yield-panel.js'` and link `yield-panel.css` after `ui.css`. `mountYield(el, { property, spaces, relations, reservations, timeZone, today, prices, already, api, features, listings, comparables, owners, connected, loading })` returns `{ update(opts), destroy() }`. `today` is `YYYY-MM-DD` (no clock is read); the window is the next 60 days. The signature and each option are documented at the top of the file. A test page with fake data is `tests/support/yield-panel.html`; the e2e is `tests/host-yield.e2e.mjs`.

What calls what:
- `mergeCalendars` then `gapReport` (core/gaps.js) give the ranked gaps, their reasons (`scoreGap`) and ideas (`suggestForGap`). The one-sentence range is the report's total (top idea of each gap, each space-day once), with the price source and the confidence label under it.
- "Prepare a draft for <site>" calls `routeSuggestion` (core/routing.js) and shows the draft in a native `<dialog>`. Nothing is sent. The link to the site opens in a new tab and the host publishes it themselves. A planning-default price is never put in a draft.
- "Explain this" POSTs to `api.gapExplain` (default `/api/gap-explain`). Any failure, or `api: null`, silently shows the built-in explanation from `suggestForGap`.
- "Improve this listing" POSTs `listings[spaceId]` to `api.listingOptimizer`; "Compare with similar listings" POSTs `comparables[spaceId]` (`{listing, source, comparables}`, prepared with `core/comparables.js`) to `api.competitors`. The panel never fetches a listing site.
- The insurance card (`insuranceCard`) appears once, under the list, when any idea is hourly or day use. Information only.
- The feature block uses `pickProvider(features.area, {keys, allowMock})`. Inside Airbnb (CC BY 4.0) is credited on screen whenever its rows are shown.
- `api.fetch` and `api.headers` can be passed to send the Supabase bearer token the functions ask for.

What is demo: every `/api/*` answer with `demo: true` (no key, or no sign-in) gets a visible "Demo data" badge, and so does the mock feature provider (`features.allowMock`). Calls happen only on a button press. The e2e mounts the real handlers in demo mode; no model was called. Not done: no page of the console mounts the panel yet (the console file was not touched), and the empty state only raises a `yp:connect` event for the console to handle.

## Receipts panel (`host/receipts-panel.js`, `host/receipts-panel.css`)
How to mount: `import { mountReceipts, localStore } from './receipts-panel.js'` and link `receipts-panel.css` after `ui.css`. `mountReceipts(el, { properties, store, api, today })` returns `{ reload(), destroy() }`. `properties` is `[{id, name}]`, `store` is `{list(), save(receipt), remove(id)}` (sync or async; default `localStore()`), `api` is `{receiptExtract, fetch?, headers?}` (default URL `/api/receipt-extract`; `null` means reading is off and the host adds receipts by hand), `today` is `YYYY-MM-DD`. Test page: `tests/support/receipts-panel.html`; e2e: `tests/host-receipts.e2e.mjs`.

What calls what:
- A chosen or dropped file is checked in the page (JPEG, PNG, WebP, GIF or PDF; 3 MB at most, because the function accepts 4.5 MB a request and base64 adds a third), then POSTed to `api.receiptExtract` as `{file: {mediaType, data}, propertyId, today}`. The answer's fields open in an editable row ("Check this one" when `needsReview`). Nothing is saved until the host presses Save; saving clears the flag because the host has looked at every field.
- `core/receipts.js` does the rest: `normalizeReceipt` on save, `totals` for the year (by category and by property), `toCsv` for the download (property names, not ids; formula-looking text is defused by `csvField`), `exportSummary` for the print page. The print page is a hidden block that only shows under `@media print` while the Print button has set a class on `<html>`.
- `localStore(key)` keeps the confirmed fields in localStorage (never the file) and falls back to memory if storage is off. The screen says "Kept on this device for now". It is not a backup and does not sync between devices.
- Remove asks in an in-page `<dialog>`, then shows "removed" with Undo in the status line. Undo only works until the next removal or a reload.

What is demo: with no key or sign-in the function answers with a sample receipt that does not read the file (vendor "Demo Hardware Store (sample)", low confidence), and every row made from it carries a "Demo data" badge, kept after saving. Not done: no console page mounts the panel yet; a Supabase-backed store is not written (the `store` interface is the seam for it); the CSV is plain UTF-8 without a byte-order mark, so a spreadsheet may need "import as UTF-8".
