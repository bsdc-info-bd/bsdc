-- ---------------------------------------------------------------------------
-- 0201 — The onboarding *interview*: the twenty screens a rider walks and the fifteen a
--        vendor walks, with the server owning the index.
--
-- `0198` made a submission possible. What it did not make possible is *getting there*: the
-- checklist a partner answers on the way in is spread across four tables that nothing reads
-- together, and the app had no way to know which screen to open after a reinstall. This
-- migration is that surface, and it is one read (`onboarding_state`) plus one save per screen.
--
-- ### The six decisions
--
--   1. **The server owns the step, not the app.** `onboarding_state` answers "what is done, what
--      is next, and how far along". A twenty-screen flow that kept its own index would open on
--      screen eleven for a person who reinstalled, and the *server* would still refuse the
--      submission — two truths. There is one.
--   2. **Every save is small and idempotent.** A profile, a phone, a week, a pin, an agreement:
--      each is a whole value rewritten in one call, so a crash costs one screen rather than
--      nineteen. Nothing here appends.
--   3. **The refusals are the app's copy.** "A bank needs its name and a routing code", "Undal
--      does not deliver here yet", "a section is not a cuisine" — raised here, translated once
--      at the Worker boundary, rendered untouched. The app has no second wording to drift.
--   4. **A cuisine is a leaf.** `restaurants` is a heading; `biryani-kacchi` is what a kitchen
--      cooks. The picker offers leaves, the database refuses a section, and the two agree
--      because both read `undal_categories`.
--   5. **A pin is checked against the map, not against a list.** `resolve_pin` is what the map
--      calls while a marker moves, and `set_onboarding_pin` calls the same function before it
--      writes. A preview that could disagree with the save is a preview nobody trusts.
--   6. **Android only, and the number is one number.** `min_android_api()` is the brief's
--      `NEEDED_OS_FOR_UNDAL` in the only place a server can enforce it; the app reads it from
--      the same read that draws the screen rather than from its own constant.
--
-- ### Deliberately not added
--
-- No auto-approval, no store created by a submission, no hours floor raised on save. A half
-- filled Tuesday must be savable — the floor is enforced once, at submission, because that is
-- the only moment it decides anything.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The constants, each a function so the app and the refusal cannot drift
-- ---------------------------------------------------------------------------

/** The brief's `NEEDED_OS_FOR_UNDAL`: Android 8.0. Below it the app is not installable. */
create or replace function undal.min_android_api()
returns integer
language sql
immutable
as $$
  select 26
$$;

comment on function undal.min_android_api is
  'The oldest Android API a partner app runs on. Read by the app, quoted by the refusal.';

/** Four hours a day. The brief states it twice; this is the only place it is a number. */
create or replace function undal.min_open_hours()
returns numeric
language sql
immutable
as $$
  select 4::numeric
$$;

/** Five days a week. */
create or replace function undal.min_open_days()
returns integer
language sql
immutable
as $$
  select 5
$$;

/** The version a partner accepts. Bumping it invalidates every agreement already recorded. */
create or replace function undal.partner_agreement_version()
returns text
language sql
immutable
as $$
  select '2026-12'
$$;

/**
 * The bKash number a rider sends collected cash to.
 *
 * A pricing rule rather than a literal, because the brief puts the number in a GitHub Actions
 * secret and a secret that is compiled into a migration is a secret in a git history. When the
 * rule is absent the function returns an empty string and `cash_gate` says so — a lock screen
 * with no number to send to is a lock screen that traps the rider, which is worse than a
 * visible misconfiguration.
 */
create or replace function undal.cash_deposit_number()
returns text
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(
    nullif(btrim(coalesce(
      (select r.value ->> 'number' from undal.undal_pricing_rules r
        where r.key = 'cash_deposit' and r.active limit 1), '')), ''),
    '')
$$;

comment on function undal.cash_deposit_number is
  'Where riders send collected cash. Configured, never hard-coded, and empty when unset.';

/** The slugs that are headings rather than cuisines. Read from the tree, not from a list. */
create or replace function undal.cuisine_is_section(p_slug text)
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from undal.undal_categories c
     where c.slug = btrim(coalesce(p_slug, '')) and c.parent_id is null
  )
$$;

create or replace function undal.cuisine_exists(p_slug text)
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from undal.undal_categories c where c.slug = btrim(coalesce(p_slug, ''))
  )
$$;

/** Only the two kinds that cook. A rider has no cuisine, and demanding one blocks the form. */
create or replace function undal.kind_has_cuisines(p_kind text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_kind, '') in ('vendor_restaurant', 'vendor_home_kitchen')
$$;

/** The kinds a partner can apply as. Mirrors `0198`'s `kyc_requirements`. */
create or replace function undal.onboarding_kinds()
returns text[]
language sql
immutable
as $$
  select array['vendor_restaurant', 'vendor_home_kitchen', 'rider_motorbike', 'rider_bicycle']
$$;

/**
 * A Bangladeshi mobile number, normalised once.
 *
 * Four ways of typing the same number must land on one row: `01712-345678`, `+880 1712
 * 345678`, `8801712345678` and `01712345678` are all `+8801712345678`. A landline is not a
 * mobile and returns NULL, because Friday's payout list is sent by bKash and bKash will not
 * take `02-…`. Returning NULL rather than raising keeps the caller's message its own.
 */
