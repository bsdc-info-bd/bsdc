-- ---------------------------------------------------------------------------
-- 0158_undal_store_guards.sql — Response 5: approval is an admin decision.
--
-- The same class of bug Response 4 found in `undal_profiles.role` exists here in
-- `undal_stores.status`, and 0153's lesson is that a policy saying "the owner may
-- update their row" is not the same as "the owner may update every column of it".
--
-- The 0155 policy is `undal_stores_update: owner_uid = current_uid() or
-- is_admin()`. Nothing in it stops a vendor sending `status: 'approved'` to
-- PostgREST, which would put an unreviewed kitchen in front of customers — the
-- single most consequential write in the platform.
--
-- Closed with a trigger for the same reason as 0156: a column grant would also
-- block the two legitimate writers (the services run as service_role, and an
-- admin decides from the panel).
--
-- Also here:
--   * a store's owner cannot be reassigned by the owner (a takeover vector);
--   * the rating columns are not writable by anyone but the review pipeline;
--   * `undal_store_categories` gets a cap, so one store cannot tag itself into
--     every category and dominate every rail.
-- ---------------------------------------------------------------------------

set search_path = public, undal, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Status is not the vendor's to change
-- ---------------------------------------------------------------------------

create or replace function undal.guard_store_status()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), 'system');
begin
  -- The guard applies to a *client* session: one PostgREST authenticated as a
  -- real user. Everything else — the migration runner, `prove-*.sql` fixtures,
  -- the services running as service_role — must be able to write the column.
  --
  -- Getting this condition wrong is easy and costly. The first version used
  -- `jwt_role() is distinct from 'service_role'`, which is TRUE for a superuser
  -- session too (its role is neither), so it blocked the fixtures as well as the
  -- attack. The second used `<>`, which is NULL when the claim is unset, and
  -- NULL collapses the whole AND chain — which let the attack through. This one
  -- asks the only question that matters: is a signed-in user driving this?
  if undal.current_uid() is not null
     and undal.jwt_role() is distinct from 'service_role'
     and not coalesce(undal.is_admin(), false)
  then
    if new.status is distinct from old.status then
      -- Casts are explicit: `status` is an enum, and an enum does not cast to
      -- `text` implicitly inside a function call, which turned a clean 42501
      -- into a 42883 "function does not exist".
      perform undal.record_escalation_attempt(
        v_actor, old.id::text, old.status::text, new.status::text
      );
      raise exception 'only an admin may change a store''s status' using errcode = '42501';
    end if;

    -- Ownership transfer is a takeover vector: an approved store, with its
    -- rating and its order history, silently handed to another account.
    if new.owner_uid is distinct from old.owner_uid then
      raise exception 'a store cannot change hands' using errcode = '42501';
    end if;

    -- Ratings are written by the review pipeline (service role) only.
    if new.avg_rating is distinct from old.avg_rating
       or new.rating_count is distinct from old.rating_count then
      raise exception 'ratings are computed, not set' using errcode = '42501';
    end if;
  end if;

  return new;
end
$$;

drop trigger if exists undal_stores_guard_status on undal.undal_stores;
create trigger undal_stores_guard_status
  before update on undal.undal_stores
  for each row execute function undal.guard_store_status();

-- A vendor's own INSERT is already forced to `pending` by the service, but the
-- policy is `owner_uid = current_uid()` and a direct PostgREST insert bypasses
-- the service entirely. A new row may only arrive pending.
create or replace function undal.guard_store_insert()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if undal.current_uid() is not null
     and undal.jwt_role() is distinct from 'service_role'
     and not coalesce(undal.is_admin(), false)
  then
    if new.status is distinct from 'pending' then
      raise exception 'a new store starts pending review' using errcode = '42501';
    end if;
    -- A vendor cannot seed their own rating either.
    if new.avg_rating is distinct from 0 or new.rating_count is distinct from 0 then
      raise exception 'ratings are computed, not set' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists undal_stores_guard_insert on undal.undal_stores;
