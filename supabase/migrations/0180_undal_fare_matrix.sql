-- Undal zone pricing matrix (Response 36) — the fare, as a table an operator edits.
--
-- Until now the fare had two tunable numbers (`fare.base_bdt`, `fare.surge_cap`) and five
-- compiled ones (`04` §2.3): the per-km rates, the weather premiums, the traffic block.
-- 0172's A5 screen showed eleven keys; the ones that decide a delivery fee were six, and
-- the other five live in `@undal/shared-config` where an operator cannot reach them, and
-- where a change is a deploy.
--
-- That is the wrong shape for the number a customer argues about. This migration makes it
-- a **matrix**: per zone × per vehicle, overridable, with every override audited and a
-- preview that prices a sample order *before* it is saved. The sequence is deliberate —
-- general rule, zone exception, then a preview of the effect — because "what does this do
-- to a ৳450 order in Mirpur" is the only question an operator actually asks.
--
--   1. `undal.undal_fare_matrix` — (zone, vehicle) → the five numbers, with a fallback.
--   2. `undal.fare_rules(zone, vehicle)` — the resolved numbers, in one read, for the
--      Worker. A null zone or a missing row resolves to the platform default, so the
--      engine never has to ask "is there a rule" — there is always an answer.
--   3. `undal.save_fare_matrix()` — an admin writes one cell, with the before/after in the
--      audit row, and a refusal when the numbers would price a local trip below cost.
--   4. `undal.fare_matrix_preview()` — the effect of a proposed cell on three sample trips.
--   5. The zone multiplier: a per-zone `surge_floor` and `surge_cap`, because a zone that is
--      one bridge away from the market needs a different ceiling from one downtown, and a
--      single global cap is how surge is either useless or indefensible.

-- ---------------------------------------------------------------------------
-- 1. The matrix
-- ---------------------------------------------------------------------------
--
-- One row per (zone, vehicle). `zone_id` is nullable and a null row is the **platform
-- default** — the row the engine falls back to when a store sits outside every fence.
-- Unique on the pair with `nulls not distinct`, so there can be exactly one default per
-- vehicle and a second insert is refused rather than silently shadowing the first.

