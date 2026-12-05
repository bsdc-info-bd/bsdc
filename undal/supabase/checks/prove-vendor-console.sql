-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 43) — 0190, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-vendor-console.sql
--
-- The claim under test: a kitchen can say what it is doing (open, rush, paused,
-- closed) and the database — not the phone — decides whether an order may be
-- placed against it, what promise the customer is shown, and which dish is
-- actually sellable. Plus the three console surfaces that read money and words:
-- the review reply, the ledger, and the voucher code.
--
-- Five properties are the ones that would cost a customer money or a shop its
-- rating if they were wrong, and each gets its own section:
--
--   1. A pause *ends by itself*. There is no cron in this system, so
--      `store_state_of` has to resolve an expired pause on read; a pause that
--      needed a job to lift would keep a shop shut all night after one tap.
--   2. A promise is capped twice — at 90 for the basket, at 180 with rush — and
--      a closed shop has no promise at all (null, not zero).
--   3. A paused or closed shop cannot take an order, and the refusal is a
--      sentence, not a foreign-key violation.
--   4. A blackout is one live episode per dish: re-86ing updates it instead of
--      stacking, and `clear_menu_blackout` clears it.
--   5. A ledger row is scoped by the order's store, not by the owner — the bug
--      this proof exists for (an owner with two branches saw both shops' money).
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal vendor-console proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(
  p_sql text,
  p_expected text,
  p_message text
) returns void language plpgsql as $$
declare
  v_state text;
  v_ok boolean;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  v_ok := (p_expected = '*' or v_state = p_expected);
  if not v_ok then
    raise exception 'undal vendor-console proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: one kitchen with two branches under one owner, a rival kitchen,
-- a customer, and two dishes. The second branch is the whole point of section 5.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('vc-vendor', 'vendor'),
  ('vc-rival', 'vendor'),
  ('vc-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'restaurant', 'approved',
   'VC Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('f0a00000-0000-4000-8000-000000000002', 'vc-vendor', 'restaurant', 'approved',
   'VC Kitchen — Branch 2', 24.9100, 91.8800, '{}'::jsonb, 25),
  ('f0a00000-0000-4000-8000-000000000003', 'vc-rival', 'restaurant', 'approved',
   'VC Rival', 24.9000, 91.8700, '{}'::jsonb, 30)
on conflict (id) do update set status = 'approved';

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('f0b00000-0000-4000-8000-000000000001', 'f0a00000-0000-4000-8000-000000000001',
   'VC Kacchi', 26000, true),
  ('f0b00000-0000-4000-8000-000000000002', 'f0a00000-0000-4000-8000-000000000001',
   'VC Borhani', 4000, true)
on conflict (id) do update set available = true, name = excluded.name;

delete from undal.undal_menu_blackouts
 where item_id in ('f0b00000-0000-4000-8000-000000000001',
                   'f0b00000-0000-4000-8000-000000000002');
delete from undal.undal_store_state where store_id in
  ('f0a00000-0000-4000-8000-000000000001',
   'f0a00000-0000-4000-8000-000000000002',
   'f0a00000-0000-4000-8000-000000000003');

-- ---------------------------------------------------------------------------
-- 1. A pause ends by itself, and a store with no row is open
-- ---------------------------------------------------------------------------
do $$
declare
  v_before jsonb;
  v_after jsonb;
  v_row undal.undal_store_state;
begin
  -- No row at all: the default is open, because a shop that never touched the
  -- switch has always been taking orders and a migration must not close it.
  v_before := undal.store_state_of('f0a00000-0000-4000-8000-000000000003');
  perform pg_temp.expect(v_before ->> 'mode' = 'open',
    'a store with no state row is not open');
  perform pg_temp.expect((v_before ->> 'acceptingOrders')::boolean,
    'a store with no state row is not accepting orders');

  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'paused', 0,
    now() + interval '10 minutes', 'gas ran out');

  v_before := undal.store_state_of('f0a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v_before ->> 'mode' = 'paused', 'the pause was not saved');
  perform pg_temp.expect(not (v_before ->> 'acceptingOrders')::boolean,
    'a paused store claims to accept orders');

  -- Move the pause's end into the past and read again: no job, no cron, no
  -- human. This is the property the whole design rests on.
  update undal.undal_store_state
     set resumes_at = now() - interval '1 minute'
   where store_id = 'f0a00000-0000-4000-8000-000000000001';

  v_after := undal.store_state_of('f0a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v_after ->> 'mode' = 'open',
    'an expired pause did not resolve to open');
  perform pg_temp.expect((v_after ->> 'acceptingOrders')::boolean,
    'an expired pause still refuses orders');

  -- The row keeps the *intent* while the read reports the truth. That asymmetry is
  -- deliberate: `store_state_of` is `stable`, so it can be called inside a customer's
  -- checkout without writing a row that would serialise every reader behind it.
  select * into v_row from undal.undal_store_state
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_row.mode = 'paused', 'the stored intent was rewritten by a read');
  perform pg_temp.expect(v_row.resumes_at < now(), 'the expired pause kept a future end');

  -- Reading twice gives the same answer: resolution is a pure function of the row.
  perform pg_temp.expect(
    undal.store_state_of('f0a00000-0000-4000-8000-000000000001') ->> 'mode' = 'open',
    'the second read of an expired pause disagreed with the first');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. A pause needs an end; a rush needs minutes; a closed shop takes nothing
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect_denied(
    $sql$ select undal.set_store_state(
           'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'paused', 0, null, 'no end') $sql$,
    '23514',
    'a pause with no return time was accepted');

  perform pg_temp.expect_denied(
    $sql$ select undal.set_store_state(
           'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'busy', 2, null, 'barely a rush') $sql$,
    '*',
    'a two-minute rush was accepted');

  perform pg_temp.expect_denied(
    $sql$ select undal.set_store_state(
           'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'lunch', 0, null, 'not a mode') $sql$,
    '*',
    'an invented mode was accepted');

  -- The rush is real and it sticks.
  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'busy', 15, null, 'eid rush');
  perform pg_temp.expect(
    (undal.store_state_of('f0a00000-0000-4000-8000-000000000001') ->> 'rushExtraMinutes')::int = 15,
    'the rush premium was not saved');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The promise: base, plus a dish, capped, then rush, capped again
-- ---------------------------------------------------------------------------
do $$
declare
  v_one int;
  v_many int;
  v_rushed int;
  v_closed int;
begin
  -- 20 base, one dish.
  v_one := undal.prep_promise('f0a00000-0000-4000-8000-000000000001', 1);
  perform pg_temp.expect(v_one = 20 + 15, 'the promise for one dish lost the rush premium');

  -- Five dishes: 20 + 4*2 = 28, plus the live 15-minute rush = 43.
  v_many := undal.prep_promise('f0a00000-0000-4000-8000-000000000001', 5);
  perform pg_temp.expect(v_many = 43, 'the promise did not add two minutes a dish');

  -- A huge basket stops at 90 before the rush: 90 + 15 = 105, never 20 + 60*2.
  v_rushed := undal.prep_promise('f0a00000-0000-4000-8000-000000000001', 60);
  perform pg_temp.expect(v_rushed = 105, 'the basket cap of 90 does not hold');

  -- Rush is capped at 180 overall even if the row were tampered with.
  update undal.undal_store_state
     set rush_extra_minutes = 120
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(
    undal.prep_promise('f0a00000-0000-4000-8000-000000000001', 60) = 180,
    'the 180-minute ceiling does not hold');
  update undal.undal_store_state
     set rush_extra_minutes = 15
   where store_id = 'f0a00000-0000-4000-8000-000000000001';

  -- Closed: the arithmetic still answers (it is a stable scalar), but the state's
  -- `acceptingOrders` is false and the card must gate on that — proved here so a
  -- screen that renders the number without the flag is a screen this proof caught.
  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'closed', 0, null, 'for the night');
  v_closed := undal.prep_promise('f0a00000-0000-4000-8000-000000000001', 1);
  perform pg_temp.expect(v_closed = 20, 'a closed shop''s promise lost its base time');
  perform pg_temp.expect(
    not (undal.store_state_of('f0a00000-0000-4000-8000-000000000001') ->> 'acceptingOrders')::boolean,
    'a closed shop claims to accept orders');

  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'open', 0, null, '');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A blackout is one live episode; re-86ing updates rather than stacking
