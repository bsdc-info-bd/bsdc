-- A batch comes from one kitchen (Response 47) — the guard `0181` wrote but could not fire.
--
-- `0181`'s `offer_batch` refuses a batch that crosses two stores. It says so in its comment, in
-- its `comment on function`, and in the proof written beside it. It never did.
--
-- The loop reads each order's store into `v_store`:
--
--     select status, rider_id, store_id into v_status, v_rider, v_store ...
--
-- and then, a few lines later, asks whether *that same order's* store differs from `v_store`.
-- It is comparing a value with itself, so the branch is unreachable and a two-kitchen batch is
-- accepted like any other. The first-order branch that assigns `v_store` is a no-op for the
-- same reason: it writes the value the SELECT just wrote.
--
-- ### Why it matters enough to fix rather than note
--
-- A batch is one rider with one set of bags. Two kitchens means two counter queues, two prep
-- times and two collections, and the fare the rider accepted was priced for one trip. Everything
-- downstream inherits the assumption: `planBatches` in `shared-math` rejects a different store
-- with `different_store`, and `0210`'s run sheet opens **one** pickup stop for the whole batch
-- because every order in it came from the same kitchen. A batch that quietly crosses two stores
-- produces a sheet that sends a rider to one counter for two counters' worth of food.
--
-- The planner would not build such a batch, which is why this went unnoticed: the guard exists
-- for the caller that bypasses the planner, and nothing exercised that path.
--
-- ### How this was found
--
-- `prove-batch-offers.sql` asserts the refusal. It was written in Response 36 and registered in
-- no workflow, so it had never been executed against a database until Response 47 ran every
-- proof in `undal/supabase/checks` locally. The proof was right; it had never been asked.
--
-- This migration redefines the function rather than editing `0181`, because `0181` has already
-- been applied and a migration ledger does not re-run a file whose name it recognises.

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
  v_batch_store uuid;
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
    -- The first order fixes the batch's store and every later one must match it. `v_store`
    -- cannot hold that: the SELECT above writes the *current* order's store into it on every
    -- pass, so comparing an order's store with `v_store` compares it with itself and the guard
    -- never fires. A second variable, written once, is the whole fix.
    if v_batch_store is null then
      v_batch_store := v_store;
    elsif v_store <> v_batch_store then
      raise exception 'a batch must come from one store (order % is from %, the batch is from %)',
        v_order, v_store, v_batch_store using errcode = '23514';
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
  'Offer one batch to one rider, refusing an over-capacity plan, a second kitchen, a non-ready order, or an order with a live offer.';

set search_path = public, extensions, pg_temp;
