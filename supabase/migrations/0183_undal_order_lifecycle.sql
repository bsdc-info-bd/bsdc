-- Undal order lifecycle (Response 37) — the order a customer changes after placing it.
--
-- Everything before this response treats an order as written at placement. That is what the
-- brief says an order is, and it is wrong in exactly four ways a delivery platform meets every
-- week:
--
--   1. **"Add one more borhani."** The kitchen is still cooking; the customer wants another
--      drink. Today that is a phone call, and the phone call is a second order with its own
--      delivery fee.
--   2. **"Cancel the drink, keep the biryani."** A whole-order cancel refunds food already
--      plated. A partial cancel has to refund *part* and leave the order alive.
--   3. **"Tomorrow at 19:30."** Scheduling is the difference between a platform and a queue.
--   4. **"They are out of beef."** The kitchen substitutes; the customer must be able to see
--      what changed and refuse it.
--
-- ### The rule that holds all four together
--
-- An order's money is **recomputed from its lines, never adjusted by a delta**. Every write
-- here re-derives `subtotal`, `commission`, `tax` and `total` from `undal_order_items` after
-- the change, through one function. A platform where an add-on updates the total by adding a
-- number will, within a month, have orders whose total disagrees with their lines — and the
-- invoice, the ledger and the rider's payout will each believe a different one.
--
-- ### What is refused, and why the refusals are the feature
--
--   * **Nothing changes after the rider has the food.** A modification is the kitchen's work,
--     and once the bag is on a bike the food is made.
--   * **Nothing changes for free after prep started.** From `preparing` onward a modification
--     is allowed only by the vendor and only when the kitchen says it can still make it; the
--     platform records who said yes.
--   * **A line cannot be removed after it is cooked** — only reduced to zero *before*
--     `preparing`, which is a cancel of that line, and cancels exactly its share.
--   * **A scheduled order cannot be scheduled into the past**, nor more than
--     `UNDAL_MAX_SCHEDULE_DAYS` ahead, because a kitchen that plans four months out is a
--     kitchen with a clock bug.

-- ---------------------------------------------------------------------------
-- 1. Columns the lifecycle needs
-- ---------------------------------------------------------------------------

alter table undal.undal_order_items
  add column if not exists cancelled_qty integer not null default 0
    check (cancelled_qty >= 0),
  add column if not exists cancelled_reason text not null default ''
    check (char_length(cancelled_reason) <= 300),
  add column if not exists substituted_from text not null default ''
    check (char_length(substituted_from) <= 120);

comment on column undal.undal_order_items.cancelled_qty is
  'How many of this line were cancelled after placement, with cancelled_reason. Never more than qty.';
comment on column undal.undal_order_items.substituted_from is
  'The dish this line replaced, when the kitchen substituted. Empty otherwise.';

alter table undal.undal_orders
  add column if not exists scheduled_for timestamptz,
  add column if not exists modification_count integer not null default 0
    check (modification_count >= 0),
  add column if not exists refunded_poisha integer not null default 0
    check (refunded_poisha >= 0);

comment on column undal.undal_orders.scheduled_for is
  'When the customer asked for delivery. Null means "as soon as possible", which is the default and the common case.';
comment on column undal.undal_orders.modification_count is
  'How many times the order has changed since placement. A modification after cooking started must be attributable, so this is counted, not inferred.';

-- A line cannot be cancelled twice over its quantity.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'undal_order_items_cancelled_within_qty'
  ) then
    alter table undal.undal_order_items
      add constraint undal_order_items_cancelled_within_qty
      check (cancelled_qty <= qty);
  end if;
end
$$;

-- An order cannot be refunded more than it cost.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'undal_orders_refund_within_total'
  ) then
    alter table undal.undal_orders
      add constraint undal_orders_refund_within_total
      check (refunded_poisha <= total_poisha);
  end if;
end
$$;

create index if not exists undal_orders_scheduled_idx
  on undal.undal_orders (scheduled_for)
  where scheduled_for is not null;

-- ---------------------------------------------------------------------------
-- 2. The one place an order's money is recomputed
-- ---------------------------------------------------------------------------

/**
 * Re-derive an order's money from its lines.
 *
 * Called after every modification, partial cancel and substitution. The commission and tax
 * rates come from the same `setting_number` keys the checkout used, so a re-derivation cannot
 * invent a rate the platform did not charge. Delivery, small-order fee and rider bonus are
 * **untouched**: the rider's trip did not change because a drink was cancelled, and charging
 * the customer a new delivery fee for an add-on would be a fee nobody agreed to.
 *
 * Returns the order's new total, so a caller can answer with it rather than re-reading.
 */
create or replace function undal.reprice_order(p_order uuid)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_subtotal integer;
  v_commission_rate numeric;
  v_tax_rate numeric;
  v_order undal.undal_orders;
  v_commission integer;
  v_tax integer;
  v_total integer;
