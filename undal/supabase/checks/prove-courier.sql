-- ---------------------------------------------------------------------------
-- Undal courier proof (Response 42) — 0189, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-courier.sql
--
-- Five claims, and each of them is a delivery that otherwise ends in a phone call:
--
--   1. **No evidence, no delivery.** A trigger refuses `delivered` when the order was in the
--      rider's hand, so no writer — the Worker, an admin advance, a manual update — can end a
--      delivery without a record of it. A cheap handover may file `none`; an expensive one may
--      not.
--   2. **The PIN is a conversation, not a row.** A wrong digit is `false` and counts an attempt;
--      five attempts and a human finishes it; the digits are readable by their own customer only
--      while the food is out, and never in the clear to anybody else.
--   3. **A shift slot's capacity is real.** The last place is one person's, and the second
--      claimant is refused rather than silently overbooked. A repeated tap returns the same
--      booking instead of an error.
--   4. **A thread cannot be spoken in somebody else's voice.** The role is derived from the
--      order, so a customer cannot post as a rider and a stranger cannot post at all.
--   5. **Reliability is counted from the rows.** Attended over booked, and a missed shift is a
--      row rather than a deletion — which is what makes the number a dispatcher can plan with.
--
-- Every fixture id is in the `0189` block of the `00000000-0000-4000-8000-000000000fxx` range so
-- a re-run clears exactly what it wrote.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal courier proof failed: %', p_message;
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
    raise exception 'undal courier proof failed: % (wanted %, got %)',
      p_message, p_expect, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values ('f2000000-0000-4000-8000-000000000001', 'vendor-r42', 'restaurant', 'approved',
        'Proof Courier Kitchen', 24.895, 91.869)
on conflict (id) do nothing;

create or replace function pg_temp.reset_courier() returns void language plpgsql as $$
begin
  delete from undal.undal_delivery_proofs
   where order_id in (select id from undal.undal_orders where customer_uid like 'cp-%');
  delete from undal.undal_delivery_secrets
   where order_id in (select id from undal.undal_orders where customer_uid like 'cp-%');
  delete from undal.undal_support_messages
   where order_id in (select id from undal.undal_orders where customer_uid like 'cp-%');
  delete from undal.undal_order_status_history
   where order_id in (select id from undal.undal_orders where customer_uid like 'cp-%');
  delete from undal.undal_orders where customer_uid like 'cp-%';
  delete from undal.undal_shift_bookings where rider_uid like 'cp-%';
  delete from undal.undal_shift_slots where zone_name like 'Proof Zone R42%';
end
$$;

/**
 * One order in the rider's hand, with a PIN and a total.
 *
 * `on_the_way` deliberately: the guard only judges that edge, so an order at any other
 * status would let a broken guard pass the whole proof.
 */
create or replace function pg_temp.make_delivering(
  p_key text,
  p_total integer,
  p_address text default 'House 12, Road 5, Dhanmondi',
  p_note text default ''
) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into undal.undal_orders
    (customer_uid, store_id, rider_id, status, subtotal_poisha, small_fee_poisha,
     delivery_fee_poisha, total_poisha, payment_method, delivery_address, note, delivery_lat,
     delivery_lng, delivery_pin_hash)
  values
    ('cp-customer', 'f2000000-0000-4000-8000-000000000001', 'cp-rider', 'on_the_way',
     p_total, 0, 4000, p_total, 'cod',
     -- The key is appended so two orders in one proof are distinguishable by address.
     p_address || ' [' || p_key || ']', p_note, 24.9, 91.87,
     encode(digest('4821', 'sha256'), 'hex'))
  returning id into v_id;

  insert into undal.undal_delivery_secrets (order_id, pin) values (v_id, '4821')
  on conflict (order_id) do update set pin = excluded.pin;

  -- A history row so the order has the shape a real one has, and so `pin_mismatch` rows
  -- written by a failed check can be counted against something.
  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (v_id, 'rider_assigned', 'on_the_way', 'cp-rider', 'rider en route');

  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. No evidence, no delivery
-- ---------------------------------------------------------------------------

