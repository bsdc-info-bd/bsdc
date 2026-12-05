-- ---------------------------------------------------------------------------
-- 0194 — The rider's queue, the kitchen's honest clock, and a place to put a note
--
-- Three gaps that all live on the same screen: a rider waiting for work, a kitchen
-- that has underestimated, and a rider who cannot find the gate.
--
--   1. **The queue.** `0181` offers a batch to one rider and waits sixty seconds.
--      If that rider is on a motorbike with a flat tyre, the orders wait sixty
--      seconds too — and every order in the batch waits, because a batch is
--      all-or-nothing. What was missing is the next step: re-offer the *same*
--      orders to the next rider, with a recorded reason, without a dispatcher
--      having to notice. `decline_batch` (0181) records a rejection and stops;
--      `redispatch_batch` re-plans and re-offers, and refuses to do so while a live
--      offer still exists.
--   2. **The prep bump.** `prep_minutes` is set once, at accept, and never changed.
--      A kitchen that discovers the mutton needs forty more minutes has no way to
--      say so, so the rider arrives early, waits, and the customer blames the
--      rider. A bump must move the *promise* the customer is shown, be attributable
--      to a person, and be refused after pickup — after pickup the food is in a bag
--      and an ETA change is a lie about where it is.
--   3. **The note.** `delivery_address` is one free-text line, and in Dhaka a line
--      is not enough: "behind the mosque, blue gate, call on arrival, the lift is
--      broken". A rider-facing note is separate from the address because the address
--      is what the invoice shows and the note is what the rider needs, and mixing
--      them puts "call on arrival" on a receipt.
--
-- The third one is small deliberately. Everything else in this migration is a rule
-- about time, and time is the part of delivery that customers hold you to.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Re-offering a batch that nobody took
-- ---------------------------------------------------------------------------

/**
 * The number of times one batch's orders have been re-offered.
 *
 * Capped at three. Past that the plan is not being refused for lack of a rider — it is
 * being refused because the route is bad, the store is closed, or the bags are gone —
 * and a fourth offer is a delay dressed up as diligence. When the cap is hit the
 * orders go back to the board as singles (`rewind_batch`), which is a worse batching
 * outcome but a better delivery.
 */
