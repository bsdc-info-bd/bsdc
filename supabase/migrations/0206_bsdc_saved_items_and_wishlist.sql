-- 0206_bsdc_saved_items_and_wishlist.sql
-- Response 6 — Synced Saved Opportunities, Saved Searches, Marketplace Wishlist & Recently Viewed
-- Strict owner-only RLS (uid = bsdc.current_uid()). Isolated strictly to BSDC public schema.
-- Undal schema & migrations 0154-0203 are untouched.
--
-- No transaction control in this file, and do not put any back. The runner
-- already applies a migration inside a transaction, so a bare `commit;` ends the
-- *caller's* transaction and every file after this one runs outside it: a later
-- failure can no longer roll the batch back. That is what
-- `node undal/scripts/lint-txn.mjs` refuses, and the fifteen grandfathered files
-- behind it are the ones that shipped before the rule existed. Nothing here needs
-- autocommit — there is no `create index concurrently`, no `alter type ... add
-- value` and no `vacuum` — so every statement is ordinary transactional DDL and
-- the schema a fresh database gets is byte for byte the same without the wrapper.
-- This file was applied to production with `begin;`/`commit;` around it; dropping
-- them changes only whether the runner's transaction survives to the end.

-- ---------------------------------------------------------------------------
-- 1. public.saved_opportunities (Jobs, Gigs, Events, Projects)
-- ---------------------------------------------------------------------------
create table if not exists public.saved_opportunities (
  id         uuid primary key default gen_random_uuid(),
  uid        text not null references public.profiles (uid) on delete cascade,
  kind       text not null check (kind in ('job', 'gig', 'event', 'project')),
  target_id  uuid not null,
  note       text not null default '' check (char_length(note) <= 280),
  created_at timestamptz not null default now(),
  constraint saved_opportunities_owner_target_uniq unique (uid, kind, target_id)
);

create index if not exists idx_saved_opportunities_uid_created
  on public.saved_opportunities (uid, created_at desc, id desc);

create index if not exists idx_saved_opportunities_uid_kind
  on public.saved_opportunities (uid, kind, created_at desc);

alter table public.saved_opportunities enable row level security;
alter table public.saved_opportunities force row level security;

drop policy if exists saved_opportunities_select_own on public.saved_opportunities;
create policy saved_opportunities_select_own
  on public.saved_opportunities for select
  to authenticated
  using (uid = bsdc.current_uid());

drop policy if exists saved_opportunities_insert_own on public.saved_opportunities;
create policy saved_opportunities_insert_own
  on public.saved_opportunities for insert
  to authenticated
  with check (uid = bsdc.current_uid());

drop policy if exists saved_opportunities_update_own on public.saved_opportunities;
create policy saved_opportunities_update_own
  on public.saved_opportunities for update
  to authenticated
  using (uid = bsdc.current_uid())
  with check (uid = bsdc.current_uid());

drop policy if exists saved_opportunities_delete_own on public.saved_opportunities;
create policy saved_opportunities_delete_own
  on public.saved_opportunities for delete
  to authenticated
  using (uid = bsdc.current_uid());

revoke all on public.saved_opportunities from public, anon;
grant select, insert, update, delete on public.saved_opportunities to authenticated;