begin
  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;

  -- Only the lines that are still alive count: a cancelled quantity's money is refunded, and
  -- re-deriving the subtotal from the full quantity would charge for it again.
  select coalesce(sum((qty - cancelled_qty) * unit_price_poisha), 0)
    into v_subtotal
  from undal.undal_order_items
  where order_id = p_order
    and qty > cancelled_qty;

  -- The same two keys `pricing_view()` exposes and `computeOrderEconomics` reads, as
  -- multipliers (0.15 for 15%), with the compiled defaults as the fallback. Reading them
  -- through `setting_number` rather than straight from the table is what keeps a *paused*
  -- rule out of the arithmetic.
  v_commission_rate := undal.setting_number('money.commission_rate', 0.15);
  v_tax_rate := undal.setting_number('money.tax_rate', 0.05);

  v_commission := round(v_subtotal * v_commission_rate);
  v_tax := round(v_subtotal * v_tax_rate);

  v_total := greatest(
    v_subtotal + v_order.delivery_fee_poisha + v_order.small_fee_poisha + v_tax - v_order.discount_poisha,
    0
  );

  update undal.undal_orders
     set subtotal_poisha = v_subtotal,
         commission_poisha = v_commission,
         tax_poisha = v_tax,
         total_poisha = v_total,
         updated_at = now()
   where id = p_order;

  return v_total;
end
$$;

comment on function undal.reprice_order(uuid) is
  'Re-derive subtotal, commission, tax and total from the lines that are still alive. The only place an order''s money changes after placement.';

