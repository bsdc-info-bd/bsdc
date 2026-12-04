-- ===========================================================================
-- 0167 — Tracking: a shift you can actually end, and a heartbeat that is real
-- ===========================================================================
--
-- Response 13 gives the rider a phone that reports where they are. Two things
-- about the *platform* side of that were missing, and both of them would have
-- surfaced as a support ticket rather than a crash.
--
-- **1. Nothing ever closed a shift.** `undal_rider_shifts` has had a `status`
-- since 0154 with four values, and no function that moves it out of `active`.
-- `tracking`'s `POST /tracking/end-shift` is the first caller, and "close the
-- shift" is three facts, not one: the shift ends, the rider goes offline, the COD
-- purse is frozen for remittance. Written as one function because a partial
-- version of that is a rider who is offline with an open shift and cash in their
-- pocket that no screen is holding.
--
-- **2. A rider could be online without a shift.** `undal_riders.status` and
-- `undal_rider_shifts.status` are independent columns, so `online` with no active
-- shift was representable from 0154 onwards. Dispatch reads the first; remittance
-- reads the second. This migration makes the pair coherent at the one place that
-- matters — the shift transition — and leaves the check out of the column,
-- because going `on_delivery` mid-shift legitimately changes one and not the other.
--
-- The D1 side needs nothing: `workers/tracking/schema.sql` has held the right
-- three tables since Response 3, and `prove-d1-tracking.mjs` asserts them against a
-- real SQLite on every push.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Where a rider's position lives
-- ---------------------------------------------------------------------------

/**
 * Mirror a coarse position into Postgres.
 *
 * D1 is not queryable from Postgres and dispatch cannot fan out to forty riders per
 * order, so `zone_dispatch_supply()` reads `undal_dispatch_events` — this is the
 * writer of that mirror. It is called by the tracking Worker at most every ten
 * minutes per rider (`shouldMirror()`), with coordinates already rounded to ~1 m,
 * so the payload is deduplicable by string comparison.
 *
 * The event carries `rider_uid` and no `order_id`: a rider standing still between
 * two deliveries is exactly the rider dispatch needs to see.
 */
