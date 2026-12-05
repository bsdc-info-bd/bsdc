-- ---------------------------------------------------------------------------
-- Undal zone pricing matrix proof (Response 36) — 0180, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-fare-matrix.sql
--
-- The claim under test: a fare cell resolves in one read and always to exactly
-- one row; a zone cell overrides the default and a *paused* cell does not; the
-- default is unique per vehicle even though its `zone_id` is null; a zone cannot
-- be priced below the platform default; and every write leaves an audit row with
-- both sides of the change.
--
-- These are the failures that reach a customer's receipt: two rows for one cell
-- (the engine reads an arbitrary one), a paused rule that still applies (a fare
-- change nobody asked for), and a typo that prices a local trip below cost.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal fare matrix proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_expected text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expected = '*' or sqlstate = p_expected);
  end;
  if not v_ok then
    raise exception 'undal fare matrix proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures. One zone with a polygon the geofence functions accept, and the two
-- default rows the migration seeds — asserted, not assumed.
-- ---------------------------------------------------------------------------

insert into undal.undal_geofence_zones (id, name, polygon, active)
values (
  '00000000-0000-4000-8000-0000000000a1',
  'Zindabazar Bridge',
  '[{"lat":24.88,"lng":91.86},{"lat":24.92,"lng":91.86},
    {"lat":24.92,"lng":91.90},{"lat":24.88,"lng":91.90}]'::jsonb,
  true
)
on conflict (id) do nothing;

select pg_temp.expect(
  (select count(*) from undal.undal_fare_matrix where zone_id is null) = 2,
  '0180 must seed exactly two default rows: one motorbike, one bicycle');

-- ---------------------------------------------------------------------------
-- 1. The resolver always answers exactly one row.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select count(*) from undal.fare_rules(null, 'motorbike')) = 1,
  'a null zone must resolve to one default row, never two');

select pg_temp.expect(
  (select count(*) from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 1,
  'a zone with no cell must fall back to exactly one default row');

select pg_temp.expect(
  (select source from undal.fare_rules(null, 'motorbike')) = 'default',
  'the null-zone answer must say it came from the default');

select pg_temp.expect(
  (select count(*) from undal.fare_rules(
     '00000000-0000-4000-8000-0000000000ff', 'motorbike')) = 1,
  'an unknown zone id must still resolve to one row, not zero');

-- The per-km rate differs by vehicle, which is why the default is per vehicle at all.
select pg_temp.expect(
  (select poisha_per_km from undal.fare_rules(null, 'bicycle'))
    < (select poisha_per_km from undal.fare_rules(null, 'motorbike')),
  'a bicycle must be cheaper per kilometre than a motorbike');

-- ---------------------------------------------------------------------------
-- 2. A zone cell overrides the default, in one read.
-- ---------------------------------------------------------------------------

update undal.undal_fare_matrix
   set poisha_per_km = 1400, base_fare_bdt = 25
 where zone_id is null and vehicle = 'motorbike';

insert into undal.undal_fare_matrix
  (zone_id, vehicle, base_fare_bdt, poisha_per_km, surge_cap,
   rain_premium_rate, storm_premium_rate, traffic_block_poisha, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'motorbike', 30, 1500, 2.60, 0.20, 0.40, 800, true);

select pg_temp.expect(
  (select poisha_per_km from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 1500,
  'a zone cell must win over the default');

select pg_temp.expect(
  (select source from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 'zone',
  'the zone answer must say it came from the zone, so A5 can show "overridden"');

select pg_temp.expect(
  (select surge_cap from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 2.60,
  'a zone may raise its own surge ceiling');

-- ---------------------------------------------------------------------------
-- 3. A paused cell does not apply, and the default comes back.
-- ---------------------------------------------------------------------------

update undal.undal_fare_matrix set active = false
 where zone_id = '00000000-0000-4000-8000-0000000000a1' and vehicle = 'motorbike';

select pg_temp.expect(
  (select poisha_per_km from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 1400,
  'a paused zone cell must not apply; the default must come back');

select pg_temp.expect(
  (select source from undal.fare_rules('00000000-0000-4000-8000-0000000000a1', 'motorbike')) = 'default',
  'the answer after pausing must say default, not zone');

update undal.undal_fare_matrix set active = true
 where zone_id = '00000000-0000-4000-8000-0000000000a1' and vehicle = 'motorbike';

-- ---------------------------------------------------------------------------
-- 4. One cell per (zone, vehicle), including the null zone.
-- ---------------------------------------------------------------------------
--
-- `nulls not distinct` is the whole reason this works: a plain unique index treats
-- every (null, 'motorbike') as distinct, so a second save leaves two default rows
-- and the engine reads whichever Postgres returns first.

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km)
    values (null, 'motorbike', 22, 1300)
  $sql$,
  '23505',
  'a second default row for one vehicle must be refused');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km)
    values ('00000000-0000-4000-8000-0000000000a1', 'motorbike', 31, 1600)
  $sql$,
  '23505',
  'a second cell for one zone and vehicle must be refused');

-- ---------------------------------------------------------------------------
-- 5. The numbers a cell may not carry.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km, surge_cap)
    values (null, 'bicycle', 20, 800, 3.5)
  $sql$,
  '23514',
  'a surge ceiling above 3.0x must be refused by the column');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km, surge_cap)
    values (null, 'bicycle', 20, 800, 0.5)
  $sql$,
  '23514',
  'a surge ceiling below 1.0x must be refused: that is a discount, not a cap');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km)
    values (null, 'rocket', 20, 800)
  $sql$,
  '23514',
  'an unknown vehicle must be refused');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_fare_matrix (zone_id, vehicle, base_fare_bdt, poisha_per_km)
    values (null, 'bicycle', 20, 0)
  $sql$,
  '23514',
  'a zero per-km rate must be refused: distance would be free');

