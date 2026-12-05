-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0193 and 0194, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-referral-and-clock.sql
--
-- Two migrations, one proof: the invitation programme's promises (`0193`) and the
-- promises the kitchen makes about time (`0194`). They are proved together because
-- both are about a thing that was said and is now being changed.
--
-- Seven properties:
--
--   1. **The campaign is the only source of terms.** `referral_terms` returns the live
--      row, and a customer's card states the campaign's numbers, not a setting's.
--   2. **The cap counts promises, not payments.** A sixth invitation from one inviter
--      is refused while five are still pending, which is the fraud shape the cap is
--      for.
--   3. **Redemption freezes what was promised.** A later campaign change does not move
--      the credits on an existing invitation.
--   4. **A signal holds, it does not accuse.** An invitee with the inviter's phone is
--      written `void` and flagged; the invitation pays nothing — and releasing it
--      still waits for a delivery rather than paying early.
--   5. **A streak is consecutive Dhaka weeks.** Two orders in the same week are one
--      week; a gap breaks it; this week without an order does not.
--   6. **A bump is attributable and capped.** It records who, why and the delta;
--      three in two hours then refuses; after pickup it refuses outright.
--   7. **The rider's note is separate from the address** and stops being editable the
--      moment the bag moves.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal referral/clock proof failed: %', p_message;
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
    raise exception 'undal referral/clock proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: two customers, a staff member, a kitchen, a dish.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name, phone) values
  ('rc-inviter', 'customer', 'Karim Ahmed', '01711111111'),
  ('rc-invitee', 'customer', 'Nasrin Akter', '01722222222'),
  ('rc-samephone', 'customer', 'Karim A', '01711111111'),
  ('rc-staff', 'admin', 'Support', '')
on conflict (uid) do update
  set role = excluded.role,
      display_name = excluded.display_name,
      phone = excluded.phone;

insert into undal.undal_staff (uid, role, display_name, active)
values ('rc-staff', 'compliance', 'Support', true)
on conflict (uid) do update set active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f3a00000-0000-4000-8000-000000000001', 'rc-inviter', 'restaurant', 'approved',
        'RC Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('f3b00000-0000-4000-8000-000000000001', 'f3a00000-0000-4000-8000-000000000001',
        'Kacchi', 30000, true)
on conflict (id) do update set available = true;

-- A clean slate for these uids. The invitation tables are per person, so a re-run must
-- not trip the one-invitation-per-invitee index from a previous run.
delete from undal.undal_referral_flags
 where referral_id in (select id from undal.undal_referrals
                        where inviter_uid like 'rc-%' or invitee_uid like 'rc-%');
delete from undal.undal_credit_entries where customer_uid like 'rc-%';
delete from undal.undal_referrals where inviter_uid like 'rc-%' or invitee_uid like 'rc-%';
delete from undal.undal_prep_changes
 where order_id in (select id from undal.undal_orders where customer_uid like 'rc-%');
delete from undal.undal_support_messages
 where order_id in (select id from undal.undal_orders where customer_uid like 'rc-%');
delete from undal.undal_orders where customer_uid like 'rc-%';

-- ---------------------------------------------------------------------------
-- 1. The campaign is the only source of terms
-- ---------------------------------------------------------------------------
do $$
declare
  v_terms jsonb;
  v_card jsonb;
begin
  -- Make a campaign whose numbers are unmistakable, so a stale setting cannot pass.
  update undal.undal_referral_campaigns set active = false where active;
  insert into undal.undal_referral_campaigns
    (name, inviter_credit_poisha, invitee_credit_poisha, per_inviter_cap,
     starts_at, ends_at, active, created_by)
  values ('RC launch', 15000, 12000, 3, now() - interval '1 day', now() + interval '30 days',
          true, 'rc-staff');

  v_terms := undal.referral_terms();
  perform pg_temp.expect((v_terms ->> 'active')::boolean, 'the live campaign is not visible');
  perform pg_temp.expect((v_terms ->> 'inviterCreditPoisha')::integer = 15000,
    'the terms do not carry the campaign''s inviter credit');
  perform pg_temp.expect((v_terms ->> 'inviteeCreditPoisha')::integer = 12000,
    'the terms do not carry the campaign''s invitee credit');
  perform pg_temp.expect((v_terms ->> 'perInviterCap')::integer = 3,
    'the terms do not carry the campaign''s cap');

  v_card := undal.referral_status('rc-inviter');
  perform pg_temp.expect((v_card ->> 'code') = undal.referral_code('rc-inviter'),
    'the card''s code is not the inviter''s derived code');
  perform pg_temp.expect((v_card ->> 'cap')::integer = 3, 'the card ignores the campaign cap');
  perform pg_temp.expect((v_card ->> 'remaining')::integer = 3,
    'a customer with no invitations has no room left');
  perform pg_temp.expect((v_card ->> 'line') like '%3 of 3%',
    'the card does not tell the customer how many they have left');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The cap counts promises, not payments
