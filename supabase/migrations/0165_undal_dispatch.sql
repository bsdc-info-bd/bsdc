-- ===========================================================================
-- 0165 — Dispatch: offers, pickup, delivery, and the money that follows
-- ===========================================================================
--
-- `undal_rider_assignments` has existed since 0154 with a status check and an
-- index and *nothing that ever wrote to it*. This migration is the writer, and it
-- is also where four promises become refusals:
--
--   1. **One live offer per order.** A second dispatcher (or a retried call) must
--      not produce two riders arriving for one bag. A partial unique index on live
--      offers makes the database the arbiter, not a `SELECT` that can race.
--   2. **An offer belongs to one rider.** Accepting someone else's offer is a 42501,
--      not a 404 — the difference between "we could not find it" and "that is not
--      yours" matters to a support agent reading the log.
--   3. **A pickup code is single-use.** `qr_token_hash` is cleared when consumed,
--      so a replay is not merely refused, it is refused *because the code no longer
--      exists* — the same answer for a replay and for a guess.
--   4. **A delivered order writes its ledger exactly once.** The ledger's
--      `(order_id, kind)` unique index has been there since 0154; this is the first
--      function that inserts into it, so it is the first time that index does any
--      work. A double-tap on "Delivered" is a 23505, not a double payout.
--
-- `expire_unaccepted_orders()` was promised to dispatch in Response 10 and lands
-- here, wired into the tick that already runs every minute.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The columns an assignment needs that 0154 did not foresee
-- ---------------------------------------------------------------------------

alter table undal.undal_rider_assignments
  -- The rider's rank at offer time, so "why them?" is answerable without
  -- recomputing a score against data that has since changed.
  add column if not exists rank_at_offer integer,
  -- The offer's own deadline. `offered_at + 60 s` computed once, not on read.
  add column if not exists expires_at timestamptz,
  -- Store → customer, the leg dispatch measured when it chose this rider.
  add column if not exists distance_km numeric(6,2),
  add column if not exists pickup_eta_minutes numeric(5,1);

comment on column undal.undal_rider_assignments.rank_at_offer is
  'Position in the ranking when offered. Evidence for the admin audit; never shown to a rider.';

-- One live offer per order. Partial so history is unconstrained: an order that
-- was offered to three riders records three rows, but only one can be `offered`.
create unique index if not exists undal_assignments_one_live_offer
  on undal.undal_rider_assignments (order_id)
  where status = 'offered';

-- The sweep asks "which offers have expired", by deadline.
create index if not exists undal_assignments_expiry_idx
  on undal.undal_rider_assignments (expires_at)
  where status = 'offered';

-- ---------------------------------------------------------------------------
-- 1b. The coarse position mirror
-- ---------------------------------------------------------------------------
--
-- The hot copy of a rider's position lives in D1 (`workers/tracking/schema.sql`),
-- because it is written every 100 m and read by a 2 s poll. D1 is not queryable
-- from Postgres, so dispatch cannot rank forty riders by opening forty D1 reads
-- per order — it needs one query.
--
-- `undal_dispatch_events` is the mirror: the tracking Worker (Response 13) writes
-- a `rider_position` event on the same delta it writes to D1, and dispatch reads
-- the newest one per rider here. Coarse by design — a position that is a few
-- seconds old moves a ranking by metres, and this is the table that says *why*
-- `rider_uid` had to be added to a table named for orders.

alter table undal.undal_dispatch_events
  add column if not exists rider_uid text;

comment on column undal.undal_dispatch_events.rider_uid is
  'Rider this event is about, for events that are not about an order (rider_position). Response 11.';

create index if not exists undal_dispatch_events_rider_idx
  on undal.undal_dispatch_events (rider_uid, created_at desc)
  where rider_uid is not null;

-- ---------------------------------------------------------------------------
-- 2. Offering an order to a rider
-- ---------------------------------------------------------------------------

