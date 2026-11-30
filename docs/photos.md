# Photos, labels and the set-up guide

Written 2026-11-30. Branch `claude/compassionate-bardeen-fb9kdt`. Nothing here is deployed or applied to the live project.

## What a host sees
1. **Add a property** asks only for the address (and ticks what is rented there). It no longer asks for listing links.
2. **Set up <place>** opens when the property is saved. Three steps, in this order, only the current one open:
   1. *Connect the sites you already use.* Listings already on a site are connected first, Airbnb before any other. If nothing is known, the host is asked once (Airbnb, Vrbo, Booking.com, another site, or "not listed yet"). A listing link carried over from the estimator (`listing=`) is saved against the whole home.
   2. *Add photos.* Each is shrunk in the page and labelled; the host can change any label. A photo goes to the space it helps. Missing helpful shots are listed. A sure photo of a pool offers "Add Pool", which then makes the last step suggest Swimply.
   3. *Choose where else to list it.* The existing "prepare the listing" / "already on one of these" actions.

## Where the logic lives
| file | job |
|---|---|
| `core/listing-status.js` | pasted link -> Listed / Connected / Unrecognised / Not detected (estimator) |
| `core/setup-plan.js` | the order of the three steps and what each still needs |
| `core/photo-tags.js` | the fixed label list, owner-over-model rule, helpful shots, spaces a photo shows, amenities seen, retake reasons, the photos for one listing in order |
| `core/photo-measure.js` | what pixels alone can tell: dark, blurry, the same shot twice |
| `host/setup-guide.js`, `host/setup-guide.css` | the card (markup only) |
| `host/photos.js` | photo store (state) and panel (DOM) |
| `platform/supabase/functions/photo-tag/`, `_shared/photo-tag.ts` | asks Claude what each photo shows |

## Photo labels: how to switch them on
The function reads and writes no rows and stores no photos. It sends up to six shrunk JPEGs to the Claude Messages API and returns `{id, label, confidence, caption, features, issues}` per photo (features and issues only from fixed lists). The label list is checked against `core/photo-tags.js` by a test, so they cannot drift.

1. Set the function secret `ANTHROPIC_API_KEY` (never in the repo or the page). Optional: `PHOTO_TAG_MODEL` (default `claude-haiku-5-5`), `PHOTO_TAG_HOURLY_LIMIT` (default 60 photos per user per hour, in memory per instance).
2. Deploy `photo-tag` (`verify_jwt = true` in `supabase/config.toml`).
3. Until then the page answers 404/503 and says "Automatic labels aren't switched on yet. Choose what each photo shows." Labelling by hand works.

Request shape and the `anthropic-version` value are copied from the assistant function and have **never been run against the real API** (no key here). First live test: one photo, check the 200 and the label.

## What the page does itself, and what goes to the model (added 2026-11-30)
Free, in the browser, nothing sent (`core/photo-measure.js`, used by `host/photos.js`):
- **Small**: the longer side is under 1,024 px.
- **Dark**: average brightness under 50 of 255 and more than 60% of the picture nearly black.
- **Blurry**: the second most detailed of 16 tiles scores under 150 for sharpness (variance of the Laplacian on a 512 px copy).
- **Same shot twice**: an 8 x 8 brightness fingerprint within 4 bits of another photo's.
- **Never sent twice**: a repeat of a shot borrows the first one's answer, and every answer is remembered in the browser by the photo's SHA-256, so adding the same photos again after a reload sends nothing.

Sent to the model (Claude Haiku 5.5, `effort: low`), because pixel arithmetic cannot tell a kitchen from a bathroom:
- what the photo shows (one of the fixed labels), a caption, the amenities plainly visible (`features`), and `cluttered`, `people`, `private_details`.
- its own word on `dark` and `blurry`, which replaces the page's once it has looked.

**How far to trust the page's checks.** “Looks dark” and “Looks blurry” are suggestions. The visual calibration below covers several kinds of property photos and shows the cases the checks missed.