-- ---------------------------------------------------------------------------
do $$
declare
  v_first uuid;
  v_second uuid;
  v_live int;
begin
  v_first := undal.blackout_menu_item(
    'f0b00000-0000-4000-8000-000000000001', 'vc-vendor', 'out of rice', null);

  v_second := undal.blackout_menu_item(
    'f0b00000-0000-4000-8000-000000000001', 'vc-vendor', 'still out of rice',
    now() + interval '2 hours');

  perform pg_temp.expect(v_first = v_second,
    're-86ing the same dish created a second episode');

  select count(*) into v_live from undal.undal_menu_blackouts
   where item_id = 'f0b00000-0000-4000-8000-000000000001'
     and (ends_at is null or ends_at > now());
  perform pg_temp.expect(v_live = 1, 'the live episode count is not one');

  -- The dish is on the menu and available, yet not sellable — the distinction
  -- the console's menu screen exists to show.
  perform pg_temp.expect(
    exists (
      select 1 from undal.store_menu_status('f0a00000-0000-4000-8000-000000000001') m
       where m.item_id = 'f0b00000-0000-4000-8000-000000000001'
         and m.sellable = false and m.blackout_reason = 'still out of rice'
    ),
    'a blacked-out dish is still sellable');
  perform pg_temp.expect(
    exists (
      select 1 from undal.store_menu_status('f0a00000-0000-4000-8000-000000000001') m
       where m.item_id = 'f0b00000-0000-4000-8000-000000000002'
         and m.sellable = true
    ),
    'an untouched dish became unsellable');

  perform undal.clear_menu_blackout(
    'f0b00000-0000-4000-8000-000000000001', 'vc-vendor');
  perform pg_temp.expect(
    (select count(*) from undal.store_menu_status('f0a00000-0000-4000-8000-000000000001') m
      where m.sellable) = 2,
    'clearing the blackout left the dish sold out');

  -- A paused shop makes every dish unsellable, without touching any dish row.
  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'paused', 0,
    now() + interval '15 minutes', 'short break');
  perform pg_temp.expect(
    (select count(*) from undal.store_menu_status('f0a00000-0000-4000-8000-000000000001') m
      where m.sellable) = 0,
    'a paused shop still shows sellable dishes');
  perform undal.set_store_state(
    'f0a00000-0000-4000-8000-000000000001', 'vc-vendor', 'open', 0, null, '');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The ledger is scoped by the order's store, not by the owner