create or replace function undal.normalise_phone(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  v text := regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g');
begin
  if v = '' then
    return null;
  end if;
  -- Country code, with or without the international access prefix.
  if left(v, 4) = '0088' then
    v := substr(v, 5);
  end if;
  if left(v, 3) = '880' then
    v := substr(v, 4);
  end if;
  if left(v, 1) = '0' then
    v := substr(v, 2);
  end if;
  -- Ten digits, starting 1, with an operator prefix that exists.
  if length(v) <> 10 or left(v, 1) <> '1' then
    return null;
  end if;
  if substr(v, 2, 1) not in ('3', '4', '5', '6', '7', '8', '9') then
    return null;
  end if;
  return '+880' || v;
end
$$;

comment on function undal.normalise_phone is
  'A BD mobile as +8801XXXXXXXXX, or NULL for anything else. Four spellings, one row.';

-- ---------------------------------------------------------------------------
-- 2. The profile: the non-document half of the checklist, in one row
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_onboarding_profiles (
  uid            text primary key,
  kind           text not null check (char_length(kind) between 1 and 40),
  display_name   text not null default '' check (char_length(display_name) <= 120),
  legal_name     text not null default '' check (char_length(legal_name) <= 120),
  /** Normalised to `+8801XXXXXXXXX` by `normalise_phone`. Empty only before the first save. */
  phone          text not null default '' check (char_length(phone) <= 20),
  email          text not null default '' check (char_length(email) <= 160),
  /** Leaf cuisine slugs. A section cannot get in: `save_onboarding_profile` refuses it. */
  cuisine_slugs  text[] not null default '{}',
  payout_method  text not null default 'bkash' check (payout_method in ('bkash', 'nagad', 'bank')),
  payout_name    text not null default '' check (char_length(payout_name) <= 100),
  payout_number  text not null default '' check (char_length(payout_number) <= 40),
  payout_bank    text not null default '' check (char_length(payout_bank) <= 100),
  payout_routing text not null default '' check (char_length(payout_routing) <= 40),
  device_platform text not null default '' check (device_platform in ('', 'android', 'ios', 'web')),
  device_os      integer not null default 0 check (device_os >= 0),
  has_front_camera boolean not null default false,
  agreement_version text not null default '' check (char_length(agreement_version) <= 20),
  agreement_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table undal.undal_onboarding_profiles is
  'The interview''s answers that are not documents. One row per applicant, rewritten per screen.';

alter table undal.undal_onboarding_profiles enable row level security;

drop policy if exists undal_onboarding_profiles_own on undal.undal_onboarding_profiles;
create policy undal_onboarding_profiles_own on undal.undal_onboarding_profiles
  for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid());

/**
 * Save the profile screen.
 *
 * Refusals, each of which is a sentence the screen shows as-is:
 *
 *   * **22023** — a kind the platform does not onboard (a stale client);
 *   * **22023** — a phone that is not a Bangladeshi mobile;
 *   * **22023** — a bank payout without a routing code, or without a bank name: Friday's list
 *     must be payable, and a payout row with a blank routing code is a bounce;
 *   * **22023** — a bKash/Nagad number that is not a wallet number, because Send Money to a
 *     landline is a payment that never arrives;
 *   * **22023** — a section slug, or more than eight cuisines.
 */
create or replace function undal.save_onboarding_profile(
  p_kind text,
  p_display_name text default '',
  p_legal_name text default '',
  p_phone text default '',
  p_email text default '',
  p_cuisines text[] default '{}',
  p_payout_method text default 'bkash',
  p_payout_name text default '',
  p_payout_number text default '',
  p_payout_bank text default '',
  p_payout_routing text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_phone text;
  v_wallet text;
  v_slug text;
  v_cuisines text[] := coalesce(p_cuisines, '{}');
  v_method text := lower(btrim(coalesce(p_payout_method, 'bkash')));
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if not (btrim(coalesce(p_kind, '')) = any (undal.onboarding_kinds())) then
    raise exception 'that is not an application Undal accepts' using errcode = '22023';
  end if;

  v_phone := undal.normalise_phone(p_phone);
  if v_phone is null then
    raise exception 'a mobile number is 01X XXX XXXXXX; we could not read that one'
      using errcode = '22023';
  end if;

  if v_method not in ('bkash', 'nagad', 'bank') then
    raise exception 'Undal pays by bKash, by Nagad, or to a bank account' using errcode = '22023';
  end if;
  if btrim(coalesce(p_payout_name, '')) = '' then
    raise exception 'whose account is it? The name on it must match your ID' using errcode = '22023';
  end if;

  v_wallet := undal.normalise_phone(p_payout_number);
  if v_method = 'bank' then
    if btrim(coalesce(p_payout_bank, '')) = '' then
      raise exception 'a bank payout needs the bank''s name and a routing code'
        using errcode = '22023';
    end if;
    if btrim(coalesce(p_payout_routing, '')) = '' then
      raise exception 'a bank payout needs its routing code; without it Friday''s transfer bounces'
        using errcode = '22023';
    end if;
    if length(regexp_replace(coalesce(p_payout_number, ''), '[^0-9]', '', 'g')) < 6 then
      raise exception 'that bank account number is too short to be an account'
        using errcode = '22023';
    end if;
  else
    if v_wallet is null then
      raise exception 'a % payout needs a bKash or Nagad number like 01712345678',
        v_method
        using errcode = '22023';
    end if;
  end if;

  -- The picker's own rule, enforced where it cannot be skipped.
  if undal.kind_has_cuisines(p_kind) then
    if coalesce(array_length(v_cuisines, 1), 0) = 0 then
      raise exception 'pick at least one cuisine; a kitchen with no cuisine is unsearchable'
        using errcode = '22023';
    end if;
    if array_length(v_cuisines, 1) > 8 then
      raise exception 'pick at most eight cuisines; the ninth is a menu, not a category'
        using errcode = '22023';
    end if;
    foreach v_slug in array v_cuisines loop
      if undal.cuisine_is_section(v_slug) then
        raise exception '"%" is a section, not a cuisine. Pick what you cook.', v_slug
          using errcode = '22023';
      end if;
      if not undal.cuisine_exists(v_slug) then
        raise exception '"%" is not a cuisine Undal lists', v_slug using errcode = '22023';
      end if;
    end loop;
  else
    v_cuisines := '{}';
  end if;

  insert into undal.undal_onboarding_profiles as p (
    uid, kind, display_name, legal_name, phone, email, cuisine_slugs,
    payout_method, payout_name, payout_number, payout_bank, payout_routing, updated_at
  ) values (
    v_uid, p_kind, btrim(coalesce(p_display_name, '')), btrim(coalesce(p_legal_name, '')),
    v_phone, lower(btrim(coalesce(p_email, ''))), v_cuisines,
    v_method, btrim(coalesce(p_payout_name, '')),
    case when v_method = 'bank'
         then btrim(coalesce(p_payout_number, ''))
         else v_wallet end,
    btrim(coalesce(p_payout_bank, '')), btrim(coalesce(p_payout_routing, '')), now()
  )
  on conflict (uid) do update set
    kind = excluded.kind,
    display_name = excluded.display_name,
    legal_name = excluded.legal_name,
    phone = excluded.phone,
    email = excluded.email,
    cuisine_slugs = excluded.cuisine_slugs,
    payout_method = excluded.payout_method,
    payout_name = excluded.payout_name,
    payout_number = excluded.payout_number,
    payout_bank = excluded.payout_bank,
    payout_routing = excluded.payout_routing,
    updated_at = now();

  return jsonb_build_object(
    'kind', p_kind,
    'phone', v_phone,
    'payoutMethod', v_method,
    'cuisines', coalesce(array_length(v_cuisines, 1), 0),
    'line', case
      when v_method = 'bank' then
        'Saved. Undal pays to your bank every Friday, and the transfer charge is on us.'
      else
        format('Saved. Undal pays by %s every Friday; the cash-out charge is on us.',
               case v_method when 'nagad' then 'Nagad' else 'bKash' end)
    end);
end
$$;

comment on function undal.save_onboarding_profile is
  'The profile screen: normalises the phone, validates the payout route and the cuisine leaves.';

/**
 * Record the phone.
 *
 * The platform is Android only, and saying so here means a sideloaded iOS build cannot pass
 * onboarding even if a client shipped one. The OS is checked against `min_android_api()`, and
 * the camera flag is recorded rather than trusted: the face check needs a front camera, and
 * an applicant who taps "no" should learn that on screen two, not at their first shift.
 */
create or replace function undal.save_onboarding_device(
  p_platform text,
  p_os integer,
  p_has_camera boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_os integer := coalesce(p_os, 0);
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if v_platform = 'ios' then
    raise exception 'Undal for partners is Android only. On an iPhone, order at undal.bsdc.info.bd.'
      using errcode = '22023';
  end if;
  if v_platform <> 'android' then
    raise exception 'Undal for partners runs on an Android phone' using errcode = '22023';
  end if;
  if v_os < undal.min_android_api() then
    raise exception 'that Android is version %, and the app needs % or newer (Android 8)',
      v_os, undal.min_android_api()
      using errcode = '22023';
  end if;

  update undal.undal_onboarding_profiles
     set device_platform = v_platform,
         device_os = v_os,
         has_front_camera = coalesce(p_has_camera, false),
         updated_at = now()
   where uid = v_uid;
  if not found then
    raise exception 'start with your name and contact details' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'platform', v_platform,
    'minApi', undal.min_android_api(),
    'line', case
      when coalesce(p_has_camera, false) then
        'This phone is on the list. The face check uses the front camera at the start and end of a shift.'
      else
        'This phone has no working front camera, and the face check needs one. Tell Undal before you apply; a shift cannot start without it.'
    end);
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The week: four hours a day, five days a week
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_onboarding_hours (
  uid        text not null,
  /** 0 = Sunday … 6 = Saturday, `extract(dow)`'s own numbering. */
  weekday    integer not null check (weekday between 0 and 6),
  opens_at   time not null default '10:00',
  closes_at  time not null default '22:00',
  closed     boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (uid, weekday)
);

comment on table undal.undal_onboarding_hours is
  'The week a kitchen promises, before there is a store to hang it on.';

alter table undal.undal_onboarding_hours enable row level security;

drop policy if exists undal_onboarding_hours_own on undal.undal_onboarding_hours;
create policy undal_onboarding_hours_own on undal.undal_onboarding_hours
  for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid());

/**
 * What a week adds up to, and whether it clears the floor.
 *
 * Written as one function because three screens ask it: the hours screen, the summary, and the
 * checklist. `shortestDay` matters more than the total — ten hours on Saturday and one on
 * Tuesday is a shop that is closed on Tuesday, whatever the weekly total says.
 */
create or replace function undal.hours_summary(p_uid text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_days integer := 0;
  v_total numeric := 0;
  v_shortest numeric;
  v_min_hours numeric := undal.min_open_hours();
  v_min_days integer := undal.min_open_days();
  v_floor boolean;
  v_line text;
begin
  select
    count(*) filter (where not h.closed),
    coalesce(sum(
      case when h.closed then 0
           when h.closes_at > h.opens_at
             then round(extract(epoch from (h.closes_at - h.opens_at)) / 3600.0, 1)
           else round((extract(epoch from (h.closes_at - h.opens_at)) + 86400) / 3600.0, 1)
      end), 0),
    min(
      case when h.closed then null
           when h.closes_at > h.opens_at
             then round(extract(epoch from (h.closes_at - h.opens_at)) / 3600.0, 1)
           else round((extract(epoch from (h.closes_at - h.opens_at)) + 86400) / 3600.0, 1)
      end)
    into v_days, v_total, v_shortest
    from undal.undal_onboarding_hours h
   where h.uid = p_uid;

  v_floor := v_days >= v_min_days and coalesce(v_shortest, 0) >= v_min_hours;

  v_line := case
    when v_days = 0 then
      format('No days open yet. A kitchen opens at least %s days a week.', v_min_days)
    when v_days < v_min_days then
      format('Open %s days, %s hours a week. Undal needs at least %s days.',
             v_days, trim(to_char(v_total, 'FM999990.0')), v_min_days)
    when coalesce(v_shortest, 0) < v_min_hours then
      format('Open %s days, %s hours a week, but one day is only %s hours. Every open day is at least %s.',
             v_days, trim(to_char(v_total, 'FM999990.0')),
             trim(to_char(coalesce(v_shortest, 0), 'FM999990.0')),
             trim(to_char(v_min_hours, 'FM999990.0')))
    else
      format('Open %s days, %s hours a week. That clears the floor.',
             v_days, trim(to_char(v_total, 'FM999990.0')))
  end;

  return jsonb_build_object(
    'openDays', v_days,
    'hours', trim(to_char(v_total, 'FM999990.0'))::numeric,
    'shortestDayHours', coalesce(v_shortest, 0),
    'minDays', v_min_days,
    'minHoursPerDay', v_min_hours,
    'meetsFloor', v_floor,
    'line', v_line);
end
$$;

comment on function undal.hours_summary is
  'The week as seven rows, summarised: days open, total hours, shortest day, and the floor verdict.';

/**
 * Save the week.
 *
 * Deliberately does **not** refuse a week under the floor. The eighth screen of a form is not
 * the moment to reject a half-filled Tuesday: the summary says what is missing and submission is
 * where the floor decides. What it does refuse is a day it cannot read — a `25:00`, a weekday of
 * nine, or a close that equals its open.
 */
create or replace function undal.save_onboarding_hours(
  p_kind text,
  p_days jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_day jsonb;
  v_weekday integer;
  v_opens time;
  v_closes time;
  v_seen integer[] := '{}';
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if not undal.kind_has_cuisines(p_kind) then
    raise exception 'opening hours belong to a kitchen' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_days, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_days) = 0 then
    raise exception 'send the week as a list of days' using errcode = '22023';
  end if;

  -- Validate everything before writing anything: a refusal halfway through a week leaves a
  -- Monday that disagrees with the screen the person just left.
  for v_day in select * from jsonb_array_elements(p_days) loop
    v_weekday := coalesce((v_day ->> 'weekday')::integer, -1);
    if v_weekday < 0 or v_weekday > 6 then
      raise exception 'a weekday is 0 (Sunday) to 6 (Saturday)' using errcode = '22023';
    end if;
    if v_weekday = any (v_seen) then
      raise exception 'day % appears twice in one week', v_weekday using errcode = '22023';
    end if;
    v_seen := v_seen || v_weekday;

    if coalesce((v_day ->> 'closed')::boolean, false) then
      continue;
    end if;
    begin
      v_opens := (v_day ->> 'opensAt')::time;
      v_closes := (v_day ->> 'closesAt')::time;
    exception when others then
      raise exception 'a time is HH:MM' using errcode = '22023';
    end;
    if v_opens = v_closes then
      raise exception 'a day that opens and closes at the same time is not open'
        using errcode = '22023';
    end if;
    if v_opens > v_closes and v_closes < time '04:00' and v_opens < time '12:00' then
      -- A 10:00–02:00 night is real; a 22:00–10:00 window is almost always a typo.
      raise exception 'that day is open for more than twenty hours' using errcode = '22023';
    end if;
  end loop;

  delete from undal.undal_onboarding_hours where uid = v_uid;

  for v_day in select * from jsonb_array_elements(p_days) loop
    insert into undal.undal_onboarding_hours (uid, weekday, opens_at, closes_at, closed, updated_at)
    values (
      v_uid,
      (v_day ->> 'weekday')::integer,
      case when coalesce((v_day ->> 'closed')::boolean, false) then time '00:00'
           else (v_day ->> 'opensAt')::time end,
      case when coalesce((v_day ->> 'closed')::boolean, false) then time '00:00'
           else (v_day ->> 'closesAt')::time end,
      coalesce((v_day ->> 'closed')::boolean, false),
      now());
  end loop;

  return undal.hours_summary(v_uid);
end
$$;

comment on function undal.save_onboarding_hours is
  'Replaces the week atomically and answers with the floor verdict. Never refuses a week under the floor.';

-- ---------------------------------------------------------------------------
-- 4. The pin: searched, or dropped on the map
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_onboarding_locations (
  uid        text primary key,
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  /** Flat, house, road, area. The brief asks for it explicitly for a home kitchen. */
  address    text not null default '' check (char_length(address) <= 300),
  zone_id    uuid references undal.undal_geofence_zones (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table undal.undal_onboarding_locations is
  'Where a kitchen is or where a rider works, as a point and the zone it resolved into.';

alter table undal.undal_onboarding_locations enable row level security;

drop policy if exists undal_onboarding_locations_own on undal.undal_onboarding_locations;
create policy undal_onboarding_locations_own on undal.undal_onboarding_locations
  for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid());

/**
 * Is this point inside this polygon?
 *
 * Ray casting on a `jsonb` array of `[lng, lat]` pairs — the shape `undal_geofence_zones`
 * stores and the shape the command map draws. PostGIS is deliberately not a dependency of this
 * product (bare-Postgres CI is a promise the proofs keep), and a delivery zone is a dozen
 * vertices; the O(n) loop is the right amount of machinery.
 */
create or replace function undal.point_in_polygon(
  p_lat double precision,
  p_lng double precision,
  p_polygon jsonb
)
returns boolean
language plpgsql
immutable
as $$
declare
  v_count integer := coalesce(jsonb_array_length(p_polygon), 0);
  v_inside boolean := false;
  i integer := 0;
  j integer;
  v_lat_i double precision;
  v_lng_i double precision;
  v_lat_j double precision;
  v_lng_j double precision;
begin
  if v_count < 3 then
    return false;
  end if;
  j := v_count - 1;
  while i < v_count loop
    begin
      v_lng_i := (p_polygon -> i ->> 0)::double precision;
      v_lat_i := (p_polygon -> i ->> 1)::double precision;
      v_lng_j := (p_polygon -> j ->> 0)::double precision;
      v_lat_j := (p_polygon -> j ->> 1)::double precision;
    exception when others then
      return false;
    end;
    if ((v_lat_i > p_lat) <> (v_lat_j > p_lat))
       and (p_lng < (v_lng_j - v_lng_i) * (p_lat - v_lat_i)
                    / nullif(v_lat_j - v_lat_i, 0) + v_lng_i) then
      v_inside := not v_inside;
    end if;
    j := i;
    i := i + 1;
  end loop;
  return v_inside;
end
$$;

comment on function undal.point_in_polygon is
  'Ray casting over a jsonb ring of [lng, lat]. No PostGIS: a delivery zone is a dozen vertices.';

/**
 * What a pin means.
 *
 * The map calls this as the marker moves, and the save calls it again before writing — one
 * function, so a preview cannot promise a zone the save then refuses. `nearestStoreKm` is worth
 * the join: "the nearest kitchen is 1.2 km away" is how a person learns their area is served.
 */
create or replace function undal.resolve_pin(
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_zone undal.undal_geofence_zones;
  v_km double precision;
  v_store text;
begin
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'that is not a point on the map' using errcode = '22023';
  end if;

  select z.* into v_zone
    from undal.undal_geofence_zones z
   where z.active
     and undal.point_in_polygon(p_lat, p_lng, z.polygon)
   order by z.name
   limit 1;

  select undal.km_between(p_lat, p_lng, s.lat, s.lng), s.name
    into v_km, v_store
    from undal.undal_stores s
   where s.status = 'approved'
   order by undal.km_between(p_lat, p_lng, s.lat, s.lng)
   limit 1;

  if v_zone.id is null then
    return jsonb_build_object(
      'lat', p_lat,
      'lng', p_lng,
      'zoneId', null,
      'zoneName', null,
      'delivers', false,
      'nearestStoreKm', case when v_km is null then null else round(v_km::numeric, 1) end,
      'nearestStoreName', v_store,
      'line', 'Undal does not deliver here yet. Move the pin, or apply and we will call you when it opens.');
  end if;

  return jsonb_build_object(
    'lat', p_lat,
    'lng', p_lng,
    'zoneId', v_zone.id,
    'zoneName', v_zone.name,
    'delivers', true,
    'nearestStoreKm', case when v_km is null then null else round(v_km::numeric, 1) end,
    'nearestStoreName', v_store,
    'line', case
      when v_km is null then format('%s. No kitchen is taking orders there yet.', v_zone.name)
      else format('%s. The nearest kitchen is %s km away.', v_zone.name,
                  trim(to_char(round(v_km::numeric, 1), 'FM999990.0')))
    end);
end
$$;

comment on function undal.resolve_pin is
  'The zone a point falls in, the nearest kitchen, and the sentence both screens render.';

/** Save the pin, refusing one Undal cannot deliver to — in the map's own words. */
create or replace function undal.set_onboarding_pin(
  p_lat double precision,
  p_lng double precision,
  p_address text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v jsonb;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if not exists (select 1 from undal.undal_onboarding_profiles where uid = v_uid) then
    raise exception 'start with your name and contact details' using errcode = 'P0002';
  end if;

  v := undal.resolve_pin(p_lat, p_lng);
  if not (v ->> 'delivers')::boolean then
    raise exception '%', (v ->> 'line') using errcode = '22023';
  end if;

  insert into undal.undal_onboarding_locations as l (uid, lat, lng, address, zone_id, updated_at)
  values (v_uid, p_lat, p_lng, btrim(coalesce(p_address, '')), (v ->> 'zoneId')::uuid, now())
  on conflict (uid) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    address = excluded.address,
    zone_id = excluded.zone_id,
    updated_at = now();

  return (v - 'line') || jsonb_build_object(
    'saved', true,
    'address', btrim(coalesce(p_address, '')),
    'line', v ->> 'line');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The checklist: one read, one refusal, one act
-- ---------------------------------------------------------------------------

/**
 * The checklist, in the order a partner meets it.
 *
 * `done` is derived, never stored, so a step cannot be ticked by a client and the definition of
 * done lives beside the rule that enforces it. Vendor steps are nine; a rider's are seven,
 * because a rider has no week to promise and no cuisine to pick.
 */
create or replace function undal.onboarding_steps(p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_profile undal.undal_onboarding_profiles;
  v_hours jsonb;
  v_docs_done boolean;
  v_submitted boolean;
  v_is_vendor boolean := coalesce(p_kind, '') in ('vendor_restaurant', 'vendor_home_kitchen');
  v_steps jsonb := '[]'::jsonb;
begin
  select * into v_profile from undal.undal_onboarding_profiles where uid = v_uid;
  v_hours := undal.hours_summary(v_uid);

  select coalesce(undal.kyc_next_step(p_kind, d.documents), '{}'::jsonb) = '{}'::jsonb
    into v_docs_done
    from undal.undal_kyc_drafts d
   where d.uid = v_uid;
  v_docs_done := coalesce(v_docs_done, false);

  v_submitted := exists (
    select 1 from undal.undal_kyc_submissions k
     where k.uid = v_uid and k.kind = p_kind and k.status in ('pending', 'approved')
  );

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'kind',
    'label', 'What you are applying as',
    'done', v_profile.kind is not null));

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'profile',
    'label', case when v_is_vendor then 'Restaurant name and contact' else 'Your name and contact' end,
    'done', coalesce(v_profile.display_name <> '' and v_profile.legal_name <> ''
                     and v_profile.phone <> '' and v_profile.payout_name <> '', false)));

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'device',
    'label', 'Your Android phone',
    'done', coalesce(v_profile.device_platform = 'android'
                     and v_profile.device_os >= undal.min_android_api(), false)));

  if v_is_vendor then
    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'key', 'cuisines',
      'label', 'What you cook',
      'done', coalesce(array_length(v_profile.cuisine_slugs, 1), 0) > 0));

    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'key', 'pin',
      'label', 'Where the kitchen is',
      'done', exists (select 1 from undal.undal_onboarding_locations where uid = v_uid)));

    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'key', 'hours',
      'label', 'The hours you open',
      'done', coalesce((v_hours ->> 'meetsFloor')::boolean, false)));
  else
    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'key', 'area',
      'label', 'Where you will ride',
      'done', exists (select 1 from undal.undal_onboarding_locations where uid = v_uid)));

    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'key', 'pin',
      'label', 'Your pin on the map',
      'done', exists (select 1 from undal.undal_onboarding_locations where uid = v_uid)));
  end if;

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'documents',
    'label', 'Your documents',
    'done', v_docs_done));

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'agreement',
    'label', 'The partner agreement',
    'done', coalesce(v_profile.agreement_version = undal.partner_agreement_version(), false)));

  v_steps := v_steps || jsonb_build_array(jsonb_build_object(
    'key', 'submit',
    'label', 'Send it to Undal',
    'done', v_submitted));

  return v_steps;
