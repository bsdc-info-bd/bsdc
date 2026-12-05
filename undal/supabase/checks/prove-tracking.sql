-- ---------------------------------------------------------------------------
-- Undal tracking proof (Response 13) — 0167, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-tracking.sql
--
-- A plpgsql body is not validated against the schema when it is created: a
-- column that does not exist compiles cleanly and fails on the first real call.
-- This migration was written with exactly that bug (`undal_presence.updated_at`,
-- which is not a column) and it applied green. So every function here is
-- **executed**, not just defined, and the first group exists because of it.
--
--   1. `end_rider_shift` runs end to end and moves all three rows together.
--   2. Ending a shift twice is refused — a double-tapped button must not close
--      the next rider's shift.
--   3. A rider holding a bag cannot end their shift, and the error says so.
--   4. Cash already collected freezes the shift for remittance rather than
--      clearing it, because zeroing it erases money the platform is owed.
--   5. `start_rider_shift` is idempotent, so a relaunch does not open a second
--      shift.
--   6. The position mirror accepts a plausible fix, refuses a non-coordinate, and
--      clears on offline — otherwise dispatch offers a rider who went home.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal tracking proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_error(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_state = '*' or sqlstate = p_state);
  end;
  if not v_ok then
    raise exception 'undal tracking proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;
set request.jwt.claims = '{"role":"service_role"}';

-- ---------------------------------------------------------------------------
-- Fixtures: two riders, no shifts, no orders
-- ---------------------------------------------------------------------------
delete from undal.undal_dispatch_events where rider_uid like 'tr-%';
delete from undal.undal_rider_shifts where rider_uid like 'tr-%';
delete from undal.undal_presence where uid like 'tr-%';
delete from undal.undal_riders where uid like 'tr-%';

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status) values
  ('tr-rider', 'motorbike', 9, 'offline'),
  ('tr-rider-2', 'bicycle', 4, 'offline');

-- A store and an order, so the "still holding a bag" refusal has something real to
-- hold. There is no separate vendor table: a store's owner is the vendor uid, and
-- the store carries its own type and status.
insert into undal.undal_stores (owner_uid, name, type, status, lat, lng) values
  ('tr-vendor', 'Tracking Proof Store', 'restaurant', 'approved', 23.8103, 90.4125)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 1. start_rider_shift: online and on-shift appear together
-- ---------------------------------------------------------------------------
do $$
declare
  v_first uuid;
  v_second uuid;
  v_status undal.undal_rider_status;
  v_shifts integer;
begin
  v_first := undal.start_rider_shift('tr-rider');
  perform pg_temp.expect(v_first is not null, 'starting a shift returned no id');

  select status into v_status from undal.undal_riders where uid = 'tr-rider';
  perform pg_temp.expect(v_status = 'online',
    format('the rider is %s after starting a shift, wanted online', v_status));

  -- A relaunch calls this again. It must not open a second shift.
  v_second := undal.start_rider_shift('tr-rider');
  perform pg_temp.expect(v_second = v_first, 'a relaunch opened a second shift');

  select count(*)::integer into v_shifts
    from undal.undal_rider_shifts where rider_uid = 'tr-rider' and status = 'active';
  perform pg_temp.expect(v_shifts = 1, format('%s active shifts exist, wanted 1', v_shifts));
end
$$;

-- A rider cannot start somebody else's shift.
do $$
begin
  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"tr-rider-2"}', true);
  perform pg_temp.expect_error(
    $f$select undal.start_rider_shift('tr-rider')$f$,
    '42501', 'a rider started another rider''s shift');

  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- 2. end_rider_shift: three rows move together
-- ---------------------------------------------------------------------------
do $$
declare
  v_row record;
  v_status undal.undal_rider_status;
  v_presence undal.undal_presence_state;
  v_shift_status undal.undal_shift_status;
  v_ended timestamptz;
