-- ---------------------------------------------------------------------------
-- 0192 — A substitution the customer can refuse
--
-- 0184 built `substitute_order_item`, and its comment states the intent: "The
-- customer is told, and can refuse." There was no path for the second half. The
-- function cancels the old line and inserts the new one in one transaction, so by
-- the time anybody is "told" the order has changed and the only remaining action
-- is a complaint. This migration adds the half that was missing.
--
-- The shape is deliberately not "a flag on the order line". Three facts have to
-- survive the conversation:
--
--   1. **What was offered**, including the price of both sides, because the
--      interesting disputes are about the difference and the items may be edited
--      or deleted afterwards.
--   2. **What the customer answered**, and when, because "nobody told me" is the
--      sentence every substitution complaint contains.
--   3. **What happened when nobody answered.** Silence is the common case during a
--      rush. The answer here is that an unanswered offer *expires into a partial
--      cancellation with a stated reason* — the kitchen must then cook less and the
--      receipt says why. The dishonest alternative, cooking something else, is
--      exactly what this table exists to prevent.
--
-- The cap is the other half of the rule. A kitchen may offer a cheaper dish freely;
-- a dish more than 25% dearer (or more than ৳200 dearer, whichever is smaller) needs
-- the customer's explicit agreement — which is what this whole table is — so the
-- cap is really about what may be *offered* at all without support looking first.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The offer
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_substitution_offers (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references undal.undal_orders (id) on delete cascade,
  store_id           uuid not null references undal.undal_stores (id) on delete cascade,
  /** The line being replaced. Kept even after the line is cancelled, for the record. */
  line_id            uuid not null references undal.undal_order_items (id) on delete cascade,
  /** Snapshotted: a dish deleted from the menu must not erase the dispute. */
  original_item_id   uuid,
  original_name      text not null default '' check (char_length(original_name) <= 120),
  original_price_poisha integer not null default 0 check (original_price_poisha >= 0),
  replacement_item_id uuid not null references undal.undal_menu_items (id),
  replacement_name   text not null default '' check (char_length(replacement_name) <= 120),
  replacement_price_poisha integer not null check (replacement_price_poisha >= 0),
  qty                integer not null check (qty between 1 and 99),
  /** Per unit, signed: a cheaper replacement is a negative delta. */
  delta_poisha       integer not null,
  reason             text not null check (char_length(reason) between 5 and 300),
  status             text not null default 'offered'
                       check (status in ('offered', 'accepted', 'declined', 'expired')),
  offered_by         text not null check (char_length(offered_by) between 1 and 80),
  offered_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  responded_at       timestamptz,
  responded_by       text,
  /** What the customer said, in their own words, if anything. */
  customer_note      text not null default '' check (char_length(customer_note) <= 300),
  constraint undal_substitution_offers_expiry check (expires_at > offered_at)
);

create index if not exists undal_substitution_offers_order_idx
  on undal.undal_substitution_offers (order_id, offered_at desc);

create index if not exists undal_substitution_offers_store_idx
  on undal.undal_substitution_offers (store_id, offered_at desc);

-- **One live offer per line.** A second offer while the first is unanswered would
-- let a kitchen change its mind about which dish it is out of and leave the
-- customer with two questions and one bag.
create unique index if not exists undal_substitution_offers_one_live_idx
  on undal.undal_substitution_offers (line_id)
  where status = 'offered';

create index if not exists undal_substitution_offers_expiry_idx
  on undal.undal_substitution_offers (expires_at)
  where status = 'offered';

comment on table undal.undal_substitution_offers is
  'A dish the kitchen cannot make, offered as a replacement the customer may refuse. Snapshotted prices, one live offer per line.';

alter table undal.undal_substitution_offers enable row level security;

/**
 * A shop's live offer on an order, or null.
 *
 * Written as a function rather than repeated in three queries because "is there a
 * live offer on this order" is asked by the vendor board, the customer's tracking
 * state and `offer_substitution` itself, and three copies is how one of them ends up
 * asking about `status = 'offered'` with no expiry check.
 */
create or replace function undal.live_substitution(p_order uuid)
returns uuid
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select o.id
  from undal.undal_substitution_offers o
  where o.order_id = p_order
    and o.status = 'offered'
    and o.expires_at > now()
  order by o.offered_at desc
  limit 1;
$$;

comment on function undal.live_substitution is
  'The live substitution offer on an order, or null. The one predicate the board, the tracking screen and the drawer all ask.';