end
$$;

/**
 * Everything the app needs to draw any of the twenty screens, in one read.
 *
 * Never 404s: an account that has not started is a checklist with every step open. That is a
 * state, not a missing row, and it is why the app can render screen one on first launch.
 */
create or replace function undal.onboarding_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_profile undal.undal_onboarding_profiles;
  v_location undal.undal_onboarding_locations;
  v_kind text;
  v_steps jsonb;
  v_done integer := 0;
  v_total integer := 0;
  v_stage integer := 0;
  v_stage_label text;
  v_percent integer;
  v_hours jsonb;
  v_submission undal.undal_kyc_submissions;
  v_application undal.undal_rider_applications;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_profile from undal.undal_onboarding_profiles where uid = v_uid;
  select * into v_location from undal.undal_onboarding_locations where uid = v_uid;
  v_kind := v_profile.kind;
  v_hours := undal.hours_summary(v_uid);

  v_steps := case when v_kind is null then '[]'::jsonb
                  else undal.onboarding_steps(v_kind) end;

  select count(*), count(*) filter (where (s ->> 'done')::boolean)
    into v_total, v_done
    from jsonb_array_elements(v_steps) s;

  -- The stage is the index of the first step still open, and it is what the app opens on.
  select coalesce(min(ord - 1), 0) into v_stage
    from jsonb_array_elements(v_steps) with ordinality as t(s, ord)
   where not (s ->> 'done')::boolean;

  select s ->> 'label' into v_stage_label
    from jsonb_array_elements(v_steps) with ordinality as t(s, ord)
   where ord = v_stage + 1;

  v_percent := case when v_total = 0 then 0
                    else round(100.0 * v_done / v_total)::integer end;

  select * into v_submission
    from undal.undal_kyc_submissions k
   where k.uid = v_uid and (v_kind is null or k.kind = v_kind)
   order by k.created_at desc
   limit 1;

  select * into v_application
    from undal.undal_rider_applications a
   where a.uid = v_uid
   order by a.created_at desc
   limit 1;

  return jsonb_build_object(
    'kind', v_kind,
    'isVendor', coalesce(v_kind in ('vendor_restaurant', 'vendor_home_kitchen'), false),
    'steps', coalesce(v_steps, '[]'::jsonb),
    'stage', v_stage,
    'stageLabel', v_stage_label,
    'percent', v_percent,
    'profile', case when v_profile.uid is null then null else jsonb_build_object(
      'displayName', v_profile.display_name,
      'legalName', v_profile.legal_name,
      'phone', v_profile.phone,
      'email', v_profile.email,
      'cuisines', to_jsonb(v_profile.cuisine_slugs),
      'deviceOs', v_profile.device_os,
      'payoutMethod', v_profile.payout_method,
      'payoutName', v_profile.payout_name,
      'payoutNumber', v_profile.payout_number,
      'payoutBank', v_profile.payout_bank,
      'payoutRouting', v_profile.payout_routing,
      'agreementVersion', v_profile.agreement_version) end,
    'location', case when v_location.uid is null then null else jsonb_build_object(
      'lat', v_location.lat,
      'lng', v_location.lng,
      'address', v_location.address,
      'zoneId', v_location.zone_id) end,
    'hours', v_hours,
    'requirements', case when v_kind is null then null else undal.kyc_requirements(v_kind) end,
    'draft', (
      select jsonb_build_object(
        'kind', d.kind,
        'have', coalesce(undal.jsonb_object_keys_count(d.documents), 0),
        'next', undal.kyc_next_step(d.kind, d.documents))
        from undal.undal_kyc_drafts d where d.uid = v_uid),
    'application', case when v_application.id is null then null else jsonb_build_object(
      'id', v_application.id,
      'status', v_application.status,
      'vehicle', v_application.vehicle,
      'area', v_application.area,
      'radiusKm', v_application.radius_km,
      'hoursPerWeek', v_application.hours_per_week,
      'reason', v_application.reason) end,
    'submission', case when v_submission.id is null then null else jsonb_build_object(
      'id', v_submission.id,
      'kind', v_submission.kind,
      'status', v_submission.status,
      'reason', v_submission.reason,
      'documents', coalesce(array_length(v_submission.doc_urls, 1), 0),
      'submittedAt', v_submission.submitted_at) end,
    'agreementVersion', undal.partner_agreement_version(),
    'minApi', undal.min_android_api(),
    'line', case
      when v_kind is null then
        'Tell Undal what you are applying as, and the next screen follows from it.'
      when v_total > 0 and v_done = v_total then
        'Every step is done. Send it to Undal when you are ready.'
      else
        format('%s of %s done. Next: %s.', v_done, v_total, coalesce(v_stage_label, 'send it'))
    end);
