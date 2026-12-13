-- Undal batch run sheet (Response 47) — a batch is driven one stop at a time, and the
-- platform can say which one the rider is at.
--
-- `0181` made a batch real: `planBatches()` in `shared-math` decided which orders may travel
-- together, `offer_batch` handed the plan to one rider, and `accept_batch` returned the orders.
-- And then nothing. No row recorded which stop the rider had reached. A rider carrying three
-- bags had a `position` per order and no sequence, no per-leg time, and no answer to "where is
-- the second leg?" — a question the customer's tracking screen, the operator's tower and the
-- rider's own earnings all eventually ask.
--
-- This migration is the sheet as rows. `shared-math/src/run-sheet.ts` is the same sheet as a
-- pure function, and the two are pinned together by `run-sheet-parity.test.ts`, because a rule
-- written twice is a rule that drifts and `14-handover.md` §4 says so.
--
--   1. `undal.undal_batch_legs` — one row per stop: the kitchen once, then each door.
--   2. `undal.open_run_sheet` — the only writer that creates legs, and it is idempotent.
--   3. `undal.advance_leg` — the only writer that completes one, and it refuses out of order.
--   4. `undal.skip_cancelled_legs` — a cancelled order leaves the sheet, not the batch.
--   5. `undal.run_sheet_of` / `undal.batch_progress` — the reads.
--   6. `undal.reconcile_batch_ledger` — what the batch pays, per order, against the number the
--      rider accepted.
--
-- ### The three decisions worth stating
--
--   * **A door is not completed until the order is delivered.** `advance_leg` refuses a drop-off
--     whose order is not `delivered`. The sheet is a record of what happened, not an intention,
--     and a rider who could mark a door done without delivering would be able to move a payout
--     and a customer's tracking screen by tapping a button.
--   * **Progress is stored as completed legs and nothing else.** There is no `current_stop`
--     column. Which stop is next is derived from which are done, because a stored "current" is a
--     second copy of a fact and the disagreement is only ever noticed by a rider at the wrong
--     door.
--   * **A cancellation takes a door out of the sheet, not the batch apart.** The leg is marked
--     `skipped` and kept, and the sequence closes up around it. Deleting it would lose the fact
--     that the rider was asked to carry that bag, which is what a later dispute about that
--     rider's earnings is about.

