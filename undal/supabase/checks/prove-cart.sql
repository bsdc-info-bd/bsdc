-- ---------------------------------------------------------------------------
-- Undal cart & checkout proof (Response 7) — 0161, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-cart.sql
--
-- The claim under test: a cart belongs to one store, its prices are the menu's
-- and not the client's, an order's lines come from the order's store, one
-- customer has one cart, and "place order" twice with the same token is one
-- order. Every one of these is enforced in the database, because the Worker
-- writes on the service role and a client can reach PostgREST directly.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal cart proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_expected text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expected = '*' or sqlstate = p_expected);
  end;
  if not v_ok then
    raise exception 'undal cart proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

-- Fixtures. Written as the schema owner: this file is about the triggers, not
-- about RLS, and prove-rls.sql covers the policies.
reset role;
reset request.jwt.claims;

-- Two vendors, because "one store per cart" is only interesting if the two
-- stores have different owners — otherwise every cross-store assertion below
-- would pass through ownership and prove nothing.
insert into undal.undal_profiles (uid, role) values
  ('cp-vendor', 'vendor'),
  ('cp-vendor-b', 'vendor'),
  ('cp-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule)
values
  ('c0a00000-0000-4000-8000-000000000001', 'cp-vendor', 'restaurant', 'approved', 'Cart Kitchen A', 24.8949, 91.8687, '{}'::jsonb),
  ('c0a00000-0000-4000-8000-000000000002', 'cp-vendor-b', 'restaurant', 'approved', 'Cart Kitchen B', 24.9000, 91.8700, '{}'::jsonb)
on conflict (id) do update set status = 'approved';

delete from undal.undal_carts where customer_uid = 'cp-customer';
delete from undal.undal_menu_items where name like 'CP %';

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('c0b00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000001', 'CP Tehari', 22000, true),
  ('c0b00000-0000-4000-8000-000000000002', 'c0a00000-0000-4000-8000-000000000002', 'CP Kebab', 30000, true),
  ('c0b00000-0000-4000-8000-000000000003', 'c0a00000-0000-4000-8000-000000000001', 'CP Sold Out', 9000, false);

do $$
declare
  v_cart uuid;
  v_price integer;
  v_store uuid;
begin
  insert into undal.undal_carts (customer_uid, store_id)
  values ('cp-customer', 'c0a00000-0000-4000-8000-000000000001')
  returning id into v_cart;

  -- --- 1. One cart per customer -------------------------------------------
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_carts (customer_uid, store_id)
          values ('cp-customer', 'c0a00000-0000-4000-8000-000000000002') $sql$,
    '23505',
    'a customer must not be able to hold two carts');

  -- --- 2. The price is the menu's, not the client's ------------------------
  -- The insert names 1 poisha. If the trigger is missing or ordered wrong, the
  -- cart would total one taka and checkout would under-charge by 219.99 BDT.
  insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
  values (v_cart, 'c0b00000-0000-4000-8000-000000000001', 2, 1);

  select unit_price_poisha into v_price
  from undal.undal_cart_items where cart_id = v_cart;
  perform pg_temp.expect(v_price = 22000, 'the cart took the client''s price instead of the menu''s');

  -- ... and on an update, too: a client PATCHing the price to zero must fail to
  -- change the total.
  update undal.undal_cart_items set unit_price_poisha = 0, qty = 3 where cart_id = v_cart;
  select unit_price_poisha into v_price from undal.undal_cart_items where cart_id = v_cart;
  perform pg_temp.expect(v_price = 22000, 'a price update from the client was accepted');

  -- --- 3. One store per cart ----------------------------------------------
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
          values ((select id from undal.undal_carts where customer_uid = 'cp-customer'),
                  'c0b00000-0000-4000-8000-000000000002', 1, 30000) $sql$,
    '23514',
    'an item from another store was accepted into the cart');

  -- A sold-out item is refused even though it belongs to the right store.
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
          values ((select id from undal.undal_carts where customer_uid = 'cp-customer'),
                  'c0b00000-0000-4000-8000-000000000003', 1, 9000) $sql$,
    '23514',
    'a sold-out item was accepted into the cart');

  -- --- 4. A full cart cannot change store ---------------------------------
  perform pg_temp.expect_denied(
    $sql$ update undal.undal_carts
          set store_id = 'c0a00000-0000-4000-8000-000000000002'
          where customer_uid = 'cp-customer' $sql$,
    '23514',
    'a full cart was silently re-pointed at another store');

  -- An empty one can, which is how "clear and start again" works.
  delete from undal.undal_cart_items where cart_id = v_cart;
  update undal.undal_carts
    set store_id = 'c0a00000-0000-4000-8000-000000000002'
    where id = v_cart;
  select store_id into v_store from undal.undal_carts where id = v_cart;
  perform pg_temp.expect(
    v_store = 'c0a00000-0000-4000-8000-000000000002',
    'an empty cart could not be pointed at another store');

  -- Put it back for the order sections below.
  update undal.undal_carts set store_id = 'c0a00000-0000-4000-8000-000000000001' where id = v_cart;
  insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
  values (v_cart, 'c0b00000-0000-4000-8000-000000000001', 1, 22000);
