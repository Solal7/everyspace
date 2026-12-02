# Admin page (`/admin`)

Gives the owner a read-only view of the accounts and activity of the preview's backend. Built in STEP 5.

## What it shows
- Headline numbers: accounts, new this week, active this week (signed in within 7 days), properties, spaces.
- Sign-ups per day for the last 90 days (bar chart, with the same numbers as a table).
- Accounts table: email, signed up, last sign-in, source (`app_metadata.provider`, plus `signup_source` from user metadata), properties, spaces, calendars, gaps, listing drafts, receipts, AI calls. Search, filters, sorting, pages, CSV export.
- One account (`#account/<id>`): its properties, spaces, listings, calendars (status only), AI use by feature, recent activity.
- Never returned: passwords, hashes, tokens, provider tokens, calendar feed tokens, calendar import URLs (and their error text), phone numbers. Responses are built from allow-lists (`api/_lib/admin.js`).

## Access model
- The page is public HTML with no secret in it. All access is decided by `api/admin.js`.
- The browser sends its Supabase access token. The server checks it at `${SUPABASE_URL}/auth/v1/user`, then requires a confirmed email that is in `ADMIN_EMAILS`.
- Anyone else (no token, bad token, other user, unconfirmed email, wrong method) gets the same plain 404 from the function. It is close to, not identical with, the site's own 404 page: the page's existence is not secret, only its data is protected.
- Every successful view writes a row to `public.admin_audit` (who, when, view, target account) BEFORE data is returned. If the write fails the request fails.
- Data is read with the service role key, only on the server.

## Environment variables (server, Vercel project settings)
| Name | Use |
|---|---|
| `ADMIN_EMAILS` | Comma-separated admin emails. No default: unset means nobody is an admin. Set `ADMIN_EMAILS` in the deployment's environment. |
| `SUPABASE_URL` | Project URL. |
| `SUPABASE_ANON_KEY` | Public key, used to verify the caller's token. |
| `SUPABASE_SERVICE_ROLE_KEY` | Reads accounts and writes the audit log. Server only; never in a file, log or commit. |
| `ADMIN_DEMO` | `on` serves the built-in demo data on a shared host (still needs a verified admin). |

Without `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` the function serves a deterministic demo dataset (25 fake `@example.com` accounts) marked `demo: true`, only to localhost requests or with `ADMIN_DEMO=on`. Audit rows are kept in memory then.

## Point it at a staging Supabase project
1. Create the project and apply `platform/supabase/migrations/*.sql`, including `20261201010000_activity_and_admin_audit.sql`.
2. In Vercel (Preview environment) set the four variables above with the staging project's values.
3. Set `window.EVERYSPACE_CONFIG = { supabaseUrl, supabaseAnonKey }` before `admin/config.js` loads (or edit the defaults in that file) so the page signs in against the same project.
4. Sign up with an address listed in `ADMIN_EMAILS`, confirm the email, open `/admin/`.

## Running it on production (Miles's decision)
- Same steps with production values. The service role key bypasses row-level security: set it only as a server environment variable in the production Vercel scope, never in the repo.
- It would show real people's emails and activity: decide who is in `ADMIN_EMAILS`, tell users in the privacy text, and check the audit table now and then.
- Who writes `activity_events`: the app, with the user's own session, for `gap_detected`, `listing_draft` and `receipt_uploaded` only (the database policy refuses any other kind and more than 200 a day per user); the AI functions, on the server with the service role, for `ai_call` (needs `SUPABASE_SERVICE_ROLE_KEY` there). Counts on this page come from `public.admin_activity_counts()` (service role only), so they are added up in the database.

## Limits
- Properties, spaces, listings and calendars are read up to 20,000 rows each per request (20 pages of 1,000); the page says when numbers may be low. Activity counts are aggregated in the database and are not paged. An account's recent activity shows its newest 50 events.
- Verified from Supabase docs: `auth.admin.listUsers` takes `page` and `perPage` and returns `users`. The raw HTTP path `/auth/v1/admin/users?page=&per_page=` and its `{users, aud}` body come from the auth server source; not tested against a live project.