-- ---------------------------------------------------------------------------
-- 1. The legs
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_batch_legs (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references undal.undal_batch_offers (id) on delete cascade,
  order_id      uuid not null references undal.undal_orders (id) on delete cascade,
  /**
   * Duplicated from `undal_batch_offers.rider_uid`, deliberately.
   *
   * The row-level policy below has to decide who may read a leg, and a policy that reaches into
   * another table needs SELECT on it — which `authenticated` does not have on the offers table,
   * because an offer carries a payout. So the policy would fail with a permission error for the
   * one rider it was written to let through.
   *
   * Duplicating a column is only safe while it cannot drift, and this one cannot: no statement
   * in `0181` or `0194` ever puts `rider_uid` in a SET clause. A batch is offered to one rider,
   * and a redispatch makes a *new* offer row rather than moving this one.
   */
  rider_uid     text not null,
  /** `undal_batch_offer_items.position`: 1..3, the plan's order, not the driving order. */
  position      integer not null check (position between 1 and 3),
  /**
   * The kitchen is one stop for the whole batch, because every order in a batch came from the
   * same store — `planBatches` rejects a different kitchen with `different_store`. A pickup row
   * per order would tell a rider to queue twice at one window.
   */
  kind          text not null check (kind in ('pickup', 'dropoff')),
  /**
   * The driving order, dense from 1 over the stops that are still stops. At most four: one
   * kitchen plus a motorbike's three bags (`VEHICLE_BATCH_CAPACITY`). Not the same as
   * `position` — the farthest order can be position 1 and dropped last.
   *
   * Null once a door is cancelled. A cancelled order is not a stop, so it gets no stop number,
   * and the live stops close up to 1..n — exactly the sheet `sheetWithoutOrder` returns in
   * `shared-math`, which is why the two can be compared row for row. Leaving the row at a number
   * outside the live range was the other option, and it loses: every screen reading the sheet
   * would have to know which numbers to skip.
   */
  seq           integer check (seq between 1 and 4),
  /**
   * Where this stop sat on the sheet as it was opened. Never updated, so a cancelled door keeps
   * the fact that the rider was asked to carry it — which is what a later dispute about that
   * rider's earnings is a question about.
   */
  planned_seq   integer not null check (planned_seq between 1 and 4),
  state         text not null default 'pending' check (state in ('pending', 'done', 'skipped')),
  /**
   * Where this stop is: the kitchen's coordinates for the pickup, the door's for a drop-off.
   * Stored rather than re-joined so the sheet is one self-contained read for a phone, and so a
   * leg can be re-measured when the stop before it leaves — a distance between two places the
   * row does not name cannot be recomputed after the route changes.
   */
  stop_lat      double precision not null check (stop_lat between -90 and 90),
  stop_lng      double precision not null check (stop_lng between -180 and 180),
  leg_km        numeric(7, 3) not null default 0 check (leg_km >= 0),
  /** `leg_km * 3 + 3`, to one decimal: town speed plus the stop's own overhead. */
  leg_minutes   numeric(6, 1) not null default 0 check (leg_minutes >= 0),
  /** Minutes from the start of the sheet until this stop is reached. */
  arrive_by_minutes numeric(6, 1) not null default 0 check (arrive_by_minutes >= 0),
  completed_at  timestamptz,
  skipped_at    timestamptz,
  /**
   * One stop per number in the drive, and one row per order per kind. NULLS DISTINCT is the
   * default, so any number of cancelled doors can sit outside the sequence without colliding.
   */
  constraint undal_batch_legs_seq_uniq unique (batch_id, seq),
  constraint undal_batch_legs_order_kind_uniq unique (batch_id, order_id, kind),
  /** A completed leg has the instant it was completed, and only then. */
  constraint undal_batch_legs_done_needs_at check ((state = 'done') = (completed_at is not null)),
  constraint undal_batch_legs_skipped_needs_at check ((state = 'skipped') = (skipped_at is not null)),
  constraint undal_batch_legs_not_both check (completed_at is null or skipped_at is null),
  /** The kitchen is always the first stop planned, and is never a cancelled door. */
  constraint undal_batch_legs_pickup_first check (kind <> 'pickup' or planned_seq = 1),
  constraint undal_batch_legs_pickup_never_skipped check (kind <> 'pickup' or state <> 'skipped')
);

create index if not exists undal_batch_legs_batch_idx
  on undal.undal_batch_legs (batch_id, seq);

create index if not exists undal_batch_legs_order_idx
  on undal.undal_batch_legs (order_id);

-- The column the row-level policy filters on, so a rider's read is an index scan rather than a
-- filter over every leg in the system.
create index if not exists undal_batch_legs_rider_idx
  on undal.undal_batch_legs (rider_uid, batch_id);

-- The live sheet for one rider, which is the read the phone makes on every focus.
create index if not exists undal_batch_legs_live_idx
  on undal.undal_batch_legs (batch_id)
  where state = 'pending';

-- ---------------------------------------------------------------------------
-- 2. Opening the sheet
-- ---------------------------------------------------------------------------

/**
 * Build the legs for an accepted batch, once.
 *
 * Idempotent: a second call returns the sheet that is already there rather than rebuilding it.
 * A rider's phone retries, and a retry that renumbered the legs under a completed one would
 * erase progress.
 *
 * The sequence is one pickup at the kitchen, then the doors nearest-first *from the kitchen* —
 * the same rule `dropoffSequence` in `shared-math/src/run-sheet.ts` implements, and the tie
 * breaks are the same (position, then order id) so two identical distances still have one
 * answer. Ties are broken because an `order by` without a total order returns rows in whatever
 * order the plan felt like, and a sheet that differs between two calls is a rider sent to the
 * wrong door.
 */