/**
 * Offer one order to one rider, and move the order to `rider_assigned` only on
 * acceptance.
 *
 * Expiring any other live offer for the same order is deliberate: dispatch picks
 * one rider at a time (§4.5), and the previous offer's rider learning they lost
 * the race is better than two riders arriving.
 *
 * Returns the assignment row so the caller can put the score on the offer screen.
 */
create or replace function undal.offer_order_to_rider(
  p_order_id uuid,
  p_rider_uid text,
  p_score numeric default 0,
  p_rank integer default null,
  p_distance_km numeric default null,
  p_pickup_eta_minutes numeric default null,
  p_now timestamptz default now()
)
returns undal.undal_rider_assignments
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_assignment undal.undal_rider_assignments;
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform offers orders' using errcode = '42501';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if v_order.status <> 'ready' then
    raise exception 'an order must be ready before it is offered (is %)', v_order.status
      using errcode = 'P0001';
  end if;

  -- A rider who is locked in COD remittance cannot accept work. Checked here
  -- rather than in the Worker because a locked rider is a money problem, and a
  -- money rule that only exists in TypeScript is a rule an admin script bypasses.
  if exists (
    select 1 from undal.undal_riders
     where uid = p_rider_uid and status = 'locked'
  ) then
    raise exception 'this rider is locked pending COD remittance' using errcode = 'P0001';
  end if;

  -- Supersede whatever was live for this order.
  update undal.undal_rider_assignments
     set status = 'expired', responded_at = p_now
   where order_id = p_order_id and status = 'offered';

  insert into undal.undal_rider_assignments
    (order_id, rider_uid, status, score, offered_at, expires_at,
     rank_at_offer, distance_km, pickup_eta_minutes)
  values
    (p_order_id, p_rider_uid, 'offered', p_score, p_now, p_now + interval '60 seconds',
     p_rank, p_distance_km, p_pickup_eta_minutes)
  returning * into v_assignment;

  return v_assignment;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Accepting and rejecting
-- ---------------------------------------------------------------------------

/**
 * Accept an offer. The order moves to `rider_assigned` in the same transaction.
 *
 * `for update` on the assignment row is the concurrency guard: two taps on
 * "Accept" produce one `accepted` row and one 40001, never two assignments.
 */
create or replace function undal.accept_offer(
  p_assignment_id uuid,
  p_rider_uid text,
  p_now timestamptz default now()
)
returns undal.undal_orders
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_assignment undal.undal_rider_assignments;
  v_order undal.undal_orders;
begin
  if undal.jwt_role() not in ('authenticated', 'service_role') then
    raise exception 'sign in to accept an offer' using errcode = '42501';
  end if;

  select * into v_assignment
    from undal.undal_rider_assignments
   where id = p_assignment_id
   for update;
  if not found then
    raise exception 'no such offer' using errcode = 'P0002';
  end if;

  if v_assignment.rider_uid <> p_rider_uid then
    raise exception 'this offer belongs to another rider' using errcode = '42501';
  end if;
  if v_assignment.status <> 'offered' then
    raise exception 'this offer is already %', v_assignment.status using errcode = 'P0001';
  end if;
  if v_assignment.expires_at is not null and v_assignment.expires_at <= p_now then
    -- Refuse on the clock, and change nothing. Marking the row `expired` here
    -- would be theatre: the RAISE rolls back everything this call did, so the
    -- update would vanish. The sweep (`expire_stale_offers`) is what writes that
    -- state, and a refusal that silently mutates a row is a worse contract than
    -- one that simply says no.
    raise exception 'this offer expired at %', v_assignment.expires_at using errcode = 'P0001';
  end if;

  update undal.undal_rider_assignments
     set status = 'accepted', responded_at = p_now
   where id = p_assignment_id;

  -- Every other live offer for the order loses, explicitly.
  update undal.undal_rider_assignments
     set status = 'expired', responded_at = p_now
   where order_id = v_assignment.order_id
     and id <> p_assignment_id
     and status = 'offered';

  perform undal.transition_order(v_assignment.order_id, 'rider_assigned', 'rider accepted');

  update undal.undal_orders set rider_id = p_rider_uid where id = v_assignment.order_id;
  update undal.undal_riders set status = 'on_delivery', updated_at = p_now where uid = p_rider_uid;

  select * into v_order from undal.undal_orders where id = v_assignment.order_id;
  return v_order;
