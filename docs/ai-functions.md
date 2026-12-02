# AI functions on Vercel (P1: STEP 4.5, 4.6, 4.8)

Written 2026-12-01. Branch `redesign/p1-api`. Nothing here is deployed. Nothing has been run against the real Claude API: there is no key in this repo. Request shapes follow the `claude-api` skill reference (cached 2026-11-03) and the existing Supabase functions.

## Endpoints
All are `POST /api/<name>`, JSON in, JSON out. Each is a thin file in `api/` that calls `createHandler` (`api/_lib/handler.js`); the logic is in `api/_lib/<name>.js` with `normalize(body)`, `buildPrompt(input)`, `parseOutput(raw, input)` and `mock(input)`.

| endpoint | in | out (`data`) | model tier |
|---|---|---|---|
| `receipt-extract` | `file {mediaType, data}` (image or PDF, base64), `propertyId?` | `receipt` (core/receipts.js shape), `extracted`, `category`, `needsReview`, `reasons`, `notTaxAdvice` | EXTRACT |
| `listing-optimizer` | `channels[]` (airbnb, vrbo, booking_com, peerspace, swimply, spothero, neighbor), `category`, `title`, `description`, `city?`, `features[]`, `photos[{label, issues[]}]` (labels and issues from core/photo-tags.js), `images[]?` (up to 6) | per platform: `photos` and `text` `{score 0-100, reasons[]}`, `shotList[{kind take/retake, subject, framing, light, timeOfDay, why}]`, `title`, `description`, `limits {titleMax, descriptionMax, known}`, `cut` | WRITE |
| `competitors` | `listing {roomType, bedrooms, price, minNights, photoCount, responseHours, features[]}`, `source {label, kind inside_airbnb or host_supplied}`, `comparables[3..60]` | `basis` ("Based on N comparable listings from ..."), `advice[{rank, topic, advice, evidence[ids]}]`, `notes` | WRITE |
| `gap-explain` | `gap {start, end, nights, kind, spaceId}`, `suggestions[]` from `core/gaps.js` (`site, category, unit, price, estimate{lowCents, baseCents, highCents}`) | `explanations[{index, text}]`, two sentences each | WRITE |
| `recommend` | `spaces[]`, `gaps[]`, `planningDefaults[]`, `featureValues[]`, `goals` | `summary`, `unknowns[]`, `plan[{rank, spaceId, action, when, unit, price{lowCents, highCents, basis}, why, unknowns[]}]` | REASON |

Envelope: `{ok: true, feature, demo, model, data}`; when `demo` is true it also has `label: "Demo data"` and a `notice`. The UI must show that label. Errors: `{ok: false, error: {code, message, details?}}` with fixed messages; 400 bad input, 401 sign-in, 403 origin, 405 method, 413 size, 422 declined, 429 rate, 502/503 upstream or unusable answer.

`competitors` never fetches or scrapes anything. The page prepares the list with `core/comparables.js` `selectComparables(rows, {roomType, bedrooms, lat, lon, maxKm, limit})` (Inside Airbnb rows or rows the host pasted). `basis` and `notes` are written by code, not by the model.