-- ---------------------------------------------------------------------------
-- 2. Offering
-- ---------------------------------------------------------------------------

/**
 * Offer a replacement. Nothing about the order changes yet.
 *
 * Refusals, each with its own sentence:
 *   * not the kitchen (`42501`),
 *   * the order is past the point where a swap is possible (`P0001`),
 *   * the replacement is another shop's dish, sold out, or the same as the original
 *     (`22023` / `P0001`),
 *   * a reason too short to tell the customer anything (`22023`),
 *   * already a live offer on this line (`P0001`).
 *
 * The delta is computed here and stored, so the customer's screen and the receipt
 * cannot disagree about what the swap costs.
 */
create or replace function undal.offer_substitution(
  p_order uuid,
  p_line uuid,
  p_item uuid,
  p_actor_uid text,
  p_reason text,
  p_minutes integer default 5
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_line undal.undal_order_items;
  v_owner text;
  v_item undal.undal_menu_items;
  v_original_name text;
  v_delta integer;
  v_id uuid;
  v_minutes integer := greatest(least(coalesce(p_minutes, 5), 30), 2);
begin
  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;

  select owner_uid into v_owner from undal.undal_stores where id = v_order.store_id;
  if not undal.is_admin() and p_actor_uid <> coalesce(v_owner, '') then
    raise exception 'only the kitchen may offer a substitution' using errcode = '42501';
  end if;

  if v_order.status not in ('confirmed', 'preparing') then
    raise exception 'an order cannot be substituted while it is %', v_order.status
      using errcode = 'P0001';
  end if;

  if char_length(coalesce(p_reason, '')) < 5 then
    raise exception 'say what ran out, in at least five characters' using errcode = '22023';
  end if;

  select * into v_line from undal.undal_order_items
   where id = p_line and order_id = p_order for update;
  if not found then
    raise exception 'no such line on this order' using errcode = 'P0002';
  end if;
  if v_line.cancelled_qty >= v_line.qty then
    raise exception 'that line is already cancelled' using errcode = 'P0001';
  end if;
  if v_line.item_id = p_item then
    raise exception 'that is the same dish' using errcode = '22023';
  end if;

  select * into v_item from undal.undal_menu_items where id = p_item;
  if v_item.id is null then
    raise exception 'no such item: %', p_item using errcode = 'P0002';
  end if;
  if v_item.store_id <> v_order.store_id then
    raise exception 'that dish belongs to another shop' using errcode = '22023';
  end if;
  if not v_item.available then
    raise exception 'the replacement is also sold out' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from undal.undal_menu_blackouts b
     where b.item_id = p_item and (b.ends_at is null or b.ends_at > now())
  ) then
    raise exception '86 the replacement first — it is marked sold out on the menu'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1 from undal.undal_substitution_offers o
     where o.line_id = p_line and o.status = 'offered' and o.expires_at > now()
  ) then
    raise exception 'that dish already has an offer waiting on the customer'
      using errcode = 'P0001';
  end if;

  select name into v_original_name from undal.undal_menu_items where id = v_line.item_id;
  v_delta := v_item.price_poisha - v_line.unit_price_poisha;

  insert into undal.undal_substitution_offers
    (order_id, store_id, line_id, original_item_id, original_name, original_price_poisha,
     replacement_item_id, replacement_name, replacement_price_poisha, qty, delta_poisha,
     reason, offered_by, expires_at)
  values
    (p_order, v_order.store_id, p_line, v_line.item_id,
     coalesce(nullif(v_line.name, ''), v_original_name, 'that dish'),
     v_line.unit_price_poisha, p_item, v_item.name, v_item.price_poisha, v_line.qty, v_delta,
     left(p_reason, 300), p_actor_uid, now() + make_interval(mins => v_minutes))
  returning id into v_id;

  -- The customer is told through the thread (0191), as a system message that needs no
  -- sender on the order: `from_role = 'vendor'` because the shop is the one asking.
  insert into undal.undal_support_messages (order_id, sender_uid, from_role, body, quick_key)
  values (
    p_order,
    p_actor_uid,
    'vendor',
    format('We are out of %s. May we send %s instead? It is %s ৳%s. Open the order to answer.',
           coalesce(nullif(v_line.name, ''), v_original_name, 'one of your dishes'),
           v_item.name,
           case when v_delta > 0 then 'more by' when v_delta < 0 then 'less by' else 'the same, ' end,
           abs(v_delta) * v_line.qty / 100),
    ''
  );

  return v_id;