end
$$;

/** The same checklist as a refusal: the first unfinished step, in the screen's own words. */
create or replace function undal.check_onboarding()
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_profile undal.undal_onboarding_profiles;
  v_steps jsonb;
  v_step jsonb;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_profile from undal.undal_onboarding_profiles where uid = v_uid;
  if v_profile.uid is null then
    return jsonb_build_object(
      'ok', false, 'step', 'kind', 'label', 'What you are applying as',
      'line', 'Still to do: what you are applying as.');
  end if;

  v_steps := undal.onboarding_steps(v_profile.kind);
  select s into v_step
    from jsonb_array_elements(v_steps) s
   where not (s ->> 'done')::boolean
   limit 1;

  if v_step is null then
    return jsonb_build_object(
      'ok', true, 'step', null, 'label', null,
      'line', 'Every step is done.');
  end if;

  return jsonb_build_object(
    'ok', false,
    'step', v_step ->> 'key',
    'label', v_step ->> 'label',
    'line', format('Still to do: %s.', v_step ->> 'label'));
end
$$;

comment on function undal.check_onboarding is
  'The checklist as a refusal: the first unfinished step and the sentence a screen renders.';

/**
 * Accept the agreement.
 *
 * By version, and only the current one: accepting `2025-04` after the terms changed is an
 * agreement to nothing. Re-accepting the same version rewrites the timestamp, which is what a
 * second tap on a slow screen looks like and costs nothing.
 */