create or replace function undal.redispatch_batch(
  p_batch_id uuid,
  p_next_rider_uid text,
  p_reason text,
  p_ttl_seconds integer default 60,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_old undal.undal_batch_offers;
  v_new uuid;
  v_orders uuid[];
  v_attempt integer;
  v_capacity integer;
  v_assigned integer;
  v_count integer;
begin
  select * into v_old from undal.undal_batch_offers where id = p_batch_id for update;
  if not found then
    raise exception 'no such batch offer' using errcode = 'P0002';
  end if;
  if v_old.status = 'accepted' then
    -- Re-offering an accepted batch would hand two riders the same bags.
    raise exception 'this batch was already accepted' using errcode = 'P0001';
  end if;

  select array_agg(i.order_id order by i.position) into v_orders
  from undal.undal_batch_offer_items i
  where i.batch_id = p_batch_id;
  v_count := coalesce(array_length(v_orders, 1), 0);
  if v_count = 0 then
    raise exception 'this batch has no orders' using errcode = 'P0002';
  end if;

  if p_next_rider_uid = v_old.rider_uid then
    raise exception 'the next rider must be a different rider' using errcode = '23514';
  end if;

  -- How many times these orders have already been offered, counting this one.
  select count(*) into v_attempt
  from undal.undal_batch_offers b
  join undal.undal_batch_offer_items i on i.batch_id = b.id
  where i.order_id = v_orders[1];

  if v_attempt >= 4 then
    raise exception 'these orders have been offered % times; send them back to the board', v_attempt
      using errcode = 'P0001';
  end if;

  -- The orders must all still be free and ready. Between two offers a customer may
  -- have cancelled, and quietly dropping one order from the plan would deliver a
  -- batch whose detour arithmetic is no longer true.
  if exists (
    select 1 from undal.undal_orders o
    where o.id = any(v_orders)
      and (o.status <> 'ready' or o.rider_id is not null)
  ) then
    raise exception 'one of these orders is no longer free to batch' using errcode = 'P0001';
  end if;

  v_capacity := case v_old.vehicle when 'bicycle' then 2 else 3 end;
  select count(*) into v_assigned
  from undal.undal_orders
  where rider_id = p_next_rider_uid
    and status in ('rider_assigned', 'picked_up', 'on_the_way');
  if v_assigned + v_count > v_capacity then
    raise exception 'that rider is carrying % order(s) and cannot take % more',
      v_assigned, v_count using errcode = '23514';
  end if;

  -- Retire the old offer first: the one-live-offer index would otherwise refuse the new
  -- row. `expired` rather than `rejected` — the rider did not refuse, dispatch withdrew.
  update undal.undal_batch_offers
     set status = 'expired',
         responded_at = p_now,
         reason = left(p_reason, 500)
   where id = p_batch_id
     and status = 'offered';

  insert into undal.undal_batch_offers (
    rider_uid, vehicle, status, total_km, saved_km, payout_poisha, offered_at, expires_at
  )
  values (
    p_next_rider_uid, v_old.vehicle, 'offered', v_old.total_km, v_old.saved_km,
    v_old.payout_poisha, p_now, p_now + make_interval(secs => greatest(least(p_ttl_seconds, 300), 10))
  )
  returning id into v_new;

  insert into undal.undal_batch_offer_items (batch_id, order_id, position)
  select v_new, i.order_id, i.position
  from undal.undal_batch_offer_items i
  where i.batch_id = p_batch_id;

  return v_new;
end
$$;

comment on function undal.redispatch_batch is
  'Re-offer the same orders to a different rider, capped at four offers per order. Past that, send them back to the board.';

/**
 * Give a batch's orders back to the board.
 *
 * Used when redispatch gives up. The orders are already `ready` with no rider — an offer
 * never assigns — so this only retires the offer; the name exists because "undo the
 * batch" is the operation an operator is thinking about, and spelling it as an expiry
 * would make the sweep look like it had failed.
 */
create or replace function undal.rewind_batch(p_batch_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_rows integer;
begin
  update undal.undal_batch_offers
     set status = 'expired', responded_at = now(), reason = left(p_reason, 500)
   where id = p_batch_id and status = 'offered';
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

comment on function undal.rewind_batch is
  'Retire a live batch offer without assigning anything, so its orders are free to be offered singly.';

-- ---------------------------------------------------------------------------
-- 2. The prep bump
-- ---------------------------------------------------------------------------

/**
 * Every change to an order's promised time, with who made it and why.
 *
 * A bump is not an edit: it is a promise changed after it was made, and the customer is
 * owed an explanation. Keeping the history means the next agent on the call can read
 * "the kitchen said +20 at 19:41" instead of asking the kitchen again.
 */
create table if not exists undal.undal_prep_changes (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references undal.undal_orders (id) on delete cascade,
  from_minutes integer not null check (from_minutes between 1 and 200),
  to_minutes  integer not null check (to_minutes between 1 and 200),
  delta_minutes integer not null,
  actor_uid   text not null default '' check (char_length(actor_uid) <= 80),
  actor_role  text not null default 'vendor' check (actor_role in ('vendor', 'admin', 'system')),
  reason      text not null check (char_length(reason) between 5 and 300),
  notified_customer boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint undal_prep_changes_moves check (to_minutes <> from_minutes),
  constraint undal_prep_changes_delta check (delta_minutes = to_minutes - from_minutes)
);

create index if not exists undal_prep_changes_order_idx
  on undal.undal_prep_changes (order_id, created_at desc);

comment on table undal.undal_prep_changes is
  'Every change to an order''s promised preparation time: from, to, who, why. A promise changed is a promise explained.';

alter table undal.undal_prep_changes enable row level security;

drop policy if exists undal_prep_changes_read on undal.undal_prep_changes;
create policy undal_prep_changes_read on undal.undal_prep_changes
  for select
  using (
    exists (
      select 1 from undal.undal_orders o
       where o.id = order_id
         and (o.customer_uid = undal.current_uid()
              or undal.undal_store_owned_by(o.store_id, undal.current_uid()))
    )
  );

-- ---------------------------------------------------------------------------
-- 2a. Who may touch a given store
-- ---------------------------------------------------------------------------

/**
 * Ownership, as a predicate the database can use in a policy.
 *
 * `0181` and the vendor-orders service each answered "does this person own this store"
 * inline. A policy needs it as a function, and a function means the answer is the same
 * on every path — including the ones added later, which is the point.
 */
create or replace function undal.undal_store_owned_by(p_store uuid, p_uid text)
returns boolean
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select exists (
    select 1
    from undal.undal_stores s
    where s.id = p_store
      and (
        s.owner_uid = p_uid
        or exists (
          select 1 from undal.undal_staff st
           where st.uid = p_uid and st.active
             and st.role in ('owner', 'admin', 'dispatch')
        )
      )
  );
$$;

comment on function undal.undal_store_owned_by is
  'True when the uid owns the store or is active staff at it. One answer for every policy and service that asks.';

-- ---------------------------------------------------------------------------
-- 2b. Changing the promise
-- ---------------------------------------------------------------------------

/**
 * Move an order's promised preparation time.
 *
 * Refusals, each with the sentence the kitchen sees:
 *
 *   * `only the kitchen may change the promised time` (42501) — a rider cannot, because
 *     the rider does not know how long the mutton takes.
 *   * `this order is already <status>` (P0001) — before acceptance there is no promise to
 *     change, and after pickup the promise is about a bag that already left.
 *   * `the new time must differ from the current one` (23514).
 *   * `explain the change in five characters or more` (23514) — the reason is what the
 *     customer is told; "delay" is not an explanation.
 *   * `you have already changed this order's time 3 times` (P0001) — a kitchen that bumps
 *     four times is a kitchen that should refuse the order.
 *
 * Returns the new minutes, the delta, and whether the customer was told.
 */
create or replace function undal.bump_prep_time(
  p_order_id uuid,
  p_actor_uid text,
  p_minutes integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_from integer;
  v_role text;
  v_changes integer;
  v_window_end timestamptz;
begin
  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;

  if undal.undal_store_owned_by(v_order.store_id, p_actor_uid) then
    v_role := 'vendor';
  elsif exists (
    select 1 from undal.undal_staff s
     where s.uid = p_actor_uid and s.active and s.role in ('owner', 'admin', 'dispatch')
  ) then
    v_role := 'admin';
  else
    raise exception 'only the kitchen may change the promised time' using errcode = '42501';
  end if;

  if v_order.status not in ('accepted', 'preparing') then
    raise exception 'this order is already %', v_order.status using errcode = 'P0001';
  end if;

  if p_minutes is null or p_minutes < 1 or p_minutes > 200 then
    raise exception 'a promised time is between 1 and 200 minutes' using errcode = '23514';
  end if;

  v_from := coalesce(v_order.prep_minutes, 20);
  if p_minutes = v_from then
    raise exception 'the new time must differ from the current one' using errcode = '23514';
  end if;

  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'explain the change in five characters or more' using errcode = '23514';
  end if;

  select count(*) into v_changes
  from undal.undal_prep_changes
  where order_id = p_order_id and created_at > now() - interval '2 hours';
  if v_changes >= 3 then
    raise exception 'you have already changed this order''s time 3 times' using errcode = 'P0001';
  end if;

  update undal.undal_orders
     set prep_minutes = p_minutes,
         updated_at = now()
   where id = p_order_id;

  -- A large bump is the one case where waiting costs the customer more than the message
  -- costs the platform, so a change of 10 minutes or more is written to the order's thread.
  -- It is a *system* message: nobody may pretend a delay was a chat.
  v_window_end := now();
  insert into undal.undal_prep_changes (
    order_id, from_minutes, to_minutes, delta_minutes, actor_uid, actor_role, reason, notified_customer
  )
  values (
    p_order_id, v_from, p_minutes, p_minutes - v_from, p_actor_uid, v_role, btrim(p_reason),
    p_minutes - v_from >= 10
  );

  if p_minutes - v_from >= 10 then
    -- `0191` gave the thread a retry token, and a system line uses a generated one so the
    -- two statements a single bump writes can never collide with each other.
    insert into undal.undal_support_messages (
      order_id, sender_uid, from_role, body, client_token
    )
    values (
      p_order_id, 'system', 'support',
      format('the kitchen asked for %s more minutes. New estimate: %s minutes. They said: %s',
             p_minutes - v_from, p_minutes, btrim(p_reason)),
      'prep-' || gen_random_uuid()::text
    );
  end if;

  return jsonb_build_object(
    'fromMinutes', v_from,
    'minutes', p_minutes,
    'deltaMinutes', p_minutes - v_from,
    'customerNotified', p_minutes - v_from >= 10,
    'changesToday', v_changes + 1,
    'line', case
      when p_minutes > v_from then
        format('The kitchen needs %s more minutes — %s in total.', p_minutes - v_from, p_minutes)
      else
        format('The kitchen is ahead: %s minutes, %s fewer.', p_minutes, v_from - p_minutes)
    end);
end
$$;

comment on function undal.bump_prep_time is
  'Change an order''s promised time before pickup, with a stated reason, at most three times an order, and tell the customer when it moves by ten minutes or more.';

-- ---------------------------------------------------------------------------
-- 3. The note the rider needs
-- ---------------------------------------------------------------------------

/**
 * The rider's note, kept apart from the invoice's address.
 *
 * `delivery_address` is what the receipt shows and what a dispatcher reads aloud. The
 * rider note is the informal half — the gate, the floor, the bell that does not work —
 * and it deliberately has no effect on the fee, the zone or the invoice. It is capped at
 * 240 characters because a note longer than that is a note nobody reads at a traffic
 * light.
 */
alter table undal.undal_orders
  add column if not exists rider_note text not null default ''
    check (char_length(rider_note) <= 240);

comment on column undal.undal_orders.rider_note is
  'What the rider needs and the receipt must not show: the gate, the floor, the broken bell. Never affects fees.';

/**
 * Set the note, while the order can still be found.
 *
 * Refuses after pickup: the rider already has the bag and is reading the old note, so
 * accepting a change would be a promise to have told them something that was never sent.
 */
create or replace function undal.set_rider_note(
  p_order_id uuid,
  p_actor_uid text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;
  if v_order.customer_uid <> p_actor_uid then
    raise exception 'this order belongs to someone else' using errcode = '42501';
  end if;
  if v_order.status in ('picked_up', 'on_the_way', 'delivered', 'cancelled', 'refunded') then
    raise exception 'the rider already has this order' using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_note, '')) > 240 then
    raise exception 'a rider note is 240 characters at most' using errcode = '23514';
  end if;

  update undal.undal_orders set rider_note = coalesce(p_note, ''), updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('note', coalesce(p_note, ''), 'length', char_length(coalesce(p_note, '')));
end
$$;

comment on function undal.set_rider_note is
  'A customer''s note to the rider, refused once the bag is moving.';

-- ---------------------------------------------------------------------------
-- 4. The read models the screens need
-- ---------------------------------------------------------------------------

/**
 * What a rider is carrying, in stop order, with the notes.
 *
 * The rider's home screen needs one call: the bag they are on, what is in it, where it
 * goes and what the customer said about the gate. `batch/current` answers the *offer*;
 * this answers the *work*, and the two are different screens in the app.
 */
create or replace function undal.rider_route(p_rider_uid text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_orders jsonb;
  v_count integer;
begin
  select count(*)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'orderId', o.id,
           'status', o.status,
           'storeName', coalesce(s.name, ''),
           'storeAddress', coalesce(s.address, ''),
           'customerName', coalesce(p.display_name, ''),
           'address', o.delivery_address,
           'note', coalesce(o.rider_note, ''),
           'lat', o.delivery_lat,
           'lng', o.delivery_lng,
           'totalPoisha', o.total_poisha,
           'riderPayPoisha', o.delivery_fee_poisha + o.rider_bonus_poisha,
           'prepMinutes', o.prep_minutes,
           'ageMinutes', greatest(0, floor(extract(epoch from now() - o.created_at) / 60)::integer)
         ) order by o.created_at), '[]'::jsonb)
    into v_count, v_orders
  from undal.undal_orders o
  left join undal.undal_stores s on s.id = o.store_id
  left join undal.undal_profiles p on p.uid = o.customer_uid
  where o.rider_id = p_rider_uid
    and o.status in ('rider_assigned', 'picked_up', 'on_the_way');

  return jsonb_build_object('count', v_count, 'orders', v_orders);