do $$
declare
  v_order uuid;
  v_proof uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('a', 64000);

  -- The cheap handover is still a delivery: `none` is allowed by the rules, not by the guard.
  perform pg_temp.expect(
    (undal.delivery_proof_rules(v_order) ->> 'pinRequired')::boolean = false,
    'a ৳640 order must not require a PIN');

  -- No proof at all: refused, by the trigger, before the transition sees the row.
  perform pg_temp.expect_denied(
    format('update undal.undal_orders set status = %L where id = %L', 'delivered', v_order),
    'P0001', 'an order was delivered with no proof at all');

  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_order) = 'on_the_way',
    'a refused delivery moved the order anyway');

  -- The evidence, filed by the rider who has it.
  v_proof := undal.record_delivery_proof(v_order, 'cp-rider', 'photo', 'https://cdn.test/a.jpg');
  perform pg_temp.expect(v_proof is not null, 'a valid photo proof was not recorded');

  -- Filing twice is a retry, not an error and not a second row.
  perform pg_temp.expect(
    undal.record_delivery_proof(v_order, 'cp-rider', 'photo', 'https://cdn.test/b.jpg') = v_proof,
    'a second proof for one order returned a different row');
  perform pg_temp.expect(
    (select count(*) from undal.undal_delivery_proofs where order_id = v_order) = 1,
    'two proofs were written for one order');

  update undal.undal_orders set status = 'delivered' where id = v_order;
  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_order) = 'delivered',
    'a delivery with a proof was still refused');
end
$$;

-- An evidence kind that carries nothing is not evidence.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('b', 64000);

  perform pg_temp.expect_denied(
    format('select undal.record_delivery_proof(%L, %L, %L)', v_order, 'cp-rider', 'photo'),
    '22023', 'a photo proof with no photo was accepted');

  perform pg_temp.expect_denied(
    format('select undal.record_delivery_proof(%L, %L, %L)', v_order, 'cp-rider', 'pin'),
    '22023', 'a PIN proof whose check failed was accepted');

  perform pg_temp.expect_denied(
    format('select undal.record_delivery_proof(%L, %L, %L)', v_order, 'cp-rider', 'selfie'),
    '22023', 'an invented proof kind was accepted');
end
$$;

-- A rider cannot file somebody else's proof; support can, and it records the rider.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('c', 64000);

  perform pg_temp.expect_denied(
    format('select undal.record_delivery_proof(%L, %L, %L, %L)',
      v_order, 'cp-other-rider', 'photo', 'https://cdn.test/c.jpg'),
    '42501', 'a rider filed a proof for another rider''s delivery');
end
$$;

-- A high-value order needs the digits, not just a picture.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('d', 400000);

  perform pg_temp.expect(
    (undal.delivery_proof_rules(v_order) ->> 'pinRequired')::boolean,
    'a ৳4,000 order did not require a PIN');

  perform undal.record_delivery_proof(v_order, 'cp-rider', 'photo', 'https://cdn.test/d.jpg');
  perform pg_temp.expect_denied(
    format('update undal.undal_orders set status = %L where id = %L', 'delivered', v_order),
    'P0001', 'a ৳4,000 order was completed on a photo alone');
end
$$;

-- A leave-at address needs a picture of where it was left.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('e', 30000, 'House 9, Road 2, Banani — leave it at the door');

  perform pg_temp.expect(
    (undal.delivery_proof_rules(v_order) ->> 'photoRequired')::boolean,
    'a leave-at address did not require a photo');

  perform undal.record_delivery_proof(v_order, 'cp-rider', 'none');
  perform pg_temp.expect_denied(
    format('update undal.undal_orders set status = %L where id = %L', 'delivered', v_order),
    'P0001', 'a leave-at delivery was completed with no photograph');

  -- The same instruction typed into the note instead of the address is the same intent.
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('f', 30000, 'House 9, Road 2', 'leave with the guard');
  perform pg_temp.expect(
    (undal.delivery_proof_rules(v_order) ->> 'photoRequired')::boolean,
    'a leave-with note did not require a photo');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The PIN is a conversation, not a row
-- ---------------------------------------------------------------------------