begin
  select * into v_row from undal.end_rider_shift('tr-rider');
  perform pg_temp.expect(v_row.shift_id is not null, 'ending a shift returned no shift id');
  perform pg_temp.expect(v_row.cod_collected_poisha = 0, 'a new shift reports COD it never collected');

  select status, ended_at into v_shift_status, v_ended
    from undal.undal_rider_shifts where id = v_row.shift_id;
  perform pg_temp.expect(v_shift_status = 'ended',
    format('the shift is %s after ending, wanted ended', v_shift_status));
  perform pg_temp.expect(v_ended is not null, 'the shift has no ended_at');

  select status into v_status from undal.undal_riders where uid = 'tr-rider';
  perform pg_temp.expect(v_status = 'offline',
    format('the rider is %s after ending their shift, wanted offline', v_status));

  -- This is the assertion that found the `undal_presence.updated_at` bug: the
  -- statement above only ran because this function was executed.
  select state into v_presence from undal.undal_presence where uid = 'tr-rider';
  perform pg_temp.expect(v_presence is null or v_presence = 'offline',
    format('presence is %s after ending a shift', coalesce(v_presence::text, 'absent')));
end
$$;

-- Ending it again is refused: a double-tap must not close the next rider's shift.
do $$
begin
  perform pg_temp.expect_error(
    $f$select undal.end_rider_shift('tr-rider')$f$,
    '22023', 'ending an already-ended shift succeeded');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A rider holding a bag cannot walk away from it
-- ---------------------------------------------------------------------------
do $$
declare
  v_store uuid;
  v_order uuid;
  v_shift uuid;
begin
  select id into v_store from undal.undal_stores where owner_uid = 'tr-vendor' limit 1;
  v_shift := undal.start_rider_shift('tr-rider');

  insert into undal.undal_orders
    (customer_uid, store_id, rider_id, status, subtotal_poisha, total_poisha)
  values
    ('tr-customer', v_store, 'tr-rider', 'rider_assigned', 20000, 24000)
  returning id into v_order;

  perform pg_temp.expect_error(
    format($f$select undal.end_rider_shift(%L)$f$, 'tr-rider'),
    'P0001', 'a rider ended a shift while holding an order');

  -- The refusal must not have closed the shift as a side effect.
  perform pg_temp.expect(
    (select status from undal.undal_rider_shifts where id = v_shift) = 'active',
    'the refused end-of-shift closed the shift anyway');

  delete from undal.undal_orders where id = v_order;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Cash collected freezes the shift, it does not vanish
-- ---------------------------------------------------------------------------
do $$
declare
  v_row record;
  v_status undal.undal_shift_status;
begin
  update undal.undal_rider_shifts
     set cod_collected_poisha = 185000
   where rider_uid = 'tr-rider' and status = 'active';

  select * into v_row from undal.end_rider_shift('tr-rider');
  perform pg_temp.expect(v_row.cod_collected_poisha = 185000,
    format('the closed shift reports %s BDT collected, wanted 185000 poisha in hand',
      v_row.cod_collected_poisha));

  select status into v_status from undal.undal_rider_shifts where id = v_row.shift_id;
  perform pg_temp.expect(v_status = 'locked_pending_remittance',
    format('a shift holding cash closed as %s, wanted locked_pending_remittance', v_status));

  -- And the money is still on the row, because Response 22 collects it.
  perform pg_temp.expect(
    (select cod_collected_poisha from undal.undal_rider_shifts where id = v_row.shift_id) = 185000,
    'ending the shift erased the cash the rider owes');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The position mirror
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_lat double precision;
begin
  -- A plausible fix at Dhaka.
  v_id := undal.mirror_rider_position('tr-rider', 23.8103, 90.4125);
  perform pg_temp.expect(v_id is not null, 'the mirror returned no event id');

  select (payload ->> 'lat')::double precision into v_lat
    from undal.undal_dispatch_events where id = v_id;
  perform pg_temp.expect(v_lat = 23.8103, format('the mirror stored lat %s', v_lat));

  -- Zero longitude is a real place; zero *latitude* is the Gulf of Guinea, and a
  -- zeroed fix is the classic symptom of an unset double. The bound is inclusive
  -- because a coordinate of exactly 0 is legal — the guard is (0,0) arriving as a
  -- pair, which the Worker rejects by plausibility, not here.
  perform pg_temp.expect_error(
    $f$select undal.mirror_rider_position('tr-rider', 91.0, 90.4)$f$,
    'P0001', 'a latitude off the planet was mirrored');
  perform pg_temp.expect_error(
    $f$select undal.mirror_rider_position('tr-rider', null, 90.4)$f$,
    'P0001', 'a null coordinate was mirrored');