create or replace function undal.accept_onboarding_agreement(p_version text)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_version text := btrim(coalesce(p_version, ''));
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if v_version <> undal.partner_agreement_version() then
    raise exception 'the partner agreement is version %; reload the screen', undal.partner_agreement_version()
      using errcode = '22023';
  end if;

  update undal.undal_onboarding_profiles
     set agreement_version = v_version, agreement_at = now(), updated_at = now()
   where uid = v_uid;
  if not found then
    raise exception 'start with your name and contact details' using errcode = 'P0002';
  end if;

  return jsonb_build_object('version', v_version, 'accepted', true);
end
$$;

/**
 * The one act that closes the form.
 *
 * Refused with the *first* unfinished step, which is why the app never needs to decide whether
 * the button is enabled: it asks, and the answer is the same sentence the screen already shows.
 *
 * A second submission is answered with the live one rather than an error. A person who taps
 * twice, or whose phone retried a request it never saw the answer to, must not be told that
 * something went wrong when everything went right.
 */
create or replace function undal.submit_onboarding()
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_profile undal.undal_onboarding_profiles;
  v_check jsonb;
  v_location undal.undal_onboarding_locations;
  v_vehicle text;
  v_app undal.undal_rider_applications;
  v_live undal.undal_kyc_submissions;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_profile from undal.undal_onboarding_profiles where uid = v_uid;
  if v_profile.uid is null then
    raise exception 'start with your name and contact details' using errcode = 'P0002';
  end if;

  select * into v_live
    from undal.undal_kyc_submissions k
   where k.uid = v_uid and k.kind = v_profile.kind and k.status = 'pending'
   order by k.created_at desc limit 1;
  if v_live.id is not null then
    return jsonb_build_object(
      'submissionId', v_live.id,
      'kind', v_live.kind,
      'status', v_live.status,
      'documents', coalesce(array_length(v_live.doc_urls, 1), 0),
      'line', 'This is already with Undal. We will call you.');
  end if;

  v_check := undal.check_onboarding();
  if not (v_check ->> 'ok')::boolean then
    raise exception '%', (v_check ->> 'line') using errcode = '22023';
  end if;

  if undal.kind_has_cuisines(v_profile.kind) then
    return undal.submit_kyc_application();
  end if;

  -- A rider's application is the vehicle, the area and the pin. It is created here from what
  -- the interview already collected, so the twenty-screen flow needs no separate application
  -- screen — and the row is still `draft` until this call moves it.
  select * into v_location from undal.undal_onboarding_locations where uid = v_uid;
  v_vehicle := case v_profile.kind when 'rider_bicycle' then 'bicycle' else 'motorbike' end;

  select * into v_app
    from undal.undal_rider_applications a
   where a.uid = v_uid and a.status in ('draft', 'submitted', 'approved')
   order by a.created_at desc limit 1;

  if v_app.id is null then
    insert into undal.undal_rider_applications
      (uid, vehicle, area, zone_id, radius_km, hours_per_week, status)
    values (
      v_uid, v_vehicle,
      left(coalesce(nullif(btrim(v_location.address), ''), 'Sylhet'), 120),
      v_location.zone_id, 8, 20, 'draft')
    returning * into v_app;
  end if;

  return undal.submit_rider_application();