create trigger undal_stores_guard_insert
  before insert on undal.undal_stores
  for each row execute function undal.guard_store_insert();

-- ---------------------------------------------------------------------------
-- 2. A store may belong to at most five categories
-- ---------------------------------------------------------------------------

/**
 * Without this, a vendor can tag their store into all 145 categories and appear
 * in every rail on the home screen. Five is generous for a real kitchen (say
 * "Biryani", "Deshi", "Rice & Curry", "Kacchi", "Mughlai") and fatal for a
 * spammer.
 */
create or replace function undal.cap_store_categories()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from undal.undal_store_categories
   where store_id = new.store_id;

  if v_count >= 5 then
    raise exception 'a store may belong to at most 5 categories'
      using errcode = '23514';
  end if;
  return new;
end
$$;

drop trigger if exists undal_store_categories_cap on undal.undal_store_categories;
create trigger undal_store_categories_cap
  before insert on undal.undal_store_categories
  for each row execute function undal.cap_store_categories();

-- ---------------------------------------------------------------------------
-- 3. Store documents live with the store, not only with the KYC submission
-- ---------------------------------------------------------------------------

/**
 * KYC submissions carry a snapshot of the paperwork; the store carries the
 * business identity that customers see on the receipt. `trade_license_no` is
 * shown on an invoice and quoted in a dispute, so it needs a home that is not a
 * URL inside a document array.
 */
alter table undal.undal_stores
  add column if not exists trade_license_no text not null default ''
  check (char_length(trade_license_no) <= 60);

alter table undal.undal_stores
  add column if not exists bin_no text not null default ''
  check (char_length(bin_no) <= 40);

/** Minutes a customer should expect to wait for collection; the menu page shows it. */
alter table undal.undal_stores
  add column if not exists pickup_note text not null default ''
  check (char_length(pickup_note) <= 200);

-- ---------------------------------------------------------------------------
-- 4. Category tree integrity
-- ---------------------------------------------------------------------------

/**
 * A category may not be its own ancestor.
 *
 * `parent_id` references the same table, so nothing stops A→B→A, which would
 * make the customer's category tree render forever or blow the stack in a
 * recursive query. The check is cheap and runs on every update.
 */
create or replace function undal.guard_category_cycle()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_cursor uuid := new.parent_id;
  v_depth integer := 0;
begin
  while v_cursor is not null and v_depth < 10 loop
    if v_cursor = new.id then
      raise exception 'a category cannot be its own ancestor' using errcode = '23514';
    end if;
    select parent_id into v_cursor from undal.undal_categories where id = v_cursor;
    v_depth := v_depth + 1;
  end loop;

  if v_depth >= 10 then
    raise exception 'categories may not nest more than 10 deep' using errcode = '23514';
  end if;

  return new;
end
$$;

drop trigger if exists undal_categories_guard_cycle on undal.undal_categories;
create trigger undal_categories_guard_cycle
  before update of parent_id on undal.undal_categories
  for each row execute function undal.guard_category_cycle();

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------

/**
 * 0155 created the `undal_stores_insert` and `undal_stores_update` policies but
 * granted only SELECT on the table, so a vendor's inserts and edits were refused
 * before RLS was ever consulted — the policy was decoration. Both are granted
 * here, and the triggers above are what make them safe to grant: the policy says
 * "your own row", the trigger says "and not the columns that decide whether you
 * are open for business".
 */
revoke all on undal.undal_stores from anon, authenticated;
grant select on undal.undal_stores to anon;
grant select, insert, update on undal.undal_stores to authenticated;

/**
 * `undal_store_categories` was readable but not writable by a signed-in owner,
 * for the same reason. Writing it is safe now that the five-category cap exists.
 */
revoke all on undal.undal_store_categories from anon, authenticated;
grant select on undal.undal_store_categories to anon, authenticated;
grant insert, delete on undal.undal_store_categories to authenticated;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