create or replace function undal.open_run_sheet(
  p_batch_id uuid,
  p_rider_uid text
)
returns table (
  seq integer,
  order_id uuid,
  kind text,
  stop_position integer,
  leg_km numeric,
  leg_minutes numeric,
  arrive_by_minutes numeric,
  state text
)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_batch     undal.undal_batch_offers;
  v_store     record;
  v_existing  integer;
  v_seq       integer := 0;
  v_leg_km    numeric;
  v_minutes   numeric;
  v_arrive    numeric := 0;
  v_prev_lat  double precision;
  v_prev_lng  double precision;
  v_row       record;
begin
  -- The grant above is half of this: a superuser and the migration owner both bypass
  -- EXECUTE privileges, so the function says it again. Every other undal writer does.
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform writes a run sheet' using errcode = '42501';
  end if;
  select * into v_batch from undal.undal_batch_offers where id = p_batch_id for update;
  if not found then
    raise exception 'RUN_SHEET_NO_BATCH' using
      hint = 'No batch with that id, so there is no sheet to open.';
  end if;

  -- Only the rider who was offered it opens it. Not a role check: the batch already names one
  -- rider, and a second rider opening the same sheet would be two people carrying one bag.
  if v_batch.rider_uid <> p_rider_uid then
    raise exception 'RUN_SHEET_NOT_YOURS' using
      hint = 'That batch belongs to another rider.';
  end if;

  -- Only an accepted batch is driven. An offer that is still open, refused or expired has no
  -- rider standing at a counter, so a sheet for it would be a promise to nobody.
  if v_batch.status <> 'accepted' then
    raise exception 'RUN_SHEET_NOT_ACCEPTED' using
      hint = format('The batch is %s, not accepted.', v_batch.status);
  end if;

  select count(*) into v_existing from undal.undal_batch_legs l where l.batch_id = p_batch_id;
  if v_existing > 0 then
    return query
      select l.seq, l.order_id, l.kind, l.position as stop_position, l.leg_km, l.leg_minutes,
             l.arrive_by_minutes, l.state
        from undal.undal_batch_legs l
       where l.batch_id = p_batch_id
       order by l.seq;
    return;
  end if;

  -- The kitchen, once. Every order in the batch is from here or `offer_batch` refused it.
  select s.lat, s.lng into v_store
    from undal.undal_batch_offer_items i
    join undal.undal_orders o on o.id = i.order_id
    join undal.undal_stores s on s.id = o.store_id
   where i.batch_id = p_batch_id
   order by i.position
   limit 1;
  if not found then
    raise exception 'RUN_SHEET_NO_STORE' using
      hint = 'The batch has no orders, so there is no kitchen to collect from.';
  end if;

  -- A door with no coordinates cannot be sequenced: "nearest first" is not a question that can
  -- be asked about a null. Refusing here is the difference between a sheet a rider can drive
  -- and one whose second stop is somewhere in the Gulf of Bengal.
  if exists (
    select 1
      from undal.undal_batch_offer_items i
      join undal.undal_orders o on o.id = i.order_id
     where i.batch_id = p_batch_id
       and (o.delivery_lat is null or o.delivery_lng is null)
  ) then
    raise exception 'RUN_SHEET_NO_COORDINATES' using
      hint = 'An order on this batch has no delivery coordinates.';
  end if;

  -- Stop 1: the kitchen. Its leg is zero because the ride *to* the kitchen is the rider's and
  -- was already priced by `pickupEtaMinutes` when the offer was made; charging it again here
  -- would bill the batch for a trip the offer accounted for.
  v_seq := 1;
  v_leg_km := 0;
  v_minutes := round((0::numeric * 3) + 3, 1);
  v_arrive := v_minutes;

  insert into undal.undal_batch_legs
    (batch_id, order_id, rider_uid, position, kind, seq, planned_seq, stop_lat, stop_lng,
     leg_km, leg_minutes, arrive_by_minutes)
  select p_batch_id, i.order_id, v_batch.rider_uid, i.position, 'pickup', v_seq, v_seq,
         v_store.lat, v_store.lng, v_leg_km, v_minutes, v_arrive
    from undal.undal_batch_offer_items i
    join undal.undal_orders o on o.id = i.order_id
    join undal.undal_stores s on s.id = o.store_id
   where i.batch_id = p_batch_id
   order by undal.km_between(s.lat, s.lng, o.delivery_lat, o.delivery_lng), i.position, i.order_id
   limit 1;

  v_prev_lat := v_store.lat;
  v_prev_lng := v_store.lng;

  -- Then the doors, nearest first from the kitchen, each leg measured from the stop before it.
  for v_row in
    select i.order_id, i.position, o.delivery_lat, o.delivery_lng
      from undal.undal_batch_offer_items i
      join undal.undal_orders o on o.id = i.order_id
     where i.batch_id = p_batch_id
     order by undal.km_between(v_store.lat, v_store.lng, o.delivery_lat, o.delivery_lng),
              i.position, o.id
  loop
    v_seq := v_seq + 1;
    v_leg_km := round(
      undal.km_between(v_prev_lat, v_prev_lng, v_row.delivery_lat, v_row.delivery_lng)::numeric, 3);
    v_minutes := round((v_leg_km * 3) + 3, 1);
    v_arrive := round(v_arrive + v_minutes, 1);

    insert into undal.undal_batch_legs
      (batch_id, order_id, rider_uid, position, kind, seq, planned_seq, stop_lat, stop_lng,
       leg_km, leg_minutes, arrive_by_minutes)
    values
      (p_batch_id, v_row.order_id, v_batch.rider_uid, v_row.position, 'dropoff', v_seq, v_seq,
       v_row.delivery_lat, v_row.delivery_lng, v_leg_km, v_minutes, v_arrive);

    v_prev_lat := v_row.delivery_lat;
    v_prev_lng := v_row.delivery_lng;
  end loop;

  return query
    select l.seq, l.order_id, l.kind, l.position as stop_position, l.leg_km, l.leg_minutes,
           l.arrive_by_minutes, l.state
      from undal.undal_batch_legs l
     where l.batch_id = p_batch_id
     order by l.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Completing a leg