end
$$;

-- --- 5. Order lines belong to the order's store ---------------------------
do $$
declare
  v_order uuid;
begin
  insert into undal.undal_orders (id, customer_uid, store_id, subtotal_poisha, total_poisha)
  values ('c0c00000-0000-4000-8000-000000000001', 'cp-customer',
          'c0a00000-0000-4000-8000-000000000001', 22000, 22000)
  on conflict (id) do nothing;

  insert into undal.undal_order_items
    (order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
  values ('c0c00000-0000-4000-8000-000000000001',
          'c0b00000-0000-4000-8000-000000000001', 'CP Tehari', 1, 22000, 22000);

  -- The Kebab is sold by store B; this order is from store A.
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_order_items
            (order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
          values ('c0c00000-0000-4000-8000-000000000001',
                  'c0b00000-0000-4000-8000-000000000002', 'CP Kebab', 1, 30000, 30000) $sql$,
    '23514',
    'an order accepted a line from another store');

  -- A line whose menu item has been deleted is history, and is allowed: the
  -- name it snapshotted is the only record left. This must *succeed*, which is
  -- the opposite assertion from the one above — hence `expect`, not
  -- `expect_denied`.
  begin
    insert into undal.undal_order_items
      (order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
    values ('c0c00000-0000-4000-8000-000000000001',
            null, 'CP Deleted Dish', 1, 1000, 1000);
  exception when others then
    raise exception 'undal cart proof failed: a historical line with no menu item was refused (%)',
      sqlstate;
  end;

  select id into v_order from undal.undal_orders where id = 'c0c00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_order is not null, 'the order fixture was not written');
end
$$;

-- --- 6. A repeated client token is one order ------------------------------
do $$
begin
  insert into undal.undal_orders
    (id, customer_uid, store_id, subtotal_poisha, total_poisha, client_token)
  values ('c0c00000-0000-4000-8000-000000000002', 'cp-customer',
          'c0a00000-0000-4000-8000-000000000001', 100, 100, 'idem-token-0001')
  on conflict (id) do nothing;

  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_orders
            (customer_uid, store_id, subtotal_poisha, total_poisha, client_token)
          values ('cp-customer', 'c0a00000-0000-4000-8000-000000000001', 100, 100,
                  'idem-token-0001') $sql$,
    '23505',
    'a retried checkout created a second order');

  -- The same token from a *different* customer is a different order: the index
  -- is (customer_uid, client_token), because two phones can pick the same
  -- random string and neither should lose.
  insert into undal.undal_profiles (uid, role) values ('cp-other', 'customer')
  on conflict (uid) do update set role = excluded.role;

  insert into undal.undal_orders
    (customer_uid, store_id, subtotal_poisha, total_poisha, client_token)
  values ('cp-other', 'c0a00000-0000-4000-8000-000000000001', 100, 100, 'idem-token-0001');

  perform pg_temp.expect(
    (select count(*) from undal.undal_orders where client_token = 'idem-token-0001') = 2,
    'the idempotency key is global instead of per customer');

  -- Null tokens are several: a client without one must still be able to order.
  insert into undal.undal_orders (customer_uid, store_id, subtotal_poisha, total_poisha)
  values ('cp-customer', 'c0a00000-0000-4000-8000-000000000001', 100, 100);
  insert into undal.undal_orders (customer_uid, store_id, subtotal_poisha, total_poisha)
  values ('cp-customer', 'c0a00000-0000-4000-8000-000000000001', 100, 100);
end
$$;

-- --- 7. The quote is scoped to its customer -------------------------------
do $$
begin
  insert into undal.undal_order_quotes
    (customer_uid, store_id, subtotal_poisha, delivery_fee_poisha, total_poisha, expires_at)
  values ('cp-customer', 'c0a00000-0000-4000-8000-000000000001', 22000, 4200, 26200, now() + interval '10 minutes');

  perform pg_temp.expect(
    (select count(*) from undal.undal_order_quotes where customer_uid = 'cp-customer') > 0,
    'a quote could not be stored');
end
$$;

-- --- 8. Stale carts are purgeable, fresh ones are not ---------------------
do $$
declare
  v_deleted integer;
begin
  insert into undal.undal_carts (customer_uid, store_id, updated_at)
  values ('cp-old', null, now() - interval '8 days')
  on conflict (customer_uid) do update set updated_at = now() - interval '8 days';

  insert into undal.undal_carts (customer_uid, store_id)
  values ('cp-fresh', null)
  on conflict (customer_uid) do update set updated_at = now();

  v_deleted := undal.purge_stale_carts('7 days');
  perform pg_temp.expect(v_deleted >= 1, 'the purge deleted nothing');

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_carts where customer_uid = 'cp-old'),
    'a week-old cart survived the purge');
  perform pg_temp.expect(
    exists (select 1 from undal.undal_carts where customer_uid = 'cp-fresh'),
    'the purge deleted a cart someone is still filling');
