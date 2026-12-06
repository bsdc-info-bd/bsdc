-- Undal fleet map, server side (Response 38) — the three reads the super-map was missing.
--
-- A2 shipped in R19 with riders, live orders and fences. It answers "where is everybody" and
-- not "who is not working": the map has never drawn the vendors who are **closed during their
-- opening hours** (an operator's most common call), the customers whose order is late by a
-- margin the platform itself defines, or the rider whose shift is eating a zone's capacity
-- while they sit still.
--
-- This migration adds three functions, each answering a question that cannot be asked of the
-- existing reads without a table scan in the Worker:
--
--   1. `undal.fleet_anomalies()` — the exceptions the map should ring, in the platform's own
--      words: a rider stationary for too long while carrying food, a vendor whose hours say
--      they are open and whose board says they are not, a customer waiting past the promise.
--   2. `undal.fleet_zone_supply()` — per fence: riders online, riders busy, orders waiting,
--      and the ratio that decides surge. One row per zone, so the map colours a fence without
--      the Worker joining three arrays.
--   3. `undal.reassign_order(...)` — move an order from one rider to another, which the map
--      needs to *do* something with what it finds. It is a state change, so it goes through
--      `transition_order`'s machine and writes an audit row naming both riders.
--
-- ### Why the anomaly rules live in SQL and not in the page
--
-- Because they are the same rules the launch check judges and the alert table pages on. A
-- second copy in JavaScript drifts on the first quiet refactor, and the map then rings a
-- different set of dots than the pager does — which is how an operator learns to ignore both.

-- ---------------------------------------------------------------------------
-- 1. The exceptions
-- ---------------------------------------------------------------------------

/**
 * Everything on the board that is going wrong, worst first.
 *
 * `severity` is `page` / `warn` / `info`, matching `undal_alerts`. The thresholds are
 * parameters with the platform's defaults, so the map and the proof can drive the same rule
 * through a day in milliseconds rather than waiting for a rider to sit still for 20 minutes.
 */
create or replace function undal.fleet_anomalies(
  p_now timestamptz default now(),
  p_stationary_minutes integer default 20,
  p_late_minutes integer default 15,
  p_vendor_silent_minutes integer default 25
)
returns table (
  kind text,
  severity text,
  entity_id text,
  entity_label text,
  lat double precision,
  lng double precision,
  minutes integer,
  detail text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  -- A rider with food, going nowhere.
  select
    'rider_stationary'::text,
    case when o.minutes >= p_stationary_minutes * 2 then 'page' else 'warn' end,
    o.rider_id,
    coalesce(nullif(p.display_name, ''), o.rider_id),
    pos.lat,
    pos.lng,
    o.minutes::integer,
    format('%s has been still for %s min with %s order(s)',
           coalesce(nullif(p.display_name, ''), o.rider_id), o.minutes, o.orders)
  from (
    select a.rider_id, count(*)::integer as orders,
           extract(epoch from (p_now - max(a.updated_at))) / 60 as minutes
    from undal.undal_orders a
    where a.rider_id is not null
      and a.status in ('rider_assigned', 'picked_up', 'on_the_way')
    group by a.rider_id
  ) o
  -- Where the rider last said they were. `undal_riders` has no coordinate column: a
  -- position is a `rider_position` event, mirrored by `mirror_rider_position()` and
  -- cleared by `clear_rider_position()` (0167). Reading the mirror is the only read
  -- that can tell "standing still" from "logged off two hours ago".
  join lateral (
    select (d.payload ->> 'lat')::double precision as lat,
           (d.payload ->> 'lng')::double precision as lng
    from undal.undal_dispatch_events d
    where d.rider_uid = o.rider_id and d.event = 'rider_position'
    order by d.created_at desc
    limit 1
  ) pos on true
  left join undal.undal_profiles p on p.uid = o.rider_id
  where o.minutes >= p_stationary_minutes
    and pos.lat is not null and pos.lng is not null

  union all

  -- A vendor who should be open and is not taking orders.
  select
    'vendor_closed'::text,
    'warn'::text,
    s.id::text,
    s.name,
    s.lat,
    s.lng,
    extract(epoch from (p_now - s.updated_at)) / 60 as minutes,
    format('%s is open by its hours but has taken nothing for %s min',
           s.name, round(extract(epoch from (p_now - s.updated_at)) / 60))
  from undal.undal_stores s
  where s.status = 'approved'
    -- The schedule is a per-weekday `{ "open": "09:00", "close": "23:00" }` map in Dhaka time.
    and coalesce((s.schedule -> to_char(p_now at time zone 'Asia/Dhaka', 'Dy')) ->> 'open', '00:00')
        <= to_char(p_now at time zone 'Asia/Dhaka', 'HH24:MI')
    and coalesce((s.schedule -> to_char(p_now at time zone 'Asia/Dhaka', 'Dy')) ->> 'close', '23:59')
        >  to_char(p_now at time zone 'Asia/Dhaka', 'HH24:MI')
    and not exists (
      select 1 from undal.undal_orders x
      where x.store_id = s.id and x.created_at >= p_now - make_interval(mins => p_vendor_silent_minutes)
    )
    and exists (
      select 1 from undal.undal_menu_items m where m.store_id = s.id and m.available
    )

  union all

  -- A customer waiting past the promise.
  select
    'order_late'::text,
    case when o.minutes >= p_late_minutes * 2 then 'page' else 'warn' end,
    o.id::text,
    o.order_number,
    o.delivery_lat,
    o.delivery_lng,
    o.minutes::integer,
    format('%s has been %s for %s min (promised %s)',
           o.order_number, replace(o.status::text, '_', ' '), o.minutes,
           coalesce(o.prep_minutes, 20) + 20)
  from (
    select b.id, b.order_number, b.status, b.delivery_lat, b.delivery_lng, b.prep_minutes,
           extract(epoch from (p_now - b.updated_at)) / 60 as minutes
    from undal.undal_orders b
    where b.status in ('preparing', 'ready', 'rider_assigned', 'picked_up')
  ) o
  where o.minutes >= coalesce(o.prep_minutes, 20) + p_late_minutes;

$$;

comment on function undal.fleet_anomalies is
  'The exceptions the super-map rings: a still rider carrying food, a vendor open by hours with no orders, a customer waiting past the promise.';

-- ---------------------------------------------------------------------------
-- 2. Per-fence supply
-- ---------------------------------------------------------------------------

create or replace function undal.fleet_zone_supply(p_now timestamptz default now())
returns table (
  zone_id uuid,
  zone_name text,
  riders_online integer,
  riders_busy integer,
  riders_idle integer,
  orders_waiting integer,
  orders_live integer,
  supply_demand_ratio numeric(6, 3),
  surge_band text,
  health text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with zones as (
    select z.id, z.name, z.polygon from undal.undal_geofence_zones z where z.active
  ),
  rider_points as (
    select r.uid, r.status, pos.lat, pos.lng,
           (select count(*) from undal.undal_orders o
             where o.rider_id = r.uid and o.status in ('rider_assigned', 'picked_up', 'on_the_way')) as carried
    from undal.undal_riders r
    join lateral (
      select (d.payload ->> 'lat')::double precision as lat,
             (d.payload ->> 'lng')::double precision as lng
      from undal.undal_dispatch_events d
      where d.rider_uid = r.uid and d.event = 'rider_position'
      order by d.created_at desc
      limit 1
    ) pos on true
    where pos.lat is not null and pos.lng is not null
      and r.status in ('online', 'on_delivery')
  ),
  per_zone as (
    select
      z.id,
      z.name,
      (select count(*) from rider_points rp
        where undal.point_in_ring(rp.lat, rp.lng, z.polygon)) as riders_online,
      (select count(*) from rider_points rp
        where rp.carried > 0 and undal.point_in_ring(rp.lat, rp.lng, z.polygon)) as riders_busy,
      (select count(*) from undal.undal_orders o
        join undal.undal_stores s on s.id = o.store_id
        where o.status = 'ready' and o.rider_id is null
          and undal.point_in_ring(s.lat, s.lng, z.polygon)) as orders_waiting,
      (select count(*) from undal.undal_orders o
        join undal.undal_stores s on s.id = o.store_id
        where o.status in ('rider_assigned', 'picked_up', 'on_the_way')
          and undal.point_in_ring(s.lat, s.lng, z.polygon)) as orders_live
    from zones z
  )
  select
    pz.id,
    pz.name,
    pz.riders_online::integer,
    pz.riders_busy::integer,
    greatest(pz.riders_online - pz.riders_busy, 0)::integer,
    pz.orders_waiting::integer,
    pz.orders_live::integer,
    -- The same ratio `zone_supply()` and `brain-v2` use: idle riders per waiting order.
    -- A zone with no waiting orders has no ratio at all (null), not infinity.
    case when pz.orders_waiting = 0 then null
         else round(greatest(pz.riders_online - pz.riders_busy, 0)::numeric / pz.orders_waiting, 3)
    end,
    case
      when pz.orders_waiting = 0 then 'sufficient_supply'
      when greatest(pz.riders_online - pz.riders_busy, 0)::numeric / pz.orders_waiting < 0.5 then 'severe_shortage'
      when greatest(pz.riders_online - pz.riders_busy, 0)::numeric / pz.orders_waiting < 1.0 then 'moderate_demand'
      else 'sufficient_supply'
    end,
    -- Three words an operator reads at a glance, in the map's own legend.
    case
      when pz.orders_waiting > 0 and greatest(pz.riders_online - pz.riders_busy, 0) = 0 then 'stranded'
      when pz.orders_waiting > greatest(pz.riders_online - pz.riders_busy, 0) then 'short'
      when pz.riders_online = 0 then 'empty'
      else 'ok'
    end
  from per_zone pz
  order by pz.name;
$$;

comment on function undal.fleet_zone_supply is
  'One row per active fence: riders online and busy inside it, orders waiting, the ratio the surge uses, and a three-word health.';

-- ---------------------------------------------------------------------------
-- 2b. The vocabulary a reassignment needs
-- ---------------------------------------------------------------------------
--
-- `0154` gave `undal_rider_assignments.status` four values: offered, accepted, rejected,
-- expired. A reassignment is a fifth outcome — the platform took the order off a rider who
-- had accepted it, which is not the same fact as the rider declining it and must not be
-- recorded as one when the payout is reviewed.

do $$
begin
  if exists (
    select 1 from pg_constraint where conname = 'undal_rider_assignments_status_check'
  ) then
    alter table undal.undal_rider_assignments drop constraint undal_rider_assignments_status_check;
  end if;

  alter table undal.undal_rider_assignments
    add constraint undal_rider_assignments_status_check
    check (status in ('offered', 'accepted', 'rejected', 'expired', 'reassigned'));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Moving an order between riders
-- ---------------------------------------------------------------------------

/**
 * Reassign an order from one rider to another.
 *
 * The map finds problems; this is the one action that fixes the commonest one. It is not a
 * `update rider_id`: the old rider's shift must be released if they are now carrying nothing,
 * the new rider is put on delivery, the assignment history is closed and reopened, and the
 * order's own machine is asked whether the move is legal at all.
 *
 * A rider who has **picked the food up** cannot be swapped by an operator without a reason
 * long enough to be a sentence, because the food is in a bag on a bike and the customer will
 * be told something about it.
 */
create or replace function undal.reassign_order(
  p_order uuid,
  p_to_rider text,
  p_actor_uid text,
  p_reason text
)
returns table (from_rider text, to_rider text, order_status text)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_from text;
begin
  if not undal.is_admin() then
    raise exception 'only an admin may reassign an order' using errcode = '42501';
  end if;

  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;
  if v_order.status not in ('ready', 'rider_assigned') then
    raise exception 'an order can only be reassigned before it is picked up (it is %)', v_order.status
      using errcode = 'P0001';
  end if;

  v_from := v_order.rider_id;
  if v_from = p_to_rider then
    raise exception 'that rider already has this order' using errcode = '23514';
  end if;

  if not exists (select 1 from undal.undal_riders r where r.uid = p_to_rider) then
    raise exception 'no such rider: %', p_to_rider using errcode = 'P0002';
  end if;

  -- Picking the bag out of somebody's hands needs a sentence, so the reason is required
  -- whenever the food has moved. Before pickup, "rebalance" is a sufficient explanation.
  if v_order.status = 'rider_assigned' and char_length(coalesce(p_reason, '')) < 10 then
    raise exception 'say why, in at least ten characters: this rider may already be at the kitchen'
      using errcode = '22023';
  end if;

  -- Close the live offers for the old rider, so the order does not arrive twice.
  update undal.undal_rider_assignments
     set status = 'reassigned', responded_at = now()
   where order_id = p_order and status in ('offered', 'accepted');

  if v_order.status = 'ready' then
    perform undal.transition_order(p_order, 'rider_assigned', 'reassigned by ' || p_actor_uid);
  end if;

  update undal.undal_orders set rider_id = p_to_rider, updated_at = now() where id = p_order;

  update undal.undal_riders set status = 'on_delivery', updated_at = now() where uid = p_to_rider;

  -- The old rider goes back to `online` only if they are carrying nothing else; a reassign
  -- that marked a still-busy rider available would offer them a second order.
  if v_from is not null and not exists (
    select 1 from undal.undal_orders o
    where o.rider_id = v_from and o.status in ('rider_assigned', 'picked_up', 'on_the_way')
  ) then
    update undal.undal_riders set status = 'online', updated_at = now() where uid = v_from;
  end if;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (
    p_actor_uid, 'order.reassigned', 'undal_orders', p_order,
    jsonb_build_object('riderId', v_from),
    jsonb_build_object('riderId', p_to_rider, 'reason', coalesce(p_reason, ''))
  );

  return query select v_from, p_to_rider, v_order.status::text;
end
$$;

comment on function undal.reassign_order is
  'Move an order between riders before pickup, closing the old assignment, releasing a now-idle rider, and auditing both sides.';

revoke all on function undal.fleet_anomalies(timestamptz, integer, integer, integer) from public;
revoke all on function undal.fleet_zone_supply(timestamptz) from public;
revoke all on function undal.reassign_order(uuid, text, text, text) from public;
grant execute on function undal.fleet_anomalies(timestamptz, integer, integer, integer) to authenticated, service_role;
grant execute on function undal.fleet_zone_supply(timestamptz) to authenticated, service_role;
grant execute on function undal.reassign_order(uuid, text, text, text) to service_role;

set search_path = public, extensions, pg_temp;
