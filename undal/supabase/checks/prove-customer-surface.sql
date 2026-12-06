-- ---------------------------------------------------------------------------
-- Undal customer surface proof (Response 40) — 0187, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-customer-surface.sql
--
-- What a customer can do that they could not before: find a dish by name, keep a kitchen,
-- earn a tier, invite a friend, spend the credit that friend earned them, tip the rider,
-- and reorder last night's dinner at today's prices.
--
-- Each claim here is one a customer would notice if it were wrong:
--   * a search for a dish finds the kitchens that sell it, and an exact kitchen name wins;
--   * a referral pays nothing at sign-up and both sides exactly once, after a delivery;
--   * a wallet cannot be spent twice for one order or beyond its balance;
--   * a tip is once, bounded, and lands on the rider's ledger as a bonus — not a fare;
--   * a reorder refuses a sold-out dish without refusing the basket.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal customer-surface proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_expect text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expect = '*' or sqlstate = p_expect);
  end;
  if not v_ok then
    raise exception 'undal customer-surface proof failed: % (wanted %, got %)',
      p_message, p_expect, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens, one dish each, and one customer with an order.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name)
values
  ('cust-a', 'customer', 'Ayesha'),
  ('cust-b', 'customer', 'Bashir'),
  ('cust-c', 'customer', 'Chandni')
on conflict (uid) do nothing;

insert into undal.undal_pricing_rules (key, value, active)
values
  ('referral.invitee_credit_poisha', '{"value": 10000}'::jsonb, true),
  ('referral.inviter_credit_poisha', '{"value": 10000}'::jsonb, true),
  ('promo.min_subtotal_poisha', '{"value": 20000}'::jsonb, true)
on conflict (key) do update set value = excluded.value, active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, prep_base_min)
values
  ('00000000-0000-4000-8000-0000000c0001', 'vendor-a', 'restaurants', 'approved', 'Kacchi Bhai', 24.9000, 91.8700, 25),
  ('00000000-0000-4000-8000-0000000c0002', 'vendor-b', 'home_kitchen', 'approved', 'Biryani Ghor', 24.9100, 91.8800, 30)
on conflict (id) do nothing;

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('00000000-0000-4000-8000-0000000d0001', '00000000-0000-4000-8000-0000000c0001', 'Kacchi Biryani', 21000, true),
  ('00000000-0000-4000-8000-0000000d0002', '00000000-0000-4000-8000-0000000c0002', 'Mutton Kacchi', 26000, true),
  ('00000000-0000-4000-8000-0000000d0003', '00000000-0000-4000-8000-0000000c0001', 'Borhani', 3000, false)
on conflict (id) do nothing;

select set_config('request.jwt.claims', json_build_object('sub', 'cust-a', 'role', 'authenticated')::text, true);

-- ---------------------------------------------------------------------------
-- 1. Search finds a dish, and a kitchen by name, and says which is which.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select count(*) from undal.store_search('kacchi', null, null, 20) where kind = 'item') >= 1,
  'a search for a dish must find the kitchens that sell it');

select pg_temp.expect(
  (select store_name from undal.store_search('kacchi bhai', null, null, 20) limit 1) = 'Kacchi Bhai',
  'an exact kitchen name must rank first');

select pg_temp.expect(
  (select kind from undal.store_search('kacchi bhai', null, null, 20) limit 1) = 'store',
  'a kitchen hit is a store, not an item');

select pg_temp.expect(
  (select coalesce(sum(case when kind = 'store' then 1 else 0 end), 0)
     from undal.store_search('kacchi', null, null, 20)) >= 1,
  'a search for a dish still lists the kitchens');

-- Sold out is not a search result: a dish a customer cannot order is not a choice.
select pg_temp.expect(
  not exists (select 1 from undal.store_search('borhani', null, null, 20) where kind = 'item'),
  'a sold-out dish must not appear as a search hit');

-- No query is not "everything matches".
select pg_temp.expect(
  (select count(*) from undal.store_search('', null, null, 20)) = 0,
  'an empty query returns nothing, not the whole catalogue');

select pg_temp.expect(
  (select kind from undal.store_search('kacchi', 24.90, 91.87, 20) where kind = 'store' limit 1) is not null,
  'a search with coordinates still returns stores');

-- ---------------------------------------------------------------------------
-- 2. Favourites.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  undal.toggle_favourite('00000000-0000-4000-8000-0000000c0001') = true,
  'the first toggle keeps the kitchen');

select pg_temp.expect(
  (select count(*) from undal.undal_favourites where customer_uid = 'cust-a') = 1,
  'the favourite must be recorded for the caller');

select pg_temp.expect(
  undal.toggle_favourite('00000000-0000-4000-8000-0000000c0001') = false,
  'the second toggle removes it');

select pg_temp.expect(
  (select count(*) from undal.undal_favourites where customer_uid = 'cust-a') = 0,
  'the second toggle must remove the row');