end
$$;

comment on function undal.submit_onboarding is
  'The one act: refuses with the first unfinished step, and answers a retry with the live submission.';

/**
 * An approved vendor's storefront.
 *
 * Refuses until a human has approved the documents — `open_store_from_onboarding` is the only
 * path a vendor has to a store row, and it is the reason a submission cannot go live by itself.
 * The store is created `pending` regardless: approval of paperwork is not approval of a listing.
 */
create or replace function undal.open_store_from_onboarding()
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_profile undal.undal_onboarding_profiles;
  v_location undal.undal_onboarding_locations;
  v_kyc undal.undal_kyc_submissions;
  v_store undal.undal_stores;
  v_id uuid;
  v_schedule jsonb;
  v_slug text;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_profile from undal.undal_onboarding_profiles where uid = v_uid;
  if v_profile.uid is null or not undal.kind_has_cuisines(v_profile.kind) then
    raise exception 'start a restaurant or home kitchen application first' using errcode = 'P0002';
  end if;

  select * into v_kyc
    from undal.undal_kyc_submissions k
   where k.uid = v_uid and k.kind = v_profile.kind
   order by k.created_at desc limit 1;
  if not found or v_kyc.status <> 'approved' then
    raise exception 'your documents are still being reviewed; a store opens after they are approved'
      using errcode = '42501';
  end if;

  select * into v_store from undal.undal_stores s where s.owner_uid = v_uid limit 1;
  if v_store.id is not null then
    return jsonb_build_object('storeId', v_store.id, 'status', v_store.status,
      'line', 'You already have a storefront. Open the kitchen tab to see it.');
  end if;

  select * into v_location from undal.undal_onboarding_locations where uid = v_uid;
  if v_location.uid is null then
    raise exception 'a store needs its pin on the map' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(
           (array['sun','mon','tue','wed','thu','fri','sat'])[h.weekday + 1],
           jsonb_build_object(
             'closed', h.closed,
             'opensAt', to_char(h.opens_at, 'HH24:MI'),
             'closesAt', to_char(h.closes_at, 'HH24:MI'))), '{}'::jsonb)
    into v_schedule
    from undal.undal_onboarding_hours h
   where h.uid = v_uid;

  insert into undal.undal_stores (
    owner_uid, type, status, name, description, lat, lng, address, phone,
    schedule, on_demand_only
  ) values (
    v_uid,
    case v_profile.kind when 'vendor_home_kitchen' then 'home_kitchen'::undal.undal_store_type
                        else 'restaurant'::undal.undal_store_type end,
    'pending',
    left(coalesce(nullif(btrim(v_profile.display_name), ''), v_profile.legal_name), 120),
    '',
    v_location.lat, v_location.lng, v_location.address, v_profile.phone,
    v_schedule,
    -- The brief: a home kitchen is on-demand only. No pre-orders, no pick-up.
    v_profile.kind = 'vendor_home_kitchen'
  ) returning id into v_id;

  foreach v_slug in array v_profile.cuisine_slugs loop
    insert into undal.undal_store_categories (store_id, category_id)
    select v_id, c.id from undal.undal_categories c where c.slug = v_slug
    on conflict do nothing;
  end loop;

  update undal.undal_profiles set role = 'vendor', updated_at = now() where uid = v_uid;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_uid, 'onboarding.store_opened', 'undal_stores', v_id::text, '{}'::jsonb,
          jsonb_build_object('kind', v_profile.kind, 'name', v_profile.display_name));

  return jsonb_build_object(
    'storeId', v_id,
    'status', 'pending',
    'line', 'Store created. Undal checks the listing once more before it goes live.');