-- ---------------------------------------------------------------------------
-- 2. public.saved_searches (Cross-platform Discovery & R7 Alert sync)
-- ---------------------------------------------------------------------------
create table if not exists public.saved_searches (
  id            uuid primary key default gen_random_uuid(),
  uid           text not null references public.profiles (uid) on delete cascade,
  query         text not null check (char_length(btrim(query)) between 1 and 160),
  scope         text not null default 'all'
                check (scope in ('all', 'posts', 'people', 'groups', 'events', 'jobs', 'gigs', 'projects', 'courses', 'shop')),
  filters       jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  alert_enabled boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists idx_saved_searches_uid_query_scope_uniq
  on public.saved_searches (uid, lower(btrim(query)), scope);

create index if not exists idx_saved_searches_uid_updated
  on public.saved_searches (uid, updated_at desc);

alter table public.saved_searches enable row level security;
alter table public.saved_searches force row level security;

drop policy if exists saved_searches_select_own on public.saved_searches;
create policy saved_searches_select_own
  on public.saved_searches for select
  to authenticated
  using (uid = bsdc.current_uid());

drop policy if exists saved_searches_insert_own on public.saved_searches;
create policy saved_searches_insert_own
  on public.saved_searches for insert
  to authenticated
  with check (uid = bsdc.current_uid());

drop policy if exists saved_searches_update_own on public.saved_searches;
create policy saved_searches_update_own
  on public.saved_searches for update
  to authenticated
  using (uid = bsdc.current_uid())
  with check (uid = bsdc.current_uid());

drop policy if exists saved_searches_delete_own on public.saved_searches;
create policy saved_searches_delete_own
  on public.saved_searches for delete
  to authenticated
  using (uid = bsdc.current_uid());

revoke all on public.saved_searches from public, anon;
grant select, insert, update, delete on public.saved_searches to authenticated;

-- ---------------------------------------------------------------------------
-- 3. public.mk_wishlist (Marketplace product wishlist — synced Web <-> Android)
-- ---------------------------------------------------------------------------
create table if not exists public.mk_wishlist (
  id         uuid primary key default gen_random_uuid(),
  uid        text not null references public.profiles (uid) on delete cascade,
  product_id uuid not null references public.mk_products (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint mk_wishlist_owner_product_uniq unique (uid, product_id)
);

create index if not exists idx_mk_wishlist_uid_created
  on public.mk_wishlist (uid, created_at desc);

alter table public.mk_wishlist enable row level security;
alter table public.mk_wishlist force row level security;

drop policy if exists mk_wishlist_select_own on public.mk_wishlist;
create policy mk_wishlist_select_own
  on public.mk_wishlist for select
  to authenticated
  using (uid = bsdc.current_uid());

drop policy if exists mk_wishlist_insert_own on public.mk_wishlist;
create policy mk_wishlist_insert_own
  on public.mk_wishlist for insert
  to authenticated
  with check (uid = bsdc.current_uid());

drop policy if exists mk_wishlist_delete_own on public.mk_wishlist;
create policy mk_wishlist_delete_own
  on public.mk_wishlist for delete
  to authenticated
  using (uid = bsdc.current_uid());

revoke all on public.mk_wishlist from public, anon;
grant select, insert, delete on public.mk_wishlist to authenticated;

-- ---------------------------------------------------------------------------
-- 4. public.mk_recently_viewed (Marketplace product view history)
-- ---------------------------------------------------------------------------
create table if not exists public.mk_recently_viewed (
  id         uuid primary key default gen_random_uuid(),
  uid        text not null references public.profiles (uid) on delete cascade,
  product_id uuid not null references public.mk_products (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  view_count integer not null default 1 check (view_count >= 1),
  constraint mk_recently_viewed_owner_product_uniq unique (uid, product_id)
);

create index if not exists idx_mk_recently_viewed_uid_viewed
  on public.mk_recently_viewed (uid, viewed_at desc);

alter table public.mk_recently_viewed enable row level security;
alter table public.mk_recently_viewed force row level security;

drop policy if exists mk_recently_viewed_select_own on public.mk_recently_viewed;
create policy mk_recently_viewed_select_own
  on public.mk_recently_viewed for select
  to authenticated
  using (uid = bsdc.current_uid());

drop policy if exists mk_recently_viewed_insert_own on public.mk_recently_viewed;
create policy mk_recently_viewed_insert_own
  on public.mk_recently_viewed for insert
  to authenticated
  with check (uid = bsdc.current_uid());

drop policy if exists mk_recently_viewed_update_own on public.mk_recently_viewed;
create policy mk_recently_viewed_update_own
  on public.mk_recently_viewed for update
  to authenticated
  using (uid = bsdc.current_uid())
  with check (uid = bsdc.current_uid());

drop policy if exists mk_recently_viewed_delete_own on public.mk_recently_viewed;
create policy mk_recently_viewed_delete_own
  on public.mk_recently_viewed for delete
  to authenticated
  using (uid = bsdc.current_uid());

revoke all on public.mk_recently_viewed from public, anon;
grant select, insert, update, delete on public.mk_recently_viewed to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Bidirectional authenticated RPCs for Saved Opportunities
-- ---------------------------------------------------------------------------
create or replace function public.toggle_saved_opportunity(
  p_kind text,
  p_target_id uuid,
  p_note text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.current_uid();
  v_kind  text := lower(btrim(coalesce(p_kind, '')));
  v_note  text := left(btrim(coalesce(p_note, '')), 280);
  v_deleted integer := 0;
begin
  if v_uid is null or v_uid = '' then
    raise exception 'auth/required' using errcode = '42501';
  end if;

  if v_kind not in ('job', 'gig', 'event', 'project') then
    raise exception 'saved_opportunity/invalid_kind' using errcode = '22023';
  end if;

  if p_target_id is null then
    raise exception 'saved_opportunity/invalid_target' using errcode = '22023';
  end if;

  delete from public.saved_opportunities
   where uid = v_uid
     and kind = v_kind
     and target_id = p_target_id;
  get diagnostics v_deleted = row_count;

  if v_deleted > 0 then
    return false;
  end if;

  insert into public.saved_opportunities (uid, kind, target_id, note)
  values (v_uid, v_kind, p_target_id, v_note)
  on conflict (uid, kind, target_id) do update
    set note = excluded.note;

  return true;
end;
$$;

revoke all on function public.toggle_saved_opportunity(text, uuid, text) from public, anon;
grant execute on function public.toggle_saved_opportunity(text, uuid, text) to authenticated;

create or replace function public.my_saved_opportunities(
  p_kind text default null,
  p_limit integer default 60
)
returns table (
  id uuid,
  kind text,
  target_id uuid,
  note text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.current_uid();
  v_kind  text := nullif(lower(btrim(coalesce(p_kind, ''))), '');
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 120);
begin
  if v_uid is null or v_uid = '' then
    raise exception 'auth/required' using errcode = '42501';
  end if;

  if v_kind is not null and v_kind not in ('job', 'gig', 'event', 'project') then
    raise exception 'saved_opportunity/invalid_kind' using errcode = '22023';
  end if;

  return query
    select so.id, so.kind, so.target_id, so.note, so.created_at
      from public.saved_opportunities as so
     where so.uid = v_uid
       and (v_kind is null or so.kind = v_kind)
     order by so.created_at desc, so.id desc
     limit v_limit;
end;
$$;

revoke all on function public.my_saved_opportunities(text, integer) from public, anon;
grant execute on function public.my_saved_opportunities(text, integer) to authenticated;