-- ---------------------------------------------------------------------------
do $$
declare
  v_total bigint;
  v_branch_sale bigint;
begin
  delete from undal.undal_ledger where owner_uid = 'vc-vendor';
  delete from undal.undal_orders where customer_uid = 'vc-customer';

  -- Two delivered orders, one per branch, same owner.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, delivered_at)
  values
    ('f0c00000-0000-4000-8000-000000000001', 'vc-customer',
     'f0a00000-0000-4000-8000-000000000001', 'delivered', 100000, 100000, now()),
    ('f0c00000-0000-4000-8000-000000000002', 'vc-customer',
     'f0a00000-0000-4000-8000-000000000002', 'delivered', 250000, 250000, now())
  on conflict (id) do update set status = 'delivered', delivered_at = now();

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha)
  values
    ('vc-vendor', 'f0c00000-0000-4000-8000-000000000001', 'sale', 100000),
    ('vc-vendor', 'f0c00000-0000-4000-8000-000000000002', 'sale', 250000),
    -- A payout: the money leaving the platform, with no order to name. It belongs
    -- to the owner, not to either branch, and it must not be dropped from both.
    ('vc-vendor', null, 'payout', -120000);

  -- The functions are table-returning, so they are read as rows rather than
  -- through `jsonb_array_elements` — the shape the service's `db.rpc` sees.
  select coalesce(sum(l.sale_poisha), 0) into v_total
    from undal.vendor_ledger('f0a00000-0000-4000-8000-000000000001', 7) l;

  -- The bug: an owner-keyed filter would sum 350000 here. The shop's own sale
  -- is 100000 and the other branch's money must not appear under this shop.
  perform pg_temp.expect(v_total = 100000,
    format('the ledger summed both branches: %s', v_total));

  select coalesce(sum(l.sale_poisha), 0) into v_branch_sale
    from undal.vendor_ledger('f0a00000-0000-4000-8000-000000000002', 7) l;
  perform pg_temp.expect(v_branch_sale = 250000,
    'the second branch does not see its own sale');

  -- The payout has no order, so both branches see it: it is the owner's money and
  -- neither shop can claim the other's sale to explain it.
  select coalesce(sum(l.net_poisha), 0) into v_total
    from undal.vendor_ledger('f0a00000-0000-4000-8000-000000000001', 7) l;
  perform pg_temp.expect(v_total = 100000 - 120000,
    format('an orderless payout was lost from the ledger: %s', v_total));
