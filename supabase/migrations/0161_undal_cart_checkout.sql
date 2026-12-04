-- ---------------------------------------------------------------------------
-- 0161_undal_cart_checkout.sql — the cart and the order, as tables that can
-- hold them.
--
-- The 0154 cart is one row per customer with a nullable `store_id` and no
-- constraint tying an item to that store. That is enough to store a cart and not
-- enough to protect one: an item from another kitchen can be added to it, the
-- store can change under it, and a price can be edited by the client, because
-- `undal_cart_items.unit_price_poisha` is a column a client can write.
--
-- What is added here:
--
--   * one cart per customer (a unique index), so two devices cannot race into
--     two carts and lose half an order;
--   * a trigger that refuses an item whose menu item belongs to a different
--     store than the cart, and rewrites `unit_price_poisha` from the menu rather
--     than trusting the client's copy;
--   * a cart TTL: a cart idle for a week is not a cart, it is a row;
--   * `undal_order_quotes` — the money the customer was shown, stored with an
--     expiry, so checkout can charge what was quoted or refuse;
--   * `undal_orders` idempotency: `client_token` unique per customer, so a
--     double-tap on "Place order" on a 3G connection places one order;
--   * `undal_orders.note` and `undal_order_items.name` — the note the customer
--     wrote, and the dish's name as it was when they bought it.
--
-- Order items already carry `unit_price_poisha` and `line_total_poisha`; they do
-- not carry the name. A menu item that is later renamed would rewrite history —
-- an invoice for "Mutton Tehari" must keep saying "Mutton Tehari" even after the
-- vendor calls it "Tehari (Mutton)".
-- ---------------------------------------------------------------------------

set search_path = public, undal, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. One cart per customer
-- ---------------------------------------------------------------------------

-- Two devices, one account, one cart. Without this, `POST /cart/items` from a
-- phone and a laptop create two carts and the customer sees half their order on
-- each. The index is on the customer alone because a cart has exactly one store.
create unique index if not exists undal_carts_one_per_customer_idx
  on undal.undal_carts (customer_uid);

create index if not exists undal_cart_items_cart_idx
  on undal.undal_cart_items (cart_id);

comment on column undal.undal_carts.store_id is
  'The single kitchen this cart is for. Adding an item from another store is refused, not silently switched — losing a full cart to one tap is worse than an error.';

-- ---------------------------------------------------------------------------
-- 2. A cart item belongs to its cart's store, at the menu's price
-- ---------------------------------------------------------------------------

/**
 * Refuse a foreign item, and take the price from the menu.
 *
 * Two failures this closes:
 *
 *   1. **Cross-store items.** `undal_cart_items` had no idea which store its
 *      item came from. A client could mix two kitchens in one cart and check out
 *      with a delivery fee quoted for one of them.
 *   2. **Client-set prices.** `unit_price_poisha` is a client-writable column.
 *      A cart is a *preference*, not an agreement — the price is whatever the
 *      menu says now, and checkout re-reads it again. Writing it here means the
 *      total a customer sees while shopping matches the total at checkout
 *      without a second round-trip.
 *
 * A cart with no store yet adopts the first item's store, which is what the
 * first "add to cart" means.
 */
create or replace function undal.guard_cart_item()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_cart_store uuid;
  v_item_store uuid;
  v_price integer;
  v_available boolean;
begin
  select store_id into v_cart_store from undal.undal_carts where id = new.cart_id;
  if not found then
    raise exception 'a cart item needs a cart' using errcode = '23503';
  end if;

  select store_id, price_poisha, available
    into v_item_store, v_price, v_available
  from undal.undal_menu_items
  where id = new.item_id;

  if not found then
    raise exception 'no such menu item' using errcode = '23503';
  end if;

  if v_cart_store is null then
    update undal.undal_carts set store_id = v_item_store where id = new.cart_id;
    v_cart_store := v_item_store;
  end if;

  if v_item_store is distinct from v_cart_store then
    raise exception 'this cart belongs to another store'
      using errcode = '23514';
  end if;

  if not v_available then
    raise exception 'that item is sold out' using errcode = '23514';
  end if;

  -- The client's number is ignored entirely; this is the only assignment.
  new.unit_price_poisha := v_price;
  return new;
end
$$;

drop trigger if exists undal_cart_item_guard on undal.undal_cart_items;
create trigger undal_cart_item_guard
  before insert or update on undal.undal_cart_items
  for each row execute function undal.guard_cart_item();

-- ---------------------------------------------------------------------------
-- 3. Change the store, lose the lines
-- ---------------------------------------------------------------------------