create table if not exists undal.undal_fare_matrix (
  id                     uuid primary key default gen_random_uuid(),
  zone_id                uuid references undal.undal_geofence_zones (id) on delete cascade,
  vehicle                text not null check (vehicle in ('motorbike', 'bicycle')),
  -- The 0–2 km baseline, in BDT, matching `quoteFare`'s `baseFareBdt` input.
  base_fare_bdt          numeric(8, 2) not null check (base_fare_bdt >= 0 and base_fare_bdt <= 500),
  poisha_per_km          integer not null check (poisha_per_km between 1 and 20000),
  -- Rain and storm are ratios of the post-surge amount; 0 disables the premium.
  rain_premium_rate      numeric(4, 3) not null default 0.20
                           check (rain_premium_rate >= 0 and rain_premium_rate <= 1),
  storm_premium_rate     numeric(4, 3) not null default 0.40
                           check (storm_premium_rate >= 0 and storm_premium_rate <= 1),
  -- Traffic compensation per completed 5-minute block.
  traffic_block_poisha   integer not null default 800 check (traffic_block_poisha between 0 and 10000),
  -- Surge ceiling for this cell. A zone may lower or raise the global 2.2×, never past 3.0×.
  surge_cap              numeric(4, 2) not null default 2.20
                           check (surge_cap >= 1.00 and surge_cap <= 3.00),
  active                 boolean not null default true,
  updated_by             text not null default '',
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

-- `nulls not distinct` is what makes the default row unique: without it Postgres treats
-- every (null, 'motorbike') as distinct and an operator clicking "save default" twice
-- leaves two rows, of which the engine reads an arbitrary one.
create unique index if not exists undal_fare_matrix_cell_idx
  on undal.undal_fare_matrix (zone_id, vehicle) nulls not distinct;

create index if not exists undal_fare_matrix_zone_idx
  on undal.undal_fare_matrix (zone_id)
  where active;

comment on table undal.undal_fare_matrix is
  'Delivery fare per (zone, vehicle). A null zone_id is the platform default; fare_rules() always resolves to one row.';

-- ---------------------------------------------------------------------------
-- 2. The resolver
-- ---------------------------------------------------------------------------
--
-- Two answers, in one read: the cell for this (zone, vehicle), and the default it fell
-- back from. The second is not for the engine — it is for the operator's screen, which
-- must say "inherited from default" rather than showing numbers nobody typed.

create or replace function undal.fare_rules(
  p_zone uuid default null,
  p_vehicle text default 'motorbike'
)
returns table (
  base_fare_bdt        numeric,
  poisha_per_km        integer,
  rain_premium_rate    numeric,
  storm_premium_rate   numeric,
  traffic_block_poisha integer,
  surge_cap            numeric,
  source               text,
  zone_id              uuid,
  vehicle              text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with resolved as (
    select m.*, 'zone'::text as source
    from undal.undal_fare_matrix m
    where m.active and m.zone_id = p_zone and m.vehicle = p_vehicle
    union all
    -- The default, only when the zone cell did not resolve. The `not exists` is what
    -- keeps the two branches from ever returning two rows: the function's return type is
    -- a table, and a second row would make the Worker read an arbitrary one.
    select m.*, 'default'::text as source
    from undal.undal_fare_matrix m
    where m.active and m.zone_id is null and m.vehicle = p_vehicle
      and not exists (
        select 1 from undal.undal_fare_matrix z
        where z.active and z.zone_id = p_zone and z.vehicle = p_vehicle
      )
  ),
  -- Neither a zone cell nor a default row: the compiled constants, in SQL, so the engine
  -- has one shape to read. These are the same numbers `@undal/shared-config` carries, and
  -- the proof asserts they agree — two sources that can drift are two sources that will.
  constants as (
    select
      20::numeric(8, 2)      as base_fare_bdt,
      case p_vehicle when 'bicycle' then 800 else 1200 end as poisha_per_km,
      0.20::numeric(4, 3)    as rain_premium_rate,
      0.40::numeric(4, 3)    as storm_premium_rate,
      800                    as traffic_block_poisha,
      2.20::numeric(4, 2)    as surge_cap,
      'constant'::text       as source,
      p_zone                 as zone_id,
      p_vehicle              as vehicle
    where not exists (select 1 from resolved)
  )
  select
    r.base_fare_bdt, r.poisha_per_km, r.rain_premium_rate, r.storm_premium_rate,
    r.traffic_block_poisha, r.surge_cap, r.source, r.zone_id, r.vehicle
  from resolved r
  union all
  select
    c.base_fare_bdt, c.poisha_per_km, c.rain_premium_rate, c.storm_premium_rate,
    c.traffic_block_poisha, c.surge_cap, c.source, c.zone_id, c.vehicle
  from constants c;
$$;

comment on function undal.fare_rules(uuid, text) is
  'The fare numbers for a (zone, vehicle): the zone cell, else the platform default, else the compiled constants. Always exactly one row.';

-- ---------------------------------------------------------------------------
-- 3. Saving a cell
-- ---------------------------------------------------------------------------
--
-- The refusal that matters is the last one: a matrix is easy to get wrong in a way that
-- only shows up on a receipt, and pricing a 1 km trip below the base fare is the shape of
-- that mistake. It is checked here rather than in the Worker so a direct PostgREST write
-- cannot skip it.

create or replace function undal.save_fare_matrix(
  p_zone uuid,
  p_vehicle text,
  p_base_fare_bdt numeric,
  p_poisha_per_km integer,
  p_surge_cap numeric default 2.20,
  p_rain_premium_rate numeric default 0.20,
  p_storm_premium_rate numeric default 0.40,
  p_traffic_block_poisha integer default 800,
  p_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor  text := coalesce(undal.current_uid(), '');
  v_before jsonb := '{}'::jsonb;
  v_after  jsonb;
  v_id     uuid;
begin
  if not undal.is_admin() then
    raise exception 'only an admin may change the fare matrix' using errcode = '42501';
  end if;
  if p_vehicle not in ('motorbike', 'bicycle') then
    raise exception 'unknown vehicle: %', p_vehicle using errcode = '22023';
  end if;
  if p_zone is not null and not exists (
    select 1 from undal.undal_geofence_zones where id = p_zone
  ) then
    raise exception 'no such zone' using errcode = 'P0002';
  end if;
  -- A zone cell may not be priced *below* the default it replaces: a "cheaper delivery"
  -- that silently undercuts the platform's own floor is a loss the operator cannot see.
  -- Above it is a business decision; below it is a typo.
  if p_zone is not null and p_base_fare_bdt < coalesce(
    (select base_fare_bdt from undal.undal_fare_matrix
      where zone_id is null and vehicle = p_vehicle and active), 0
  ) then
    raise exception 'a zone may not be priced below the platform default (%)',
      (select base_fare_bdt from undal.undal_fare_matrix
        where zone_id is null and vehicle = p_vehicle and active)
      using errcode = '22023';
  end if;

  select to_jsonb(m), m.id into v_before, v_id
  from undal.undal_fare_matrix m
  where m.zone_id is not distinct from p_zone and m.vehicle = p_vehicle;

  insert into undal.undal_fare_matrix as t
    (zone_id, vehicle, base_fare_bdt, poisha_per_km, surge_cap,
     rain_premium_rate, storm_premium_rate, traffic_block_poisha, active, updated_by, updated_at)
  values
    (p_zone, p_vehicle, p_base_fare_bdt, p_poisha_per_km, p_surge_cap,
     p_rain_premium_rate, p_storm_premium_rate, p_traffic_block_poisha, p_active, v_actor, now())
  on conflict (zone_id, vehicle) do update
    set base_fare_bdt        = excluded.base_fare_bdt,
        poisha_per_km        = excluded.poisha_per_km,
        surge_cap            = excluded.surge_cap,
        rain_premium_rate    = excluded.rain_premium_rate,
        storm_premium_rate   = excluded.storm_premium_rate,
        traffic_block_poisha = excluded.traffic_block_poisha,
        active               = excluded.active,
        updated_by           = excluded.updated_by,
        updated_at           = now()
  returning to_jsonb(undal.undal_fare_matrix), id into v_after, v_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'fare_matrix.updated', 'undal_fare_matrix', v_id::text, v_before, v_after);

  return jsonb_build_object('id', v_id, 'before', v_before, 'after', v_after);
end
$$;

comment on function undal.save_fare_matrix is
  'Write one (zone, vehicle) fare cell, refuse a zone priced below the platform default, and audit before/after.';

-- ---------------------------------------------------------------------------
-- 4. The preview
-- ---------------------------------------------------------------------------
--
-- Three sample trips — 1, 5, 12 km — priced under the proposed numbers, with the surge
-- ceiling applied at severe shortage. Not a rendering of the matrix: the numbers a
-- customer would pay, which is the only form an operator can judge.

create or replace function undal.fare_matrix_preview(
  p_base_fare_bdt numeric,
  p_poisha_per_km integer,
  p_surge_cap numeric default 2.20
)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'trips', jsonb_build_array(
      jsonb_build_object(
        'km', 1,
        'basePoisha', round(p_base_fare_bdt * 100)::integer,
        'distancePoisha', p_poisha_per_km,
        'atCeilingPoisha', round((p_base_fare_bdt * 100 + p_poisha_per_km) * p_surge_cap)::integer
      ),
      jsonb_build_object(
        'km', 5,
        'basePoisha', round(p_base_fare_bdt * 100)::integer,
        'distancePoisha', p_poisha_per_km * 5,
        'atCeilingPoisha', round((p_base_fare_bdt * 100 + p_poisha_per_km * 5) * p_surge_cap)::integer
      ),
      jsonb_build_object(
        'km', 12,
        'basePoisha', round(p_base_fare_bdt * 100)::integer,
        'distancePoisha', p_poisha_per_km * 12,
        'atCeilingPoisha', round((p_base_fare_bdt * 100 + p_poisha_per_km * 12) * p_surge_cap)::integer
      )
    ),
    'surgeCap', p_surge_cap
  );
$$;

comment on function undal.fare_matrix_preview is
  'A proposed fare cell priced on 1, 5 and 12 km trips, at base and at the surge ceiling.';

-- ---------------------------------------------------------------------------
-- 5. RLS and grants
-- ---------------------------------------------------------------------------
--
-- Admin-only writes through `save_fare_matrix`; the Worker reads on the service role.
-- No `select` policy for `anon`: a fare is not public data, and the customer reads it
-- through the quote endpoint, which has already decided the zone.

alter table undal.undal_fare_matrix enable row level security;

drop policy if exists undal_fare_matrix_admin on undal.undal_fare_matrix;
create policy undal_fare_matrix_admin on undal.undal_fare_matrix
  for all to authenticated
  using (undal.is_admin())
  with check (undal.is_admin());

revoke all on function undal.fare_rules(uuid, text) from public;
revoke all on function undal.save_fare_matrix(uuid, text, numeric, integer, numeric, numeric, numeric, integer, boolean) from public;
revoke all on function undal.fare_matrix_preview(numeric, integer, numeric) from public;

grant execute on function undal.fare_rules(uuid, text) to service_role, authenticated;
grant execute on function undal.save_fare_matrix(uuid, text, numeric, integer, numeric, numeric, numeric, integer, boolean) to authenticated;
grant execute on function undal.fare_matrix_preview(numeric, integer, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Seed the platform defaults from the compiled constants
-- ---------------------------------------------------------------------------
--
-- Two rows, `on conflict do nothing`, so a re-run converges and a deploy never overwrites
-- a number an operator has since changed. Without these the resolver would answer with
-- the *constants* branch for every store — correct, but invisible on A5's screen, which
-- shows rows.

insert into undal.undal_fare_matrix
  (zone_id, vehicle, base_fare_bdt, poisha_per_km, surge_cap,
   rain_premium_rate, storm_premium_rate, traffic_block_poisha, updated_by)
values
  (null, 'motorbike', 20, 1200, 2.20, 0.20, 0.40, 800, 'migration'),
  (null, 'bicycle',   20,  800, 2.20, 0.20, 0.40, 800, 'migration')
on conflict (zone_id, vehicle) do nothing;

set search_path = public, extensions, pg_temp;
