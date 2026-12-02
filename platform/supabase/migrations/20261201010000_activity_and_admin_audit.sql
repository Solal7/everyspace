-- STEP 5: per-account activity (gaps found, listing drafts, receipts, AI calls) and the audit trail of the owner's admin page.
-- activity_events: written by the signed-in user's own session (the app records what they did); nobody edits or deletes a row.
-- admin_audit: written and read ONLY with the service role by api/admin.js. RLS is on and no policy exists, so anon and
-- authenticated get nothing. Privacy: meta holds counts and ids, never receipt text, listing text or addresses.

create table public.activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('gap_detected', 'listing_draft', 'receipt_uploaded', 'ai_call')),
  feature text check (feature is null or feature ~ '^[a-z][a-z0-9_-]{0,59}$'),
  property_id uuid references public.properties (id) on delete set null,
  meta jsonb not null default '{}' check (jsonb_typeof(meta) = 'object' and pg_column_size(meta) < 4096),
  created_at timestamptz not null default now()
);
create index on public.activity_events (user_id, created_at desc);
create index on public.activity_events (kind, created_at desc);
create index on public.activity_events (property_id);

create table public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid, -- null only for the local demo
  admin_email text not null check (char_length(admin_email) <= 320),
  action text not null check (action ~ '^[a-z_:]{1,60}$'),
  target_user_id uuid, -- the account looked at, when the view is about one account
  at timestamptz not null default now()
);
create index on public.admin_audit (at desc);
create index on public.admin_audit (admin_user_id, at desc);

-- ---------------------------------------------------------------- access
alter table public.activity_events enable row level security;
alter table public.admin_audit enable row level security; -- no policies: the service role bypasses RLS, nobody else gets in

create policy "Users insert their own activity" on public.activity_events for insert to authenticated
  with check (user_id = (select auth.uid()) and (property_id is null or public.has_property_permission(property_id, 'property.read')));
create policy "Users read their own activity" on public.activity_events for select to authenticated
  using (user_id = (select auth.uid()));
-- No update or delete policy: an event, once written, stays as written.

revoke all on public.activity_events from anon;
revoke update, delete, truncate on public.activity_events from authenticated;
revoke all on public.admin_audit from anon, authenticated;