/**
 * An empty cart can be pointed at another kitchen; a full one cannot.
 *
 * The alternative — clearing the lines silently when `store_id` moves — is how a
 * customer loses a cart to a mis-tap. The API makes the client clear it first,
 * which is a decision the customer can see.
 */
create or replace function undal.guard_cart_store()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if new.store_id is distinct from old.store_id
     and new.store_id is not null
     and exists (select 1 from undal.undal_cart_items where cart_id = new.id)
  then
    raise exception 'clear the cart before changing the store'
      using errcode = '23514';
  end if;
  return new;
end
$$;

drop trigger if exists undal_cart_store_guard on undal.undal_carts;
create trigger undal_cart_store_guard
  before update on undal.undal_carts
  for each row execute function undal.guard_cart_store();

-- ---------------------------------------------------------------------------
-- 4. Quotes: what the customer was shown, and until when
-- ---------------------------------------------------------------------------

/**
 * A quote is a promise with a clock.
 *
 * Checkout re-prices everything from the database — the menu, the fare, the fee —
 * so a quote is never *trusted* for money. It is stored because two things need
 * it: the customer's screen ("the price changed since you looked") and support
 * ("this is what they were told"). `total_poisha` here is evidence, not input.
 */
create table if not exists undal.undal_order_quotes (
  id                   uuid primary key default gen_random_uuid(),
  customer_uid         text not null,
  store_id             uuid not null references undal.undal_stores (id) on delete cascade,
  address_id           uuid,
  subtotal_poisha      integer not null check (subtotal_poisha >= 0),
  discount_poisha      integer not null default 0 check (discount_poisha >= 0),
  small_fee_poisha     integer not null default 0 check (small_fee_poisha >= 0),
  delivery_fee_poisha  integer not null check (delivery_fee_poisha >= 0),
  total_poisha         integer not null check (total_poisha >= 0),
  /** The fare breakdown, so the customer can see why delivery costs what it does. */
  fare                 jsonb not null default '{}'::jsonb,
  /** The lines and their prices at the time, for the "what changed" message. */
  lines                jsonb not null default '[]'::jsonb,
  expires_at           timestamptz not null,
  created_at           timestamptz not null default now()
);

create index if not exists undal_order_quotes_customer_idx
  on undal.undal_order_quotes (customer_uid, created_at desc);

alter table undal.undal_order_quotes enable row level security;

-- A customer sees their own quotes; nobody else does, including a vendor — a
-- quote contains a delivery address and the customer's basket.
drop policy if exists undal_order_quotes_own on undal.undal_order_quotes;
create policy undal_order_quotes_own on undal.undal_order_quotes for all
  using (customer_uid = undal.current_uid() or undal.is_admin())
  with check (customer_uid = undal.current_uid() or undal.is_admin());

grant select, insert, delete on undal.undal_order_quotes to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Orders: a note, a token, and a name that survives a rename
-- ---------------------------------------------------------------------------

alter table undal.undal_orders
  add column if not exists note text not null default ''
    check (char_length(note) <= 300);

/**
 * Idempotency for "Place order".
 *
 * A double-tap on a slow connection, a retried request after a timeout, a
 * back-button re-submit — all of them arrive as two POSTs with identical bodies
 * and produce two orders, two rider dispatches and one very confused customer.
 * The client generates a token per checkout screen; the unique index makes the
 * second insert a conflict the API turns into "here is your order".
 *
 * Null means "no token", and several nulls are allowed — the index is partial,
 * because a tablet kiosk posting without a token must still work.
 */
alter table undal.undal_orders
  add column if not exists client_token text
    check (char_length(client_token) between 8 and 64);

create unique index if not exists undal_orders_client_token_idx
  on undal.undal_orders (customer_uid, client_token)
  where client_token is not null;

/**
 * The dish's name at the time of purchase.
 *
 * `undal_order_items.item_id` is `on delete set null`, so a deleted menu item
 * leaves a line with no name at all. A past order — and every invoice built from
 * it — must be able to say what was bought without joining a table that may no
 * longer hold the answer.
 */
alter table undal.undal_order_items
  add column if not exists name text not null default ''
    check (char_length(name) <= 120);

-- ---------------------------------------------------------------------------
-- 6. The order's lines must belong to the order's store
-- ---------------------------------------------------------------------------

/**
 * An order line's menu item must be sold by the order's store.
 *
 * Checkout builds the lines from the cart, and the cart trigger above already
 * refuses a foreign item — but an order is written by the Worker on the service
 * role, which bypasses RLS and every check a client would hit. A `set null` on
 * `item_id` after a menu item is deleted means the check can only be applied
 * while the item still exists; a null item id is history and is allowed.
 */
create or replace function undal.guard_order_item_store()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order_store uuid;
  v_item_store uuid;
