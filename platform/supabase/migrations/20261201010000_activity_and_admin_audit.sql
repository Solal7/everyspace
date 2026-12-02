-- STEP 5: per-account activity (gaps found, listing drafts, receipts, AI calls) and the audit trail of the owner's admin page.
-- activity_events: the signed-in user's own session may record only gap_detected, listing_draft and receipt_uploaded (at most 200 a day);
-- ai_call rows are written by the server (api/_lib/handler.js, service role) after each answer. Nobody edits or deletes a row.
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

-- At most 200 client-written rows per user per UTC day (ai_call rows, written by the server, do not count). Under concurrency the
-- cap can be overshot by a few rows; it exists to stop a flood, not to be exact. meta is already limited to a JSON object under 4 kB above.
create function public.activity_quota_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < 200 from public.activity_events
  where user_id = auth.uid() and kind <> 'ai_call' and created_at >= ((now() at time zone 'utc')::date)::timestamp at time zone 'utc'
$$;
revoke execute on function public.activity_quota_ok() from public, anon;
grant execute on function public.activity_quota_ok() to authenticated;

create policy "Users insert their own activity" on public.activity_events for insert to authenticated
  with check (user_id = (select auth.uid()) and kind in ('gap_detected', 'listing_draft', 'receipt_uploaded') and (select public.activity_quota_ok())
    and (property_id is null or public.has_property_permission(property_id, 'property.read')));
create policy "Users read their own activity" on public.activity_events for select to authenticated
  using (user_id = (select auth.uid()));
-- No update or delete policy: an event, once written, stays as written.

revoke all on public.activity_events from anon;
revoke update, delete, truncate on public.activity_events from authenticated;
revoke all on public.admin_audit from anon, authenticated;

-- ---------------------------------------------------------------- daily caps on paid model calls
-- ai_usage: one row per user per UTC day, plus one global row per day under the all-zero uuid. Written only through
-- reserve_ai_call by api/_lib/handler.js with the service role. RLS is on and no policy exists.
create table public.ai_usage (
  day date not null,
  user_id uuid not null, -- the all-zero uuid is the global row, so no foreign key
  calls int not null default 0 check (calls >= 0),
  primary key (day, user_id)
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Atomic: the user row and the global row are each ONE upsert-with-where, in one block. If the global cap is the one that is
-- reached, the block rolls back and the user's count does not move. True while both stay within their caps; a cap of 0 or
-- less (or null) is always false.
create function public.reserve_ai_call(p_user uuid, p_user_cap int, p_global_cap int) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_user int; v_global int; v_day date := (now() at time zone 'utc')::date;
begin
  perform public.assert_service_caller();
  if p_user is null or p_user = '00000000-0000-0000-0000-000000000000'::uuid then return false; end if;
  if p_user_cap is null or p_user_cap <= 0 or p_global_cap is null or p_global_cap <= 0 then return false; end if;
  begin
    insert into public.ai_usage as u (day, user_id, calls) values (v_day, p_user, 1)
    on conflict (day, user_id) do update set calls = u.calls + 1 where u.calls < p_user_cap
    returning u.calls into v_user;
    if v_user is null then return false; end if;
    insert into public.ai_usage as u (day, user_id, calls) values (v_day, '00000000-0000-0000-0000-000000000000'::uuid, 1)
    on conflict (day, user_id) do update set calls = u.calls + 1 where u.calls < p_global_cap
    returning u.calls into v_global;
    if v_global is null then raise exception 'global cap reached' using errcode = 'AI001'; end if;
  exception when sqlstate 'AI001' then
    return false; -- the sub-transaction is rolled back: the user's increment is undone
  end;
  return true;
end $$;

revoke execute on function public.reserve_ai_call(uuid, int, int) from public, anon, authenticated;
grant execute on function public.reserve_ai_call(uuid, int, int) to service_role;

-- ---------------------------------------------------------------- admin page: counts added up in the database
-- The admin page used to page raw rows (ordered by id, 20 pages of 1000), so one account with many rows could push everyone else's out.
create function public.admin_activity_counts() returns table (user_id uuid, kind text, feature text, n bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_service_caller();
  return query select e.user_id, e.kind, e.feature, count(*) from public.activity_events e group by e.user_id, e.kind, e.feature;
end $$;
revoke execute on function public.admin_activity_counts() from public, anon, authenticated;
grant execute on function public.admin_activity_counts() to service_role;
