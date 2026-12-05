-- ---------------------------------------------------------------------------
-- Undal dispatch proof (Response 11) — 0165, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-dispatch.sql
--
-- Four things dispatch can get wrong that nobody notices until a customer is
-- angry, and one that nobody notices until an audit:
--
--   1. two riders dispatched to one bag (a unique index, not a SELECT);
--   2. a rider accepting someone else's offer;
--   3. a pickup code that replays, or that the *wrong* rider scans;
--   4. a delivered order that pays the rider twice, or writes no ledger at all —
--      `undal_ledger` has had a unique `(order_id, kind)` index since 0154 and this
--      migration is the first writer, so this is the first time it does anything;
--   5. and the §4.5 reject guard, which is the one rule that protects a customer
--      from a rider's decline.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal dispatch proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_error(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_state = '*' or sqlstate = p_state);
  end;
  if not v_ok then
    raise exception 'undal dispatch proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;
-- An explicit service-role claim, not the absence of one. `jwt_role()` falls back
-- to `''` on a connection with no claims, and every platform function in 0165
-- demands `service_role` by name.
set request.jwt.claims = '{"role":"service_role"}';

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('dp-vendor', 'vendor'),
  ('dp-customer', 'customer'),
  ('dp-rider-a', 'rider'),
  ('dp-rider-b', 'rider'),
  ('dp-rider-c', 'rider')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f0c00000-0000-4000-8000-000000000001', 'dp-vendor', 'restaurant', 'approved',
        'DP Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, avg_rating, rating_count)
values
  ('dp-rider-a', 'motorbike', 8, 'online', 4.8, 40),
  ('dp-rider-b', 'motorbike', 8, 'online', 4.2, 30),
  ('dp-rider-c', 'bicycle', 4, 'online', 4.5, 20)
on conflict (uid) do update set status = 'online';

-- Positions: A next door, B across town, C out of bicycle range.
insert into undal.undal_dispatch_events (rider_uid, event, payload)
values
  ('dp-rider-a', 'rider_position', '{"lat":24.8955,"lng":91.8690}'::jsonb),
  ('dp-rider-b', 'rider_position', '{"lat":24.9100,"lng":91.9000}'::jsonb),
  ('dp-rider-c', 'rider_position', '{"lat":24.9500,"lng":91.9500}'::jsonb);

create or replace function pg_temp.reset_orders()
returns void language plpgsql as $$
begin
  delete from undal.undal_ledger where order_id in (
    select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
  );
  delete from undal.undal_rider_assignments where order_id in (
    select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
  );
  -- Proofs first: `undal_delivery_proofs` references the order, and a reset that leaves a
  -- proof behind would make the next exercise's delivery look already evidenced.
  delete from undal.undal_delivery_proofs where order_id in (
    select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
  );
  delete from undal.undal_dispatch_events where order_id in (
    select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
  );
  delete from undal.undal_order_status_history where order_id in (
    select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
  );
  delete from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001';
end
$$;

/** A ready order: subtotal 120 BDT, so the 25 BDT small fee applies. */
create or replace function pg_temp.make_ready_order(p_status undal.undal_order_status default 'ready')
returns uuid language plpgsql as $$
declare
  v_id uuid;
begin
  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, small_fee_poisha,
     delivery_fee_poisha, total_poisha, commission_poisha, tax_poisha,
     rider_bonus_poisha, payment_method, delivery_address, delivery_lat, delivery_lng,
     qr_token_hash, qr_expires_at)
  values
    ('dp-customer', 'f0c00000-0000-4000-8000-000000000001', p_status,
     12000, 2500, 4000, 18500, 1800, 600, 360, 'cod', 'Home', 24.9000, 91.8700,
     repeat('a', 64), now() + interval '30 minutes')
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. Supply: dispatch can see who is available, and where
-- ---------------------------------------------------------------------------
do $$
declare
  v_rows integer;
  v_a_lat double precision;
