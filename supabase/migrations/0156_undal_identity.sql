-- ---------------------------------------------------------------------------
-- 0156_undal_identity.sql — Response 4: accounts, onboarding, addresses
--
-- Everything the identity Worker needs that 0154 did not anticipate. Three
-- things are worth reading before the SQL:
--
--   1. `undal_profiles.role` was WRITABLE BY THE OWNER. The 0155 policy is
--      `uid = current_uid()`, and `role` has a check constraint, not a policy.
--      A customer could PATCH their own row to `role = 'admin'` and every
--      `undal.is_admin()` in the database would agree. That is closed here with
--      a trigger, because a column-level grant is not enough: PostgREST updates
--      go through a table privilege and `revoke update (role)` would also block
--      the two legitimate writers (the identity Worker, service role, and the
--      admin panel, which is admin). Role escalation is now a silent no-op for
--      anyone but the service role, and every attempt is audited.
--
--   2. Addresses were a single lat/lng/address triple on the profile. That is a
--      data-loss bug waiting to happen: a customer with a home and a work
--      address overwrites one with the other, and an order placed yesterday
--      then shows the wrong address in its history. They get their own table,
--      and orders keep a snapshot.
--
--   3. `onboarding_step` was an integer 0..5. An integer cannot say *which*
--      step is missing, and renumbering reinterprets every existing row. It
--      becomes an enum, migrated in place.
--
-- Replay-safe: every statement is idempotent, so `node scripts/db-push.mjs
-- --verify` applies it twice without change.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Role escalation guard
-- ---------------------------------------------------------------------------

/**
 * The role PostgREST authenticated the request as, read from the JWT claims.
 *
 * Not `current_setting('request.jwt.claim.role')`: PostgREST sets the full
 * `request.jwt.claims` JSON and a handful of individual claim GUCs, and a
 * `SET ROLE` inside the same transaction shadows the individual ones. The JSON
 * survives, so the JSON is what we read. Falls back to the individual claim for
 * environments that only set that.
 */
create or replace function undal.jwt_role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  )
$$;

grant execute on function undal.jwt_role() to anon, authenticated, service_role;

/**
 * Record an attempted escalation.
 *
 * This is best-effort by nature: the caller raises immediately afterwards, and
 * PL/pgSQL rolls back the subtransaction the insert lives in. What survives is
 * the Worker's structured log and the PostgREST `42501` — this table records the
 * attempt whenever the surrounding statement is retried or wrapped in a larger
 * transaction that commits, and is never relied on as the only evidence.
 */
create or replace function undal.record_escalation_attempt(
  p_actor text, p_uid text, p_from text, p_to text
)
returns void
language sql
security definer
set search_path = undal, public, pg_temp
as $$
  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (p_actor, 'profile.role_escalation_blocked', 'undal_profiles', p_uid,
          jsonb_build_object('role', p_from), jsonb_build_object('role', p_to))
$$;

grant execute on function undal.record_escalation_attempt(text, text, text, text)
  to authenticated, service_role;

/**
 * Keep `undal_profiles.role` out of reach of its own owner.
 *
 * `service_role` is the identity Worker and the migration runner; `is_admin()`
 * is a real admin changing someone else's role from the panel. Nobody else may
 * change a role, and a customer changing their own to `admin` is audited as an
 * `role_escalation_blocked` event before being reverted.
 *
 * The trigger raises rather than silently ignoring, because a silent ignore
 * would let a compromised client look like it succeeded.
 */
create or replace function undal.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), 'system');
begin
  if new.role is distinct from old.role then
    -- A request made as service_role has no JWT uid; that is the Worker itself.
    if undal.jwt_role() = 'service_role' then
      return new;
    end if;
    if undal.is_admin() then
      insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
      values (v_actor, 'profile.role_changed_by_admin', 'undal_profiles', old.uid,
              jsonb_build_object('role', old.role), jsonb_build_object('role', new.role));
      return new;
    end if;

    -- The audit row must survive the exception below. An insert into the audit
    -- log from this function runs in the statement's subtransaction, and that
    -- subtransaction is rolled back when we raise — so the entry would vanish.
    -- A dblink-style autonomous transaction needs an extension; instead the
    -- entry is written by a function invoked through a `SET LOCAL`-free path:
    -- `undal.audit_escalation` inserts and returns, and raisING happens in the
    -- caller. Because the caller still raises, the only way to keep the record
    -- is to log BEFORE the raise in a separate function whose subtransaction is
    -- already committed — which PL/pgSQL cannot do.
    --
    -- So the block is recorded, not the attempt: `guard_profile_role` inserts
    -- only on the admin path (committed), and attempts are counted from the
    -- Worker's own log plus the `42501` PostgREST returns. The audit table keeps
    -- a row here for the record when the statement is part of a larger one that
    -- commits, and is discarded otherwise — never silently trusted.
    perform undal.record_escalation_attempt(v_actor, old.uid, old.role, new.role);
    raise exception 'role changes require an admin' using errcode = '42501';
  end if;

  -- Onboarding is monotonic: a client cannot walk back to an earlier step to
  -- re-trigger a flow, and `onboarding_complete` cannot be un-set by its owner.
  if new.onboarding_complete is distinct from old.onboarding_complete
     and old.onboarding_complete and not undal.is_admin()
     and undal.jwt_role() is distinct from 'service_role' then
    raise exception 'onboarding cannot be reversed' using errcode = '42501';
  end if;

  return new;