-- ---------------------------------------------------------------------------

/**
 * Mark one stop done, in order.
 *
 * Four refusals, each of which a rider will meet:
 *
 *   * `RUN_SHEET_NO_LEG` — that sequence is not on this sheet.
 *   * `RUN_SHEET_ALREADY_DONE` — a double tap, or a retry after a timeout. Completing a leg
 *     twice would move an arrival time and a payout basis twice.
 *   * `RUN_SHEET_OUT_OF_SEQUENCE` — the sheet is an order, not a set. A completed leg is what
 *     an ETA, a tracking screen and a payout are read from, so one that has not happened must
 *     not be recorded.
 *   * `RUN_SHEET_ORDER_NOT_DELIVERED` — a door whose order is not `delivered`. The sheet
 *     records what happened; the delivery proof and the PIN remain the authority on whether it
 *     happened, and this is where the two are tied together.
 *
 * A skipped leg is not an error and not a stop: `skip_cancelled_legs` already closed the
 * sequence around it, so it is never the next one.
 */
create or replace function undal.advance_leg(
  p_batch_id uuid,
  p_seq integer,
  p_rider_uid text,
  p_now timestamptz default now()
)
returns table (
  seq integer,
  order_id uuid,
  kind text,
  state text,
  completed_at timestamptz,
  next_seq integer
)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_batch   undal.undal_batch_offers;
  v_leg     undal.undal_batch_legs;
  v_highest integer;
  v_order   undal.undal_orders;
  v_pickup  undal.undal_batch_legs;
  v_next    integer;