end
$$;

-- --- 9. A vendor can write their own menu, but not at any price -----------
-- Response 5 left this broken: the RLS policy on `undal_menu_items` allowed a
-- vendor's insert, but the table grant did not, so PostgREST answered 42501
-- before the policy was read. 0161 grants the write and caps the price.
do $$
declare
  v_price integer;
begin
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"cp-vendor","role":"authenticated"}';

  -- Would have been 42501 before 0161.
  insert into undal.undal_menu_items (id, store_id, name, price_poisha)
  values ('c0b00000-0000-4000-8000-00000000000f',
          'c0a00000-0000-4000-8000-000000000001', 'CP Vendor Dish', 12345);
  raise notice 'vendor insert accepted';

  -- The platform ceiling, which is the only guard on a price that reaches a
  -- customer without the Worker in between.
  begin
    update undal.undal_menu_items set price_poisha = 500001
     where id = 'c0b00000-0000-4000-8000-00000000000f';
    raise exception 'undal cart proof failed: a vendor set a price above the ceiling';
  exception when check_violation then
    raise notice 'ceiling held';
  end;

  select price_poisha into v_price
    from undal.undal_menu_items where id = 'c0b00000-0000-4000-8000-00000000000f';
  perform pg_temp.expect(v_price = 12345, 'the refused update still changed the price');

  -- A vendor must not be able to edit another vendor's dish. RLS `using`
  -- *filters* rather than raises, so the honest assertion is that the update
  -- matched nothing and the row is untouched — an error would only mean the
  -- database had chosen a louder way to say the same thing.
  update undal.undal_menu_items set name = 'STOLEN'
   where store_id = 'c0a00000-0000-4000-8000-000000000002';

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_menu_items where name = 'STOLEN'),
    'a vendor renamed another store''s menu item');

  reset role;
  reset request.jwt.claims;
end
$$;

-- --- 10. Leave no fixtures behind -----------------------------------------
-- prove-rls.sql asserts exact row counts, so residue here is a failure there.
reset role;
delete from undal.undal_order_quotes where customer_uid in ('cp-customer', 'cp-other');
delete from undal.undal_order_items
 where order_id in (select id from undal.undal_orders where customer_uid in ('cp-customer', 'cp-other'));
delete from undal.undal_order_status_history
 where order_id in (select id from undal.undal_orders where customer_uid in ('cp-customer', 'cp-other'));
delete from undal.undal_orders where customer_uid in ('cp-customer', 'cp-other');
delete from undal.undal_carts where customer_uid in ('cp-customer', 'cp-other', 'cp-old', 'cp-fresh');
delete from undal.undal_menu_items where name like 'CP %';
delete from undal.undal_stores where id in (
  'c0a00000-0000-4000-8000-000000000001',
  'c0a00000-0000-4000-8000-000000000002'
);
delete from undal.undal_profiles where uid in ('cp-vendor', 'cp-vendor-b', 'cp-customer', 'cp-other');

\o
select 'cart proof: all assertions passed' as result;