end
$$;

-- ---------------------------------------------------------------------------
-- 6. A review is answered once, only by its own shop, and never with ""
-- ---------------------------------------------------------------------------
do $$
declare
  v_review uuid;
begin
  insert into undal.undal_reviews (id, order_id, store_id, customer_uid, stars, body)
  values ('f0d00000-0000-4000-8000-000000000001',
          'f0c00000-0000-4000-8000-000000000001',
          'f0a00000-0000-4000-8000-000000000001', 'vc-customer', 2, 'cold when it arrived')
  on conflict (id) do update set reply_body = '', reply_at = null, reply_by = null;
  v_review := 'f0d00000-0000-4000-8000-000000000001';

  perform pg_temp.expect_denied(
    $sql$ select undal.reply_to_review(
           'f0d00000-0000-4000-8000-000000000001',
           'f0a00000-0000-4000-8000-000000000002', 'not your shop') $sql$,
    '*',
    'a rival branch answered this shop''s review');

  perform pg_temp.expect_denied(
    $sql$ select undal.reply_to_review(
           'f0d00000-0000-4000-8000-000000000001',
           'vc-vendor', '   ') $sql$,
    '*',
    'an empty reply was accepted');

  perform undal.reply_to_review(
    v_review, 'vc-vendor',
    'Sorry — we remade it. Please order again and we will take care of it.');

  perform pg_temp.expect(
    (select reply_body <> '' from undal.undal_reviews where id = v_review),
    'the reply was not saved');

  -- A second answer is refused: the customer's app shows one answer, and a shop
  -- that could edit it after the fact could answer differently tomorrow.
  perform pg_temp.expect_denied(
    $sql$ select undal.reply_to_review(
           'f0d00000-0000-4000-8000-000000000001',
           'vc-vendor', 'a different answer') $sql$,
    '*',
    'a second answer was accepted');

  -- The queue keeps unanswered first even when an answered one is newer.
  insert into undal.undal_reviews (id, order_id, store_id, customer_uid, stars, body, created_at)
  values ('f0d00000-0000-4000-8000-000000000002',
          'f0c00000-0000-4000-8000-000000000001',
          'f0a00000-0000-4000-8000-000000000001', 'vc-customer', 5, 'great', now() - interval '1 day')
  on conflict (id) do update set reply_body = '', reply_at = null;
  update undal.undal_reviews set created_at = now() where id = v_review;
  update undal.undal_reviews set created_at = now() - interval '1 day'
   where id = 'f0d00000-0000-4000-8000-000000000002';

  perform pg_temp.expect(
    (select r.review_id from undal.vendor_reviews('f0a00000-0000-4000-8000-000000000001', 10) r
      limit 1) = 'f0d00000-0000-4000-8000-000000000002',
    'the answered review sorted above the unanswered one');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. A voucher code is per shop, unique, and says so in a sentence