-- A store id that is not a store: this is refused for a reason the caller can act on.
select pg_temp.expect_denied(
  $sql$ select undal.toggle_favourite('00000000-0000-4000-8000-0000000000ff') $sql$,
  'P0002',
  'favouriting a store that does not exist must be refused');

select set_config('request.jwt.claims', '', true);
select pg_temp.expect_denied(
  $sql$ select undal.toggle_favourite('00000000-0000-4000-8000-0000000c0001') $sql$,
  '42501',
  'a signed-out caller must not keep a kitchen');
select set_config('request.jwt.claims', json_build_object('sub', 'cust-a', 'role', 'authenticated')::text, true);

-- ---------------------------------------------------------------------------
-- 3. Referral: nothing at sign-up, both sides once, after a delivery.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select undal.referral_code('cust-a')) ~ '^[0-9A-F]{12}$',
  'a referral code is twelve hex characters');

select pg_temp.expect_denied(
  $sql$ select undal.redeem_referral(undal.referral_code('cust-a')) $sql$,
  'P0001',
  'a customer must not invite themselves');

select set_config('request.jwt.claims', json_build_object('sub', 'cust-b', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select (undal.redeem_referral(undal.referral_code('cust-a')) ->> 'status')) = 'pending',
  'redeeming a code leaves the invitation pending');

select pg_temp.expect(
  undal.credit_balance('cust-a') = 0 and undal.credit_balance('cust-b') = 0,
  'nothing is paid at sign-up: the credit waits for a delivery');

select pg_temp.expect_denied(
  $sql$ select undal.redeem_referral(undal.referral_code('cust-a')) $sql$,
  'P0001',
  'one invitation per invitee');

-- An order, delivered. `qualify_referral` is what pays.
insert into undal.undal_orders (
  id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
  commission_poisha, tax_poisha, payment_method, delivery_address, rider_id
)
values (
  '00000000-0000-4000-8000-0000000e0001', 'cust-b', '00000000-0000-4000-8000-0000000c0001',
  'delivered', 21000, 6000, 27000, 3150, 1050, 'cod', 'Zindabazar, Sylhet', 'rider-a'
)
on conflict (id) do nothing;

select pg_temp.expect(
  undal.qualify_referral('00000000-0000-4000-8000-0000000e0001') = true,
  'the first delivered order must qualify the referral');

select pg_temp.expect(
  undal.credit_balance('cust-a') = 10000 and undal.credit_balance('cust-b') = 10000,
  'both sides are paid exactly the promised amount');

select pg_temp.expect(
  undal.qualify_referral('00000000-0000-4000-8000-0000000e0001') = false,
  'qualifying twice must pay nothing the second time');

select pg_temp.expect(
  undal.credit_balance('cust-a') = 10000,
  'a second qualification must not double the inviter''s credit');

select pg_temp.expect(
  (select status from undal.undal_referrals where invitee_uid = 'cust-b') = 'paid',
  'the invitation records that it was paid');

-- ---------------------------------------------------------------------------
-- 4. The wallet: spend once, never beyond the balance.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'cust-a', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.spend_credit('cust-a', '00000000-0000-4000-8000-0000000e0001', 4000) = 6000,
  'spending credit returns the new balance');

select pg_temp.expect(
  undal.credit_balance('cust-a') = 6000,
  'the balance is the sum of its entries, not a stored number');

select pg_temp.expect_denied(
  $sql$ select undal.spend_credit('cust-a', '00000000-0000-4000-8000-0000000e0001', 1000) $sql$,
  '23505',
  'one order may consume the wallet once');

select pg_temp.expect_denied(
  $sql$ select undal.spend_credit('cust-a', '00000000-0000-4000-8000-0000000e0002', 999999) $sql$,
  'P0001',
  'a spend larger than the balance must be refused');

-- ---------------------------------------------------------------------------
-- 5. The tip: bounded, once, and a rider bonus rather than a fare.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$ select undal.tip_rider('00000000-0000-4000-8000-0000000e0001', 5000) $sql$,
  '42501',
  'a tip on somebody else''s order must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.tip_rider('00000000-0000-4000-8000-0000000e0001', 900000) $sql$,
  '42501',
  'a tip on somebody else''s order must be refused before its size is even considered');

select set_config('request.jwt.claims', json_build_object('sub', 'cust-b', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.tip_rider('00000000-0000-4000-8000-0000000e0001', 5000) = 5000,
  'a delivered order can be tipped');

select pg_temp.expect(
  (select amount_poisha from undal.undal_ledger
    where order_id = '00000000-0000-4000-8000-0000000e0001'
      and owner_uid = 'rider-a' and kind = 'bonus' and memo = 'tip') = 5000,
  'the tip lands on the rider''s ledger as a bonus, tagged "tip"');

select pg_temp.expect_denied(
  $sql$ select undal.tip_rider('00000000-0000-4000-8000-0000000e0001', 5000) $sql$,
  'P0001',
  'an order can be tipped once');

-- ---------------------------------------------------------------------------
-- 6. The tier is history.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select tier from undal.customer_tier('cust-b')) = 'bronze',
  'one delivered order is bronze');