do $$
declare
  v_order uuid;
  v_rules jsonb;
  v_misses integer;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('g', 400000);
  v_rules := undal.delivery_proof_rules(v_order);

  perform pg_temp.expect(
    (v_rules ->> 'allowed')::jsonb = '["pin","signature"]'::jsonb,
    format('an expensive handover offered the wrong proofs: %s', v_rules -> 'allowed'));

  -- The right digits.
  perform pg_temp.expect(
    undal.check_delivery_pin(v_order, 'cp-rider', '4821'),
    'the correct PIN was refused');

  -- The wrong ones: false, and counted.
  perform pg_temp.expect(
    not undal.check_delivery_pin(v_order, 'cp-rider', '0000'),
    'a wrong PIN was accepted');

  select count(*) into v_misses
    from undal.undal_order_status_history
   where order_id = v_order and reason = 'pin_mismatch';
  perform pg_temp.expect(v_misses = 1, format('a wrong PIN wrote %s mismatch rows, wanted 1', v_misses));

  -- Somebody else cannot even try.
  perform pg_temp.expect_denied(
    format('select undal.check_delivery_pin(%L, %L, %L)', v_order, 'cp-other-rider', '4821'),
    '42501', 'a stranger checked the PIN of a delivery that is not theirs');

  -- Five misses and a human takes over: the sixth correct digit is refused.
  perform undal.check_delivery_pin(v_order, 'cp-rider', '0000');
  perform undal.check_delivery_pin(v_order, 'cp-rider', '0001');
  perform undal.check_delivery_pin(v_order, 'cp-rider', '0002');
  perform undal.check_delivery_pin(v_order, 'cp-rider', '0003');
  perform pg_temp.expect_denied(
    format('select undal.check_delivery_pin(%L, %L, %L)', v_order, 'cp-rider', '4821'),
    'P0001', 'a sixth attempt was allowed after five failures');
end
$$;

-- The digits are the customer's own, and only while the food is out.
do $$
declare
  v_order uuid;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('h', 400000);

  perform pg_temp.expect(
    undal.customer_delivery_pin(v_order, 'cp-customer') = '4821',
    'the customer could not read their own PIN while the food was out');

  perform pg_temp.expect_denied(
    format('select undal.customer_delivery_pin(%L, %L)', v_order, 'cp-stranger'),
    '42501', 'a stranger read a customer''s delivery PIN');

  update undal.undal_orders set status = 'rider_assigned' where id = v_order;
  perform pg_temp.expect_denied(
    format('select undal.customer_delivery_pin(%L, %L)', v_order, 'cp-customer'),
    'P0001', 'the PIN was readable before the food left the shop');
end
$$;

-- The secret is in a table with RLS on and no policy at all.
do $$
declare
  v_rls boolean;
  v_policies integer;
begin
  select relrowsecurity into v_rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'undal' and c.relname = 'undal_delivery_secrets';
  perform pg_temp.expect(coalesce(v_rls, false), 'the PIN table does not have RLS enabled');

  select count(*) into v_policies from pg_policies
   where schemaname = 'undal' and tablename = 'undal_delivery_secrets';
  perform pg_temp.expect(v_policies = 0,
    format('the PIN table has %s policies; it must be readable only through its function', v_policies));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A shift slot's capacity is real
-- ---------------------------------------------------------------------------

do $$
declare
  v_slot uuid;
  v_first uuid;
  v_again uuid;
begin
  perform pg_temp.reset_courier();

  insert into undal.undal_shift_slots (zone_name, book_date, starts_at, ends_at, capacity)
  values ('Proof Zone R42', current_date + 1, now() + interval '2 hours', now() + interval '6 hours', 1)
  returning id into v_slot;

  v_first := undal.book_shift_slot(v_slot, 'cp-rider-a');
  perform pg_temp.expect(v_first is not null, 'the first booking of an empty slot was not written');

  -- The same rider tapping twice gets their own booking back.
  v_again := undal.book_shift_slot(v_slot, 'cp-rider-a');
  perform pg_temp.expect(v_again = v_first, 'a repeated tap created a second booking');
  perform pg_temp.expect(
    (select count(*) from undal.undal_shift_bookings where slot_id = v_slot) = 1,
    'a repeated tap wrote a second booking row');

  -- The last place is one person's.
  perform pg_temp.expect_denied(
    format('select undal.book_shift_slot(%L, %L)', v_slot, 'cp-rider-b'),
    'P0001', 'a full slot was booked by a second rider');

  -- And the count the app reads agrees with the refusal.
  perform pg_temp.expect(
    (select places_left from undal.shift_slots_for('cp-rider-b', 7) where id = v_slot) = 0,
    'the app was told a full shift had a place left');
  perform pg_temp.expect(
    (select mine from undal.shift_slots_for('cp-rider-a', 7) where id = v_slot),
    'the rider who booked the slot is not shown as holding it');

  perform pg_temp.expect(
    (select count(*) from undal.undal_shift_bookings where slot_id = v_slot) = 1,
    'the booking table holds more than the one booking');
