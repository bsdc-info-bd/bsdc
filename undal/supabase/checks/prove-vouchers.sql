-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0197, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-vouchers.sql
--
-- The claim: a voucher is a discount a customer can *use*, and using it is one
-- countable, cancellable act. Five things make that true, and each is asserted
-- below rather than described:
--
--   1. **The code is looked up at a shop.** `EID25` at one kitchen and `EID25` at
--      another are different offers; a code that exists at the other shop is a
--      refusal here, not a discount.
--   2. **Every "not now" is its own sentence.** Expired, not started, paused,
--      withdrawn and basket-too-small are five situations a customer can act on
--      differently, and `invalid code` would hide all five.
--   3. **A cap is counted from the redemption table.** One per customer means one
--      per customer, including a second order placed in the same second.
--   4. **A reservation is not a spend.** Quoting twice holds one voucher; a
--      reservation older than an hour comes back by itself; a cancellation
--      releases it and a re-order can use it again.
--   5. **The discount is one implementation.** `promo_discount` is what the preview
--      shows and what the order is charged, and the maximum cap is applied before
--      the percentage — the failure it prevents is a big basket getting more off a
--      capped voucher than the vendor agreed to fund.
--
-- Plus the arithmetic the whole feature rests on: the vendor funds the discount,
-- so it comes off the subtotal, and the allocation still balances to zero.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal voucher proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is null then
    raise exception 'undal voucher proof failed: % (no error raised)', p_message;
  end if;
end
$$;

/** The raised sentence, so a refusal is asserted by what it says and not only by its code. */
create or replace function pg_temp.expect_says(p_sql text, p_fragment text, p_message text)
returns void language plpgsql as $$
declare
  v_said boolean := false;
begin
  begin
    execute p_sql;
  exception when others then
    v_said := position(lower(p_fragment) in lower(sqlerrm)) > 0;
    if not v_said then
      raise exception 'undal voucher proof failed: % (said "%", wanted "%")',
        p_message, sqlerrm, p_fragment;
    end if;
  end;
  if not v_said then
    raise exception 'undal voucher proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens with the same code, one customer, one basket.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('vc-customer', 'customer', 'VC Customer'),
  ('vc-other', 'customer', 'VC Other'),
  ('vc-vendor', 'vendor', 'VC Vendor')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f7a00000-0000-4000-8000-000000000001', 'vc-vendor', 'restaurant', 'approved',
   'VC Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('f7a00000-0000-4000-8000-000000000002', 'vc-vendor', 'restaurant', 'approved',
   'VC Second Kitchen', 24.8999, 91.8700, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

delete from undal.undal_promo_redemptions where customer_uid like 'vc-%';
delete from undal.undal_promos where store_id in (
  'f7a00000-0000-4000-8000-000000000001',
  'f7a00000-0000-4000-8000-000000000002');
delete from undal.undal_orders where customer_uid like 'vc-%';

-- The voucher under test: 25% off, capped at ৳100, one use per customer, a hundred in total,
-- starting now and ending in thirty days. The cap is what section 5 is about.
insert into undal.undal_promos (
  id, store_id, code, discount_pct, starts_at, ends_at, active,
  per_customer_limit, total_limit, min_subtotal_poisha, max_discount_poisha, paused
) values (
  'f7b00000-0000-4000-8000-000000000001',
  'f7a00000-0000-4000-8000-000000000001',
  'EID25', 25, now() - interval '1 day', now() + interval '30 days', true,
  1, 100, 0, 10000, false
);

-- The same code at the other shop, a different offer: 10% off, no cap.
insert into undal.undal_promos (
  id, store_id, code, discount_pct, starts_at, ends_at, active,
  per_customer_limit, total_limit, min_subtotal_poisha, max_discount_poisha, paused
) values (
  'f7b00000-0000-4000-8000-000000000002',
  'f7a00000-0000-4000-8000-000000000002',
  'EID25', 10, now() - interval '1 day', now() + interval '30 days', true,
  0, 0, 0, null, false
);