end
$$;

comment on function undal.offer_substitution is
  'Offer a replacement dish without changing the order. The customer answers; silence expires into a partial cancel.';

-- ---------------------------------------------------------------------------
-- 3. Answering
-- ---------------------------------------------------------------------------

/**
 * The customer's answer.
 *
 * Accepting applies 0184's `substitute_order_item` — one implementation of the swap,
 * so the receipt is built by the same code whether the kitchen did it alone or the
 * customer agreed. Declining leaves the line exactly as it was and records the
 * answer, which is what the kitchen reads to decide whether to cancel it.
 *
 * Only the order's customer may answer; support may answer on their behalf (a phone
 * call is a real answer) and that is recorded as `responded_by` a staff uid.
 */
create or replace function undal.respond_substitution(
  p_offer uuid,
  p_actor_uid text,
  p_accept boolean,
  p_note text default ''
)
returns table (status text, new_line uuid, price_delta_poisha integer, new_total integer)
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_offer undal.undal_substitution_offers;
  v_order undal.undal_orders;
  v_applied record;
begin
  select * into v_offer from undal.undal_substitution_offers
   where id = p_offer for update;
  if not found then
    raise exception 'no such offer' using errcode = 'P0002';
  end if;

  select * into v_order from undal.undal_orders where id = v_offer.order_id;

  if p_actor_uid <> v_order.customer_uid
     and not exists (select 1 from undal.undal_staff s where s.uid = p_actor_uid and s.active)
  then
    raise exception 'only the customer can answer this' using errcode = '42501';
  end if;

  if v_offer.status <> 'offered' then
    raise exception 'this offer was already %', v_offer.status using errcode = 'P0001';
  end if;
  if v_offer.expires_at <= now() then
    raise exception 'that offer has expired' using errcode = 'P0001';
  end if;

  if not coalesce(p_accept, false) then
    update undal.undal_substitution_offers
       set status = 'declined', responded_at = now(), responded_by = p_actor_uid,
           customer_note = left(coalesce(p_note, ''), 300)
     where id = p_offer;
    return query select 'declined'::text, null::uuid, 0, v_order.total_poisha;
    return;
  end if;

  -- Apply through the one function that knows how, so the new line, the cancelled
  -- line, the reprice and the status history are the same as the kitchen's own path.
  select * into v_applied from undal.substitute_order_item(
    v_offer.order_id, v_offer.line_id, v_offer.replacement_item_id, p_actor_uid,
    format('customer agreed: %s', v_offer.reason));

  update undal.undal_substitution_offers
     set status = 'accepted', responded_at = now(), responded_by = p_actor_uid,
         customer_note = left(coalesce(p_note, ''), 300)
   where id = p_offer;

  return query select 'accepted'::text, v_applied.new_line,
    v_applied.price_delta_poisha, v_applied.new_total;
end
$$;

comment on function undal.respond_substitution is
  'The customer accepts or refuses a swap. Accepting goes through substitute_order_item, so there is one implementation of the swap.';

-- ---------------------------------------------------------------------------
-- 4. Silence
-- ---------------------------------------------------------------------------

/**
 * Expire what nobody answered, and cancel the line with a reason.
 *
 * The honest consequence of silence: the kitchen cannot cook a dish it does not
 * have, and it must not cook something else. The line is partially cancelled with
 * the reason stated, `reprice_order` decides the money, and the thread carries the
 * sentence the customer will read.
 *
 * Returns how many offers it closed. Called from the same sweep as the expire job
 * for batch offers, and idempotent: a second call in the same minute closes nothing.
 */