begin
  select count(*) into v_rows from undal.zone_dispatch_supply(null);
  perform pg_temp.expect(v_rows = 3,
    format('dispatch saw %s riders, wanted 3', v_rows));

  select lat into v_a_lat from undal.zone_dispatch_supply(null) where rider_uid = 'dp-rider-a';
  perform pg_temp.expect(v_a_lat = 24.8955, 'the newest position per rider is not the one returned');

  -- A rider locked pending COD remittance is not supply at all: they owe the
  -- platform cash and must not be offered work. Excluding them here rather than
  -- in the Worker means a Worker bug cannot put them back on the road.
  update undal.undal_riders set status = 'locked' where uid = 'dp-rider-c';
  select count(*) into v_rows from undal.zone_dispatch_supply(null) where rider_uid = 'dp-rider-c';
  perform pg_temp.expect(v_rows = 0, 'a locked rider appeared in dispatch supply');
  update undal.undal_riders set status = 'online' where uid = 'dp-rider-c';
end
$$;

-- ---------------------------------------------------------------------------
-- 2. An offer exists only for a ready order, and only one at a time
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_live integer;
begin
  perform pg_temp.reset_orders();

  -- Not ready yet: no offer.
  v_order := pg_temp.make_ready_order('preparing');
  perform pg_temp.expect_error(
    format('select undal.offer_order_to_rider(%L, %L)', v_order, 'dp-rider-a'),
    'P0001', 'an offer was made for an order that is not ready');

  update undal.undal_orders set status = 'ready' where id = v_order;

  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a', 0.9, 1, 1.2, 6);
  perform pg_temp.expect(v_offer.status = 'offered', 'the offer was not recorded as offered');
  perform pg_temp.expect(v_offer.expires_at is not null, 'the offer has no deadline');
  perform pg_temp.expect(v_offer.rank_at_offer = 1, 'the rank at offer was not stored');

  -- Offering again supersedes: still exactly one live offer, and the first is
  -- expired rather than deleted, because "we offered it to them and moved on" is
  -- history a dispatcher needs.
  perform undal.offer_order_to_rider(v_order, 'dp-rider-b', 0.7, 2, 3.0, 12);
  select count(*) into v_live from undal.undal_rider_assignments
   where order_id = v_order and status = 'offered';
  perform pg_temp.expect(v_live = 1, format('%s live offers for one order', v_live));
  select count(*) into v_live from undal.undal_rider_assignments
   where order_id = v_order and status = 'expired';
  perform pg_temp.expect(v_live = 1, 'the superseded offer was not expired');
end
$$;

-- The partial unique index is the last line of defence: even a service-role
-- session cannot insert two live offers, so a second dispatcher cannot race.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  perform undal.offer_order_to_rider(v_order, 'dp-rider-a');

  perform pg_temp.expect_error(
    format($f$insert into undal.undal_rider_assignments (order_id, rider_uid, status)
              values (%L, 'dp-rider-b', 'offered')$f$, v_order),
    '23505', 'two live offers for one order were accepted by the database');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Accepting: the right rider, once
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_returned undal.undal_orders;
  v_status undal.undal_order_status;
  v_rider text;
  v_rider_status undal.undal_rider_status;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');

  -- Someone else cannot accept it.
  perform pg_temp.expect_error(
    format('select undal.accept_offer(%L, %L)', v_offer.id, 'dp-rider-b'),
    '42501', 'a rider accepted another rider''s offer');

  v_returned := undal.accept_offer(v_offer.id, 'dp-rider-a');
  perform pg_temp.expect(v_returned.status = 'rider_assigned', 'accepting did not assign the order');
  perform pg_temp.expect(v_returned.rider_id = 'dp-rider-a', 'the order does not name its rider');

  select status into v_rider_status from undal.undal_riders where uid = 'dp-rider-a';
  perform pg_temp.expect(v_rider_status = 'on_delivery', 'the rider is not marked on delivery');

  -- A second accept is refused, not silently applied.
  perform pg_temp.expect_error(
    format('select undal.accept_offer(%L, %L)', v_offer.id, 'dp-rider-a'),
    'P0001', 'the same offer was accepted twice');

  select status, rider_id into v_status, v_rider from undal.undal_orders where id = v_order;
  perform pg_temp.expect(v_status = 'rider_assigned' and v_rider = 'dp-rider-a',
    'a refused re-accept changed the order');
end
$$;