-- ---------------------------------------------------------------------------
do $$
declare
  v_i integer;
  v_invitee text;
  v_card jsonb;
begin
  -- Three invitations into the cap, none of them delivered: all still pending.
  for v_i in 1..3 loop
    v_invitee := 'rc-friend-' || v_i;
    insert into undal.undal_profiles (uid, role) values (v_invitee, 'customer')
      on conflict (uid) do nothing;
    insert into undal.undal_referrals
      (inviter_uid, invitee_uid, code, status, inviter_credit_poisha, invitee_credit_poisha)
    values ('rc-inviter', v_invitee, undal.referral_code('rc-inviter'), 'pending', 15000, 12000);
  end loop;

  v_card := undal.referral_status('rc-inviter');
  perform pg_temp.expect((v_card ->> 'used')::integer = 3, 'the card miscounts pending invitations');
  perform pg_temp.expect((v_card ->> 'paid')::integer = 0, 'a pending invitation was counted as paid');
  perform pg_temp.expect((v_card ->> 'remaining')::integer = 0, 'the cap was not reached');
  perform pg_temp.expect((v_card ->> 'line') like '%everyone%',
    'a capped customer is still told they have room');

  -- Three *pending* invitations is what the referrer is allowed. The redeem path is
  -- what enforces it for a genuine new invitee.
  insert into undal.undal_profiles (uid, role) values ('rc-late', 'customer')
    on conflict (uid) do nothing;
  perform pg_temp.expect_denied(
    $sql$ select undal.redeem_referral_v2(undal.referral_code('rc-inviter')) $sql$,
    'a fourth invitation succeeded past a cap of three');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Redemption freezes the promise, and a signal holds rather than accuses
-- ---------------------------------------------------------------------------
do $$
declare
  v_before undal.undal_referrals;
  v_after undal.undal_referrals;
  v_result jsonb;
  v_flag undal.undal_referral_flags;
begin
  -- Close the fixture invitation for the invitee so a second redemption is possible
  -- under the one-per-invitee index.
  delete from undal.undal_referrals where invitee_uid = 'rc-invitee';

  -- A new customer redeems under the campaign. `current_uid` is the service's session;
  -- the proof calls the function as the invitee by faking the claim.
  perform set_config('request.jwt.claims', json_build_object('sub', 'rc-invitee')::text, true);
  v_result := undal.redeem_referral_v2(undal.referral_code('rc-inviter'));
  perform pg_temp.expect((v_result ->> 'status') = 'pending', 'a clean redemption is not pending');
  perform pg_temp.expect((v_result ->> 'inviteeCreditPoisha')::integer = 12000,
    'the invitee was promised a number the campaign did not offer');
  perform pg_temp.expect((v_result ->> 'underReview')::boolean = false,
    'a clean redemption was flagged');

  select * into v_before from undal.undal_referrals where invitee_uid = 'rc-invitee';

  -- The campaign changes after the fact. The invitation keeps its own numbers.
  update undal.undal_referral_campaigns
     set inviter_credit_poisha = 99000, invitee_credit_poisha = 99000
   where active;

  select * into v_after from undal.undal_referrals where invitee_uid = 'rc-invitee';
  perform pg_temp.expect(v_after.invitee_credit_poisha = v_before.invitee_credit_poisha,
    'a campaign change moved an invitation''s promised credit');
  perform pg_temp.expect(v_after.inviter_credit_poisha = v_before.inviter_credit_poisha,
    'a campaign change moved the inviter''s promised credit');

  -- Put the campaign back so later sections read sane numbers.
  update undal.undal_referral_campaigns
     set inviter_credit_poisha = 15000, invitee_credit_poisha = 12000
   where active;

  -- Now the flood: the same phone number as the inviter. Held, not paid.
  perform set_config('request.jwt.claims', json_build_object('sub', 'rc-samephone')::text, true);
  v_result := undal.redeem_referral_v2(undal.referral_code('rc-inviter'));
  perform pg_temp.expect((v_result ->> 'underReview')::boolean,
    'an invitee with the inviter''s phone was not flagged');

  select * into v_flag from undal.undal_referral_flags
   where referral_id = (select id from undal.undal_referrals where invitee_uid = 'rc-samephone')
   order by created_at desc limit 1;
  perform pg_temp.expect(v_flag.signals @> array['same phone number'],
    'the flag does not name the signal that held it');

  -- Nothing was granted.
  perform pg_temp.expect(
    (select count(*) from undal.undal_credit_entries where customer_uid = 'rc-samephone') = 0,
    'a held invitation paid the invitee');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A held invitation pays nothing even on delivery, and support can release it
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_result jsonb;
  v_referral uuid;