begin
  -- The grant above is half of this: a superuser and the migration owner both bypass
  -- EXECUTE privileges, so the function says it again. Every other undal writer does.
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform writes a run sheet' using errcode = '42501';
  end if;
  select * into v_batch from undal.undal_batch_offers where id = p_batch_id for update;
  if not found then
    raise exception 'RUN_SHEET_NO_BATCH' using hint = 'No batch with that id.';
  end if;
  if v_batch.rider_uid <> p_rider_uid then
    raise exception 'RUN_SHEET_NOT_YOURS' using hint = 'That batch belongs to another rider.';
  end if;

  select * into v_leg from undal.undal_batch_legs l
   where l.batch_id = p_batch_id and l.seq = p_seq for update;
  if not found then
    raise exception 'RUN_SHEET_NO_LEG' using
      hint = format('Stop %s is not on this sheet.', p_seq);
  end if;

  if v_leg.state = 'done' then
    raise exception 'RUN_SHEET_ALREADY_DONE' using
      hint = format('Stop %s was completed at %s.', p_seq, v_leg.completed_at);
  end if;
  if v_leg.state = 'skipped' then
    raise exception 'RUN_SHEET_SKIPPED' using
      hint = 'That order was cancelled, so its door is not a stop any more.';
  end if;

  -- The highest completed sequence, ignoring skipped legs. Skipping a cancelled door must not
  -- look like completing it, or the rider would be told the next stop is the one after a door
  -- they never went to.
  select coalesce(max(l.seq), 0) into v_highest
    from undal.undal_batch_legs l
   where l.batch_id = p_batch_id and l.state = 'done';
  if p_seq <> v_highest + 1 then
    raise exception 'RUN_SHEET_OUT_OF_SEQUENCE' using
      hint = format('Stop %s is next, not %s.', v_highest + 1, p_seq);
  end if;

  -- The kitchen before any door, found by kind rather than assumed to be stop 1, so a sheet
  -- whose pickup row was lost refuses the door instead of recording a delivery from an empty
  -- bag. `shared-math`'s `canAdvance` checks the same thing the same way.
  if v_leg.kind = 'dropoff' then
    select * into v_pickup from undal.undal_batch_legs l
     where l.batch_id = p_batch_id and l.kind = 'pickup' and l.state = 'done'
     limit 1;
    if not found then
      raise exception 'RUN_SHEET_BEFORE_PICKUP' using
        hint = 'Nothing has been collected from the kitchen yet.';
    end if;

    select * into v_order from undal.undal_orders where id = v_leg.order_id;
    if v_order.status <> 'delivered' then
      raise exception 'RUN_SHEET_ORDER_NOT_DELIVERED' using
        hint = format('That order is %s, not delivered.', v_order.status);
    end if;
  end if;

  update undal.undal_batch_legs l
     set state = 'done', completed_at = p_now
   where l.id = v_leg.id;

  select min(l.seq) into v_next from undal.undal_batch_legs l
   where l.batch_id = p_batch_id and l.state = 'pending';

  return query
    select v_leg.seq, v_leg.order_id, v_leg.kind, 'done'::text, p_now, v_next;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. A cancellation takes a door out, not the batch apart
-- ---------------------------------------------------------------------------

/**
 * Skip the legs of orders that were cancelled while the rider was carrying them.
 *
 * The remaining doors are still real, so the batch does not become undeliverable. The skipped
 * rows are kept rather than deleted: a rider asked to carry a bag and then told not to is a
 * fact about their earnings, and a dispute about those earnings is eventually a question about
 * that fact.
 *
 * The sequence is closed up around the gap and the arrival times recomputed, because a sheet
 * that said "stop 2 of 4" when there were three stops left would send a rider looking for a
 * door that is not there.
 */