-- ---------------------------------------------------------------------------
-- 6. The preview prices the trips an operator asks about.
-- ---------------------------------------------------------------------------
--
-- 1 km: 2000 + 1200 = 3200, doubled at a 2.0x ceiling = 6400.
-- 5 km: 2000 + 6000 = 8000, at ceiling 16000.
-- 12 km: 2000 + 14400 = 16400, at ceiling 32800.

select pg_temp.expect(
  (undal.fare_matrix_preview(20, 1200, 2.0) #>> '{trips,0,basePoisha}')::integer = 2000,
  'the 1 km preview must show the 20 BDT base in poisha');

select pg_temp.expect(
  (undal.fare_matrix_preview(20, 1200, 2.0) #>> '{trips,1,distancePoisha}')::integer = 6000,
  'the 5 km preview must show 5 x 1200 poisha');

select pg_temp.expect(
  (undal.fare_matrix_preview(20, 1200, 2.0) #>> '{trips,2,atCeilingPoisha}')::integer = 32800,
  'the 12 km preview at the ceiling must be (2000 + 14400) x 2');

-- ---------------------------------------------------------------------------
-- 7. Saving is audited, and refuses a zone priced below the default.
-- ---------------------------------------------------------------------------
--
-- The admin path needs a JWT with the admin claim; the proof switches the session's
-- request.jwt.claims for the duration, which is exactly what PostgREST sets.

-- `undal.is_admin()` reads `undal_profiles.role`, so the proof needs the profile row the
-- claim points at. A claim alone would be a proof that the *claim* is trusted, which is not
-- what the code does.
insert into undal.undal_profiles (uid, role, display_name)
values ('admin-1', 'admin', 'Proof Admin'), ('rider-1', 'rider', 'Proof Rider')
on conflict (uid) do update set role = excluded.role;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'admin-1', 'role', 'authenticated')::text,
  true
);

select pg_temp.expect(
  (undal.save_fare_matrix(
     '00000000-0000-4000-8000-0000000000a1', 'motorbike', 32, 1600, 2.60
   ) #>> '{after,base_fare_bdt}')::numeric = 32,
  'saving a zone cell must return the value it wrote');

select pg_temp.expect(
  (select count(*) from undal.undal_audit_log
    where action = 'fare_matrix.updated'
      and entity = 'undal_fare_matrix') >= 1,
  'saving a fare cell must leave an audit row');

select pg_temp.expect(
  exists (
    select 1 from undal.undal_audit_log
    where action = 'fare_matrix.updated'
      and (before ->> 'base_fare_bdt') is not null
  ),
  'the audit row must carry the value it replaced, not only the new one');

-- The default is 25 BDT after §2; 20 is below it.
select pg_temp.expect_denied(
  $sql$ select undal.save_fare_matrix(
    '00000000-0000-4000-8000-0000000000a1', 'motorbike', 20, 1600, 2.60) $sql$,
  '22023',
  'a zone priced below the platform default must be refused');

-- A rider, not an admin, cannot write at all.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'rider-1', 'role', 'authenticated')::text,
  true
);

select pg_temp.expect_denied(
  $sql$ select undal.save_fare_matrix(null, 'bicycle', 25, 900, 2.20) $sql$,
  '42501',
  'a non-admin must not be able to write the fare matrix');

select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal fare matrix proof: ok (0180 — the matrix resolves, refuses and audits)'
