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
- **Blurry**: no part of the picture has crisp edges (variance of the Laplacian in 4 x 4 tiles, second most detailed tile under 12, measured on a 512 px copy).
- **Same shot twice**: an 8 x 8 brightness fingerprint within 4 bits of another photo's.
- **Never sent twice**: a repeat of a shot borrows the first one's answer, and every answer is remembered in the browser by the photo's SHA-256, so adding the same photos again after a reload sends nothing.

Sent to the model (Claude Haiku 5.5, `effort: low`), because pixel arithmetic cannot tell a kitchen from a bathroom:
- what the photo shows (one of the fixed labels), a caption, the amenities plainly visible (`features`), and `cluttered`, `people`, `private_details`.
- its own word on `dark` and `blurry`, which replaces the page's once it has looked.

**How far to trust the page's checks.** The thresholds were set on two pictures (an aerial photo and a screenshot) made darker and blurrier on purpose: a blur of 4 px or more at 1,024 px is caught, 3 px or less is not; a picture at a quarter of its brightness is caught, at half it is not. No photo site is reachable from the build machine, so **they have not been checked against real hosts' photos**. They are cautious by design, and the wording is "Looks dark" / "Looks blurry" with the host deciding. A sharp photo of a plain, evenly lit wall could be called blurry.

**Cost (an estimate, not a measurement).** Haiku 5.5 is $0.10 per million tokens in and $0.50 out (Anthropic's price list as of 2026-11-03). A photo shrunk to 1,024 px is on the order of 1,000 to 1,500 tokens in, and the answer plus a little reasoning a few hundred out: roughly $0.0002 to $0.0005 a photo, so about one cent for a 30-photo property and $5 to $15 per 1,000 properties. The first real call should log `input_tokens` and `output_tokens` (the function already does) to replace this estimate.

**Why not a rule-based or on-device recogniser for "what is it".** Colour-and-shape rules work on StreetForge's aerial photos because every picture is the same straight-down view; a host's photos are any room from any angle. A neural model running in the browser would cost nothing per photo, but means a download on the order of 100 MB to the host's phone and a third-party library and model files, and its accuracy could not be measured here. At about a cent a property it is not worth it.

## Not done yet (needs the owner's go-ahead)
- **Photos are not saved.** They live in the page until reload (`PHOTO_CLOUD = false` in `host/index.html`). Saving needs a private Storage bucket plus `label`, `label_source`, `confidence`, `caption` columns on `property_photos` (a new migration, applied to production only with approval).
- **Listing on Swimply and other sites is still "prepare the listing, host posts it".** Everyspace posts nothing. The photos do not yet feed the listing kit.
- Photos are sent to Claude when labels are on. The privacy line on the panel says so; the site's privacy policy should too.
- `heic` photos (iPhone default) are refused: "use a JPEG, PNG or WebP photo".

## Tests
`core/tests/{listing-status,setup-plan,photo-tags,setup-guide}.test.mjs`, `platform/tests/photo-tag.test.ts`, `tests/host-photos.e2e.mjs`, new scenarios in `tests/host-places.e2e.mjs` (the guide, end to end, with a mocked backend and a mocked photo function) and `tests/estimate.e2e.mjs` (the link field).