create or replace function undal.skip_cancelled_legs(
  p_batch_id uuid,
  p_now timestamptz default now()
)
returns table (order_id uuid, seq integer, state text)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  -- The grant above is half of this: a superuser and the migration owner both bypass
  -- EXECUTE privileges, so the function says it again. Every other undal writer does.
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform writes a run sheet' using errcode = '42501';
  end if;
  -- Mark first, and take the cancelled doors out of the sequence entirely.
  update undal.undal_batch_legs l
     set state = 'skipped', skipped_at = p_now, seq = null
    from undal.undal_orders o
   where l.batch_id = p_batch_id
     and l.order_id = o.id
     and l.state = 'pending'
     and l.kind = 'dropoff'
     and o.status = 'cancelled';

  -- Then close the sequence over what is left, in ONE statement. Row by row it cannot work:
  -- moving the fourth door to 3 while the cancelled third still holds 3 trips
  -- `undal_batch_legs_seq_uniq` on the way past, and a unique constraint does not care that the
  -- intermediate state was about to be fixed. One UPDATE computes every new value before it
  -- writes any of them.
  --
  -- And re-measure what is left, in the same single statement. Two things changed, not one:
  --
  --   * the leg *into* each remaining stop, because the stop before it may be gone. With the
  --     middle door cancelled the last door is now reached from the first, and that is a
  --     different distance than the sheet was built on;
  --   * the running arrival total, which follows from those legs.
  --
  -- Quoting the old leg would tell a customer an ETA computed from a drive nobody is making.
  -- The pickup keeps a zero leg: the ride to the kitchen was priced by `pickupEtaMinutes` when
  -- the offer went out, and re-measuring it here would bill the batch for that trip twice.
  with live as (
    select l.id,
           l.stop_lat,
           l.stop_lng,
           row_number() over (order by l.seq)::integer as new_seq,
           lag(l.stop_lat) over (order by l.seq) as prev_lat,
           lag(l.stop_lng) over (order by l.seq) as prev_lng
      from undal.undal_batch_legs l
     where l.batch_id = p_batch_id and l.state <> 'skipped'
  ),
  measured as (
    select live.id,
           live.new_seq,
           case when live.prev_lat is null then 0::numeric
                else round(undal.km_between(
                       live.prev_lat, live.prev_lng, live.stop_lat, live.stop_lng)::numeric, 3)
           end as new_leg_km
      from live
  ),
  timed as (
    select measured.id,
           measured.new_seq,
           measured.new_leg_km,
           round((measured.new_leg_km * 3) + 3, 1) as new_leg_minutes
      from measured
  ),
  running as (
    select timed.id,
           timed.new_seq,
           timed.new_leg_km,
           timed.new_leg_minutes,
           round(sum(timed.new_leg_minutes) over (
             order by timed.new_seq rows between unbounded preceding and current row
           ), 1) as new_arrive
      from timed
  )
  update undal.undal_batch_legs t
     set seq = running.new_seq,
         leg_km = running.new_leg_km,
         leg_minutes = running.new_leg_minutes,
         arrive_by_minutes = running.new_arrive
    from running
   where t.id = running.id;

  return query
    select l.order_id, l.seq, l.state
      from undal.undal_batch_legs l
     where l.batch_id = p_batch_id
     order by l.seq nulls last, l.planned_seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The reads
-- ---------------------------------------------------------------------------