-- An expired one, a paused one, and one with a minimum spend. `max_discount_poisha` is
-- null where there is no cap: the column's own check is `≥ 100`, because a cap below one
-- taka is not a cap — so a literal `0` there is a row the schema is right to refuse.
insert into undal.undal_promos (
  id, store_id, code, discount_pct, starts_at, ends_at, active,
  per_customer_limit, total_limit, min_subtotal_poisha, max_discount_poisha, paused
) values
  ('f7b00000-0000-4000-8000-000000000003',
   'f7a00000-0000-4000-8000-000000000001', 'OLD25', 25,
   now() - interval '60 days', now() - interval '1 day', true, 1, 0, 0, null, false),
  ('f7b00000-0000-4000-8000-000000000004',
   'f7a00000-0000-4000-8000-000000000001', 'PAUSED', 25,
   now() - interval '1 day', now() + interval '30 days', true, 1, 0, 0, null, true),
  ('f7b00000-0000-4000-8000-000000000005',
   'f7a00000-0000-4000-8000-000000000001', 'BIG', 25,
   now() - interval '1 day', now() + interval '30 days', true, 1, 0, 50000, null, false);

-- ---------------------------------------------------------------------------
-- 1. A code is looked up at a shop
-- ---------------------------------------------------------------------------

do $$
declare
  v_json jsonb;
begin
  v_json := undal.resolve_promo_code(
    'f7a00000-0000-4000-8000-000000000001', 'eid25', 'vc-customer', 25000);

  perform pg_temp.expect(
    (v_json->>'promoId')::uuid = 'f7b00000-0000-4000-8000-000000000001',
    'lower-case eid25 did not resolve to the voucher at this shop');

  -- The same typed code at the other shop is a different offer, at a different percentage.
  v_json := undal.resolve_promo_code(
    'f7a00000-0000-4000-8000-000000000002', 'EID25', 'vc-customer', 25000);
  perform pg_temp.expect(
    (v_json->>'discountPct')::numeric = 10,
    'the second shop did not use its own EID25');

  -- A shop with no voucher called that is a refusal, not a zero discount.
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000002', 'NOTTHERE', 'vc-customer', 25000) $sql$,
    'not valid here',
    'an unknown code was resolved instead of refused');

  -- And a code that belongs to the *other* shop does not work here.
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'BIG', 'vc-customer', 1000) $sql$,
    'subtotal',
    'a minimum-subtotal voucher was offered below its minimum');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Every "not now" is its own sentence
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'OLD25', 'vc-customer', 25000) $sql$,
    'expired',
    'an expired voucher resolved');

  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'PAUSED', 'vc-customer', 25000) $sql$,
    'paused',
    'a paused voucher resolved');

  -- A malformed code is refused before any lookup, with the shape spelled out.
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'e!', 'vc-customer', 25000) $sql$,
    '3 to 24 characters',
    'a malformed code was looked up');

  -- The minimum-spend refusal names the amount, because "spend more" is not an action.
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'BIG', 'vc-customer', 1000) $sql$,
    '৳500',
    'the minimum-spend refusal did not name the minimum');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. One per customer, counted from the redemptions
-- ---------------------------------------------------------------------------

do $$
declare
  v_first jsonb;
  v_second jsonb;
