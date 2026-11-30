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
| `core/photo-tags.js` | the fixed label list, owner-over-model rule, helpful shots, spaces a photo shows |
| `host/setup-guide.js`, `host/setup-guide.css` | the card (markup only) |
| `host/photos.js` | photo store (state) and panel (DOM) |
| `platform/supabase/functions/photo-tag/`, `_shared/photo-tag.ts` | asks Claude what each photo shows |

## Photo labels: how to switch them on
The function reads and writes no rows and stores no photos. It sends up to six shrunk JPEGs to the Claude Messages API and returns `{id, label, confidence, caption}` per photo. The label list is checked against `core/photo-tags.js` by a test, so they cannot drift.

1. Set the function secret `ANTHROPIC_API_KEY` (never in the repo or the page). Optional: `PHOTO_TAG_MODEL` (default `claude-haiku-5-5`), `PHOTO_TAG_HOURLY_LIMIT` (default 60 photos per user per hour, in memory per instance).
2. Deploy `photo-tag` (`verify_jwt = true` in `supabase/config.toml`).
3. Until then the page answers 404/503 and says "Automatic labels aren't switched on yet. Choose what each photo shows." Labelling by hand works.

Request shape and the `anthropic-version` value are copied from the assistant function and have **never been run against the real API** (no key here). First live test: one photo, check the 200 and the label.

## Not done yet (needs the owner's go-ahead)
- **Photos are not saved.** They live in the page until reload (`PHOTO_CLOUD = false` in `host/index.html`). Saving needs a private Storage bucket plus `label`, `label_source`, `confidence`, `caption` columns on `property_photos` (a new migration, applied to production only with approval).
- **Listing on Swimply and other sites is still "prepare the listing, host posts it".** Everyspace posts nothing. The photos do not yet feed the listing kit.
- Photos are sent to Claude when labels are on. The privacy line on the panel says so; the site's privacy policy should too.
- `heic` photos (iPhone default) are refused: "use a JPEG, PNG or WebP photo".

## Tests
`core/tests/{listing-status,setup-plan,photo-tags,setup-guide}.test.mjs`, `platform/tests/photo-tag.test.ts`, `tests/host-photos.e2e.mjs`, new scenarios in `tests/host-places.e2e.mjs` (the guide, end to end, with a mocked backend and a mocked photo function) and `tests/estimate.e2e.mjs` (the link field).