begin
  if new.item_id is null then
    return new;
  end if;

  select store_id into v_order_store from undal.undal_orders where id = new.order_id;
  select store_id into v_item_store from undal.undal_menu_items where id = new.item_id;

  if v_item_store is not null and v_order_store is not null
     and v_item_store is distinct from v_order_store then
    raise exception 'an order line must come from the order''s store'
      using errcode = '23514';
  end if;

  return new;
end
$$;

drop trigger if exists undal_order_item_store_guard on undal.undal_order_items;
create trigger undal_order_item_store_guard
  before insert or update on undal.undal_order_items
  for each row execute function undal.guard_order_item_store();

-- ---------------------------------------------------------------------------
-- 7. Carts expire
-- ---------------------------------------------------------------------------

/**
 * Delete carts nobody has touched in a week.
 *
 * Called by the Worker on a schedule, and safe to call at any time. `carts`
 * cascade to `cart_items`. The window is a week because a weekly shop is a real
 * pattern in this market; a day would delete a basket someone was carefully
 * building for Friday.
 */
create or replace function undal.purge_stale_carts(p_older_than interval default '7 days')
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from undal.undal_carts
  where updated_at < now() - p_older_than;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$$;

revoke all on function undal.purge_stale_carts(interval) from public;
grant execute on function undal.purge_stale_carts(interval) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

-- 0155 granted these already; re-stated because this file creates a trigger that
-- depends on them and a reader should not have to check two files.
grant select, insert, update, delete on undal.undal_carts to authenticated;
grant select, insert, update, delete on undal.undal_cart_items to authenticated;
grant select, insert on undal.undal_orders to authenticated;
grant select, insert on undal.undal_order_items to authenticated;
grant select on undal.undal_order_status_history to authenticated;

-- ===========================================================================
-- 7. Close the menu-write grant gap (Response 5 deferral)
-- ===========================================================================
--
-- 0155 gave `undal_menu_items` and `undal_menu_item_categories` RLS write
-- policies (`undal.owns_store(store_id)`) but 0158 only granted writes on
-- `undal_stores` and `undal_store_categories`. The result: a vendor editing a
-- dish through PostgREST with their own token got 42501 before RLS was ever
-- consulted, so the policy was decoration — the same defect 0158 fixed for
-- stores, left behind for the two menu tables. The Worker was unaffected
-- because it writes on the service role, which is exactly why it went unnoticed.
--
-- Granting write here is only safe *because* of the price rule below.
revoke all on undal.undal_menu_items from anon, authenticated;
revoke all on undal.undal_menu_item_categories from anon, authenticated;
grant select on undal.undal_menu_items to anon, authenticated;
grant insert, update, delete on undal.undal_menu_items to authenticated;
grant select on undal.undal_menu_item_categories to anon, authenticated;
grant insert, delete on undal.undal_menu_item_categories to authenticated;

/**
 * A vendor may not raise a price above the platform ceiling.
 *
 * The ceiling lives in `undal_pricing_rules` under the key
 * `platform.max_item_price_poisha` (default 5000 BDT this response; Response 12
 * owns the admin screen that edits it). This is the only place a vendor's own
 * number reaches a customer's total without a Worker in between, so it is the one
 * place the ceiling has to hold. Service-role writes are exempt: the admin panel
 * is the thing that may raise the ceiling.
 *
 * Deliberately *not* enforced: a minimum. A 5-taka packet of water is a real
 * product in this market, and a floor invented here would refuse it.
 */
create or replace function undal.guard_menu_item_price()
returns trigger
language plpgsql
security definer
set search_path = undal, public
as $$
declare
  v_ceiling integer;
begin
  if undal.jwt_role() = 'service_role' then
    return new;
  end if;

  select coalesce((value #>> '{}')::integer, 500000)
    into v_ceiling
    from undal.undal_pricing_rules
   where key = 'platform.max_item_price_poisha';

  if new.price_poisha > coalesce(v_ceiling, 500000) then
    raise exception 'price_poisha % exceeds the platform ceiling of %',
      new.price_poisha, coalesce(v_ceiling, 500000)
      using errcode = '23514';
  end if;

  -- `updated_at` is the vendor's clock otherwise, and a device with a wrong date
  -- would make a menu item look older than it is.
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists undal_guard_menu_item_price on undal.undal_menu_items;
create trigger undal_guard_menu_item_price
  before insert or update on undal.undal_menu_items
  for each row execute function undal.guard_menu_item_price();

comment on function undal.guard_menu_item_price() is
  'Caps a vendor-set price at platform.max_item_price_poisha and stamps updated_at. Response 7.';

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