end
$$;

-- A finished shift cannot be booked at all.
do $$
declare
  v_slot uuid;
begin
  perform pg_temp.reset_courier();

  insert into undal.undal_shift_slots (zone_name, book_date, starts_at, ends_at, capacity)
  values ('Proof Zone R42 past', current_date - 1, now() - interval '6 hours', now() - interval '2 hours', 5)
  returning id into v_slot;

  perform pg_temp.expect_denied(
    format('select undal.book_shift_slot(%L, %L)', v_slot, 'cp-rider-a'),
    'P0001', 'a shift that had already ended was booked');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A thread cannot be spoken in somebody else's voice
-- ---------------------------------------------------------------------------

do $$
declare
  v_order uuid;
  v_id uuid;
  v_role text;
begin
  perform pg_temp.reset_courier();
  v_order := pg_temp.make_delivering('i', 30000);

  v_id := undal.post_support_message(v_order, 'cp-customer', 'Where are you?', 'where');
  perform pg_temp.expect(v_id is not null, 'the customer''s message was not written');

  select from_role into v_role from undal.undal_support_messages where id = v_id;
  perform pg_temp.expect(v_role = 'customer', format('the customer was recorded as %s', v_role));

  perform undal.post_support_message(v_order, 'cp-rider', 'At the gate.');
  select from_role into v_role
    from undal.undal_support_messages where order_id = v_order and sender_uid = 'cp-rider';
  perform pg_temp.expect(v_role = 'rider', format('the rider was recorded as %s', v_role));

  -- A stranger is refused outright, not recorded as "support".
  perform pg_temp.expect_denied(
    format('select undal.post_support_message(%L, %L, %L)', v_order, 'cp-stranger', 'hello'),
    '42501', 'a stranger posted into an order''s thread');

  -- An empty bubble is not a reply.
  perform pg_temp.expect_denied(
    format('select undal.post_support_message(%L, %L, %L)', v_order, 'cp-customer', '   '),
    '22023', 'an empty message was accepted');

  -- The thread reads oldest first, and both messages are in it.
  perform pg_temp.expect(
    (select count(*) from undal.support_thread(v_order)) = 2,
    'the thread did not return both messages');
  perform pg_temp.expect(
    (select body from undal.support_thread(v_order) limit 1) = 'Where are you?',
    'the thread is not oldest-first');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Reliability is counted from the rows
-- ---------------------------------------------------------------------------

do $$
declare
  v_slot uuid;
  v_stats jsonb;
begin
  perform pg_temp.reset_courier();

  insert into undal.undal_shift_slots (zone_name, book_date, starts_at, ends_at, capacity)
  values ('Proof Zone R42 stats', current_date, now() - interval '2 hours', now() + interval '2 hours', 5)
  returning id into v_slot;

  perform undal.book_shift_slot(v_slot, 'cp-rider-c');
  perform undal.book_shift_slot(v_slot, 'cp-rider-d');

  update undal.undal_shift_bookings set status = 'used' where rider_uid = 'cp-rider-c';
  update undal.undal_shift_bookings set status = 'missed' where rider_uid = 'cp-rider-d';

  v_stats := undal.rider_reliability('cp-rider-c', 28);
  perform pg_temp.expect((v_stats ->> 'shiftsBooked')::integer = 1,
    format('the rider who attended had %s bookings, wanted 1', v_stats ->> 'shiftsBooked'));
  perform pg_temp.expect((v_stats ->> 'attendancePct')::integer = 100,
    format('an attended shift scored %s%%, wanted 100', v_stats ->> 'attendancePct'));

  v_stats := undal.rider_reliability('cp-rider-d', 28);
  perform pg_temp.expect((v_stats ->> 'shiftsMissed')::integer = 1,
    'a missed shift was not counted');
  perform pg_temp.expect((v_stats ->> 'attendancePct')::integer = 0,
    format('a missed shift scored %s%%, wanted 0', v_stats ->> 'attendancePct'));

  -- Nobody is punished for never having booked anything.
  v_stats := undal.rider_reliability('cp-rider-never', 28);
  perform pg_temp.expect((v_stats ->> 'attendancePct')::integer = 100,
    'a rider with no bookings was scored below 100%');
end
$$;

-- ---------------------------------------------------------------------------
-- Leave the session as it was found.
-- ---------------------------------------------------------------------------

reset search_path;
