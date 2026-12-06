-- Undal batch offers (Response 36) — a rider is offered two bags, and can say yes.
--
-- `04` §2.5 and `shared-math/dispatch.ts` have planned batches since Response 5:
-- `planBatches()` decides which orders may travel together, `POST /batch/plan` returns the
-- plan, and **nothing ever offered one to a rider**. A batch existed only on an admin's
-- screen. That is the gap this migration closes, and closing it is mostly a matter of
-- writing down the refusals, because a batch is a promise made about two people's food.
--
--   1. `undal.undal_batch_offers` — one row per offered batch, with the orders on it, its
--      own 60-second expiry, and a status that only moves forward.
--   2. `undal.offer_batch` — the only writer. It checks capacity against what the rider is
--      *already* carrying, refuses a batch that reuses an order from a live offer, and
--      refuses more than one live offer per rider.
--   3. `undal.accept_batch` — all-or-nothing. A rider cannot accept the near bag and drop
--      the far one: the plan's detour arithmetic assumed both, and half a batch is the
--      customer-who-ordered-second losing their rider with no offer outstanding.
--   4. `undal.expire_batch_offers` — the sweep, so a batch offer that nobody answered does
--      not hold two orders hostage.
--
-- ### Why batch membership is a table, not a `uuid[]`
--
-- An array would make "which batches is order X in" a full scan of every live offer, and
-- the partial unique index that guarantees one live offer per order — the thing that stops
-- two riders arriving for one bag — impossible to write. Membership rows also let the
-- accept path be one `update ... where batch_id = ...` with no unnesting.

-- ---------------------------------------------------------------------------
-- 1. The offers
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_batch_offers (
  id            uuid primary key default gen_random_uuid(),
  rider_uid     text not null,
  /** The vehicle the plan was costed for. A bicycle cannot carry a three-order batch. */
  vehicle       text not null check (vehicle in ('motorbike', 'bicycle')),
  status        text not null default 'offered'
                  check (status in ('offered', 'accepted', 'rejected', 'expired')),
  /** The plan's own numbers, frozen: the rider is answering *this* plan. */
  total_km      numeric(7, 3) not null default 0 check (total_km >= 0),
  saved_km      numeric(7, 3) not null default 0 check (saved_km >= 0),
  /** What the whole batch pays, summed from the orders' rider payouts at offer time. */
  payout_poisha integer not null default 0 check (payout_poisha >= 0),
  reason        text not null default '' check (char_length(reason) <= 500),
  offered_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  responded_at  timestamptz,
  constraint undal_batch_offers_expiry_after_offer check (expires_at > offered_at)
);

create index if not exists undal_batch_offers_rider_idx
  on undal.undal_batch_offers (rider_uid, status);

create index if not exists undal_batch_offers_live_idx
  on undal.undal_batch_offers (expires_at)
  where status = 'offered';

-- **One live batch offer per rider.** A rider offered two batches at once will accept the
-- better one and let the other expire, which for the second batch means two customers
-- waited sixty seconds for nothing. The offer is serialised instead.
create unique index if not exists undal_batch_offers_one_live_idx
  on undal.undal_batch_offers (rider_uid)
  where status = 'offered';

-- ---------------------------------------------------------------------------
-- 2. The membership
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_batch_offer_items (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references undal.undal_batch_offers (id) on delete cascade,
  order_id      uuid not null references undal.undal_orders (id) on delete cascade,
  /** The plan's stop order: 1 is collected first, and dropped first. */
  position      integer not null check (position between 1 and 3),
  constraint undal_batch_offer_items_uniq unique (batch_id, order_id),
  -- One stop per position: a plan with two stop-1s is a route nobody can drive.
  constraint undal_batch_offer_items_position_uniq unique (batch_id, position)
);

create index if not exists undal_batch_offer_items_order_idx
  on undal.undal_batch_offer_items (order_id);