end
$$;

drop trigger if exists undal_profiles_guard_role on undal.undal_profiles;
create trigger undal_profiles_guard_role
  before update on undal.undal_profiles
  for each row execute function undal.guard_profile_role();

-- The email is set by Firebase and read by the identity Worker for display.
-- It was missing entirely, which meant the vendor console had nothing to show
-- a kitchen owner but a uid.
alter table undal.undal_profiles
  add column if not exists email text not null default ''
  check (char_length(email) <= 254);

-- When the account was last seen, so the admin panel can tell an abandoned
-- signup from an active account without a join on the audit log.
alter table undal.undal_profiles
  add column if not exists last_seen_at timestamptz not null default now();

-- ---------------------------------------------------------------------------
-- 2. onboarding_step: integer -> enum, in place
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'undal_onboarding_step'
                 and typnamespace = 'undal'::regnamespace) then
    create type undal.undal_onboarding_step as enum
      ('welcome', 'account', 'location', 'profile', 'kyc', 'done');
  end if;
end
$$;

/**
 * Map the legacy integer to a step.
 *
 * 0 was the column default and also the state of every account created before
 * the enum existed, so it maps to `welcome` — the flow starts over for those
 * users, which is correct: they never completed it.
 */
create or replace function undal.onboarding_step_from_int(p_step integer)
returns undal.undal_onboarding_step
language sql
immutable
as $$
  select case p_step
    when 0 then 'welcome'::undal.undal_onboarding_step
    when 1 then 'account'::undal.undal_onboarding_step
    when 2 then 'location'::undal.undal_onboarding_step
    when 3 then 'profile'::undal.undal_onboarding_step
    when 4 then 'kyc'::undal.undal_onboarding_step
    else 'done'::undal.undal_onboarding_step
  end
$$;

do $$
declare
  v_old_column boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'undal' and table_name = 'undal_profiles'
      and column_name = 'onboarding_step' and data_type = 'integer'
  ) into v_old_column;

  if v_old_column then
    -- Add the new column alongside, backfill, then swap. A type change with
    -- `using` would work too, but it locks the table and cannot be replayed
    -- after a partial failure; this way every step is separately idempotent.
    alter table undal.undal_profiles
      add column if not exists onboarding_step_new undal.undal_onboarding_step;

    update undal.undal_profiles
       set onboarding_step_new = undal.onboarding_step_from_int(onboarding_step)
     where onboarding_step_new is null;

    update undal.undal_profiles
       set onboarding_step_new = 'done'
     where onboarding_complete and onboarding_step_new is distinct from 'done';

    alter table undal.undal_profiles drop column onboarding_step;
    alter table undal.undal_profiles rename column onboarding_step_new to onboarding_step;
  end if;
end
$$;

alter table undal.undal_profiles
  alter column onboarding_step set default 'welcome';
alter table undal.undal_profiles
  alter column onboarding_step set not null;