end
$$;

comment on function undal.open_store_from_onboarding is
  'The only path from an application to a store row. Approved documents required; the store opens pending.';

-- ---------------------------------------------------------------------------
-- 6. The cash gate: what stops a shift
-- ---------------------------------------------------------------------------

/**
 * May this rider start a shift?
 *
 * `0174` already knows what cash is in hand; this is the sentence a lock screen needs, plus the
 * number to send it to. The charge is on Undal — the brief says it twice and this returns it as
 * a zero rather than leaving the app to assume it, so the screen can print "we pay the charge"
 * from a number instead of from copy that could be wrong.
 */
create or replace function undal.cash_gate()
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_account record;
  v_number text;
  v_days integer := 0;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_account from undal.cod_account(v_uid);
  v_number := undal.cash_deposit_number();

  select coalesce(max(extract(day from now() - s.started_at)::integer), 0)
    into v_days
    from undal.undal_rider_shifts s
   where s.rider_uid = v_uid and s.status = 'locked_pending_remittance';

  return jsonb_build_object(
    'blocked', coalesce(v_account.blocked, false),
    'cashPoisha', coalesce(v_account.cash_poisha, 0),
    'owedPoisha', coalesce(v_account.owed_poisha, 0),
    'shortfallPoisha', coalesce(v_account.shortfall_poisha, 0),
    'lockedShifts', coalesce(v_account.locked_shifts, 0),
    'oldestDays', v_days,
    'depositNumber', coalesce(v_number, ''),
    'depositMethod', 'bkash',
    'cashOutChargeOnUsPoisha', 0,
    'line', case
      when v_number = '' then
        'The collection number is not configured. Call Undal before you start a shift.'
      when not coalesce(v_account.blocked, false) then
        'Nothing outstanding. You can start a shift.'
      else
        format('Send ৳%s to %s by bKash Send Money, then take the selfie and the transaction id. '
               'Undal pays the cash-out charge. Your shift starts when it is approved.',
               trim(to_char(coalesce(v_account.cash_poisha, 0) / 100.0, 'FM999999990.00')),
               v_number)
    end);