/** The sheet one rider is driving, with the derived progress beside each stop. */
create or replace function undal.run_sheet_of(p_rider_uid text)
returns table (
  batch_id uuid,
  seq integer,
  order_id uuid,
  kind text,
  stop_position integer,
  state text,
  leg_km numeric,
  leg_minutes numeric,
  arrive_by_minutes numeric,
  completed_at timestamptz,
  is_next boolean,
  stops_done integer,
  stops_total integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select
    l.batch_id,
    l.seq,
    l.order_id,
    l.kind,
    l.position as stop_position,
    l.state,
    l.leg_km,
    l.leg_minutes,
    l.arrive_by_minutes,
    l.completed_at,
    -- Derived, not stored: the next stop is the lowest pending sequence, so a sheet whose rows
    -- were renumbered after a cancellation still points at a real door.
    coalesce(l.seq = (
      select min(p.seq) from undal.undal_batch_legs p
       where p.batch_id = l.batch_id and p.state = 'pending'
    ), false),
    (select count(*)::integer from undal.undal_batch_legs d
      where d.batch_id = l.batch_id and d.state = 'done'),
    (select count(*)::integer from undal.undal_batch_legs t
      where t.batch_id = l.batch_id and t.state <> 'skipped')
  from undal.undal_batch_legs l
  join undal.undal_batch_offers b on b.id = l.batch_id
  where b.rider_uid = p_rider_uid
    and b.status = 'accepted'
    -- The Worker passes any rider's uid; a rider may only pass their own, and an operator may
    -- pass anybody's. `undal.current_uid()` rather than `auth.uid()::text` because rider_uid is
    -- text and the cast would fail closed on a subject that is not a uuid.
    and (undal.jwt_role() = 'service_role'
         or b.rider_uid = undal.current_uid()
         or undal.is_admin())
  order by l.batch_id, l.seq
$$;

/** How far along one batch is, in the three numbers an operator's tower row shows. */
create or replace function undal.batch_progress(p_batch_id uuid)
returns table (
  stops_total integer,
  stops_done integer,
  stops_skipped integer,
  next_seq integer,
  finished boolean,
  payout_poisha integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select
    (select count(*)::integer from undal.undal_batch_legs l
      where l.batch_id = b.id and l.state <> 'skipped'),
    (select count(*)::integer from undal.undal_batch_legs l
      where l.batch_id = b.id and l.state = 'done'),
    (select count(*)::integer from undal.undal_batch_legs l
      where l.batch_id = b.id and l.state = 'skipped'),
    (select min(l.seq) from undal.undal_batch_legs l
      where l.batch_id = b.id and l.state = 'pending'),
    not exists (select 1 from undal.undal_batch_legs l
                 where l.batch_id = b.id and l.state = 'pending'),
    b.payout_poisha
  from undal.undal_batch_offers b
  where b.id = p_batch_id
    and (undal.jwt_role() = 'service_role'
         or b.rider_uid = undal.current_uid()
         or undal.is_admin())
$$;

-- ---------------------------------------------------------------------------
-- 6. What the batch pays, and whether it still agrees
-- ---------------------------------------------------------------------------

/**
 * The batch's money, per order, against the number the rider accepted.
 *
 * `offer_batch` froze `payout_poisha` at offer time so the figure a rider says yes to is the
 * figure the receipt shows. This is the check that the freeze is still true: each order's rider
 * share is `delivery_fee_poisha + rider_bonus_poisha` — the whole delivery fee, because the
 * platform's margin is the commission on the *food* and `computeOrderEconomics` already took it
 * out, so taking a share of the fee here as well would double-count it. That is
 * `riderShareOf` in `workers/dispatch/src/services/batch-offers.ts`, and it is written here
 * because a reconciliation that called a Worker would not run inside a transaction.
 *
 * `agrees` is false when an order's economics moved after the offer — a surcharge reversed, a
 * promo corrected — or when an order left the batch. Either is a real event and neither should
 * be silent, because the difference is money a rider was promised.
 */
create or replace function undal.reconcile_batch_ledger(p_batch_id uuid)
returns table (
  order_id uuid,
  status text,
  delivery_fee_poisha integer,
  rider_bonus_poisha integer,
  rider_share_poisha integer,
  leg_state text,
  frozen_total_poisha integer,
  summed_share_poisha integer,
  agrees boolean
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with shares as (
    select
      o.id as order_id,
      o.status::text as status,
      o.delivery_fee_poisha,
      o.rider_bonus_poisha,
      o.delivery_fee_poisha + o.rider_bonus_poisha as rider_share_poisha,
      coalesce(l.state, 'none') as leg_state
    from undal.undal_batch_offer_items i
    join undal.undal_orders o on o.id = i.order_id
    left join undal.undal_batch_legs l
      on l.batch_id = i.batch_id and l.order_id = o.id and l.kind = 'dropoff'
    where i.batch_id = p_batch_id
  ),
  frozen as (
    -- This CTE is also the read guard: a rider may reconcile their own batch, the platform may
    -- reconcile any, and anybody else gets no rows at all from the cross joins below. No rows
    -- rather than an error, because an error is an oracle for "does that batch exist?".
    select b.payout_poisha
      from undal.undal_batch_offers b
     where b.id = p_batch_id
       and (undal.jwt_role() = 'service_role'
            or b.rider_uid = undal.current_uid()
            or undal.is_admin())
  ),
  summed as (
    -- A cancelled order is not paid, so it is not in the sum the frozen number is compared
    -- with; that is what makes `agrees` false when a door leaves the batch, which is the point.
    select coalesce(sum(s.rider_share_poisha), 0)::integer as total
      from shares s
     where s.status <> 'cancelled'
  )
  select
    s.order_id,
    s.status,
    s.delivery_fee_poisha,
    s.rider_bonus_poisha,
    s.rider_share_poisha,
    s.leg_state,
    f.payout_poisha,
    m.total,
    f.payout_poisha = m.total
  from shares s
  cross join frozen f
  cross join summed m
  order by s.order_id
$$;

-- ---------------------------------------------------------------------------
-- 7. Row level security
-- ---------------------------------------------------------------------------

alter table undal.undal_batch_legs enable row level security;

-- SELECT and nothing else. A policy decides *which* rows a rider sees; a grant decides whether
-- the table is visible to that role at all, and both are needed -- a correct policy on a table
-- nobody was granted still answers "permission denied".
grant select on undal.undal_batch_legs to authenticated, service_role;

-- A rider reads the legs of their own batch, from the column on the row itself. No subquery
-- into the offers table, which `authenticated` may not read: a policy that has to look at a
-- table its subject has no privileges on does not fail closed, it fails loudly, and it fails
-- for exactly the rider it was written to let through.
drop policy if exists undal_batch_legs_rider_select on undal.undal_batch_legs;
create policy undal_batch_legs_rider_select on undal.undal_batch_legs
  for select to authenticated
  using (rider_uid = undal.current_uid() or undal.is_admin());

-- No insert, update or delete policy: the sheet is written only by the three `security
-- definer` functions above, which is how a rider is prevented from completing their own legs
-- by writing a row. A table with RLS on and no write policy is a table only the platform writes.

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.open_run_sheet(uuid, text) from public;
revoke all on function undal.advance_leg(uuid, integer, text, timestamptz) from public;
revoke all on function undal.skip_cancelled_legs(uuid, timestamptz) from public;
revoke all on function undal.run_sheet_of(text) from public;
revoke all on function undal.batch_progress(uuid) from public;
revoke all on function undal.reconcile_batch_ledger(uuid) from public;

grant execute on function undal.open_run_sheet(uuid, text) to service_role;
grant execute on function undal.advance_leg(uuid, integer, text, timestamptz) to service_role;
grant execute on function undal.skip_cancelled_legs(uuid, timestamptz) to service_role;
-- The three writers stay with the platform: a rider who could open or advance their own sheet
-- could number it and complete it, and both are what a payout is read from.
grant execute on function undal.open_run_sheet(uuid, text) to service_role;
grant execute on function undal.advance_leg(uuid, integer, text, timestamptz) to service_role;
grant execute on function undal.skip_cancelled_legs(uuid, timestamptz) to service_role;

-- The three readers are callable by a rider because each one carries its own guard: a rider
-- asking about another rider's sheet gets no rows, not an error. Granting them is what lets the
-- phone read the sheet through PostgREST as well as through the Worker, and the guard is the
-- same either way.
grant execute on function undal.run_sheet_of(text) to authenticated, service_role;
grant execute on function undal.batch_progress(uuid) to authenticated, service_role;
grant execute on function undal.reconcile_batch_ledger(uuid) to authenticated, service_role;

set search_path = public, extensions, pg_temp;