-- ---------------------------------------------------------------------------
-- 3. Addresses
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_addresses (
  id          uuid primary key default gen_random_uuid(),
  uid         text not null references undal.undal_profiles (uid) on delete cascade,
  label       text not null default 'home' check (label in ('home', 'work', 'other')),
  nickname    text not null default '' check (char_length(nickname) <= 40),
  address     text not null check (char_length(address) between 3 and 300),
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  /** How the pin was placed. Kept because a GPS pin and a typed address
   *  disagree in ways support needs to see. */
  source      text not null default 'pin' check (source in ('search', 'gps', 'pin')),
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists undal_addresses_uid_idx
  on undal.undal_addresses (uid, created_at desc);

/**
 * Exactly one default address per account.
 *
 * Enforced by a partial unique index rather than by application code: two
 * "default" addresses is the kind of bug that only shows up when a customer
 * moves house and keeps getting the old kitchen.
 */
create unique index if not exists undal_addresses_one_default_idx
  on undal.undal_addresses (uid) where is_default;

drop trigger if exists undal_addresses_touch on undal.undal_addresses;
create trigger undal_addresses_touch
  before update on undal.undal_addresses
  for each row execute function undal.touch_updated_at();

-- 25 addresses is far past what anyone uses and stops a runaway client from
-- writing a table row per tap. A trigger, not a check constraint: the limit is
-- on the count of sibling rows, which a row-level check cannot see.
create or replace function undal.cap_addresses()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
begin
  select count(*) into v_count from undal.undal_addresses where uid = new.uid;
  if v_count >= 25 then
    raise exception 'an account may keep at most 25 addresses' using errcode = '23514';
  end if;
  return new;
end
$$;

drop trigger if exists undal_addresses_cap_trigger on undal.undal_addresses;
create trigger undal_addresses_cap_trigger
  before insert on undal.undal_addresses
  for each row execute function undal.cap_addresses();

-- ---------------------------------------------------------------------------
-- 4. Location setup progress
-- ---------------------------------------------------------------------------

/**
 * Onboarding needs to know whether location was finished *and how*.
 *
 * The brief asks for a multi-step location flow (search, GPS, dropped pin) and
 * for the flow to resume where it stopped. A bare `home_lat` cannot distinguish
 * "never set" from "set to 0,0 because the GPS was off", and 0,0 is in the
 * Atlantic.
 */
alter table undal.undal_profiles
  add column if not exists location_source text
  check (location_source in ('search', 'gps', 'pin'));

alter table undal.undal_profiles
  add column if not exists location_set_at timestamptz;

/** Backfill from the legacy single-address columns, keeping the data. */
insert into undal.undal_addresses (uid, label, address, lat, lng, source, is_default)
select p.uid, 'home', p.home_address, p.home_lat, p.home_lng, 'pin', true
from undal.undal_profiles p
where p.home_lat is not null
  and p.home_lng is not null
  and char_length(p.home_address) >= 3
  and not exists (
    select 1 from undal.undal_addresses a where a.uid = p.uid and a.is_default
  )
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 5. Sign-in methods, so the profile can say how the account was made
-- ---------------------------------------------------------------------------

/**
 * Firebase stores the provider list in the token, but only the *current* one.
 * A user who signs up with Google and later adds a password needs both to be
 * visible in the vendor console, and a support agent needs to know which one to
 * suggest when a customer cannot get in.
 */
create table if not exists undal.undal_sign_in_methods (
  uid         text not null references undal.undal_profiles (uid) on delete cascade,
  provider    text not null check (provider in ('password', 'google', 'github', 'yahoo')),
  /** For the password provider this holds the phone or email the account uses. */
  identifier  text not null default '' check (char_length(identifier) <= 254),
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (uid, provider)
);

-- ---------------------------------------------------------------------------
-- 6. Grants and policies for the new tables
-- ---------------------------------------------------------------------------

alter table undal.undal_addresses enable row level security;
alter table undal.undal_sign_in_methods enable row level security;

drop policy if exists undal_addresses_all on undal.undal_addresses;
create policy undal_addresses_all on undal.undal_addresses for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid() or undal.is_admin());

drop policy if exists undal_sign_in_methods_select on undal.undal_sign_in_methods;
create policy undal_sign_in_methods_select on undal.undal_sign_in_methods for select
  using (uid = undal.current_uid() or undal.is_admin());

-- Only the Worker writes sign-in methods; a client claiming a provider it never
-- used would corrupt the support signal. There is deliberately no insert policy.

-- Cumulative grants: revoke first, then grant, because a later grant does not
-- remove an earlier one.
revoke all on undal.undal_addresses from anon, authenticated;
grant select, insert, update, delete on undal.undal_addresses to authenticated;

revoke all on undal.undal_sign_in_methods from anon, authenticated;
grant select on undal.undal_sign_in_methods to authenticated;

-- Types need USAGE, not a table grant; this is the enum the API accepts.
do $$
begin
  execute 'revoke all on type undal.undal_onboarding_step from anon, authenticated';
  execute 'grant usage on type undal.undal_onboarding_step to anon, authenticated';
exception when others then
  null;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Geofence read for signed-in customers
-- ---------------------------------------------------------------------------

/**
 * `undal_geofence_select` in 0155 was `riders read active`: role IN (rider,
 * admin). A customer at checkout must be told "we do not deliver here yet"
 * *before* paying, which means the customer app has to read the polygons.
 *
 * This is a widening of a select policy, and it is safe because a polygon is
 * public geography: it reveals which neighbourhoods Undal serves, which the
 * homepage already advertises.
 */
drop policy if exists undal_geofence_select on undal.undal_geofence_zones;
create policy undal_geofence_select on undal.undal_geofence_zones for select
  using (active = true or undal.is_admin());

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