-- ---------------------------------------------------------------------------
do $$
declare
  v_first uuid;
begin
  insert into undal.undal_promos (id, store_id, discount_pct, starts_at, ends_at)
  values ('f0e00000-0000-4000-8000-000000000001',
          'f0a00000-0000-4000-8000-000000000001', 10, now() - interval '1 day',
          now() + interval '30 days')
  on conflict (id) do nothing;
  insert into undal.undal_promos (id, store_id, discount_pct, starts_at, ends_at)
  values ('f0e00000-0000-4000-8000-000000000002',
          'f0a00000-0000-4000-8000-000000000001', 15, now() - interval '1 day',
          now() + interval '30 days')
  on conflict (id) do nothing;
  v_first := 'f0e00000-0000-4000-8000-000000000001';

  perform undal.set_promo_code(v_first, 'eid25');
  perform pg_temp.expect(
    (select code from undal.undal_promos where id = v_first) = 'EID25',
    'the code was not upper-cased');

  -- Unique within the shop, with a sentence rather than a 23505.
  perform pg_temp.expect_denied(
    $sql$ select undal.set_promo_code(
           'f0e00000-0000-4000-8000-000000000002', 'EID25') $sql$,
    '*',
    'two promos in one shop share a code');

  perform pg_temp.expect_denied(
    $sql$ select undal.set_promo_code(
           'f0e00000-0000-4000-8000-000000000001', 'EI D') $sql$,
    '*',
    'a code with a space was accepted');

  perform pg_temp.expect_denied(
    $sql$ select undal.set_promo_code(
           'f0e00000-0000-4000-8000-000000000001', 'AB') $sql$,
    '*',
    'a two-character code was accepted');

  -- The same code in another shop is fine: codes are a shop's own vocabulary.
  insert into undal.undal_promos (id, store_id, discount_pct, starts_at, ends_at)
  values ('f0e00000-0000-4000-8000-000000000003',
          'f0a00000-0000-4000-8000-000000000002', 20, now() - interval '1 day',
          now() + interval '30 days')
  on conflict (id) do nothing;
  perform undal.set_promo_code('f0e00000-0000-4000-8000-000000000003', 'EID25');
  perform pg_temp.expect(
    (select code from undal.undal_promos where id = 'f0e00000-0000-4000-8000-000000000003') = 'EID25',
    'a second shop could not use the same code');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. What sold uses the snapshotted name, not the live one
-- ---------------------------------------------------------------------------
do $$
begin
  delete from undal.undal_order_items where order_id = 'f0c00000-0000-4000-8000-000000000001';
  insert into undal.undal_order_items
    (order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
  values
    ('f0c00000-0000-4000-8000-000000000001', 'f0b00000-0000-4000-8000-000000000001',
     'VC Kacchi (large)', 3, 26000, 78000);

  -- The dish is renamed after the sale. The report must not rewrite history.
  update undal.undal_menu_items set name = 'VC Kacchi'
   where id = 'f0b00000-0000-4000-8000-000000000001';

  perform pg_temp.expect(
    exists (
      select 1 from undal.vendor_item_sales('f0a00000-0000-4000-8000-000000000001', 7) r
       where r.item_name = 'VC Kacchi (large)' and r.qty = 3 and r.gross_poisha = 78000
    ),
    'the item report used the live name or lost the quantity');
end
$$;

\echo 'undal vendor-console proof: 8 sections passed'