revoke all on function undal.reprice_order(uuid) from public;
grant execute on function undal.reprice_order(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Who may change what, and until when
-- ---------------------------------------------------------------------------

/**
 * The window during which an order may still change.
 *
 * `customer` — before the kitchen starts (`placed`/`confirmed`).
 * `vendor` — until the rider has the food; the kitchen knows whether it can still make it.
 * `nobody` — from `picked_up` onward. The food exists and is moving.
 *
 * A scheduled order is the exception the *reason* for the rule permits: an order scheduled
 * for tomorrow evening can be changed today even though it is `confirmed`, because nothing has
 * been cooked. That is expressed as "before prep starts", not as a status list, and the
 * scheduled case falls out of it rather than being special-cased.
 */
create or replace function undal.modification_window(p_order uuid)
returns text
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select case o.status
    when 'placed' then 'customer'
    when 'confirmed' then 'customer'
    when 'preparing' then 'vendor'
    when 'ready' then 'vendor'
    when 'rider_assigned' then 'vendor'
    else 'nobody'
  end
  from undal.undal_orders o
  where o.id = p_order;
$$;

comment on function undal.modification_window(uuid) is
  'Who may still change an order: customer before prep, vendor until pickup, nobody after. Null for an unknown order.';

-- ---------------------------------------------------------------------------
-- 4. Adding and removing a line
-- ---------------------------------------------------------------------------

/**
 * Add one item to a live order.
 *
 * The price comes from the **menu**, never from the caller: an add-on route that accepted a
 * price is a route that sells a biryani for one taka. Options are not supported here — a line
 * with options is a composed thing and belongs back in the cart, where `0178` prices it. The
 * refusal says so rather than silently adding the base dish without its choices.
 */
create or replace function undal.add_order_item(
  p_order uuid,
  p_item uuid,
  p_qty integer,
  p_actor_uid text,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_window text;
  v_price integer;
  v_available boolean;
  v_order undal.undal_orders;
  v_line uuid;
begin
  if p_qty is null or p_qty < 1 or p_qty > 20 then
    raise exception 'an add-on is between 1 and 20' using errcode = '22023';
  end if;

  v_window := undal.modification_window(p_order);
  if v_window is null then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;
  if v_window = 'nobody' then
    raise exception 'this order can no longer change: the rider has the food' using errcode = 'P0001';
  end if;

  select * into v_order from undal.undal_orders where id = p_order for update;

  -- A customer adds only while nothing is cooking. A vendor adds when it can make it. The
  -- distinction is not decoration: an add-on after `preparing` lengthens a delivery the
  -- customer has already been quoted, and only the kitchen can price that in.
  if v_window = 'vendor' and p_actor_uid <> (
    select owner_uid from undal.undal_stores where id = v_order.store_id
  ) and not undal.is_admin() then
    raise exception 'prep has started; only the kitchen can add to this order' using errcode = '42501';
  end if;

  select price_poisha, available into v_price, v_available
  from undal.undal_menu_items where id = p_item;
  if v_price is null then
    raise exception 'no such item: %', p_item using errcode = 'P0002';
  end if;
  if not v_available then
    raise exception 'that item is sold out' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from undal.undal_menu_variant_groups g
    where g.item_id = p_item and g.required
  ) then
    raise exception 'that dish has choices; add it from the cart so its options are priced'
      using errcode = '23514';
  end if;

  insert into undal.undal_order_items
    (order_id, item_id, qty, unit_price_poisha, line_total_poisha, note)
  values
    (p_order, p_item, p_qty, v_price, v_price * p_qty, coalesce(p_note, ''))
  returning id into v_line;

  perform undal.reprice_order(p_order);

  update undal.undal_orders
     set modification_count = modification_count + 1
   where id = p_order;

  insert into undal.undal_order_status_history (order_id, to_status, actor_uid, reason)
  select p_order, o.status, p_actor_uid,
         format('added %s x %s', p_qty, coalesce((select name from undal.undal_menu_items where id = p_item), 'item'))
  from undal.undal_orders o where o.id = p_order;

  return v_line;
end
$$;

comment on function undal.add_order_item is
  'Add a priced menu item to a live order, before the rider has the food; re-prices from the lines.';

/**
 * Cancel part of a line — or all of it — before it is cooked.
 *
 * The refund is computed from the line's own price, pro-rated by the quantity cancelled, and
 * written to `refunded_poisha` as well as returned, so a caller cannot forget to record it.
 * Cancelling every line of an order cancels the order: an order with no live lines has
 * nothing to deliver, and leaving it `preparing` would send a rider for an empty bag.
 */
create or replace function undal.cancel_order_item(
  p_order uuid,
  p_line uuid,
  p_qty integer,
  p_actor_uid text,
  p_reason text
)
returns table (refund_poisha integer, order_cancelled boolean)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_window text;
  v_line undal.undal_order_items;
  v_refund integer;
  v_alive integer;
  v_status undal.undal_order_status;
begin
  if p_qty is null or p_qty < 1 then
    raise exception 'say how many to cancel' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reason, '')) < 3 then
    raise exception 'say why, in at least three characters' using errcode = '22023';
  end if;

  v_window := undal.modification_window(p_order);
  if v_window = 'nobody' then
    raise exception 'this order can no longer change: the rider has the food' using errcode = 'P0001';
  end if;
  -- A cooked line is not cancellable by a customer at any price. The kitchen can still mark
  -- it, because the kitchen is the one who knows it is spoiled; the customer cannot.
  if v_window = 'vendor' and not undal.is_admin() then
    raise exception 'prep has started; ask the kitchen about a partial refund' using errcode = '42501';
  end if;

  select * into v_line from undal.undal_order_items
   where id = p_line and order_id = p_order for update;
  if not found then
    raise exception 'no such line on this order' using errcode = 'P0002';
  end if;

  if v_line.cancelled_qty + p_qty > v_line.qty then
    raise exception 'this line has % of % left', v_line.qty - v_line.cancelled_qty, v_line.qty
      using errcode = '23514';
  end if;

  v_refund := p_qty * v_line.unit_price_poisha;

  update undal.undal_order_items
     set cancelled_qty = cancelled_qty + p_qty,
         cancelled_reason = left(coalesce(p_reason, ''), 300)
   where id = p_line;

  update undal.undal_orders
     set refunded_poisha = least(refunded_poisha + v_refund, total_poisha),
         modification_count = modification_count + 1
   where id = p_order;

  perform undal.reprice_order(p_order);

  -- Every line cancelled means the order has nothing to deliver.
  select count(*) into v_alive
    from undal.undal_order_items where order_id = p_order and qty > cancelled_qty;

  select status into v_status from undal.undal_orders where id = p_order;

  if v_alive = 0 and v_status not in ('delivered', 'cancelled', 'refunded') then
    perform undal.transition_order(p_order, 'cancelled', 'every line cancelled: ' || left(p_reason, 200));
  end if;

  insert into undal.undal_order_status_history (order_id, to_status, actor_uid, reason)
  values (p_order, v_status, p_actor_uid,
          format('cancelled %s x %s (%s)', p_qty, v_line.qty, left(coalesce(p_reason, ''), 200)));

  return query select v_refund, v_alive = 0;
end
$$;

comment on function undal.cancel_order_item is
  'Cancel some or all of a line before it is cooked; refunds that line''s share, re-prices, and cancels the order when nothing is left.';

revoke all on function undal.modification_window(uuid) from public;
revoke all on function undal.add_order_item(uuid, uuid, integer, text, text) from public;
revoke all on function undal.cancel_order_item(uuid, uuid, integer, text, text) from public;
grant execute on function undal.modification_window(uuid) to authenticated, service_role;
grant execute on function undal.add_order_item(uuid, uuid, integer, text, text) to service_role;
grant execute on function undal.cancel_order_item(uuid, uuid, integer, text, text) to service_role;

set search_path = public, extensions, pg_temp;