-- An expired offer cannot be accepted, even if the sweep has not run.
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');

  perform pg_temp.expect_error(
    format('select undal.accept_offer(%L, %L, now() + interval %L)',
           v_offer.id, 'dp-rider-a', '61 seconds'),
    'P0001', 'an offer was accepted after its deadline');

  -- A refusal changes nothing: the offer is still `offered` and still unaccepted,
  -- because the RAISE would have rolled back any bookkeeping anyway. The sweep is
  -- what writes `expired`, and it does so on the next tick.
  perform pg_temp.expect(
    (select status from undal.undal_rider_assignments where id = v_offer.id) = 'offered',
    'a refused late accept mutated the offer row');
  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_order) = 'ready',
    'a refused late accept moved the order');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Declining: reason and the alternative-rider guard
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');

  perform pg_temp.expect_error(
    format('select undal.reject_offer(%L, %L, %L, true)', v_offer.id, 'dp-rider-a', ''),
    'P0001', 'a decline with no reason was accepted');
  perform pg_temp.expect_error(
    format('select undal.reject_offer(%L, %L, %L, true)', v_offer.id, 'dp-rider-a', 'no'),
    'P0001', 'a two-character reason was accepted as a decline reason');

  perform pg_temp.expect_error(
    format('select undal.reject_offer(%L, %L, %L, false)', v_offer.id, 'dp-rider-a', 'too far'),
    'P0001', 'a decline was allowed with no alternative rider');

  -- And the offer is still live after two refusals: the rider did not lose it.
  perform pg_temp.expect(
    (select status from undal.undal_rider_assignments where id = v_offer.id) = 'offered',
    'a refused decline changed the offer');

  perform undal.reject_offer(v_offer.id, 'dp-rider-a', '  too far out  ', true);
  perform pg_temp.expect(
    (select status from undal.undal_rider_assignments where id = v_offer.id) = 'rejected',
    'a valid decline was not recorded');
  perform pg_temp.expect(
    (select reason from undal.undal_rider_assignments where id = v_offer.id) = 'too far out',
    'the decline reason was not trimmed and stored');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The sweep: expired offers come back as re-dispatch work
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_returned record;
  v_count integer := 0;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  perform undal.offer_order_to_rider(v_order, 'dp-rider-a');

  -- Nothing has expired yet.
  select count(*) into v_count from undal.expire_stale_offers(now());
  perform pg_temp.expect(v_count = 0, 'the sweep expired a live offer');

  for v_returned in select * from undal.expire_stale_offers(now() + interval '61 seconds') loop
    v_count := v_count + 1;
    perform pg_temp.expect(v_returned.order_id = v_order,
      'the sweep reported the wrong order for re-dispatch');
  end loop;
  perform pg_temp.expect(v_count = 1, format('the sweep expired %s offers, wanted 1', v_count));
end
$$;

-- The sweep is the platform's. A rider who could run it could clear their own
-- queue of orders they do not want.
do $$
begin
  perform pg_temp.expect(
    not has_function_privilege('authenticated', 'undal.expire_stale_offers(timestamptz)', 'EXECUTE'),
    'a signed-in session can run the offer sweep');
  perform pg_temp.expect(
    not has_function_privilege('authenticated',
      'undal.offer_order_to_rider(uuid,text,numeric,integer,numeric,numeric,timestamptz)', 'EXECUTE'),
    'a signed-in session can offer an order');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Pickup: the QR is single-use, and only the assigned rider may scan
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_result jsonb;
  v_hash text;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');
  perform undal.accept_offer(v_offer.id, 'dp-rider-a');

  select qr_token_hash into v_hash from undal.undal_orders where id = v_order;

  -- The wrong rider.
  perform pg_temp.expect_error(
    format('select undal.verify_pickup(%L, %L, %L)', v_order, 'dp-rider-b', v_hash),
    '42501', 'a rider verified a pickup for someone else''s order');

  -- The wrong code.
  v_result := undal.verify_pickup(v_order, 'dp-rider-a', repeat('0', 64));
  perform pg_temp.expect((v_result ->> 'ok')::boolean is false, 'a wrong code verified');
  perform pg_temp.expect(v_result ->> 'code' = 'mismatch', 'a wrong code is not reported as a mismatch');

  -- The right code.
  v_result := undal.verify_pickup(v_order, 'dp-rider-a', v_hash);
  perform pg_temp.expect((v_result ->> 'ok')::boolean, format('the right code failed: %s', v_result));
  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_order) = 'picked_up',
    'a verified pickup did not move the order');

  -- Replay: the hash is gone, and the answer says so without confirming the code.
  v_result := undal.verify_pickup(v_order, 'dp-rider-a', v_hash);
  perform pg_temp.expect((v_result ->> 'ok')::boolean is false, 'a replay verified');
  perform pg_temp.expect(v_result ->> 'code' = 'already_verified',
    'a replay is not reported as already verified');