create or replace function undal.mirror_rider_position(
  p_rider_uid text,
  p_lat double precision,
  p_lng double precision,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_id uuid;
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform mirrors positions' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null
     or abs(p_lat) > 90 or abs(p_lng) > 180 then
    raise exception 'that is not a coordinate' using errcode = 'P0001';
  end if;

  insert into undal.undal_dispatch_events (rider_uid, event, payload, created_at)
  values (p_rider_uid, 'rider_position',
          jsonb_build_object('lat', p_lat, 'lng', p_lng), p_now)
  returning id into v_id;

  return v_id;
end
$$;

/**
 * Drop the mirror for a rider who has gone offline.
 *
 * The D1 row is purged the moment the rider taps Offline; without this the
 * Postgres mirror would keep answering `zone_dispatch_supply()` for a rider who
 * has gone home, and dispatch would offer them an order they cannot see. Dispatch
 * skips riders whose `undal_riders.status` is offline, but the *position* would
 * still be the last known one — so a rider who comes back online an hour later
 * appears at their old corner rather than where they are.
 */
create or replace function undal.clear_rider_position(p_rider_uid text)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_removed integer := 0;
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform clears positions' using errcode = '42501';
  end if;

  delete from undal.undal_dispatch_events d
   where d.rider_uid = p_rider_uid
     and d.event = 'rider_position';
  get diagnostics v_removed = row_count;

  return v_removed;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Ending a shift
-- ---------------------------------------------------------------------------

/**
 * Close a shift and take the rider offline.
 *
 * The three refusals are the whole value:
 *
 *   * a shift that is not active cannot be ended twice (a double-tapped Offline
 *     button must not end the next rider's shift);
 *   * a rider holding an active order cannot end the shift — the bag is in their
 *     hand, and "end shift" would strand it with nobody assigned;
 *   * cash collected is *frozen*, not cleared: `cod_collected_poisha` is what the
 *     rider owes at remittance (Response 22), and zeroing it here would erase the
 *     only record of money the platform is owed.
 *
 * Returns the new state so the Worker can answer `{ ok, purged, codDue }` without
 * a second read.
 */
create or replace function undal.end_rider_shift(
  p_rider_uid text,
  p_shift_id uuid default null,
  p_now timestamptz default now()
)
returns table (
  shift_id uuid,
  closed_at timestamptz,
  cod_collected_poisha integer,
  active_orders integer
)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_shift_id uuid;
  v_started timestamptz;
  v_cod integer;
  v_active integer;
  v_role text := undal.jwt_role();
  v_caller text := undal.current_uid();
begin
  -- A rider ends their own shift; the platform can end anyone's (the admin "force
  -- offline", and the sweep that closes shifts nobody closed).
  if v_role <> 'service_role' and v_caller <> p_rider_uid then
    raise exception 'you cannot end another rider''s shift' using errcode = '42501';
  end if;

  -- `for update` because two taps in the same second are a real user action, not a
  -- hypothetical race.
  select s.id, s.started_at, s.cod_collected_poisha
    into v_shift_id, v_started, v_cod
    from undal.undal_rider_shifts s
   where s.rider_uid = p_rider_uid
     and s.status = 'active'
     and (p_shift_id is null or s.id = p_shift_id)
   order by s.started_at desc
   limit 1
     for update;

  if v_shift_id is null then
    raise exception 'there is no active shift to end' using errcode = '22023';
  end if;

  select count(*)::integer
    into v_active
    from undal.undal_orders o
   where o.rider_id = p_rider_uid
     and o.status in ('rider_assigned', 'picked_up', 'on_the_way');

  if v_active > 0 then
    -- 409 territory, but it is a business rule about a bag, not a state-machine
    -- conflict — the Worker surfaces `active_orders` so the app can say
    -- "finish the delivery first" instead of "try again".
    raise exception 'you are still holding an order' using errcode = 'P0001';
  end if;

  update undal.undal_rider_shifts s
     set status = case
           when s.cod_collected_poisha > 0 then 'locked_pending_remittance'::undal.undal_shift_status
           else 'ended'::undal.undal_shift_status
         end,
         ended_at = p_now,
         updated_at = p_now
   where s.id = v_shift_id;

  -- The rider goes offline in the same transaction. A shift that ended while the
  -- rider stayed `online` is a rider dispatch will keep offering work they cannot
  -- accept — and the D1 purge that follows would not stop it, because dispatch
  -- reads this column, not D1.
  update undal.undal_riders r
     set status = 'offline'::undal.undal_rider_status,
         updated_at = p_now
   where r.uid = p_rider_uid;

  -- And their presence, so the tick does not keep sweeping a rider who has already
  -- said goodbye. Only the state changes: `last_heartbeat_at` is evidence of a
  -- heartbeat, and moving it here would be the platform writing a claim the rider
  -- never made. (`undal_presence` has no `updated_at` — a plpgsql body does not
  -- validate column names until it runs, so getting that wrong compiles cleanly
  -- and fails on the first real Offline tap. `prove-tracking.sql` now executes
  -- this path.)
  update undal.undal_presence p
     set state = 'offline'::undal.undal_presence_state
   where p.uid = p_rider_uid;

  shift_id := v_shift_id;
  closed_at := p_now;
  cod_collected_poisha := v_cod;
  active_orders := 0;
  return next;
end
$$;

/**
 * Start a shift, if there is not one already.
 *
 * The mirror image of the above, and it exists for the same reason: `online` and
 * an active shift must appear together. Idempotent — the rider app calls it on
 * every launch and the second call returns the shift that already exists rather
 * than opening a second one.
 */
create or replace function undal.start_rider_shift(
  p_rider_uid text,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_shift_id uuid;
  v_role text := undal.jwt_role();
  v_caller text := undal.current_uid();
begin
  if v_role <> 'service_role' and v_caller <> p_rider_uid then
    raise exception 'you cannot start another rider''s shift' using errcode = '42501';
  end if;

  select s.id into v_shift_id
    from undal.undal_rider_shifts s
   where s.rider_uid = p_rider_uid
     and s.status = 'active'
   order by s.started_at desc
   limit 1;

  if v_shift_id is not null then
    return v_shift_id;
  end if;

  insert into undal.undal_rider_shifts (rider_uid, started_at, status)
  values (p_rider_uid, p_now, 'active')
  returning id into v_shift_id;

  update undal.undal_riders r
     set status = 'online'::undal.undal_rider_status,
         updated_at = p_now
   where r.uid = p_rider_uid;

  return v_shift_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.mirror_rider_position(text, double precision, double precision, timestamptz) from public;
revoke all on function undal.clear_rider_position(text) from public;
revoke all on function undal.end_rider_shift(text, uuid, timestamptz) from public;
revoke all on function undal.start_rider_shift(text, timestamptz) from public;

grant execute on function undal.mirror_rider_position(text, double precision, double precision, timestamptz) to service_role;
grant execute on function undal.clear_rider_position(text) to service_role;
grant execute on function undal.end_rider_shift(text, uuid, timestamptz) to authenticated, service_role;
grant execute on function undal.start_rider_shift(text, timestamptz) to authenticated, service_role;

commit;

set search_path = public, extensions, pg_temp;