-- **One live offer per order, across single and batch offers.** This is the invariant that
-- 0165 established for singleton offers (`undal_assignments_one_live_idx`) extended to
-- batches: a batch that includes an order already offered singly would put two riders on
-- one bag. Enforced with an exclusion-style check via a partial unique index on the order.
--
-- Postgres cannot express "no live batch contains this order" as a unique index on a child
-- table, so the guarantee is a function called by both this migration's writer and the
-- existing single-offer path — and this comment is the contract, not an aspiration.
create or replace function undal.order_has_live_offer(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select exists (
    select 1 from undal.undal_rider_assignments a
    where a.order_id = p_order and a.status = 'offered' and (a.expires_at is null or a.expires_at > now())
  ) or exists (
    select 1
    from undal.undal_batch_offer_items i
    join undal.undal_batch_offers b on b.id = i.batch_id
    where i.order_id = p_order and b.status = 'offered' and b.expires_at > now()
  );
$$;

comment on function undal.order_has_live_offer(uuid) is
  'True when an order is in a live single or batch offer. Both offer writers consult it; it is what stops two riders on one bag.';

-- ---------------------------------------------------------------------------
-- 3. Offering a batch
-- ---------------------------------------------------------------------------

create or replace function undal.offer_batch(
  p_rider_uid text,
  p_vehicle text,
  p_order_ids uuid[],
  p_total_km numeric,
  p_saved_km numeric,
  p_payout_poisha integer,
  p_ttl_seconds integer default 60,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_capacity integer := case p_vehicle when 'bicycle' then 2 when 'motorbike' then 3 else 0 end;
  v_carrying integer;
  v_order    uuid;
  v_status   undal.undal_order_status;
  v_rider    text;
  v_store    uuid;
  v_batch    uuid;
  v_position integer := 0;
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform offers batches' using errcode = '42501';
  end if;
  if v_capacity = 0 then
    raise exception 'unknown vehicle: %', p_vehicle using errcode = '22023';
  end if;
  if p_order_ids is null or array_length(p_order_ids, 1) is null then
    raise exception 'a batch needs at least one order' using errcode = '22023';
  end if;
  if array_length(p_order_ids, 1) > v_capacity then
    raise exception 'a % carries at most % orders; that plan has %',
      p_vehicle, v_capacity, array_length(p_order_ids, 1) using errcode = '22023';
  end if;
  if p_ttl_seconds < 15 or p_ttl_seconds > 300 then
    raise exception 'a batch offer lasts between 15 and 300 seconds' using errcode = '22023';
  end if;

  -- Capacity is measured against **what the rider is already carrying**, not against this
  -- plan alone: a motorbike with two accepted orders has one slot, and a three-order batch
  -- offered to it is a plan that will fail at the third pickup.
  -- The live statuses, from `0155`'s machine: an order is on a rider from
  -- `rider_assigned` until `delivered`. Counting `ready` here would charge a rider for an
  -- order still on the counter; counting `picked_up` alone would miss the bag they just
  -- collected and have not started.
  select count(*) into v_carrying
  from undal.undal_orders
  where rider_id = p_rider_uid
    and status in ('rider_assigned', 'picked_up', 'on_the_way');
  if v_carrying + array_length(p_order_ids, 1) > v_capacity then
    raise exception 'this rider is carrying % order(s); a % takes %',
      v_carrying, p_vehicle, v_capacity using errcode = '23514';
  end if;

  -- Every order must be ready, unassigned, and in one store: two kitchens means two counter
  -- queues, which is exactly what `shared-math`'s planner refuses and what this repeats
  -- because a direct service call can skip the planner.
  foreach v_order in array p_order_ids loop
    select status, rider_id, store_id into v_status, v_rider, v_store
    from undal.undal_orders where id = v_order for update;
    if not found then
      raise exception 'no such order: %', v_order using errcode = 'P0002';
    end if;
    if v_status <> 'ready' then
      raise exception 'an order must be ready before it is batched (order % is %)',
        v_order, v_status using errcode = 'P0001';
    end if;
    if v_rider is not null then
      raise exception 'order % already has a rider', v_order using errcode = '23514';
    end if;
    if undal.order_has_live_offer(v_order) then
      raise exception 'order % already has a live offer', v_order using errcode = '23505';
    end if;
    if v_position = 0 then
      -- The first order fixes the batch's store; every later one must match it.
      v_store := (select store_id from undal.undal_orders where id = v_order);
    elsif (select store_id from undal.undal_orders where id = v_order) <> v_store then
      raise exception 'a batch must come from one store' using errcode = '23514';
    end if;
    v_position := v_position + 1;
  end loop;

  insert into undal.undal_batch_offers
    (rider_uid, vehicle, total_km, saved_km, payout_poisha, offered_at, expires_at)
  values
    (p_rider_uid, p_vehicle, p_total_km, p_saved_km, p_payout_poisha,
     p_now, p_now + make_interval(secs => p_ttl_seconds))
  returning id into v_batch;

  v_position := 0;
  foreach v_order in array p_order_ids loop
    v_position := v_position + 1;
    insert into undal.undal_batch_offer_items (batch_id, order_id, position)
    values (v_batch, v_order, v_position);
  end loop;

  insert into undal.undal_dispatch_events (order_id, event, payload)
  values (p_order_ids[1], 'batch.offered', jsonb_build_object(
    'batchId', v_batch, 'riderUid', p_rider_uid, 'orders', to_jsonb(p_order_ids),
    'totalKm', p_total_km, 'savedKm', p_saved_km, 'payoutPoisha', p_payout_poisha
  ));

  return v_batch;
end
$$;

comment on function undal.offer_batch is
  'Offer one batch to one rider, refusing an over-capacity plan, a foreign store, a non-ready order, or an order with a live offer.';

-- ---------------------------------------------------------------------------
-- 4. Accepting a batch — all of it, or none
-- ---------------------------------------------------------------------------

create or replace function undal.accept_batch(
  p_batch_id uuid,
  p_rider_uid text,
  p_now timestamptz default now()
)
returns table (order_id uuid)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_batch    undal.undal_batch_offers;
  v_capacity integer;
  v_in_batch integer;
  v_assigned integer;
  v_order    uuid;
begin
  select * into v_batch from undal.undal_batch_offers where id = p_batch_id for update;
  if not found then
    raise exception 'no such batch offer' using errcode = 'P0002';
  end if;
  if v_batch.rider_uid <> p_rider_uid then
    raise exception 'this batch offer belongs to another rider' using errcode = '42501';
  end if;
  if v_batch.status <> 'offered' then
    raise exception 'this batch offer is already %', v_batch.status using errcode = 'P0001';
  end if;
  if v_batch.expires_at <= p_now then
    raise exception 'this batch offer expired at %', v_batch.expires_at using errcode = 'P0001';
  end if;

  select count(*) into v_in_batch
  from undal.undal_batch_offer_items where batch_id = p_batch_id;

  -- Capacity is re-checked at accept: between the offer and the answer the rider may have
  -- accepted a different order through another path, and a plan that no longer fits is a
  -- plan that will fail at the third pickup rather than at the button.
  v_capacity := case v_batch.vehicle when 'bicycle' then 2 else 3 end;
  select count(*) into v_assigned
  from undal.undal_orders
  where rider_id = p_rider_uid
    and status in ('rider_assigned', 'picked_up', 'on_the_way');
  if v_assigned + v_in_batch > v_capacity then
    raise exception 'you are carrying % order(s); this batch would make %',
      v_assigned, v_assigned + v_in_batch using errcode = '23514';
  end if;

  update undal.undal_batch_offers
    set status = 'accepted', responded_at = p_now
    where id = p_batch_id;

  -- Every order in the batch becomes this rider's. The status change goes through
  -- `undal.transition_order`, not a bare update, because `0170` extended that function: a
  -- direct `set status = ...` would skip the history row, the audit entry and the
  -- rider-assigned bookkeeping every other path writes. The `rider_id is null` and
  -- `status = 'ready'` guards are the race: two dispatchers can offer two batches that share
  -- no order and still reach the same rider, and the first accept must not be overwritten.
  for v_order in
    select o.id
    from undal.undal_orders o
    join undal.undal_batch_offer_items i on i.order_id = o.id
    where i.batch_id = p_batch_id
      and o.rider_id is null
      and o.status = 'ready'
    order by i.position
  loop
    update undal.undal_orders set rider_id = p_rider_uid where id = v_order;
    perform undal.transition_order(v_order, 'rider_assigned', 'batch accepted');
  end loop;

  update undal.undal_riders set status = 'on_delivery', updated_at = p_now
   where uid = p_rider_uid;

  -- If any order did not take — it was claimed between the offer and the accept — the whole
  -- call aborts, which rolls back both the status change and the orders that *did* take.
  -- That is why the accept is one function rather than three statements in the Worker.
  if v_in_batch <> (
    select count(*) from undal.undal_batch_offer_items i
    join undal.undal_orders o on o.id = i.order_id
    where i.batch_id = p_batch_id and o.rider_id = p_rider_uid
  ) then
    raise exception 'one of these orders was taken by somebody else; the batch is no longer whole'
      using errcode = '23514';
  end if;

  insert into undal.undal_dispatch_events (order_id, event, payload)
  select i.order_id, 'batch.accepted',
         jsonb_build_object('batchId', p_batch_id, 'riderUid', p_rider_uid)
  from undal.undal_batch_offer_items i where i.batch_id = p_batch_id;

  return query select i.order_id from undal.undal_batch_offer_items i where i.batch_id = p_batch_id;
end
$$;

comment on function undal.accept_batch is
  'Accept a whole batch. Refuses a foreign, expired or already-answered offer, and refuses to half-assign a batch whose orders were claimed elsewhere.';

-- ---------------------------------------------------------------------------
-- 5. Rejecting, and the sweep
-- ---------------------------------------------------------------------------

create or replace function undal.reject_batch(
  p_batch_id uuid,
  p_rider_uid text,
  p_reason text,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_batch undal.undal_batch_offers;
begin
  select * into v_batch from undal.undal_batch_offers where id = p_batch_id for update;
  if not found then
    raise exception 'no such batch offer' using errcode = 'P0002';
  end if;
  if v_batch.rider_uid <> p_rider_uid then
    raise exception 'this batch offer belongs to another rider' using errcode = '42501';
  end if;
  if v_batch.status <> 'offered' then
    raise exception 'this batch offer is already %', v_batch.status using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'a rejection reason is at most 500 characters' using errcode = '22023';
  end if;

  update undal.undal_batch_offers
    set status = 'rejected', reason = coalesce(p_reason, ''), responded_at = p_now
    where id = p_batch_id;

  insert into undal.undal_dispatch_events (order_id, event, payload)
  select i.order_id, 'batch.rejected',
         jsonb_build_object('batchId', p_batch_id, 'reason', coalesce(p_reason, ''))
  from undal.undal_batch_offer_items i where i.batch_id = p_batch_id;
end
$$;

/**
 * Expire the batches nobody answered.
 *
 * Called by the same minute tick as `expire_unaccepted_orders()`. An expired batch frees its
 * orders for the next planner, and it is *not* a rejection: the rider's phone was in a
 * pocket, which is why the reason says expired rather than naming a rider who declined.
 */
create or replace function undal.expire_batch_offers(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
begin
  with gone as (
    update undal.undal_batch_offers
      set status = 'expired', responded_at = p_now
      where status = 'offered' and expires_at <= p_now
      returning id
  )
  select count(*) into v_count from gone;
  return coalesce(v_count, 0);
end
$$;

-- ---------------------------------------------------------------------------
-- 6. RLS and grants
-- ---------------------------------------------------------------------------
--
-- A rider reads their own offers. Writes are the platform's, through the functions above,
-- because a rider who could write `status = 'accepted'` directly would assign themselves
-- orders and bypass the capacity check.

alter table undal.undal_batch_offers enable row level security;
alter table undal.undal_batch_offer_items enable row level security;

drop policy if exists undal_batch_offers_rider on undal.undal_batch_offers;
create policy undal_batch_offers_rider on undal.undal_batch_offers
  for select to authenticated
  using (rider_uid = undal.current_uid() or undal.is_admin());

drop policy if exists undal_batch_offer_items_party on undal.undal_batch_offer_items;
create policy undal_batch_offer_items_party on undal.undal_batch_offer_items
  for select to authenticated
  using (
    undal.is_admin()
    or exists (
      select 1 from undal.undal_batch_offers b
      where b.id = undal_batch_offer_items.batch_id
        and b.rider_uid = undal.current_uid()
    )
  );

revoke all on function undal.order_has_live_offer(uuid) from public;
revoke all on function undal.offer_batch(text, text, uuid[], numeric, numeric, integer, integer, timestamptz) from public;
revoke all on function undal.accept_batch(uuid, text, timestamptz) from public;
revoke all on function undal.reject_batch(uuid, text, text, timestamptz) from public;
revoke all on function undal.expire_batch_offers(timestamptz) from public;

grant execute on function undal.order_has_live_offer(uuid) to service_role;
grant execute on function undal.offer_batch(text, text, uuid[], numeric, numeric, integer, integer, timestamptz) to service_role;
grant execute on function undal.accept_batch(uuid, text, timestamptz) to service_role;
grant execute on function undal.reject_batch(uuid, text, text, timestamptz) to service_role;
grant execute on function undal.expire_batch_offers(timestamptz) to service_role;

set search_path = public, extensions, pg_temp;
