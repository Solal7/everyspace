# Everyspace redesign notes

For Miles, and for any Claude opened on this repo. This file is updated after every item of the redesign.
Everything here lives on a copy. Nothing in this work touches `milessilverman/everyspace`, the live site, or the production Supabase project.

Last updated: 2026-12-02 (PROMPT 1, version one committed locally, tag `p1-v1`).

## Links

| What | Where | Status |
|---|---|---|
| Live site (Miles's, never touched) | https://milessilverman.github.io/everyspace/ | unchanged |
| Upstream repo (Miles's, never pushed to) | https://github.com/milessilverman/everyspace | `main` at `7fca891` when checked on 2026-12-01 |
| Local working copy | `~/everyspace-redesign/everyspace-repo` | branch `redesign/p1` |
| Fork | https://github.com/Solal7/everyspace | created by Solal on 2026-12-02; `redesign/p1` and tags `p1-v1`, `p1-v1.1` pushed |
| Vercel preview | https://everyspace-redesign.vercel.app | project `everyspace-redesign`, Vercel team Agental (free Hobby plan), production branch `redesign/p1`; every push to it redeploys |
| Admin page | `/admin` on the preview (planned, STEP 5) | not built yet |

## How the copy is set up

- The local clone's remote for Miles's repo is named `upstream`. Its push address is set to an invalid value on purpose, so a push to it cannot happen by accident.
- Work for PROMPT 1 (and 1.1, 1.2...) is on `redesign/p1`. PROMPT 2 will use `redesign/p2`.
- Commit messages start with the prompt number: `P1:`, `P1.1:`, `P2:`.
- Before each session: `git fetch upstream`, bring `upstream/main` into the fork's `main`, rebase `redesign/p1` on it.
- How to merge (Miles decides): one pull request per prompt from the fork into his `main`, in order (P1, then P1.1..., then P2).

## Accounts and emails used

| Service | Account | Used for | Status |
|---|---|---|---|
| GitHub | `Solal7` (owner of the fork), `contactagental` (collaborator, the login this machine pushes with) | the fork | in use |
| Vercel | team Agental (the account Solal's GitHub sign-in opens), Hobby plan | the preview | in use; its GitHub app was given access to `Solal7/everyspace` on 2026-12-02 |
| Supabase (staging, separate project) | not chosen yet | preview sign-in and `/admin` | waiting for permission |
| Supabase production `hnzcwfvxpfsyjpbebevp` | Miles's | nothing | never touched |
| Git author on this branch | the repo owner's GitHub noreply address (`Solal7@users.noreply.github.com`) | commits | placeholder address so no private email lands in a public repo; change before the first push if you prefer another |

## Running the tests on this machine

This Mac has no Node. The repo's tests run unchanged with bun and the Playwright that is already installed:

```bash
bun test core/tests/
```

```bash
NODE_PATH="$HOME/.claude/skills/gstack/node_modules" bun tests/run-e2e.mjs
```

```bash
bun test api/tests/
```

Baseline before any change (2026-12-01): core tests 746 pass, 0 fail; all 17 browser test files pass.
The full browser run takes about 15 minutes, 8 of them in `lot-map.e2e.mjs`.

## Model settings for AI features inside the app

No model name is hard-coded. Each feature reads its model from an environment variable; with no API key the feature runs on a mock provider and shows a visible "demo data" label.

| Feature | Env variable | Default |
|---|---|---|
| Receipt extraction, categorising, data cleaning, tagging | `EVERYSPACE_MODEL_EXTRACT` | `claude-haiku-5-5` |
| Photo and description optimizer, competitor analysis, gap pricing explanations | `EVERYSPACE_MODEL_WRITE` | `claude-sonnet-5-5` |
| Multi-step recommendations (what to rent, when, at what price) | `EVERYSPACE_MODEL_REASON` | `claude-opus-5-5` |
| Reserved for a task that clearly needs it (none so far) | `EVERYSPACE_MODEL_MAX` | `claude-fable-5-2` |

Status: built in `api/_lib/models.js` (commit `5c784e0`). No model has been called yet: there is no API key, so every AI feature answers with demo data. The existing Supabase edge functions (`assistant`, `optimizer`, `photo-tag`) are Miles's and keep their own settings.

---

# PROMPT 1

## STEP 1: the copy

- Done: `git fetch` on 2026-12-01 shows upstream `main` has not moved since `7fca891`.
- Done: branch `redesign/p1` created from `upstream/main`.
- Waiting: the fork under `Solal7` (needs permission to act on that GitHub account).

## STEP 2: Vercel preview

Live at https://everyspace-redesign.vercel.app since 2026-12-02. First checks: home, estimator, Host Console sign-in and `/admin` load; the AI functions answer; `/api/admin` answers 404 (no admin list or staging backend set). One open point: OpenStreetMap's Overpass service refused the request from the preview (pool and nearby transit only; nothing else depends on it). Known issues:

| Issue | Plan | Who |
|---|---|---|
| `property-profile` edge function only allows `milessilverman.github.io` and `www.milessilverman.com` (`platform/supabase/functions/property-profile/logic.ts:6`) | Add the fixed Vercel domain to the allow-list on this branch; show a clear fallback message on the preview until the backend change is deployed | Miles deploys the function, if he wants it on production. With a staging Supabase project we deploy it ourselves there. |
| Supabase sign-in emails return to the live site | Use a separate staging Supabase project for the preview, with the Vercel domain in its redirect list | Solal approves the staging project. Otherwise Miles adds the domain in production. |
| LA County parcel service may only accept the GitHub Pages address | Checked on 2026-12-02 with 200 N Spring St: the preview returns the same parcel (5161005906), lot size (255,412 sq ft), outlines and aerial photo as the live site. The service does accept the Vercel address. | done |
| Census TIGERweb service | Accepts a Vercel address (checked 2026-12-01) | none |

## STEP 3: design, clarity, accessibility

### Before screenshots

In `docs/redesign/before/`, taken from the live site on 2026-12-01, desktop (1280) and phone (390):

- `01-home-*`: home page
- `02-estimate-start-*`: estimator, empty
- `03-estimate-property-*`: property page for 200 N Spring St, Los Angeles (City Hall, the repo's own test address)
- `03b-estimate-property-house-questions-*`: same, after choosing "A house" (shows the guided questions)
- `04-estimate-earnings-*`: earnings page
- `05-estimate-earnings-empty-*`: earnings page with no estimate
- `06-host-signin-*`: Host Console sign-in

Signed-in Host Console screens (`10-` to `23-`, 37 files): Today, Calendar, Listings, Requests, Earnings, the add-listing chooser, add a place, listing editor, listing kit, new request, both verdicts, the set-up guide, and an empty new account. These were taken from the original code (commit `f8b9bad`) with the test suite's mocked backend and a fixed clock, by `~/everyspace-redesign/tools/host-shots.mjs`. No request left the machine, and no account was created on Miles's production. The same script will take the "after" set.

### Accessibility baseline (before)

Measured with axe-core 4.12.1 (WCAG 2.0, 2.1 and 2.2 A/AA rules) plus direct measurements, script in `~/everyspace-redesign/tools/a11y-measure.mjs`, raw results in `docs/redesign/before/a11y-before.json`. Lighthouse was not run (no Node on this machine).

| Screen | axe violations | Controls under 44px (desktop) | Controls under 44px (phone) | Text under 16px | Body text |
|---|---|---|---|---|---|
| Home | 0 | 4 of 6 | 4 of 6 | 45% | 16px |
| Estimator, empty | 0 | 8 of 8 | 8 of 8 | 99% | 15px |
| Estimator, property page | 0 | 59 of 64 (25 under 24px) | 55 of 60 (26 under 24px) | 96% | 15px |
| Estimator, earnings | 0 | 71 of 73 | 71 of 73 | 98% | 15px |
| Host Console sign-in | 0 | 2 of 5 | 2 of 5 | 96% | 15px |

Signed-in Host Console, desktop, mocked backend (`docs/redesign/before/a11y-host-before.json`):

| Screen | axe violations | Controls under 44px | Text under 16px |
|---|---|---|---|
| Today | 0 | 24 of 26 | 92% |
| Calendar | 1 rule, 140 nodes | 13 of 14 | 95% |
| Listings | 1 rule, 6 nodes | 85 of 86 | 99% |
| Requests | 0 | 12 of 13 | 98% |
| Earnings | 0 | 8 of 9 | 89% |

Dark mode gives the same counts on the public pages. Reading: colour contrast, labels and roles already pass the automated rules, which matches Miles's own audit. The gaps against the brief are size: almost every control is under 44px, and almost all text is under 16px (body 15px, help text 12 to 13px).

### Audit: what a first-time visitor meets

**Does not understand**
1. No example of the result. The home page promises what a property "could earn" and never shows a figure or a sample result, so the visitor cannot tell what they will get back.
2. Four sections of equal weight below the hero say the same thing four ways ("What an idea looks like", "How it works", "What can earn", "An estimate you can change").
3. The estimator opens on a second address form titled "Your property", with an optional "Already renting it out?" field whose help text is about how web search works.
4. On the property page: "Yard (total open ground)", "Usable yard", "Front yard (with driveway)", "Building footprint", "Roof area" appear as five separate editable rows, with a "≈" sign whose meaning is only in a tooltip.
5. On the earnings page: "Best combination · Most net income", "After the costs we could count", "planning defaults", "Outside this total". Each needs a second read.
6. In the Host Console: place, property, listing, space and site are used for overlapping things ("Add a place", "A new property", "Space added"). "Request-to-book", "Instant", "Calendar connection", "held" are unexplained.

**Gets stuck**
1. The property page shows 18 editable rows before the guided questions, which sit at the bottom ("1 of 16"). The button that leads to the result is below all of it on desktop.
2. For an address that is not a house, the earnings page says "No estimate yet" with no button back to the one choice that fixes it ("What do you own here?").
3. The loading pill ("Finishing up… 6s") overlaps the address bar.
4. Host Console: reloading returns to Today and the browser's Back button leaves the console. Listings has many same-weight buttons and no main one. Earnings is empty because no payout data exists.
5. Map editing relies on hidden gestures (long-press, double-tap a side).

**Hard to read or click**
1. Text size: 15px body, 12 to 13px for most help text and all footer text.
2. Targets: "Edit on photo" links, question dots (9px), Yes/No toggles (36px), header buttons (36px, 32px on phones), "Details" links.
3. The footer privacy paragraph is about eight lines of 13px text on every estimator screen.
4. Many bordered cards of the same weight; the result figure competes with a warning box of similar size right under it.

### Design direction (decided, not built yet)

**Idea.** Everyspace reads a property the way a site plan does: a lot seen from above, with each space outlined and measured. The home page already has that drawing and the estimator already has the aerial photo. The redesign makes that the identity everywhere, instead of a generic app look.

**Palette.** Taken from what a Los Angeles lot looks like from above: plaster and dry ground, yard green, and the yellow that already marks the lot line on the aerial photo.

| Role | Light | Dark | Notes |
|---|---|---|---|
| Page | `#ECE9E1` | `#171915` | warm stone, greyer than cream |
| Surface | `#FAF9F5` | `#20231D` | cards, fields |
| Surface, sunk | `#E3DFD4` | `#2A2E26` | table heads, quiet panels |
| Text | `#23261F` | `#ECEADF` | 12.7:1 and 14.7:1 on page |
| Text, secondary | `#454A3E` | `#C9C7B8` | 7.5:1 and 10.4:1 |
| Text, quiet | `#5B6250` | `#A3A493` | at least 4.5:1 on every surface |
| Line | `#CFCABB` | `#3A3F34` | dividers |
| Field border | `#7C8270` | `#7C8270` | at least 3:1 against its surface |
| Main: yard green | `#44592A` | `#A9C27A` | links, headings accents, selected states; 6.4:1 and 9.0:1 on page |
| Main, soft | `#DFE5CF` | `#2B3520` | selected rows, notes |
| Action: lot-line amber | `#E9A919` | `#F0B93A` | the one primary button per screen, dark text on it (7.4:1 and 9.5:1), dark outline so the button edge has 3:1 against the page |
| OK / Caution / Problem | `#2F6B3A` / `#855600` / `#A8321F` | `#8FCB8A` / `#E8BE5A` / `#F09A86` | each at least 4.5:1 on its soft background |

Reasoning: the green is the earthy main colour and carries everything that is not an action. Amber is reserved for the single main action on a screen, and it is the same yellow the aerial photo uses for the lot outline, so "the thing you act on" and "your lot" share a colour. No gradients, no glows, no blur, no purple or blue. Amber is never used for text on a light background (1.7:1), only as a fill.

**Type.** Headings in Bricolage Grotesque (open licence, self-hosted, one variable file), which has the slightly condensed, sign-lettering character of plan drawings; body stays on the system font so pages stay as fast as the speed tests require. Numbers use tabular figures. Body 16px minimum, help text 14px minimum on phones 16px. Until the font file is added (a download, needs permission) headings fall back to the system font.

**Shape.** One radius does not fit everything: 6px for controls, 12px for panels, 16px for the map. Fewer boxes: sections are separated by space and one line, and a card is used only for something the visitor can act on.

**Words.** One name per thing: "property" (the address), "space" (a part you rent), "listing" (a space on one site), "site" (Airbnb, Vrbo...). Every figure gets one short line: what it is, where it comes from, how sure it is.

### 3d. Component approach: shadcn tokens and patterns, no rewrite

The stack is plain HTML, CSS and JavaScript modules, with no build step and no React or Tailwind. So `npx shadcn init` does not apply as-is. Two paths were considered:

| Path | For | Against |
|---|---|---|
| Migrate screen by screen to Vite + React + Tailwind v4 + shadcn | real shadcn components | Rewrites the DOM that 18 browser test files assert on; adds a build step the repo deliberately avoids (ADR 1 and 2); makes every one of Miles's ongoing changes on `main` conflict; needs Node |
| Adopt shadcn's token names and component patterns in one shared stylesheet (chosen) | Keeps every working feature and test; merges cleanly; one PR Miles can read; gives the same button, input, dialog, toast and skeleton behaviour | Not the shadcn package itself; components are CSS classes plus small scripts, written by hand |

Chosen: one `ui.css` shared by the home page, the estimator, the Host Console and the 404 page, using shadcn's variable names (`--background`, `--foreground`, `--card`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--radius`) so a later move to real shadcn components is a small step. The existing variables (`--bg`, `--ink`, `--accent`...) are kept as aliases during the move, so nothing breaks half-way.

### Tests that the design work will have to change

The browser tests pin exact values that this redesign changes on purpose. They will be updated in the same commit as the change, never skipped: the teal `rgb(15, 118, 110)` and dark body `rgb(11, 16, 22)`; the 14px card radius; Host `main` bottom padding; hundreds of exact strings where copy is shortened; `lot-map.js` and `lot-map.css` must not match `mapbox|google|esri` (this conflicts with STEP 3e and needs Miles's reasons before it is relaxed).

### 3e. Satellite imagery

Licence check done on 2026-12-01 from the providers' own pages; no layer added yet.

| Provider | Finding | Decision |
|---|---|---|
| Google Map Tiles | Terms forbid tracing or digitising features from its satellite imagery and creating content based on it. The lot editor does exactly that. | Ruled out |
| MapTiler | The free plan is for testing, personal or non-commercial use | Ruled out on the free plan |
| Mapbox Satellite | 750,000 raster tile requests a month free, but the terms ask for a paid commercial licence for production real-estate use. The tracing terms (Product Terms PDF) could not be read. | Unclear: needs a written answer from Mapbox before use |
| Esri World Imagery | Pricing and terms pages did not load | Not verified |
| USDA NAIP (current photo) and LA County's own imagery | Pages did not load | Not verified here; NAIP is what the site uses today, credited as US Government imagery |

So the public aerial photo stays the default. Any commercial layer will be opt-in, behind a key, and only for a provider whose terms allow owners to trace and measure. Note that `tests/lot-map.e2e.mjs` fails if the map code mentions Mapbox, Google or Esri, so Miles ruled these out on purpose.

Original status: not started. The current photo is USDA NAIP at about 60 cm per pixel, public domain. Candidates to verify (licence terms and free tier must be read from the providers' current pages before any is wired): Mapbox Satellite, MapTiler Satellite, Google Map Tiles. Open question for the licence check: the estimator lets the owner trace outlines on the photo and measures them, and some providers restrict deriving data from their imagery. The fallback when no key is set stays NAIP.

### STEP 3 build log

| Item | Commit | What changed | Tests |
|---|---|---|---|
| 3c palette | `b329c18` | One `ui.css` with the colour tokens for every page; primary buttons are amber, everything else green and stone; light and dark | 17 of 17 browser files, 746 core |
| 3b sizes | `33273b0` | Body text 16px, help text 14px minimum, every button, field, toggle and standalone link at least 44px tall | 17 of 17 browser files, 848 core |
| 3a clarity (home, estimator) | `c9cc15e`, `af126f9`, `ac78053` | Home page says what you type and what you get, with a labelled example result computed by the estimator's own logic; four sections became two; the estimator starts with one field and one button; the guided questions come before the list of facts; facts are grouped (Home, Yard, Parking and roof); "≈" became the word "estimated"; the earnings headline has one line saying what it is, where prices come from and how sure; the privacy text is one sentence plus a "Where your address goes" disclosure with the full list | all 25 browser files, 854 core |
| 3a/3f Host Console | `80dcc58`, `31d5f2d`, `3690970`, `1dcb0da` | Tabs live in the address (reload keeps the tab, Back works); Open nights on Today and Receipts under Earnings; one editor with one Save and one Cancel, every space field editable including "inside another space"; property / space / listing / site used consistently; long help text behind "How this works"; in-page confirmations with Undo for site removal; the Calendar and Listings accessibility faults fixed; one amber button per view | all 25 browser files |
| 3d components (skeletons, toasts, empty states as shared patterns) | partly: the new panels and the admin page have them; the older screens are next | | |
| 3e imagery | licence check only, see above | | |

Sizes after `33273b0`, measured with the same script: 0 axe violations and 0 controls under 44px on the home page, the empty estimator and the Host sign-in. Left under 44px on purpose: the question dots (24px wide hit area, so 16 fit on a phone) and bare radio and checkbox glyphs whose whole label row is 44px. Left under 14px on purpose: chips (13px), labels drawn on the aerial photo, and calendar cells.

## STEP 4: yield and calendar engine

Logic lives in `core/` (pure functions, no network, tested), server calls in `api/`, screens in `host/`. Details in `docs/yield-engine.md`, `docs/yield-gaps.md`, `docs/ai-functions.md`.

| Item | Commits | State |
|---|---|---|
| 4.1 Feature values by area | `ec2fdb0`, shown in `c9098aa` | Real for Los Angeles from Inside Airbnb (hot tub, sauna, pool, backyard). Extra bedroom, sofa bed, parking and storage are "not in the data". AirDNA, PriceLabs, Mashvisor and platform partner feeds are declared but switched off: they need a key or a partnership (PROMPT 2). A mock provider exists and labels every row as demo. |
| 4.2 Calendar import and merge | `730c560` | One calendar per property from all sites' bookings. Importing the iCal links themselves already existed in Miles's backend (`calendar-sync`). |
| 4.3 Gap detector | `72fdc9d`, screen `c9098aa` | Finds open nights, scores them, suggests a space and a site with a price and a range. Prices are the owner's own or an Everyspace planning default (not market data). |
| 4.4 Routing and booking adapters | `3796d0e` | One click prepares a listing draft and opens the site. Nothing is published. A common adapter contract is ready for real booking APIs. For Peerspace, Neighbor, Vrbo and Booking.com only the site's home page is linked: no start-a-listing URL has been verified. |
| 4.5 Photo and description optimizer | `5c784e0`, screen `c9098aa` | Server function and screen built; answers are demo data until an Anthropic key exists. No confirmed title or description length limits exist per site, so a cautious 50 and 500 characters is used and labelled as unknown. |
| 4.6 Competitor agent | `5c784e0`, screen `c9098aa` | Works only from comparable listings handed to it (Inside Airbnb rows or ones the host pastes). It never fetches a listing site. Demo data until a key exists. |
| 4.7 Insurance referral | `b99a31e`, shown in `c9098aa` | Information-only card. Every link is marked unverified and points to a root or help-centre page; a person must check them before launch. No partner, no recommendation. |
| 4.8 Receipts and tax | `58b4c14`, `5c784e0`, screen `d9079be` | Upload, extraction (demo until a key exists), editable rows, totals, yearly CSV, print to PDF, a visible "not tax advice" note. Receipts are kept in the browser only for now. |

Final check of version one (2026-12-02, quiet machine): core tests 854 pass, server-function tests 78 pass, all 25 browser test files pass. Accessibility after: 0 axe violations on the 12 public screens (6 screens, desktop and phone) and on the five signed-in Host Console tabs (was 2 rules, 146 nodes); one control under 44px remains on Earnings.

Independent review (2026-12-02, a separate Opus reviewer that wrote none of the code) found six defects, all fixed in `fce500a`, `a3e083b`, `7378e2d`, `5147a50`, `0cc2dd3`, `8db494e`: no default admin any more; daily caps per user and overall on paid model calls; all-day bookings read in the property's time zone (they were a day early east of UTC); the AI functions accept the deployment's own address; AI calls are recorded on the server and admin counts are aggregated in the database; undoing a removed site restores all of it or nothing. After the fixes (tag `p1-v1.1`): core 858 pass, server functions 96 pass, all 25 browser files pass (lot-map re-run alone, because other apps were loading the machine).

Not yet executed anywhere: the SQL in `20261201010000_activity_and_admin_audit.sql` (activity quota, `reserve_ai_call`, `admin_activity_counts`). It must be applied and tested on the staging project first.

Known weak points to fix: the default booking volume makes a $60-an-hour pool show only about $16 to $45 for a day; the scoring counts Sunday as a weekday night while the label says Monday to Thursday; the new panels are not yet mounted in the Host Console (in progress).

## STEP 5: admin page

Built in `6cd554e`: `/admin` with headline numbers, a sign-ups chart, a searchable and sortable accounts table, account detail, CSV export, and an audit row per view. Access is checked on the server against `ADMIN_EMAILS`. The preview sets `ADMIN_EMAILS` in Vercel; there is no default in code, so a merge can never grant admin to anyone by accident. Everyone else gets a plain 404 (the page's existence is not secret, its data is protected). Details and what Miles would need to do for production are in `docs/admin.md`.

It runs on a built-in demo dataset (25 `@example.com` accounts) because no staging Supabase project exists yet. The new migration `20261201010000_activity_and_admin_audit.sql` has not been run on any database. Until the app writes `activity_events` on a real project, gaps, drafts, receipts and AI calls read 0 there.

## What is mocked

| What | Why | Becomes real when |
|---|---|---|
| Every AI answer (receipt reading, listing optimizer, competitor advice, gap explanations, recommendations) | no Anthropic key | `ANTHROPIC_API_KEY` is set in Vercel |
| The admin page's data | no staging Supabase project | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are set |
| Licensed rental data providers | need paid keys or partnerships | PROMPT 2 |
| Receipt storage | kept in the browser | a table and upload bucket on staging |
| Signed-in screenshots | taken against the test suite's mocked backend | a staging project with a test account |

## What is blocked or waiting

| Item | Waiting for |
|---|---|
| Fork under `Solal7` | permission to act on that GitHub account, and a way to sign in (see below) |
| Vercel project | the fork, and permission to use a Vercel account |
| Staging Supabase project | permission to create it, and the admin email list |
| Heading font file, axe/Lighthouse via Node | permission to download |
| API keys (Anthropic, imagery, rental data, Apollo) | Solal |

Update, evening of 2026-12-01: Solal approved the whole access list, but the Chrome extension was refused by the session's safety check (it matches the standing instruction below), so no account has been reached yet. The app's own browser pane is open on GitHub's sign-in page; once Solal signs in there as `Solal7`, the fork, the Vercel project and the staging Supabase project can be created from that pane. Alternative: Solal forks the repo himself and adds `contactagental` as a collaborator on the fork, so this machine can push with its existing login.

Browser access note: Solal's standing instruction for this machine is to use the gstack browser and never the Chrome extension. The gstack browser has no signed-in sessions, so acting on the `Solal7` GitHub account or a Vercel account needs one of: permission to use the Chrome extension for this, importing those sites' cookies into the gstack browser, or a GitHub token.

## Coverage table (STEP 6)

| # | Item | Where | Status | Proof |
|---|---|---|---|---|
| 1 | Feature values by area from rental platforms (compliant data) | STEP 4.1 | done for Los Angeles (Inside Airbnb); other providers switched off until a key or partnership | `ec2fdb0`, `c9098aa` |
| 2 | Contacting platform staff for API keys to do bookings | PROMPT 2 (adapters in STEP 4.4) | planned for PROMPT 2; adapter contract ready | `3796d0e` |
| 3 | AI agent recommending what to rent when, and contacting people | PROMPT 2 | planned for PROMPT 2 | |
| 4 | AI photo and description optimizer across platforms | STEP 4.5 | mocked (demo data until an Anthropic key) | `5c784e0`, `c9098aa` |
| 5 | Tax credits and receipt uploads | STEP 4.8 | done, with extraction mocked until a key | `58b4c14`, `d9079be` |
| 6 | Competitor agent | STEP 4.6 | mocked (demo data until a key); works from supplied comparables only | `5c784e0` |
| 7 | Proactive outreach to owners missing profits | PROMPT 2 | planned for PROMPT 2 | |
| 8 | Outreach to businesses (EV, solar, fleet, city, redevelopment) | PROMPT 2 | planned for PROMPT 2 | |
| 9 | Personal vehicles and ad space on vehicles | PROMPT 2 | planned for PROMPT 2, switched off | |
| 10 | Yield and calendar optimizer: gaps, routing, pricing, photo tips, insurance | STEP 4.2 to 4.5, 4.7 | done, on Today in the Host Console; AI parts on demo data | `730c560`, `72fdc9d`, `3796d0e`, `b99a31e`, `c9098aa` |
| 11 | Better satellite imagery everywhere | STEP 3e | blocked: no provider's terms verified to allow owners to trace and measure | see 3e |
| 12 | Everything editable | STEP 3f | done for spaces and their site listings; fields with no database column stay on the device | `3690970` |
| 13 | Terms-of-service issues logged and routed around | all steps | ongoing | see the log below |
| 14 | Apollo.io | PROMPT 2 | planned for PROMPT 2 | |
| 15 | Design, clarity, accessibility, colours, shadcn buttons | STEP 3 | done as version one, with shadcn tokens and patterns in plain CSS (no React rewrite); heading font and commercial imagery not added | `b329c18`, `33273b0`, `c9cc15e`, `af126f9`, `1dcb0da` |
| 16 | Admin page | STEP 5 | done on demo data; waits for a staging project | `6cd554e` |

## Terms-of-service log

| Date | Item | Issue | Route taken |
|---|---|---|---|
| 2026-12-01 | Satellite imagery (3e) | Some imagery licences restrict tracing or deriving measurements | Licence check before choosing; NAIP stays the fallback |
| 2026-12-01 | Rental platform data (4.1, 4.6) | Scraping Airbnb, Vrbo, Booking.com, Swimply, Peerspace or SpotHero is against their terms | Inside Airbnb's open data, the host's own numbers and pasted comparables; partner feeds recorded for PROMPT 2 |
| 2026-12-01 | Publishing listings (4.4) | No site offers an open posting API | Drafts and a link to the site; the host publishes |
| 2026-12-01 | Signed-in "before" screenshots | Would need a test account on Miles's production backend | Capture from the local copy with the mocked backend instead |