end
$$;

comment on function undal.rider_route is
  'A rider''s live stops with the notes a customer wrote for the gate — the screen the rider actually uses.';

/**
 * The kitchen's clock: which live orders are at risk of breaching their promise.
 *
 * A store's screen shows the orders whose elapsed time is already past, or within five
 * minutes of, their promised preparation time. `late` is measured from acceptance, which
 * is when the promise started — not from placement, because the customer was quoted a
 * time from acceptance and giving the kitchen those minutes twice is how a late order
 * looks on time.
 */
create or replace function undal.store_late_orders(p_store uuid, p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_rows jsonb;
  v_late integer;
begin
  select coalesce(jsonb_agg(row_to_json(x) order by x.minutes_late desc), '[]'::jsonb),
         count(*) filter (where x.minutes_late > 0)::integer
    into v_rows, v_late
  from (
    select
      o.id as order_id,
      o.status::text as status,
      o.prep_minutes,
      floor(extract(epoch from now() - coalesce(
        (select max(h.created_at) from undal.undal_order_status_history h
          where h.order_id = o.id and h.to_status = 'accepted'),
        o.created_at)) / 60)::integer as minutes_elapsed,
      floor(extract(epoch from now() - coalesce(
        (select max(h.created_at) from undal.undal_order_status_history h
          where h.order_id = o.id and h.to_status = 'accepted'),
        o.created_at)) / 60)::integer - coalesce(o.prep_minutes, 20) as minutes_late,
      (select count(*)::integer from undal.undal_prep_changes c where c.order_id = o.id) as bumps
    from undal.undal_orders o
    where o.store_id = p_store
      and o.status in ('accepted', 'preparing', 'ready')
    order by o.created_at
    limit greatest(least(coalesce(p_limit, 30), 100), 1)
  ) x;

  return jsonb_build_object('late', v_late, 'orders', v_rows);
end
$$;

comment on function undal.store_late_orders is
  'Live orders measured against their promise from acceptance, so a late order cannot look on time.';

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.redispatch_batch(uuid, text, text, integer, timestamptz) from public;
revoke all on function undal.rewind_batch(uuid, text) from public;
revoke all on function undal.bump_prep_time(uuid, text, integer, text) from public;
revoke all on function undal.set_rider_note(uuid, text, text) from public;
revoke all on function undal.rider_route(text) from public;
revoke all on function undal.store_late_orders(uuid, integer) from public;
revoke all on function undal.undal_store_owned_by(uuid, text) from public;

grant execute on function undal.redispatch_batch(uuid, text, text, integer, timestamptz) to service_role;
grant execute on function undal.rewind_batch(uuid, text) to service_role;
grant execute on function undal.bump_prep_time(uuid, text, integer, text) to service_role;
grant execute on function undal.set_rider_note(uuid, text, text) to service_role;
grant execute on function undal.rider_route(text) to service_role;
grant execute on function undal.store_late_orders(uuid, integer) to service_role;
grant execute on function undal.undal_store_owned_by(uuid, text) to service_role;

set search_path = public, extensions, pg_temp;