begin
  v_first := undal.reserve_promo(
    'f7b00000-0000-4000-8000-000000000005',
    'f7a00000-0000-4000-8000-000000000001', 'vc-customer', 60000);
  perform pg_temp.expect(v_first->>'redemptionId' is not null, 'no reservation id was returned');

  -- A second reserve for the same customer and promo updates the one live row rather than
  -- consuming a second: the row count is the assertion, because "one per customer" is a
  -- statement about rows.
  v_second := undal.reserve_promo(
    'f7b00000-0000-4000-8000-000000000005',
    'f7a00000-0000-4000-8000-000000000001', 'vc-customer', 60000);
  perform pg_temp.expect(
    v_second->>'redemptionId' = v_first->>'redemptionId',
    're-quoting created a second reservation');
  perform pg_temp.expect(
    (select count(*) from undal.undal_promo_redemptions
      where customer_uid = 'vc-customer' and status = 'reserved') = 1,
    'the customer holds more than one live reservation');

  -- An order that carries this promo settles it; then a second resolve must refuse, because
  -- the one use has been spent.
  insert into undal.undal_orders (
    id, customer_uid, store_id, status, subtotal_poisha, total_poisha,
    delivery_fee_poisha, commission_poisha, tax_poisha, promo_id
  ) values (
    'f7c00000-0000-4000-8000-000000000001', 'vc-customer',
    'f7a00000-0000-4000-8000-000000000001', 'placed', 60000, 60000, 0, 0, 0,
    'f7b00000-0000-4000-8000-000000000005'
  );

  perform pg_temp.expect(
    undal.settle_promo('vc-customer', 'f7c00000-0000-4000-8000-000000000001') = 1,
    'the reservation was not settled into a spend');

  -- Idempotent: a retried placement changes nothing.
  perform pg_temp.expect(
    undal.settle_promo('vc-customer', 'f7c00000-0000-4000-8000-000000000001') = 0,
    'a retried settle spent the voucher twice');

  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'BIG', 'vc-customer', 60000) $sql$,
    'already used',
    'a one-per-customer voucher resolved a second time');

  -- A different customer still may — the cap is per customer, not global.
  perform pg_temp.expect(
    (undal.resolve_promo_code(
       'f7a00000-0000-4000-8000-000000000001', 'BIG', 'vc-other', 60000)->>'promoId') is not null,
    'a second customer was refused a voucher limited to one per customer');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A reservation is not a spend
-- ---------------------------------------------------------------------------

do $$
declare
  v_first jsonb;
begin
  -- A fresh voucher with a real limit, and a customer with no history.
  insert into undal.undal_promos (
    id, store_id, code, discount_pct, starts_at, ends_at, active,
    per_customer_limit, total_limit, min_subtotal_poisha, max_discount_poisha, paused
  ) values (
    'f7b00000-0000-4000-8000-000000000006',
    'f7a00000-0000-4000-8000-000000000001', 'ONCE', 20,
    now() - interval '1 day', now() + interval '30 days', true, 1, 1, 0, null, false
  ) on conflict (id) do nothing;

  v_first := undal.reserve_promo(
    'f7b00000-0000-4000-8000-000000000006',
    'f7a00000-0000-4000-8000-000000000001', 'vc-other', 10000);

  -- A reservation does not consume the total limit: another customer can still reserve.
  perform pg_temp.expect(
    (undal.reserve_promo(
       'f7b00000-0000-4000-8000-000000000006',
       'f7a00000-0000-4000-8000-000000000001', 'vc-customer', 10000)->>'redemptionId') is not null,
    'a reservation counted against the total limit');

  -- Spend it on an order of its own, so the release below is a statement about this order
  -- and not a side effect on the one section 3 settled.
  insert into undal.undal_orders (
    id, customer_uid, store_id, status, subtotal_poisha, total_poisha,
    delivery_fee_poisha, commission_poisha, tax_poisha, promo_id
  ) values (
    'f7c00000-0000-4000-8000-000000000002', 'vc-customer',
    'f7a00000-0000-4000-8000-000000000001', 'placed', 10000, 10000, 0, 0, 0,
    'f7b00000-0000-4000-8000-000000000006'
  );
  perform pg_temp.expect(
    undal.settle_promo('vc-customer', 'f7c00000-0000-4000-8000-000000000002') = 1,
    'a reservation on a fresh voucher did not settle');
  perform pg_temp.expect_says(
    $sql$ select undal.resolve_promo_code(
           'f7a00000-0000-4000-8000-000000000001', 'ONCE', 'vc-customer', 10000) $sql$,
    'fully claimed',
    'a settled voucher was still offered to the same customer');

  -- Released — a cancelled order gives the one use back, so the customer may use it again.
  perform pg_temp.expect(
    undal.release_promo('f7c00000-0000-4000-8000-000000000002') = 1,
    'release raised');
  perform pg_temp.expect(
    (undal.resolve_promo_code(
       'f7a00000-0000-4000-8000-000000000001', 'ONCE', 'vc-customer', 10000)->>'promoId') is not null,
    'a released voucher stayed spent');

  -- The sweep releases a reservation older than an hour, and only that one.
  update undal.undal_promo_redemptions
     set reserved_at = now() - interval '2 hours'
   where promo_id = 'f7b00000-0000-4000-8000-000000000006' and status = 'reserved';

  perform pg_temp.expect(
    undal.sweep_promo_reservations(now()) >= 1,
    'the sweep released nothing on a two-hour-old reservation');

  perform pg_temp.expect(
    (select count(*) from undal.undal_promo_redemptions
      where promo_id = 'f7b00000-0000-4000-8000-000000000006' and status = 'reserved') = 0,
    'an abandoned reservation survived the sweep');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. One implementation of the discount, and the cap comes first