end
$$;

-- **A position is not availability.** Section 4 ended this rider's shift, so they
-- are `offline` — and the mirror above still holds a perfectly good fix. Dispatch
-- must not see them: offering work to a rider who has gone home is the failure the
-- whole shift concept exists to prevent. The mirror answers *where*, `undal_riders`
-- answers *whether*, and `zone_dispatch_supply()` joins on the second.
do $$
declare
  v_rows integer;
begin
  select count(*)::integer into v_rows
    from undal.zone_dispatch_supply() s
   where s.rider_uid = 'tr-rider';
  perform pg_temp.expect(v_rows = 0,
    'dispatch offers work to an offline rider because the mirror still has their last fix');
end
$$;

-- Back on shift, the same mirror is visible — this is the whole reason it exists.
--
-- Response 20 made the cash lock above *real*: `start_rider_shift` now refuses a
-- rider holding an unremitted shift (42501), which is the whole point of the COD
-- screen. This block is about the position mirror, not the cash rule, so it settles
-- the frozen shift the way the remittance decision would and starts clean.
do $$
declare
  v_lat double precision;
begin
  update undal.undal_rider_shifts
     set status = 'approved'
   where rider_uid = 'tr-rider' and status = 'locked_pending_remittance';

  perform undal.start_rider_shift('tr-rider');

  select s.lat into v_lat
    from undal.zone_dispatch_supply() s
   where s.rider_uid = 'tr-rider';
  perform pg_temp.expect(v_lat = 23.8103,
    format('dispatch sees the rider at %s, wanted the mirrored 23.8103', coalesce(v_lat::text, 'nowhere')));
end
$$;

-- Offline clears it, so a rider who comes back an hour later does not appear at
-- the corner they left.
do $$
declare
  v_removed integer;
  v_lat double precision;
begin
  v_removed := undal.clear_rider_position('tr-rider');
  perform pg_temp.expect(v_removed = 1, format('clearing the mirror removed %s events, wanted 1', v_removed));

  select s.lat into v_lat
    from undal.zone_dispatch_supply() s
   where s.rider_uid = 'tr-rider';
  perform pg_temp.expect(v_lat is null,
    format('dispatch still sees a cleared rider at %s', coalesce(v_lat::text, 'null')));
end
$$;

-- The platform only. A rider cannot move another rider's dot.
do $$
begin
  perform pg_temp.expect(
    not has_function_privilege('authenticated',
      'undal.mirror_rider_position(text, double precision, double precision, timestamptz)', 'EXECUTE'),
    'a signed-in session can write a rider position into Postgres');
  perform pg_temp.expect(
    not has_function_privilege('authenticated',
      'undal.clear_rider_position(text)', 'EXECUTE'),
    'a signed-in session can clear a rider position');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Leave no fixtures behind
-- ---------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
delete from undal.undal_dispatch_events where rider_uid like 'tr-%';
delete from undal.undal_rider_shifts where rider_uid like 'tr-%';
delete from undal.undal_presence where uid like 'tr-%';
delete from undal.undal_riders where uid like 'tr-%';
delete from undal.undal_stores where owner_uid = 'tr-vendor';

\o
select 'tracking proof: all assertions passed' as result;