end
$$;

-- An expired code is refused with its own message, because "get it re-scanned" is
-- a different action from "check the digits".
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_hash text;
  v_result jsonb;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');
  perform undal.accept_offer(v_offer.id, 'dp-rider-a');
  select qr_token_hash into v_hash from undal.undal_orders where id = v_order;

  v_result := undal.verify_pickup(v_order, 'dp-rider-a', v_hash, now() + interval '31 minutes');
  perform pg_temp.expect((v_result ->> 'ok')::boolean is false, 'an expired code verified');
  perform pg_temp.expect(v_result ->> 'code' = 'expired', 'an expired code is not reported as expired');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Delivery: the ledger, once, with the right signs
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_result jsonb;
  v_rows integer;
  v_sale integer;
  v_commission integer;
  v_tax integer;
  v_delivery integer;
  v_bonus integer;
  v_rider_share integer;
  v_vendor_share integer;
  v_shifts integer;
  v_qr text;
begin
  perform pg_temp.reset_orders();

  -- An active shift, so COD is recorded against something.
  insert into undal.undal_rider_shifts (rider_uid, status, cod_collected_poisha)
  values ('dp-rider-a', 'active', 0);

  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');
  perform undal.accept_offer(v_offer.id, 'dp-rider-a');
  -- A separate variable: `v_bonus` is reused below for the ledger's bonus row and
  -- holding a hex hash in an integer variable is a 22P02 waiting to happen.
  select qr_token_hash into v_qr from undal.undal_orders where id = v_order;
  perform undal.verify_pickup(v_order, 'dp-rider-a', v_qr);

  -- R42's guard: a delivery is completed with evidence, and this proof predated it. The
  -- order under test is a handover, so the evidence is the customer's PIN — recorded
  -- through the function that records it, not by inserting the row directly, so this
  -- exercise and the app take the same path.
  perform undal.record_delivery_proof(v_order, 'dp-rider-a', 'pin', null, null, true, '');

  v_result := undal.complete_delivery(v_order, 'dp-rider-a');
  perform pg_temp.expect((v_result ->> 'status') = 'delivered', 'the delivery did not complete');
  perform pg_temp.expect((v_result ->> 'codCollectedPoisha')::integer = 18500,
    format('COD collected was %s, wanted 18500', v_result ->> 'codCollectedPoisha'));

  select count(*) into v_rows from undal.undal_ledger where order_id = v_order;
  perform pg_temp.expect(v_rows = 7, format('the delivery wrote %s ledger rows, wanted 7', v_rows));

  select amount_poisha into v_sale from undal.undal_ledger
   where order_id = v_order and kind = 'sale';
  select amount_poisha into v_commission from undal.undal_ledger
   where order_id = v_order and kind = 'commission';
  select amount_poisha into v_tax from undal.undal_ledger
   where order_id = v_order and kind = 'tax';
  select amount_poisha into v_delivery from undal.undal_ledger
   where order_id = v_order and kind = 'delivery';
  select amount_poisha into v_bonus from undal.undal_ledger
   where order_id = v_order and kind = 'bonus' and owner_uid = 'dp-rider-a';
  select amount_poisha into v_rider_share from undal.undal_ledger
   where order_id = v_order and kind = 'small_fee_share' and owner_uid = 'dp-rider-a';
  select amount_poisha into v_vendor_share from undal.undal_ledger
   where order_id = v_order and kind = 'small_fee_share' and owner_uid = 'dp-vendor';

  perform pg_temp.expect(v_sale = 12000, format('sale was %s', v_sale));
  perform pg_temp.expect(v_commission = -1800, format('the commission row was %s, wanted -1800', v_commission));
  perform pg_temp.expect(v_tax = -600, format('the tax row was %s, wanted -600', v_tax));
  perform pg_temp.expect(v_delivery = 4000, format('the delivery row was %s, wanted 4000', v_delivery));
  perform pg_temp.expect(v_bonus = 360, format('the rider bonus row was %s, wanted 360', v_bonus));
  perform pg_temp.expect(v_rider_share = 500 and v_vendor_share = 500,
    'the 25 BDT small fee was not split 5/5/15');

  -- The shift's COD purse moved by the order total, which is what the end-of-shift
  -- lock is computed from.
  select cod_collected_poisha into v_shifts from undal.undal_rider_shifts
   where rider_uid = 'dp-rider-a' and status = 'active' order by started_at desc limit 1;
  perform pg_temp.expect(v_shifts = 18500, format('COD purse was %s, wanted 18500', v_shifts));

  -- The rider is free again.
  perform pg_temp.expect(
    (select status from undal.undal_riders where uid = 'dp-rider-a') = 'online',
    'the rider was not released after delivering their last order');

  delete from undal.undal_rider_shifts where rider_uid = 'dp-rider-a' and status = 'active';