**Cost (an estimate, not a measurement).** Haiku 5.5 is $0.10 per million tokens in and $0.50 out (Anthropic's price list as of 2026-11-03). A photo shrunk to 1,024 px is on the order of 1,000 to 1,500 tokens in, and the answer plus a little reasoning a few hundred out: roughly $0.0002 to $0.0005 a photo, so about one cent for a 30-photo property and $5 to $15 per 1,000 properties. The first real call should log `input_tokens` and `output_tokens` (the function already does) to replace this estimate.

**Why not a rule-based or on-device recogniser for "what is it".** Colour-and-shape rules work on StreetForge's aerial photos because every picture is the same straight-down view; a host's photos are any room from any angle. A neural model running in the browser would cost nothing per photo, but means a download on the order of 100 MB to the host's phone and a third-party library and model files, and its accuracy could not be measured here. At about a cent a property it is not worth it.

## Real-photo calibration (2026-11-30)

I judged 52 licensed property photographs by eye before reading any scores. The sample includes rooms, yards, pools, garages and driveways from Wikimedia Commons and Creative Commons Flickr photos indexed by Openverse. The same published images went through `shrinkInBrowser` in native Safari 18.6 and Firefox 161.0 on macOS. The study used the page's 512 px measurement copy and kept the images and source list outside the repo. A night shot counted as readable if the main property feature was still clear.

Each measurement shows **min / median / max**. Brightness is on a 0–255 scale. Dark share is the percent of pixels below 40.

| Browser | By-eye group | Count | Brightness | Dark share (%) | Sharpness |
| --- | --- | ---: | --- | --- | --- |
| Safari | Sharp, textured | 19 | 74.98 / 112.73 / 201.89 | 0.01 / 15.69 / 41.44 | 812.53 / 7798.64 / 30677.76 |
| Firefox | Sharp, textured | 19 | 74.51 / 112.63 / 201.73 | 0.01 / 15.45 / 42.06 | 813.09 / 7710.37 / 27312.25 |
| Safari | Plain wall or empty room | 9 | 111.05 / 141.01 / 237.73 | 0.00 / 1.22 / 26.40 | 181.02 / 400.29 / 4962.70 |
| Firefox | Plain wall or empty room | 9 | 111.03 / 140.94 / 237.72 | 0.00 / 1.23 / 26.40 | 181.33 / 400.43 / 4965.56 |
| Safari | Night or dim, readable | 8 | 37.88 / 52.85 / 121.54 | 15.95 / 50.74 / 65.05 | 387.06 / 3613.42 / 9815.08 |
| Firefox | Night or dim, readable | 8 | 45.72 / 52.81 / 121.44 | 15.95 / 50.43 / 65.16 | 386.31 / 3963.71 / 9048.78 |
| Safari | Too dark by eye | 7 | 11.30 / 34.55 / 64.12 | 52.83 / 81.11 / 92.04 | 337.30 / 1494.75 / 4668.94 |
| Firefox | Too dark by eye | 7 | 11.24 / 34.53 / 64.12 | 52.83 / 81.18 / 92.03 | 301.75 / 1371.48 / 4222.33 |
| Safari | Visibly blurry | 9 | 90.26 / 126.64 / 158.19 | 0.23 / 3.35 / 22.53 | 37.74 / 569.09 / 1452.45 |
| Firefox | Visibly blurry | 9 | 90.22 / 126.60 / 158.13 | 0.23 / 3.35 / 22.56 | 37.93 / 569.91 / 1397.51 |

The browsers agreed on the flags for **52 of 52 photos**, at both cutoffs. Across browsers the same photo could differ by up to 7.85 brightness points, 7.88 percentage points of dark share, or 4,096.18 sharpness units. **Zero of nine** plain-wall or empty-room photos were called blurry at either cutoff.

I raised `BLURRY_BELOW` from **12 to 150**. P45, P46, P49 and P51 were visibly blurry and scored 37.74–134.92 across both browsers. P22, the sharp blue-door stair wall, had the lowest score among the sharp controls at 181.02. P23, the empty white studio, was next at 199.89. At 150, both browsers flagged four of nine visibly blurry photos, up from zero, with no new false flags in this sample. The other five blurry scores overlap the sharp controls. The second most detailed tile can come from a sharp foreground or a high-contrast edge even when the property is soft. The plain-wall examples have visible boundaries or surface detail.

`DARK_MEAN` stays at **50** and `DARK_SHARE` at **60%**. P31's floodlit facade was readable by eye, yet it scored darker by both measures than P37 and P39, which hid useful property detail. A cutoff that catches P37 and P39 also catches P31.

These are all the photos whose original flag differed from the visual review. Safari and Firefox gave the same result in every row.

| ID | Scene | Expected by eye | At 12 | At 150 |
| --- | --- | --- | --- | --- |
| P31 | Readable floodlit night facade | None | Dark | Dark |
| P37 | Nearly black yard with smeared holiday lights | Dark | None | None |
| P39 | Moonlit house and lot in deep shadow | Dark | None | None |
| P44 | Out-of-focus house behind a sharp stone foreground | Blurry | None | None |
| P45 | House and surroundings smeared by camera motion | Blurry | None | Blurry |
| P46 | Bright room with sweeping motion streaks | Blurry | None | Blurry |
| P47 | Living room with soft fireplace and furniture detail | Blurry | None | None |
| P48 | Billiards room with doubled edges | Blurry | None | None |
| P49 | Sofa and windows smeared by motion | Blurry | None | Blurry |
| P50 | Interior with smeared furniture and blown-out windows | Blurry | None | None |
| P51 | Soft garden path and plants | Blurry | None | Blurry |
| P52 | Pool lanes and gallery doubled by camera movement | Blurry | None | None |

## iPhone photos

The picker accepts `image/heic` and `image/heif`, including the `.heic` and `.heif` extensions Safari's picker needs. The browser tries `createImageBitmap` before the file takes a slot. If the decoder fails, the panel says “use a JPEG, PNG or WebP photo.” When decoding succeeds, the copy prepared for labels is still a JPEG with a longest side of at most 1,024 px.

In native Safari 18.6 on macOS, I selected a 2,738 × 1,825 HEIC in the file picker and saw its thumbnail. The browser produced a JPEG from it. The HEIC was made on the Mac from a licensed living-room photo. Automated Firefox 155 and Chrome 158 refused the same HEIC with the format message. Verification on a physical iPhone remains open.

## Photo panel verification (2026-11-30)

In native Safari 18.6, I saw “Same shot as another photo” on the second copy of the living-room photo, “Small photo” on a 500 × 375 driveway photo, and “Automatic labels aren't switched on yet” above the photos. The duplicate also worked through Safari's file picker in an earlier run. For the three-photo run, a temporary control on the local test page selected the licensed files and fired the panel's regular file input. The test page used the real panel with a mock that reports labels unavailable. Resource Timing and the content security policy recorded zero outside requests or attempts.

The photo-panel suite passed all 20 scenarios in Playwright WebKit and Firefox, run separately. It also passed in Chromium. The new codec scenarios simulate decoder success and failure, check the JPEG passed to the labeller on success, and check that refused photos leave no tiles or labelling requests. The native Safari check used a real HEIC file.

## Switched on (2026-11-30)
- The owner saved `ANTHROPIC_API_KEY` as a function secret and `photo-tag` was deployed to the live project (version 1, login required). It was deployed as one bundled file made by `node platform/scripts/bundle-function.mjs photo-tag`, like the functions already there.
- Checked from outside: the preflight answers 204, a call with no login is refused by the gateway, and a call with only the public key gets the function's own "Sign in first." So the function starts and checks logins.
- **Not checked yet: a real photo.** Nobody signed in has sent one, so the Claude request itself (model name, API version, `output_config.effort`) is still unproven. The function logs the upstream status and the token counts of every call; the first real call replaces the cost estimate above.
- To switch it off: delete the function, or remove the secret (the page then says labels are not switched on and the host labels by hand).

## Photo tour by room (2026-11-30)
- "Prepare the listing" shows a listing's photos as a tour grouped by room, in a fixed order, with "Additional photos" last, the way Airbnb's photo tour does (`photoTour` in `core/photo-tags.js`).
- Three labels were added after looking at a real guest-house listing's tour: **Dining area**, **Laundry area** and **Hot tub**. They, and a patio on a guest house, are shown when the host has a photo but are never asked for (`fits`, as opposed to `helps`).
- The reader's instructions now say: a kitchenette is a kitchen; a room with a bed is a bedroom even when a table or kitchenette shares it; "studio" is a work space with no bed; a hot tub that fills the photo is "hot_tub", otherwise "patio" with the hot tub noted. **These wording changes have not been measured**: they wait for the labelled-photo run below.
- The deployed function (version 1) still has the older label list. Redeploy it only after the page with the new labels is on main, or its new answers would show as "check this one".

## Making the reader better ("training")
Claude itself cannot be trained here. What can be improved is the instructions the function sends, and that is only worth doing against photos a person has already labelled:
1. A person writes `truth.csv` (file, label, features, issues) for a folder of real photos, before seeing any answer.
2. `node scripts/eval-photo-reader.mjs --photos <folder> --truth truth.csv --set tune --out tune-1.json --yes` sends the function's exact request from that machine (it needs `ANTHROPIC_API_KEY` in the shell) and reports: how many labels are right, how many it was sure of and got wrong, which labels it mixes up, amenities said against really there, tokens and cost.
3. Change `SYSTEM_PROMPT` in `_shared/photo-tag.ts` looking only at the "tune" half's mistakes, run again, and keep the change only if the "test" half (`--set test`) improves too. The halves are fixed by file name.
4. Redeploy the function after a kept change.
Photos, the truth file and the key never go into the repository; a run's `--out` file holds numbers only.

## Not done yet (needs the owner's go-ahead)
- **Photos are not saved.** They live in the page until reload (`PHOTO_CLOUD = false` in `host/index.html`). Saving needs a private Storage bucket plus `label`, `label_source`, `confidence`, `caption` columns on `property_photos` (a new migration, applied to production only with approval).
- **Listing on Swimply and other sites is still "prepare the listing, host posts it".** Everyspace posts nothing. The photos do not yet feed the listing kit.
- Photos are sent to Claude when labels are on. The privacy line on the panel says so; the site's privacy policy should too.

## Tests
`core/tests/{listing-status,setup-plan,photo-tags,setup-guide}.test.mjs`, `platform/tests/photo-tag.test.ts`, `tests/host-photos.e2e.mjs`, new scenarios in `tests/host-places.e2e.mjs` (the guide, end to end, with a mocked backend and a mocked photo function) and `tests/estimate.e2e.mjs` (the link field).