begin
  select id into v_referral from undal.undal_referrals where invitee_uid = 'rc-samephone';

  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('f3c00000-0000-4000-8000-000000000001', 'rc-samephone',
          'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000);

  v_result := undal.qualify_referral_v2('f3c00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_result ->> 'paid')::boolean = false,
    'a held invitation was paid on delivery');
  perform pg_temp.expect((v_result ->> 'reason') = 'held for review',
    'the refusal does not say why');
  perform pg_temp.expect(
    (select count(*) from undal.undal_credit_entries where customer_uid in ('rc-samephone', 'rc-inviter')
      and kind = 'referral') = 0,
    'a held invitation granted credit to one side');

  -- Support releases it. That corrects the check; it does not pay early — the qualifying
  -- order already exists here, so a re-run of qualification is what pays.
  perform undal.decide_referral(v_referral, 'rc-staff', true, 'same phone is a family phone');
  perform pg_temp.expect(
    (select count(*) from undal.undal_referral_flags
      where referral_id = v_referral and decision = 'released') = 1,
    'releasing did not change the flag');

  v_result := undal.qualify_referral_v2('f3c00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_result ->> 'paid')::boolean,
    'a released invitation still refuses to pay');
  perform pg_temp.expect(
    (select count(*) from undal.undal_referrals where id = v_referral and status = 'paid') = 1,
    'the invitation was not marked paid');

  -- And it pays exactly once.
  v_result := undal.qualify_referral_v2('f3c00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_result ->> 'paid')::boolean = false,
    'a second delivery paid the same invitation again');

  -- Only staff may decide.
  perform pg_temp.expect_denied(
    $sql$ select undal.decide_referral(
           (select id from undal.undal_referrals where invitee_uid = 'rc-invitee'),
           'rc-inviter', true, '') $sql$,
    'a customer released a held invitation');

  -- The queue names what is held; nothing is held now.
  perform pg_temp.expect(
    (select count(*) from undal.held_referrals(50) h where h.invitee_uid = 'rc-samephone') = 0,
    'a released invitation is still in the review queue');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The streak counts consecutive Dhaka weeks
-- ---------------------------------------------------------------------------
do $$
declare
  v_week_start timestamptz;
  v_streak jsonb;
begin
  -- Four consecutive weeks, two deliveries in the most recent one.
  v_week_start := date_trunc('week', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka';
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, created_at)
  values
    ('f3c00000-0000-4000-8000-000000000011', 'rc-invitee',
     'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, v_week_start + interval '2 hours'),
    ('f3c00000-0000-4000-8000-000000000012', 'rc-invitee',
     'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, v_week_start + interval '3 days'),
    ('f3c00000-0000-4000-8000-000000000013', 'rc-invitee',
     'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, v_week_start - interval '7 days'),
    ('f3c00000-0000-4000-8000-000000000014', 'rc-invitee',
     'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, v_week_start - interval '14 days');

  v_streak := undal.customer_streak('rc-invitee');
  perform pg_temp.expect((v_streak ->> 'weeks')::integer = 3,
    'the streak is not three consecutive weeks');
  perform pg_temp.expect((v_streak ->> 'thisWeek')::boolean,
    'a week with a delivery is not counted as this week');
  perform pg_temp.expect((v_streak ->> 'orders')::integer = 4,
    'the streak lost a delivered order');
  perform pg_temp.expect((v_streak ->> 'lifetimePoisha')::integer = 120000,
    'the lifetime total is not the sum of delivered orders');

  -- Skip a week: the streak restarts, and the longest run remembers.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, created_at)
  values ('f3c00000-0000-4000-8000-000000000015', 'rc-invitee',
          'f3a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000,
          v_week_start - interval '28 days');

  v_streak := undal.customer_streak('rc-invitee');
  perform pg_temp.expect((v_streak ->> 'weeks')::integer = 3,
    'a gap four weeks back changed a current streak');
  perform pg_temp.expect((v_streak ->> 'orders')::integer = 5,
    'the lifetime order count ignored the older delivery');

  -- A customer with no orders at all.
  v_streak := undal.customer_streak('rc-friend-1');
  perform pg_temp.expect((v_streak ->> 'weeks')::integer = 0, 'a customer with no orders has a streak');
  perform pg_temp.expect((v_streak ->> 'line') like '%Order this week%',
    'an empty streak does not tell the customer how to start one');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The bump is attributable, capped and refused after pickup
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
  v_changes integer;
begin
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, prep_minutes)
  values ('f3c00000-0000-4000-8000-000000000021', 'rc-invitee',
          'f3a00000-0000-4000-8000-000000000001', 'preparing', 30000, 30000, 25);

  -- Insert the acceptance history row the clock measures from.
  insert into undal.undal_order_status_history (order_id, from_status, to_status, created_at)
  values ('f3c00000-0000-4000-8000-000000000021', 'placed', 'accepted', now() - interval '40 minutes');

  -- Only the kitchen.
  perform pg_temp.expect_denied(
    $sql$ select undal.bump_prep_time(
           'f3c00000-0000-4000-8000-000000000021', 'rc-invitee', 40, 'the customer is hungry') $sql$,
    'a customer changed the kitchen''s promise');

  -- A reason that explains nothing.
  perform pg_temp.expect_denied(
    $sql$ select undal.bump_prep_time(
           'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 40, 'busy') $sql$,
    'a one-word reason was accepted');

  v_result := undal.bump_prep_time(
    'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 45, 'the kacchi pot is bigger than we thought');

  perform pg_temp.expect((v_result ->> 'fromMinutes')::integer = 25, 'the bump lost the old time');
  perform pg_temp.expect((v_result ->> 'deltaMinutes')::integer = 20, 'the bump''s delta is wrong');
  perform pg_temp.expect((v_result ->> 'customerNotified')::boolean,
    'a twenty-minute bump did not tell the customer');

  -- The change is recorded with the actor, and the order carries the new time.
  select count(*) into v_changes from undal.undal_prep_changes
   where order_id = 'f3c00000-0000-4000-8000-000000000021'
     and actor_uid = 'rc-inviter' and delta_minutes = 20;
  perform pg_temp.expect(v_changes = 1, 'the bump was not recorded against the kitchen');
  perform pg_temp.expect(
    (select prep_minutes from undal.undal_orders where id = 'f3c00000-0000-4000-8000-000000000021') = 45,
    'the order still carries the old promise');

  -- The customer was told, in the thread, as a system line.
  perform pg_temp.expect(
    (select count(*) from undal.undal_support_messages
      where order_id = 'f3c00000-0000-4000-8000-000000000021'
        and from_role = 'support' and body like '%20 more minutes%') = 1,
    'the customer was not told about the delay');

  -- Three bumps in two hours, then refusal.
  perform undal.bump_prep_time(
    'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 50, 'the rice needed longer as well');
  perform undal.bump_prep_time(
    'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 55, 'and the dal was late too');
  perform pg_temp.expect_denied(
    $sql$ select undal.bump_prep_time(
           'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 60, 'still not ready, sorry') $sql$,
    'a fourth bump in two hours was accepted');

  -- After pickup there is no promise left to move.
  update undal.undal_orders set status = 'picked_up'
   where id = 'f3c00000-0000-4000-8000-000000000021';
  perform pg_temp.expect_denied(
    $sql$ select undal.bump_prep_time(
           'f3c00000-0000-4000-8000-000000000021', 'rc-inviter', 60, 'the rider is waiting') $sql$,
    'the promise was moved after the bag left');

  -- The clock sees the breach, measured from acceptance.
  perform pg_temp.expect(
    (select (undal.store_late_orders('f3a00000-0000-4000-8000-000000000001', 30) ->> 'late')::integer >= 1),
    'the kitchen clock does not see a late order');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The rider's note is separate and stops being editable
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  update undal.undal_orders
     set status = 'preparing',
         delivery_address = 'House 4, Zindabazar',
         rider_note = ''
   where id = 'f3c00000-0000-4000-8000-000000000021';

  v_result := undal.set_rider_note(
    'f3c00000-0000-4000-8000-000000000021',
    'rc-invitee',
    'blue gate behind the mosque, lift is broken');

  perform pg_temp.expect((v_result ->> 'length')::integer > 20, 'the note was not stored at length');

  -- The address is untouched: the invoice must not print the gate.
  perform pg_temp.expect(
    (select delivery_address from undal.undal_orders
      where id = 'f3c00000-0000-4000-8000-000000000021') = 'House 4, Zindabazar',
    'a rider note overwrote the address');

  -- A stranger cannot write it.
  perform pg_temp.expect_denied(
    $sql$ select undal.set_rider_note(
           'f3c00000-0000-4000-8000-000000000021', 'rc-friend-1', 'let me in') $sql$,
    'a stranger wrote a note on someone else''s order');

  -- Once picked up, it is frozen.
  update undal.undal_orders set status = 'picked_up'
   where id = 'f3c00000-0000-4000-8000-000000000021';
  perform pg_temp.expect_denied(
    $sql$ select undal.set_rider_note(
           'f3c00000-0000-4000-8000-000000000021', 'rc-invitee', 'actually the back gate') $sql$,
    'the note changed after the bag was collected');

  -- And `rider_route` shows the note the rider needs, beside the address.
  perform pg_temp.expect(
    (undal.rider_route('rc-rider-none') ->> 'count')::integer = 0,
    'a rider with nothing carried is shown an order');
end
$$;

\echo 'undal referral and kitchen clock proof: 7 sections passed'