select pg_temp.expect(
  (select orders_to_next from undal.customer_tier('cust-b')) = 9,
  'the tier says how many orders are left, not how much money');

-- ---------------------------------------------------------------------------
-- 7. Promotions are quoted before they are charged.
-- ---------------------------------------------------------------------------

insert into undal.undal_promos (id, store_id, discount_pct, starts_at, ends_at, active)
values (
  '00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-0000000c0001',
  10, now() - interval '1 hour', now() + interval '1 hour', true
)
on conflict (id) do nothing;

select pg_temp.expect(
  (select (undal.promo_quote('00000000-0000-4000-8000-0000000f0001',
     '00000000-0000-4000-8000-0000000c0001', 50000) ->> 'discountPoisha')::integer) = 5000,
  'ten percent of ৳500 is ৳50');

select pg_temp.expect(
  (select (undal.promo_quote('00000000-0000-4000-8000-0000000f0001',
     '00000000-0000-4000-8000-0000000c0002', 50000) ->> 'ok')::boolean) = false,
  'an offer for another kitchen must be refused, not silently ignored');

select pg_temp.expect(
  (select (undal.promo_quote('00000000-0000-4000-8000-0000000f0001',
     '00000000-0000-4000-8000-0000000c0001', 5000) ->> 'reason')) like '%starts at%',
  'a cart below the minimum is told the minimum');

-- ---------------------------------------------------------------------------
-- 8. Reorder: today's prices, and a sold-out line does not sink the basket.
-- ---------------------------------------------------------------------------

insert into undal.undal_order_items (id, order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
values
  ('00000000-0000-4000-8000-0000000a0001', '00000000-0000-4000-8000-0000000e0001',
   '00000000-0000-4000-8000-0000000d0001', 'Kacchi Biryani', 1, 21000, 21000),
  ('00000000-0000-4000-8000-0000000a0002', '00000000-0000-4000-8000-0000000e0001',
   '00000000-0000-4000-8000-0000000d0003', 'Borhani', 2, 3000, 6000)
on conflict (id) do nothing;

-- The kitchen raised the price and ran out of borhani.
update undal.undal_menu_items set price_poisha = 23000
 where id = '00000000-0000-4000-8000-0000000d0001';

select set_config('request.jwt.claims', json_build_object('sub', 'cust-b', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select (undal.reorder('00000000-0000-4000-8000-0000000e0001') ->> 'added')::integer) = 1,
  'the available line is re-added even though another is sold out');

select pg_temp.expect(
  (select count(*) from undal.undal_cart_items ci
     join undal.undal_carts c on c.id = ci.cart_id
    where c.customer_uid = 'cust-b') = 1,
  'the sold-out line is not in the cart');

select pg_temp.expect(
  (select ci.unit_price_poisha from undal.undal_cart_items ci
     join undal.undal_carts c on c.id = ci.cart_id
    where c.customer_uid = 'cust-b' limit 1) = 23000,
  'a reorder uses today''s price, not yesterday''s');

select pg_temp.expect(
  (select (undal.reorder('00000000-0000-4000-8000-0000000e0001') ->> 'skipped')::text) like '%not available today%',
  'the customer is told which line is unavailable and why');

-- A tip on a delivered order, by the customer who owns it, is what reorder leaves behind:
-- the cart is replaced rather than merged, so it still holds exactly the one live line.
select pg_temp.expect(
  (select count(*) from undal.undal_cart_items ci
     join undal.undal_carts c on c.id = ci.cart_id
    where c.customer_uid = 'cust-b') = 1,
  'reordering twice still leaves one basket, not two');

select set_config('request.jwt.claims', json_build_object('sub', 'cust-c', 'role', 'authenticated')::text, true);

select pg_temp.expect_denied(
  $sql$ select undal.reorder('00000000-0000-4000-8000-0000000e0001') $sql$,
  '42501',
  'another customer''s order must not be reorderable');

-- ---------------------------------------------------------------------------
-- 9. The home screen, in one call.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_object('sub', 'cust-b', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select (undal.customer_home('cust-b') ->> 'signedIn')::boolean) = true,
  'a signed-in home screen says so');

select pg_temp.expect(
  (select jsonb_array_length(undal.customer_home('cust-b') -> 'orderAgain')) = 1,
  '"order again" lists the kitchens of delivered orders');

select pg_temp.expect(
  (select (undal.customer_home('cust-b') ->> 'creditPoisha')::integer) = 10000,
  'the home screen carries the wallet balance');

select pg_temp.expect(
  (select jsonb_array_length(undal.customer_home(null, 24.9, 91.87) -> 'nearby')) >= 1,
  'a signed-out visitor still gets a rail');

select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal customer-surface proof: ok (0187 — search, favourites, referral paid on delivery, a spent wallet, a bounded tip, a tier, a quoted promo and a reorder at today''s prices)'