## Environment variables (Vercel project settings; names in `.env.example`)
| name | default | meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | empty: every endpoint returns demo data |
| `EVERYSPACE_MODEL_EXTRACT` | `claude-haiku-5-5` | receipts, categorising, cleaning, tagging |
| `EVERYSPACE_MODEL_WRITE` | `claude-sonnet-5-5` | optimizer, competitors, gap explanations |
| `EVERYSPACE_MODEL_REASON` | `claude-opus-5-5` | recommend |
| `EVERYSPACE_MODEL_MAX` | `claude-fable-5-2` | reserved, unused |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | none | both set: callers must send `Authorization: Bearer <Supabase access token>`; either missing: demo data only |
| `ALLOWED_ORIGINS` | the Vercel site and localhost | comma-separated exact origins. When set it replaces that default pair but never removes the deployment's own origins below |
| `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` | set by Vercel | system variables, host names without `https://` ([Vercel docs](https://vercel.com/docs/environment-variables/system-environment-variables)). `https://` plus each is always an allowed origin, so same-origin calls work on every domain Vercel serves this deployment from. Do not set them yourself |
| `RATE_LIMIT_PER_MIN` | 20 | per caller IP, per endpoint, per instance; paid calls also per signed-in user |
| `SUPABASE_SERVICE_ROLE_KEY` | none | server only. Needed to reserve a paid call in the daily caps; without it the paid provider never runs (mock) |
| `AI_DAILY_CAP_PER_USER` | 30 | paid calls per signed-in user per UTC day |
| `AI_DAILY_CAP_GLOBAL` | 500 | paid calls per UTC day, all users |
| `EVERYSPACE_FALLBACKS` | on | `off` stops sending the refusal fallback field |

No model name is written in feature code: `api/_lib/models.js` `modelFor(feature)` reads the variables above (a malformed value falls back to the default).

## What is mocked
With no key, no sign-in config, or a caller that is not signed in where sign-in is configured, `api/_lib/provider.js` returns the mock: deterministic output built only from the request (same request, same answer; no random values), `demo: true`, `model: "mock"`. Examples: the receipt mock is a sample receipt (vendor "Demo Hardware Store (sample)", low confidence so it always asks for review) and does not read the file; optimizer scores come from the labelled photos and issues; competitor advice comes from medians and quartiles of the rows sent. Mock text starts with "Demo data:" where it makes a claim. Mock output passes the same `parseOutput` checks as real output (tested).

## Security model
- **No open proxy.** The paid provider runs only when `ANTHROPIC_API_KEY` is set AND Supabase sign-in is configured AND the bearer token is valid (`GET ${SUPABASE_URL}/auth/v1/user` with the anon key). Otherwise the mock runs, even if a key is set.
- **CORS** only for the deployment's own origins (from the Vercel system variables), `ALLOWED_ORIGINS` (or, when unset, the built-in Vercel alias and localhost); a browser request from another origin gets 403. An `x-forwarded-host` header counts only when it equals one of the deployment's own hosts from the environment, never on its own. Requests with no `Origin` (curl, server) still need sign-in for the paid path.
- **Size and type**: body over 6 MB is refused; files must be base64 with media type jpeg, png, gif, webp (and pdf for receipts). Vercel's own limit is 4.5 MB per request body unless the 20 MiB beta is enabled (see Vercel doc below), so about 3.3 MB of file is the practical ceiling by default: shrink photos in the page first, as the photo labeller does.
- **Daily caps** on paid calls, shared by all serverless instances: before a paid call the handler calls `public.reserve_ai_call` (table `public.ai_usage`, migration `20261201010000_activity_and_admin_audit.sql`) over PostgREST with the service role key. One atomic step counts the user and the global row. Over a cap, the answer is the mock with HTTP 200, `demo: true`, `capped: true` and `limit: "You have used today's AI help. It resets tomorrow."` (the panels show it). If the key is missing or the database call fails, the paid call is not made (fails closed to the mock). A call counts when reserved, even if the model then fails. Not cost-weighted.
- **Rate limits** are per instance: per IP before sign-in, and per signed-in user on the paid path. A speed bump; the daily caps are the quota. Still set a spend limit in the Anthropic console.
- **Untrusted model output.** Every answer is parsed strictly: JSON only, unknown keys dropped, enums and lengths checked, markup, links and "!" stripped, banned phrases rejected (will earn, guarantee, passive income, we will post), and every number above 10, or with a $ or % sign, must appear in the request (dollar values of `...Cents` fields count). Recommended prices must equal an owner, planning-default or provider price from the request. Evidence ids and space ids must exist in the request. Failure gives 502 with a fixed message; nothing partial is returned.
- **Prompt injection.** User data goes inside `<request_data>` as JSON with `<` and `>` escaped, and the system prompt says it is data.
- **Never logged or returned**: request bodies, keys, tokens, upstream error text.
- Wording rules in every system prompt: plain English, no "!", ranges not single numbers, no income promises, Everyspace never posts, publishes or books, no tax, legal or insurance advice.

## Run the tests
`bun test core/tests/` and `bun test api/tests/` (no network: fetch is injected). `package.json` has no new script; `npm test` is unchanged (`node --test core/tests/*.test.mjs`). `package.json` now has `"type": "module"` so Vercel does not turn `api/*.js` into CommonJS (all `.js` files in the repo were already ES modules).

## What Miles needs to run them
1. Import the repo in Vercel (framework: Other; `vercel.json` sets no build command and the repo root as output).
2. Add `ANTHROPIC_API_KEY`, `SUPABASE_URL` (the project URL already in `host/index.html`) and `SUPABASE_ANON_KEY` as Environment Variables. Optionally the model names and `ALLOWED_ORIGINS` (add the preview URL).
3. Deploy, then test one call per endpoint with a real token. First live run is unverified for the Claude request shape; check the 200 and the `model` field.
4. Pages that call these must send the Supabase access token and show "Demo data" when `demo` is true. No page calls them yet.

## Vercel facts
Checked on vercel.com/docs on 2026-12-01: functions in `api/` (default export `(req, res)` works; Web `fetch` export is the documented style), `"type": "module"` or `.mjs` needed for ESM in plain projects, `functions` config with `maxDuration` (60 here), `headers`, 4.5 MB body limit. Not stated in the pages read: that `api/_lib/` (underscore) is not deployed as functions; that is long-standing Vercel behaviour but unconfirmed here. `.vercelignore` excludes `api/tests/` because every file in `api/` would otherwise become a function. No CSP is set: the pages call many third-party services (ArcGIS, USGS, OSM, Supabase, Google Solar), so a CSP needs its own pass.