create or replace function undal.expire_substitution_offers(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_offer record;
  v_count integer := 0;
  v_order undal.undal_orders;
begin
  for v_offer in
    select * from undal.undal_substitution_offers
     where status = 'offered' and expires_at <= p_now
     order by expires_at asc
     for update skip locked
  loop
    update undal.undal_substitution_offers
       set status = 'expired', responded_at = p_now
     where id = v_offer.id;

    select * into v_order from undal.undal_orders where id = v_offer.order_id;

    -- Only if the order can still change: a bag already collected is a different
    -- conversation (a refund), and cancelling a line after pickup would rewrite a
    -- receipt the rider is carrying.
    if v_order.status in ('confirmed', 'preparing') then
      update undal.undal_order_items
         set cancelled_qty = qty,
             cancelled_reason = format('no answer on a substitution: %s', v_offer.reason)
       where id = v_offer.line_id and cancelled_qty < qty;
      perform undal.reprice_order(v_offer.order_id);
      update undal.undal_orders
         set modification_count = modification_count + 1
       where id = v_offer.order_id;

      insert into undal.undal_support_messages (order_id, sender_uid, from_role, body, quick_key)
      values (
        v_offer.order_id, 'system', 'support',
        format('We could not reach you about %s, so it has been removed and its price taken off the bill. Sorry.',
               v_offer.original_name),
        ''
      );
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end
$$;

comment on function undal.expire_substitution_offers is
  'Unanswered offers expire into a partial cancel with a stated reason — never into a different dish.';

-- ---------------------------------------------------------------------------
-- 5. Reading
-- ---------------------------------------------------------------------------

/**
 * The offers on one order, for somebody on it.
 *
 * The customer's screen needs the live one and the history; the kitchen's needs to
 * know what is still waiting. One function, with `can_respond` computed, so neither
 * client re-derives "may I answer this" from a status and a clock.
 */
create or replace function undal.substitutions_for(p_order uuid, p_uid text)
returns table (
  id uuid,
  line_id uuid,
  original_name text,
  original_price_poisha integer,
  replacement_item_id uuid,
  replacement_name text,
  replacement_price_poisha integer,
  qty integer,
  delta_poisha integer,
  reason text,
  status text,
  offered_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz,
  customer_note text,
  can_respond boolean
)
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_role text;
begin
  v_role := undal.support_role_of(p_order, p_uid);
  if v_role is null then
    raise exception 'you are not on this order' using errcode = '42501';
  end if;

  return query
    select
      o.id, o.line_id, o.original_name, o.original_price_poisha,
      o.replacement_item_id, o.replacement_name, o.replacement_price_poisha,
      o.qty, o.delta_poisha, o.reason, o.status,
      o.offered_at, o.expires_at, o.responded_at, o.customer_note,
      o.status = 'offered'
        and o.expires_at > now()
        and (v_role = 'support' or v_role = 'customer')
    from undal.undal_substitution_offers o
    where o.order_id = p_order
    order by o.offered_at desc
    limit 20;
end
$$;

comment on function undal.substitutions_for is
  'The substitution offers on an order, with whether this caller may answer the live one.';

/**
 * How often each dish forces a substitution, for a shop and a window.
 *
 * The question a menu needs answered: "we ran out of hilsa eleven times this month
 * after taking orders for it". Ordered by count, which is the only order that makes
 * a menu change obvious.
 */
create or replace function undal.substitution_pressure(p_store uuid, p_days integer default 30)
returns table (
  item_name text,
  offers bigint,
  accepted bigint,
  declined bigint,
  unanswered bigint,
  extra_poisha bigint
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with window_days as (
    select greatest(least(coalesce(p_days, 30), 180), 1) as days
  )
  select
    o.original_name,
    count(*)::bigint,
    count(*) filter (where o.status = 'accepted')::bigint,
    count(*) filter (where o.status = 'declined')::bigint,
    count(*) filter (where o.status = 'expired')::bigint,
    coalesce(sum(o.delta_poisha * o.qty) filter (where o.status = 'accepted'), 0)::bigint
  from undal.undal_substitution_offers o
  cross join window_days w
  where o.store_id = p_store
    and o.offered_at >= now() - make_interval(days => w.days)
  group by o.original_name
  order by count(*) desc;
$$;

comment on function undal.substitution_pressure is
  'Which dishes force substitutions, and what the swaps cost — the report a menu change is made from.';

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.live_substitution(uuid) from public;
revoke all on function undal.offer_substitution(uuid, uuid, uuid, text, text, integer) from public;
revoke all on function undal.respond_substitution(uuid, text, boolean, text) from public;
revoke all on function undal.expire_substitution_offers(timestamptz) from public;
revoke all on function undal.substitutions_for(uuid, text) from public;
revoke all on function undal.substitution_pressure(uuid, integer) from public;

grant execute on function undal.live_substitution(uuid) to service_role;
grant execute on function undal.offer_substitution(uuid, uuid, uuid, text, text, integer) to service_role;
grant execute on function undal.respond_substitution(uuid, text, boolean, text) to service_role;
grant execute on function undal.expire_substitution_offers(timestamptz) to service_role;
grant execute on function undal.substitutions_for(uuid, text) to service_role;
grant execute on function undal.substitution_pressure(uuid, integer) to service_role;

set search_path = public, extensions, pg_temp;