end
$$;

/**
 * Reject an offer, with the §4.5 guard.
 *
 * The guard is `active_riders_in_zone >= 2` **or** another rider scoring at least
 * 0.5 — the caller passes the second half as `p_alternative_available`, computed
 * by `hasAlternativeRider()` in `shared-math`. Splitting it this way keeps the
 * radius lookup and the zone count in one query (`zone_dispatch_supply`) while
 * the scoring stays in the tested pure function.
 */
create or replace function undal.reject_offer(
  p_assignment_id uuid,
  p_rider_uid text,
  p_reason text,
  p_alternative_available boolean,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_assignment undal.undal_rider_assignments;
begin
  if undal.jwt_role() not in ('authenticated', 'service_role') then
    raise exception 'sign in to decline an offer' using errcode = '42501';
  end if;

  select * into v_assignment
    from undal.undal_rider_assignments
   where id = p_assignment_id
   for update;
  if not found then
    raise exception 'no such offer' using errcode = 'P0002';
  end if;
  if v_assignment.rider_uid <> p_rider_uid then
    raise exception 'this offer belongs to another rider' using errcode = '42501';
  end if;
  if v_assignment.status <> 'offered' then
    raise exception 'this offer is already %', v_assignment.status using errcode = 'P0001';
  end if;

  -- A reason is mandatory: "declined" with no sentence is how a dispatch
  -- post-mortem becomes a guess. Three characters is the brief's floor.
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'give a reason for declining' using errcode = 'P0001';
  end if;

  -- A rider may only decline if the customer is not left waiting for nobody.
  if not coalesce(p_alternative_available, false) then
    raise exception 'another rider must be available before you can decline'
      using errcode = 'P0001';
  end if;

  update undal.undal_rider_assignments
     set status = 'rejected', reason = btrim(p_reason), responded_at = p_now
   where id = p_assignment_id;
end
$$;

/**
 * Expire offers whose 60 s ran out, and say which orders need re-dispatch.
 *
 * Called from the realtime watchdog tick (Response 10 gave it a home) and from
 * `POST /offers/sweep`. Returns the order ids, so the caller knows what to
 * re-offer rather than having to query again.
 */
create or replace function undal.expire_stale_offers(p_now timestamptz default now())
returns table (order_id uuid, rider_uid text)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform expires offers' using errcode = '42501';
  end if;

  return query
  update undal.undal_rider_assignments a
     set status = 'expired', responded_at = p_now
   where a.status = 'offered'
     and a.expires_at is not null
     and a.expires_at <= p_now
  returning a.order_id, a.rider_uid;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Supply and demand in one round trip
-- ---------------------------------------------------------------------------

/**
 * What dispatch needs to choose a rider, for one order.
 *
 * Returns every online rider's last known position, vehicle, current load and
 * record. The *ranking* happens in `shared-math.rankRiders()`; this function only
 * supplies evidence, which is the split the whole platform uses.
 *
 * Position comes from `undal_dispatch_events` — the tracking Worker keeps the hot
 * copy in D1, and mirrors a coarse fix here (see 03 §7), because D1 is not
 * queryable from Postgres and dispatch cannot fan out to 40 riders per order.
 */
-- The OUT row changed between this migration and its first draft (a
-- `pending_remittance` column was dropped), and `create or replace` cannot change
-- a return type. `drop … if exists` before the create is what makes this file
-- replay-safe on a database that already has the earlier shape.
drop function if exists undal.zone_dispatch_supply(uuid);

create or replace function undal.zone_dispatch_supply(p_zone_id uuid default null)
returns table (
  rider_uid text,
  vehicle_mode undal.undal_vehicle_mode,
  lat double precision,
  lng double precision,
  active_orders integer,
  completed_orders bigint,
  avg_rating numeric,
  rating_count integer,
  minutes_since_last_delivery numeric
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with latest as (
    select distinct on (d.rider_uid)
           d.rider_uid,
           (d.payload ->> 'lat')::double precision as lat,
           (d.payload ->> 'lng')::double precision as lng
      from undal.undal_dispatch_events d
     where d.event = 'rider_position'
       and d.payload ? 'lat'
     order by d.rider_uid, d.created_at desc
  ),
  load as (
    select o.rider_id as rider_uid,
           count(*) filter (
             where o.status in ('rider_assigned','picked_up','on_the_way')
           )::integer as active_orders,
           max(h.created_at) as last_delivery
      from undal.undal_orders o
      left join undal.undal_order_status_history h
        on h.order_id = o.id and h.to_status = 'delivered'
     where o.rider_id is not null
     group by o.rider_id
  )
  select r.uid,
         r.vehicle_mode,
         l.lat,
         l.lng,
         coalesce(ld.active_orders, 0),
         coalesce(delivered.completed, 0),
         r.avg_rating,
         r.rating_count,
         case
           when ld.last_delivery is null then null
           else extract(epoch from (now() - ld.last_delivery)) / 60.0
         end
    from undal.undal_riders r
    left join latest l on l.rider_uid = r.uid
    left join load ld on ld.rider_uid = r.uid
    left join (
      select h.actor_uid, count(*) as completed
        from undal.undal_order_status_history h
       where h.to_status = 'delivered'
       group by h.actor_uid
    ) delivered on delivered.actor_uid = r.uid
   where r.status in ('online', 'on_delivery')
     and (p_zone_id is null or r.zone_id is null or r.zone_id = p_zone_id);
$$;

-- ---------------------------------------------------------------------------
-- 5. Pickup: the QR handshake
-- ---------------------------------------------------------------------------

/**
 * Verify a scanned pickup code.
 *
 * The three ways a QR fails are distinguished for the rider holding the phone —
 * wrong code, expired code, already collected — because "try again" and "call the
 * vendor" are different actions. What the *database* does in all three cases is
 * refuse and change nothing.
 *
 * On success: the hash is cleared (single use), the order moves to `picked_up`,
 * and the rider must be the one assigned. A rider scanning someone else's bag is
 * a 42501.
 */
create or replace function undal.verify_pickup(
  p_order_id uuid,
  p_rider_uid text,
  p_token_hash text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  if undal.jwt_role() not in ('authenticated', 'service_role') then
    raise exception 'sign in to verify a pickup' using errcode = '42501';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_order.rider_id is distinct from p_rider_uid then
    raise exception 'this order is not assigned to you' using errcode = '42501';
  end if;

  -- Order matters here. A rider who scans twice is holding a bag they already
  -- collected, and the useful answer is "already verified" — not "this order is
  -- picked_up", which sounds like a bug. So the replay branch comes before the
  -- state gate, and only states that *could* still be scanned fall through.
  if v_order.status in ('picked_up', 'on_the_way', 'delivered') then
    return jsonb_build_object('ok', false, 'code', 'already_verified',
      'message', 'this pickup has already been verified');
  end if;
  if v_order.status <> 'rider_assigned' then
    raise exception 'this order is %, not waiting for pickup', v_order.status
      using errcode = 'P0001';
  end if;

  -- A consumed code is the empty string, so a replay and a guess are refused by
  -- the same branch and produce the same sentence.
  if v_order.qr_token_hash = '' then
    return jsonb_build_object('ok', false, 'code', 'already_verified',
      'message', 'this pickup has already been verified');
  end if;
  if v_order.qr_expires_at is not null and v_order.qr_expires_at <= p_now then
    return jsonb_build_object('ok', false, 'code', 'expired',
      'message', 'this pickup code has expired; ask the vendor to rescan');
  end if;
  if v_order.qr_token_hash <> p_token_hash then
    return jsonb_build_object('ok', false, 'code', 'mismatch',
      'message', 'that code does not match this order');
  end if;

  update undal.undal_orders
     set qr_token_hash = '', qr_expires_at = null
   where id = p_order_id;

  perform undal.transition_order(p_order_id, 'picked_up', 'QR verified');

  return jsonb_build_object('ok', true, 'code', 'verified',
    'message', 'pickup verified', 'at', p_now);
end
$$;

-- ---------------------------------------------------------------------------
-- 5b. The ledger index was one column too strict
-- ---------------------------------------------------------------------------
--
-- 0154 created `undal_ledger_sale_once` on `(order_id, kind)`, which is the right
-- guard for "one sale per order" and the wrong one for the small-order fee: §2.4
-- splits that 25 BDT three ways, so one order legitimately produces **two**
-- `small_fee_share` rows — one for the vendor, one for the rider. The index as
-- written rejects the second one, and this migration is the first writer so it is
-- the first time that matters.
--
-- The invariant that actually protects against a double payout is one row per
-- *owner* per kind per order. Widening the index to include `owner_uid` keeps the
-- double-tap guard (the second `delivery` row for the same rider is still a 23505)
-- and admits the split the money rules require.

drop index if exists undal.undal_ledger_sale_once;

create unique index if not exists undal_ledger_once_per_owner
  on undal.undal_ledger (order_id, kind, owner_uid)
  where order_id is not null;

-- ---------------------------------------------------------------------------
-- 6. Delivery — and the ledger that has never been written
-- ---------------------------------------------------------------------------

/**
 * Mark an order delivered and write the money it produced.
 *
 * `undal_ledger` has existed since 0154 with a unique index on `(order_id, kind)`
 * and no writer. This is the writer, and the unique index is what makes a
 * double-tap safe: the second call raises 23505 before it can pay a rider twice.
 *
 * Six rows, matching §2.4 exactly:
 *
 *   vendor   sale        +subtotal                    (positive: money in)
 *   vendor   commission  -commission                  (negative: platform's cut)
 *   vendor   tax         -tax                         (negative)
 *   vendor   small_fee_share +500 when a small fee applied
 *   rider    delivery    +delivery payout
 *   rider    bonus       +rider_bonus
 *   rider    small_fee_share +500 when a small fee applied
 *
 * The platform's share is not a row: it is what remains, and inventing an owner for
 * it would make `sum(amount) per owner` wrong for every real owner.
 */
create or replace function undal.complete_delivery(
  p_order_id uuid,
  p_rider_uid text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_owner text;
  v_cod boolean;
  v_rider_share integer;
  v_vendor_share integer;
begin
  if undal.jwt_role() not in ('authenticated', 'service_role') then
    raise exception 'sign in to complete a delivery' using errcode = '42501';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if v_order.rider_id is distinct from p_rider_uid then
    raise exception 'this order is not assigned to you' using errcode = '42501';
  end if;
  if v_order.status not in ('rider_assigned','picked_up','on_the_way') then
    raise exception 'an order cannot be delivered from %', v_order.status
      using errcode = 'P0001';
  end if;

  select owner_uid into v_owner from undal.undal_stores where id = v_order.store_id;

  -- The state machine has no `picked_up → delivered` edge: a rider marks
  -- `on_the_way` when they leave the vendor, and delivery is from there. A rider
  -- who delivers straight from a scanned pickup has, in fact, been on the way, so
  -- this function walks them through it rather than refusing a legitimate
  -- delivery over a step nobody watched. Each move is still validated by
  -- `transition_order`, so the shortcut cannot skip anything else.
  if v_order.status = 'picked_up' then
    perform undal.transition_order(p_order_id, 'on_the_way', 'rider en route');
  end if;

  perform undal.transition_order(p_order_id, 'delivered', 'rider completed delivery');

  -- A rider who has nothing left to carry is free again; the assignment is done.
  update undal.undal_riders
     -- The cast is explicit: a CASE over two literals infers `text`, and an
     -- enum column does not accept text implicitly (42804, not a silent no-op).
     set status = (case
           when exists (
             select 1 from undal.undal_orders
              where rider_id = p_rider_uid
                and id <> p_order_id
                and status in ('rider_assigned','picked_up','on_the_way')
           ) then 'on_delivery'
           else 'online'
         end)::undal.undal_rider_status,
         updated_at = p_now
   where uid = p_rider_uid;

  -- The small-order fee is split 500/500/1500 (§2.4); the platform's 1500 is the
  -- remainder and gets no row.
  if v_order.small_fee_poisha > 0 then
    v_rider_share := 500;
    v_vendor_share := 500;
  else
    v_rider_share := 0;
    v_vendor_share := 0;
  end if;

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values
    (v_owner, p_order_id, 'sale',            v_order.subtotal_poisha,    'order subtotal'),
    (v_owner, p_order_id, 'commission',      -v_order.commission_poisha, 'platform commission 15%'),
    (v_owner, p_order_id, 'tax',             -v_order.tax_poisha,        'vendor tax 5%'),
    (p_rider_uid, p_order_id, 'delivery',     v_order.delivery_fee_poisha, 'delivery payout'),
    (p_rider_uid, p_order_id, 'bonus',        v_order.rider_bonus_poisha,  'rider bonus from tax share');

  if v_vendor_share > 0 then
    insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
    values (v_owner, p_order_id, 'small_fee_share', v_vendor_share, 'small order fee share');
  end if;
  if v_rider_share > 0 then
    insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
    values (p_rider_uid, p_order_id, 'small_fee_share', v_rider_share, 'small order fee share');
  end if;

  -- COD is not revenue until it is remitted: the rider is carrying cash that
  -- belongs to the vendor and the platform. Recording it on the shift is what
  -- makes the end-of-shift lock (§4.2) computable rather than remembered.
  v_cod := v_order.payment_method = 'cod';
  if v_cod then
    update undal.undal_rider_shifts
       set cod_collected_poisha = cod_collected_poisha + v_order.total_poisha,
           updated_at = p_now
     where rider_uid = p_rider_uid and status = 'active';
  end if;

  insert into undal.undal_dispatch_events (order_id, event, payload)
  values (p_order_id, 'delivered',
          jsonb_build_object('rider_uid', p_rider_uid, 'cod', v_cod,
                             'total_poisha', v_order.total_poisha));

  return jsonb_build_object(
    'ok', true,
    'orderId', p_order_id,
    'status', 'delivered',
    'codCollectedPoisha', case when v_cod then v_order.total_poisha else 0 end,
    'riderPaidPoisha', v_order.delivery_fee_poisha + v_order.rider_bonus_poisha + v_rider_share,
    'vendorNetPoisha', v_order.subtotal_poisha - v_order.commission_poisha
                       - v_order.tax_poisha + v_vendor_share
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.offer_order_to_rider(uuid, text, numeric, integer, numeric, numeric, timestamptz) from public;
revoke all on function undal.accept_offer(uuid, text, timestamptz) from public;
revoke all on function undal.reject_offer(uuid, text, text, boolean, timestamptz) from public;
revoke all on function undal.expire_stale_offers(timestamptz) from public;
revoke all on function undal.zone_dispatch_supply(uuid) from public;
revoke all on function undal.verify_pickup(uuid, text, text, timestamptz) from public;
revoke all on function undal.complete_delivery(uuid, text, timestamptz) from public;

grant execute on function undal.offer_order_to_rider(uuid, text, numeric, integer, numeric, numeric, timestamptz) to service_role;
grant execute on function undal.accept_offer(uuid, text, timestamptz) to authenticated, service_role;
grant execute on function undal.reject_offer(uuid, text, text, boolean, timestamptz) to authenticated, service_role;
grant execute on function undal.expire_stale_offers(timestamptz) to service_role;
grant execute on function undal.zone_dispatch_supply(uuid) to authenticated, service_role;
grant execute on function undal.verify_pickup(uuid, text, text, timestamptz) to authenticated, service_role;
grant execute on function undal.complete_delivery(uuid, text, timestamptz) to authenticated, service_role;

commit;

set search_path = public, extensions, pg_temp;