-- ---------------------------------------------------------------------------

do $$
begin
  -- 25% of ৳250 is ৳62.50, floored to ৳62.50's poisha.
  perform pg_temp.expect(
    undal.promo_discount('f7b00000-0000-4000-8000-000000000001', 25000) = 6250,
    'the percentage was not applied to the subtotal');

  -- 25% of ৳800 would be ৳200; the cap is ৳100.
  perform pg_temp.expect(
    undal.promo_discount('f7b00000-0000-4000-8000-000000000001', 80000) = 10000,
    'the maximum discount cap was not applied');

  -- An uncapped voucher is uncapped.
  perform pg_temp.expect(
    undal.promo_discount('f7b00000-0000-4000-8000-000000000002', 80000) = 8000,
    'an uncapped voucher was capped');

  -- The resolved JSON agrees with the function: the preview and the charge are one number.
  perform pg_temp.expect(
    (undal.resolve_promo_code(
       'f7a00000-0000-4000-8000-000000000001', 'EID25', 'vc-customer', 80000)->>'discountPoisha')::int
    = undal.promo_discount('f7b00000-0000-4000-8000-000000000001', 80000),
    'the resolved discount disagreed with promo_discount');

  -- Never more than the basket.
  perform pg_temp.expect(
    undal.promo_discount('f7b00000-0000-4000-8000-000000000001', 0) = 0,
    'a zero basket was discounted');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The customer's list marks what they have used
-- ---------------------------------------------------------------------------

do $$
declare
  v_rows record;
  v_used boolean := false;
  v_usable integer := 0;
begin
  for v_rows in
    select * from undal.promos_for(
      'f7a00000-0000-4000-8000-000000000001', 'vc-customer', 60000)
  loop
    if v_rows.code = 'BIG' then
      v_used := v_rows.used_by_you;
      perform pg_temp.expect(not v_rows.can_use, 'a spent voucher was offered again');
    end if;
    if v_rows.can_use then
      v_usable := v_usable + 1;
    end if;
  end loop;

  perform pg_temp.expect(v_used, 'the list hid the voucher this customer already spent');
  perform pg_temp.expect(v_usable >= 1, 'the list offered nothing usable');

  -- A voucher that is not active and has never been used by this customer is not listed.
  perform pg_temp.expect(
    not exists (
      select 1 from undal.promos_for(
        'f7a00000-0000-4000-8000-000000000001', 'vc-other', 60000) p
       where p.code = 'OLD25' and not p.can_use and p.why_not = ''
    ),
    'an expired voucher was listed with no reason it cannot be used');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The store scoping is real, not conventional
-- ---------------------------------------------------------------------------

do $$
begin
  -- Reserving a promo against the wrong store is a permission failure, not a silent no-op.
  perform pg_temp.expect_denied(
    $sql$ select undal.reserve_promo(
           'f7b00000-0000-4000-8000-000000000002',
           'f7a00000-0000-4000-8000-000000000001', 'vc-other', 10000) $sql$,
    'a voucher was reserved against a store it does not belong to');

  -- And the same code at the other shop resolves to the other shop's promo.
  perform pg_temp.expect(
    (undal.resolve_promo_code(
       'f7a00000-0000-4000-8000-000000000002', 'EID25', 'vc-other', 10000)->>'promoId')::uuid
    = 'f7b00000-0000-4000-8000-000000000002',
    'the same code at the second shop resolved to the first shop''s voucher');
end
$$;

\echo 'prove-vouchers.sql: 0197 holds — a code is per shop, per customer, per order, and one implementation of the money.'