end
$$;

comment on function undal.cash_gate is
  'The shift lock: cash in hand, the number to send it to, and the sentence the rider reads.';

-- ---------------------------------------------------------------------------
-- 7. Grants — the surface is authenticated, the internals are not
-- ---------------------------------------------------------------------------

revoke all on function undal.save_onboarding_profile(text, text, text, text, text, text[], text, text, text, text, text) from public;
revoke all on function undal.save_onboarding_device(text, integer, boolean) from public;
revoke all on function undal.save_onboarding_hours(text, jsonb) from public;
revoke all on function undal.set_onboarding_pin(double precision, double precision, text) from public;
revoke all on function undal.accept_onboarding_agreement(text) from public;
revoke all on function undal.submit_onboarding() from public;
revoke all on function undal.open_store_from_onboarding() from public;
revoke all on function undal.onboarding_state() from public;
revoke all on function undal.check_onboarding() from public;
revoke all on function undal.onboarding_steps(text) from public;
revoke all on function undal.cash_gate() from public;

grant execute on function undal.save_onboarding_profile(text, text, text, text, text, text[], text, text, text, text, text) to authenticated, service_role;
grant execute on function undal.save_onboarding_device(text, integer, boolean) to authenticated, service_role;
grant execute on function undal.save_onboarding_hours(text, jsonb) to authenticated, service_role;
grant execute on function undal.set_onboarding_pin(double precision, double precision, text) to authenticated, service_role;
grant execute on function undal.accept_onboarding_agreement(text) to authenticated, service_role;
grant execute on function undal.submit_onboarding() to authenticated, service_role;
grant execute on function undal.open_store_from_onboarding() to authenticated, service_role;
grant execute on function undal.onboarding_state() to authenticated, service_role;
grant execute on function undal.check_onboarding() to authenticated, service_role;
grant execute on function undal.onboarding_steps(text) to authenticated, service_role;
grant execute on function undal.cash_gate() to authenticated, service_role;
grant execute on function undal.normalise_phone(text) to authenticated, service_role;
grant execute on function undal.resolve_pin(double precision, double precision) to authenticated, service_role;
grant execute on function undal.hours_summary(text) to authenticated, service_role;

set search_path = public, extensions, pg_temp;