end
$$;

-- A second "Delivered" is refused by the transition table *and* by the ledger's
-- unique index. This is the double-tap that pays a rider twice.
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
  v_hash text;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');
  perform undal.accept_offer(v_offer.id, 'dp-rider-a');
  select qr_token_hash into v_hash from undal.undal_orders where id = v_order;
  perform undal.verify_pickup(v_order, 'dp-rider-a', v_hash);
  -- The evidence the guard asks for, recorded the way the app records it.
  perform undal.record_delivery_proof(v_order, 'dp-rider-a', 'pin', null, null, true, '');
  perform undal.complete_delivery(v_order, 'dp-rider-a');

  perform pg_temp.expect_error(
    format('select undal.complete_delivery(%L, %L)', v_order, 'dp-rider-a'),
    'P0001', 'the same order was delivered twice');

  perform pg_temp.expect(
    (select count(*) from undal.undal_ledger where order_id = v_order and kind = 'delivery') = 1,
    'a double delivery paid the rider twice');
end
$$;

-- Delivering someone else's order is refused.
do $$
declare
  v_order uuid;
  v_offer undal.undal_rider_assignments;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();
  v_offer := undal.offer_order_to_rider(v_order, 'dp-rider-a');
  perform undal.accept_offer(v_offer.id, 'dp-rider-a');

  perform pg_temp.expect_error(
    format('select undal.complete_delivery(%L, %L)', v_order, 'dp-rider-b'),
    '42501', 'a rider completed a delivery for another rider''s order');
  perform pg_temp.expect(
    (select count(*) from undal.undal_ledger where order_id = v_order) = 0,
    'a refused delivery still wrote ledger rows');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. The COD lock: a rider in remittance debt cannot be offered work
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_orders();
  v_order := pg_temp.make_ready_order();

  update undal.undal_riders set status = 'locked' where uid = 'dp-rider-c';
  perform pg_temp.expect_error(
    format('select undal.offer_order_to_rider(%L, %L)', v_order, 'dp-rider-c'),
    'P0001', 'a locked rider was offered an order');
  update undal.undal_riders set status = 'online' where uid = 'dp-rider-c';
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Reproducible geometry: the SQL and TypeScript haversine agree
--
-- Dispatch ranks in TypeScript and `undal.km_between` computes the same distance
-- in SQL. If they drift, a rider can be outside the radius in one and inside in
-- the other, which is exactly the sort of disagreement that shows up as "the app
-- said it was close".
-- ---------------------------------------------------------------------------
do $$
declare
  v_sql_km numeric;
begin
  v_sql_km := undal.km_between(24.8949, 91.8687, 24.9000, 91.8700);
  -- `haversineKm(24.8949, 91.8687, 24.9000, 91.8700)` in `shared-math/dispatch.ts`
  -- is 0.58205 km. The two implementations must agree to the metre, because a
  -- rider can otherwise be inside the radius in one and outside in the other.
  perform pg_temp.expect(abs(v_sql_km - 0.5821) < 0.001,
    format('km_between disagrees with haversineKm: %s vs 0.5821', v_sql_km));
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Leave no fixtures behind
-- ---------------------------------------------------------------------------
select pg_temp.reset_orders();
reset role;
reset request.jwt.claims;
delete from undal.undal_ledger where order_id in (
  select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
);
delete from undal.undal_rider_assignments where order_id in (
  select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
);
delete from undal.undal_order_status_history where order_id in (
  select id from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001'
);
delete from undal.undal_orders where store_id = 'f0c00000-0000-4000-8000-000000000001';
delete from undal.undal_dispatch_events where rider_uid like 'dp-rider-%';
delete from undal.undal_rider_shifts where rider_uid like 'dp-rider-%';
delete from undal.undal_riders where uid like 'dp-rider-%';
delete from undal.undal_stores where id = 'f0c00000-0000-4000-8000-000000000001';
delete from undal.undal_profiles where uid like 'dp-%';

\o
select 'dispatch proof: all assertions passed' as result;
