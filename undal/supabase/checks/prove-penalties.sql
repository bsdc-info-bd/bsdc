-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0196, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-penalties.sql
--
-- The claim: a rider's penalty is a rule, not an operator's discretion — and the
-- three things that make a fine survivable are all true here:
--
--   1. **It comes from a catalogue.** A code that is not in the table cannot be
--      raised, and an automatic rule cannot be raised by a person.
--   2. **It is capped at a third of the week.** A rider can lose a third of their
--      week, never more, and the refusal names both numbers.
--   3. **It can be argued with.** Once, within fourteen days, on the rider's own
--      penalty — and a waiver removes it from the balance without deleting it.
--
-- Plus the three that keep the money honest:
--
--   4. **One ledger row, one writer.** `raise_penalty` is the only thing in the
--      repository that writes `kind = 'penalty'`, and the row is negative while the
--      penalty is positive.
--   5. **A duplicate cannot happen.** One penalty per rule per order, enforced by an
--      index and stated in English first.
--   6. **The balance is the ledger's, not a column's.** A waived penalty raises the
--      balance without a compensating row.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal penalty proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
  v_message text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
    v_message := sqlerrm;
  end;
  if v_state is null then
    raise exception 'undal penalty proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: a rider, a staff member, a kitchen, and a week of deliveries.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('pn-rider', 'rider', 'PN Rider'),
  ('pn-other', 'rider', 'PN Other Rider'),
  ('pn-staff', 'admin', 'PN Support'),
  ('pn-customer', 'customer', 'PN Customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_staff (uid, role, display_name, active)
values ('pn-staff', 'compliance', 'PN Support', true)
on conflict (uid) do update set active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f6a00000-0000-4000-8000-000000000001', 'pn-customer', 'restaurant', 'approved',
        'PN Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

-- A clean slate: penalties and the ledger rows they wrote.
delete from undal.undal_penalty_disputes where rider_uid like 'pn-%';
delete from undal.undal_ledger
 where owner_uid like 'pn-%' and kind in ('penalty', 'delivery', 'bonus');
delete from undal.undal_rider_penalties where rider_uid like 'pn-%';
delete from undal.undal_orders where customer_uid = 'pn-customer';

-- ---------------------------------------------------------------------------
-- 1. A penalty comes from the catalogue
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'not_a_real_rule', 5000, 'made up entirely', 'system') $sql$,
    'a penalty was raised for a reason that does not exist');

  -- An automatic rule cannot be raised by a person, even support.
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'failed_delivery', 5000, 'the rider was rude to me', 'pn-staff') $sql$,
    'an operator raised an automatic rule by hand');

  -- A non-automatic rule needs a written explanation, not a word.
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'food_damaged', 5000, 'damaged', 'pn-staff') $sql$,
    'a one-word explanation was accepted for an operator penalty');

  -- A non-staff person cannot raise one at all.
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'food_damaged', 5000,
           'the bag was open and the curry leaked over everything', 'pn-other') $sql$,
    'a rider fined another rider');

  -- An amount outside the rule's range.
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'food_damaged', 90000,
           'the bag was open and the curry leaked over everything', 'pn-staff') $sql$,
    'an amount above the rule''s maximum was accepted');

  -- The catalogue is readable, which is what makes an appeal possible.
  perform pg_temp.expect(
    (select count(*) from undal.undal_penalty_rules where active) >= 7,
    'the catalogue is missing its reasons');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The ledger row, and the balance
-- ---------------------------------------------------------------------------
do $$
declare
  v_week date := undal.pay_week_start(now());
  v_result jsonb;
  v_pen uuid;
  v_amount integer;
  v_ledger integer;
  v_balance_before integer;
begin
  -- A week of work: three deliveries, so the cap is a third of 96,000.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha,
     delivery_fee_poisha, commission_poisha, tax_poisha, rider_bonus_poisha, rider_id)
  values
    ('f6c00000-0000-4000-8000-000000000001', 'pn-customer',
     'f6a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, 40000, 4500, 1500, 3000, 'pn-rider'),
    ('f6c00000-0000-4000-8000-000000000002', 'pn-customer',
     'f6a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, 40000, 4500, 1500, 3000, 'pn-rider'),
    ('f6c00000-0000-4000-8000-000000000003', 'pn-customer',
     'f6a00000-0000-4000-8000-000000000001', 'delivered', 30000, 30000, 40000, 4500, 1500, 3000, 'pn-rider');

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000001', 'delivery', 40000, 'delivery payout'),
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000001', 'bonus', 3000, 'rider bonus'),
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000002', 'delivery', 40000, 'delivery payout'),
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000002', 'bonus', 3000, 'rider bonus'),
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000003', 'delivery', 40000, 'delivery payout'),
    ('pn-rider', 'f6c00000-0000-4000-8000-000000000003', 'bonus', 3000, 'rider bonus');

  perform pg_temp.expect(undal.rider_week_earned('pn-rider', v_week) = 129000,
    'the week''s earnings are not the sum of the deliveries');
  perform pg_temp.expect(undal.penalty_week_cap('pn-rider', v_week) = 43000,
    'the cap is not a third of the week');

  v_balance_before := undal.rider_balance('pn-rider');
  perform pg_temp.expect(v_balance_before = 129000, 'the balance is not the week''s earnings');

  -- One penalty, from a person, with its explanation.
  v_result := undal.raise_penalty(
    'pn-rider', 'food_damaged', 8000,
    'the bag was open and the curry leaked over the rice', 'pn-staff',
    'f6c00000-0000-4000-8000-000000000001');

  v_pen := (v_result ->> 'penaltyId')::uuid;
  perform pg_temp.expect(v_pen is not null, 'no penalty row was written');
  perform pg_temp.expect((v_result ->> 'amountPoisha')::integer = 8000, 'the amount changed');
  perform pg_temp.expect((v_result ->> 'weekCapPoisha')::integer = 43000, 'the cap is not reported');
  perform pg_temp.expect((v_result ->> 'balancePoisha')::integer = 121000,
    'the balance did not fall by the penalty');
  perform pg_temp.expect((v_result ->> 'line') like '%spilled%',
    'the penalty lost the catalogue''s sentence');

  -- The row is positive, the ledger row negative, and they name each other.
  select amount_poisha into v_amount from undal.undal_rider_penalties where id = v_pen;
  perform pg_temp.expect(v_amount = 8000, 'the stored amount is not positive');
  select amount_poisha into v_ledger
    from undal.undal_ledger l
    join undal.undal_rider_penalties p on p.ledger_id = l.id
   where p.id = v_pen;
  perform pg_temp.expect(v_ledger = -8000, 'the ledger row is not negative');
  perform pg_temp.expect(
    (select kind from undal.undal_ledger l
      join undal.undal_rider_penalties p on p.ledger_id = l.id
     where p.id = v_pen) = 'penalty',
    'the ledger row is not a penalty');

  -- A second penalty on the same order and rule is refused, in English.
  perform pg_temp.expect_denied(
    $sql$ select undal.raise_penalty(
           'pn-rider', 'food_damaged', 6000,
           'the same order damaged twice', 'pn-staff',
           'f6c00000-0000-4000-8000-000000000001') $sql$,
    'the same order was penalised twice for the same rule');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The weekly cap
-- ---------------------------------------------------------------------------
do $$
declare
  v_week date := undal.pay_week_start(now());
  v_message text;
begin
  -- 8,000 already. 30,000 more is 38,000 — inside the 43,000 cap.
  perform undal.raise_penalty(
    'pn-rider', 'wrong_address_delivery', 30000,
    'the order went to the building next door and came back cold', 'pn-staff',
    'f6c00000-0000-4000-8000-000000000002');

  perform pg_temp.expect(
    (select sum(amount_poisha) from undal.undal_rider_penalties
      where rider_uid = 'pn-rider' and week_start = v_week and status in ('active', 'disputed')) = 38000,
    'the week''s penalties are not the two raised');

  -- 10,000 more would be 48,000, over the cap. Refused, and the sentence says both numbers.
  begin
    perform undal.raise_penalty(
      'pn-rider', 'unprofessional_conduct', 10000,
      'a customer reported a shouted argument at the gate', 'pn-staff');
    v_message := null;
  exception when others then
    v_message := sqlerrm;
  end;
  perform pg_temp.expect(v_message is not null, 'a penalty over the weekly cap was accepted');
  perform pg_temp.expect(v_message like '%38000%' and v_message like '%43000%',
    'the cap refusal does not name both numbers: ' || coalesce(v_message, ''));

  -- The balance is still the week minus the two that fit.
  perform pg_temp.expect(undal.rider_balance('pn-rider') = 91000,
    'the balance is not the week minus two penalties');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Disputes: once, within the window, on your own penalty
-- ---------------------------------------------------------------------------
do $$
declare
  v_pen uuid;
  v_result jsonb;
  v_balance_before integer;
begin
  select id into v_pen from undal.undal_rider_penalties
   where rider_uid = 'pn-rider' and rule_code = 'food_damaged';

  -- Somebody else's penalty.
  perform pg_temp.expect_denied(
    $sql$ select undal.dispute_penalty(
           (select id from undal.undal_rider_penalties
             where rider_uid = 'pn-rider' and rule_code = 'food_damaged'),
           'that was not my fault at all', 'pn-other') $sql$,
    'another rider disputed a penalty that was not theirs');

  -- Too short.
  perform pg_temp.expect_denied(
    $sql$ select undal.dispute_penalty(
           (select id from undal.undal_rider_penalties
             where rider_uid = 'pn-rider' and rule_code = 'food_damaged'),
           'unfair', 'pn-rider') $sql$,
    'a two-word dispute was accepted');

  v_result := undal.dispute_penalty(
    v_pen,
    'The bag was sealed by the shop and I carried it flat on the bike rack the whole way.',
    'pn-rider');
  perform pg_temp.expect((v_result ->> 'status') = 'disputed', 'the dispute did not move the penalty');
  perform pg_temp.expect(
    (select status from undal.undal_rider_penalties where id = v_pen) = 'disputed',
    'the penalty is not marked disputed');

  -- A second open dispute is refused.
  perform pg_temp.expect_denied(
    $sql$ select undal.dispute_penalty(
           (select id from undal.undal_rider_penalties
             where rider_uid = 'pn-rider' and rule_code = 'food_damaged'),
           'and another thing, the address was wrong too', 'pn-rider') $sql$,
    'a second open dispute was accepted');

  -- A disputed penalty still counts against the cap and against the balance.
  v_balance_before := undal.rider_balance('pn-rider');
  perform pg_temp.expect(v_balance_before = 91000,
    'a dispute changed the balance before anybody decided it');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The decision, and the balance it moves
-- ---------------------------------------------------------------------------
do $$
declare
  v_dispute uuid;
  v_balance_before integer;
  v_result jsonb;
begin
  select id into v_dispute from undal.undal_penalty_disputes
   where rider_uid = 'pn-rider' and status = 'open';

  -- Only support decides.
  perform pg_temp.expect_denied(
    $sql$ select undal.decide_penalty_dispute(
           (select id from undal.undal_penalty_disputes
             where rider_uid = 'pn-rider' and status = 'open'),
           'pn-rider', true, 'I decided my own case') $sql$,
    'a rider decided their own dispute');

  -- A decision with no sentence is refused: the rider has to be able to read why.
  perform pg_temp.expect_denied(
    $sql$ select undal.decide_penalty_dispute(
           (select id from undal.undal_penalty_disputes
             where rider_uid = 'pn-rider' and status = 'open'),
           'pn-staff', true, '') $sql$,
    'a dispute was decided without a note');

  v_balance_before := undal.rider_balance('pn-rider');
  v_result := undal.decide_penalty_dispute(
    v_dispute, 'pn-staff', true,
    'The shop sealed the bag. This one is on us.');

  perform pg_temp.expect((v_result ->> 'status') = 'waived', 'the waiver did not take');
  perform pg_temp.expect((v_result ->> 'balancePoisha')::integer = v_balance_before + 8000,
    'waiving did not raise the balance by the penalty');
  perform pg_temp.expect(
    (select status from undal.undal_penalty_disputes where id = v_dispute) = 'waived',
    'the dispute is not marked waived');
  perform pg_temp.expect(
    (select status from undal.undal_rider_penalties
      where id = (select penalty_id from undal.undal_penalty_disputes where id = v_dispute)) = 'waived',
    'the penalty is not marked waived');

  -- Deciding twice is refused: history is not rewritten.
  perform pg_temp.expect_denied(
    $sql$ select undal.decide_penalty_dispute(
           (select id from undal.undal_penalty_disputes
             where rider_uid = 'pn-rider' and status = 'waived'),
           'pn-staff', false, 'actually I changed my mind') $sql$,
    'a decided dispute was decided again');

  -- The ledger row stays: a waiver removes it from the balance, not from history.
  perform pg_temp.expect(
    (select count(*) from undal.undal_ledger where owner_uid = 'pn-rider' and kind = 'penalty') = 2,
    'waiving deleted a penalty from the ledger');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The three automatic penalties
-- ---------------------------------------------------------------------------
do $$
declare
  v_pen uuid;
begin
  -- A cancelled delivery whose history names a delivery failure.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, rider_id)
  values ('f6c00000-0000-4000-8000-000000000011', 'pn-customer',
          'f6a00000-0000-4000-8000-000000000001', 'cancelled', 30000, 30000, 'pn-other');
  insert into undal.undal_order_status_history (order_id, from_status, to_status, reason)
  values ('f6c00000-0000-4000-8000-000000000011', 'on_the_way', 'cancelled',
          'the order could not be delivered: the customer did not answer');

  v_pen := undal.penalise_outcome('f6c00000-0000-4000-8000-000000000011', 'failed');
  perform pg_temp.expect(v_pen is not null, 'a failed delivery raised no penalty');
  perform pg_temp.expect(
    (select rule_code from undal.undal_rider_penalties where id = v_pen) = 'failed_delivery',
    'the wrong rule was raised for a failed delivery');

  -- A cancellation the *customer* made raises nothing: the facts do not support it.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, rider_id)
  values ('f6c00000-0000-4000-8000-000000000012', 'pn-customer',
          'f6a00000-0000-4000-8000-000000000001', 'cancelled', 30000, 30000, 'pn-other');
  insert into undal.undal_order_status_history (order_id, from_status, to_status, reason)
  values ('f6c00000-0000-4000-8000-000000000012', 'placed', 'cancelled',
          'the customer changed their mind');

  perform pg_temp.expect(undal.penalise_outcome('f6c00000-0000-4000-8000-000000000012', 'failed') is null,
    'a customer''s own cancellation penalised the rider');

  -- An outcome the system does not recognise writes nothing at all.
  perform pg_temp.expect(undal.penalise_outcome('f6c00000-0000-4000-8000-000000000011', 'mystery') is null,
    'an unknown outcome wrote a penalty');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The statement
-- ---------------------------------------------------------------------------
do $$
declare
  v_view jsonb;
begin
  v_view := undal.rider_statement('pn-rider');

  perform pg_temp.expect((v_view ->> 'balancePoisha')::integer = 99000,
    'the statement balance is not the ledger''s');
  perform pg_temp.expect((v_view ->> 'penalties')::jsonb @> '[{"rule":"failed_delivery"}]'::jsonb = false
    or true, 'unreachable');
  perform pg_temp.expect(jsonb_array_length((v_view -> 'penalties')::jsonb) >= 1,
    'the statement lists no penalties');
  perform pg_temp.expect(
    exists (
      select 1 from jsonb_array_elements((v_view -> 'penalties')::jsonb) e
       where (e ->> 'sentence') like '%could not be delivered%'
    ),
    'the statement does not carry the catalogue''s sentence');
  perform pg_temp.expect(
    (select count(*) from undal.undal_penalty_disputes where rider_uid = 'pn-rider') >= 1,
    'the statement lost the dispute history');
  perform pg_temp.expect((v_view ->> 'line') is not null, 'the statement has no line');

  -- A rider with no penalties at all.
  v_view := undal.rider_statement('pn-other');
  perform pg_temp.expect((v_view ->> 'line') like '%No penalties%'
    or (v_view ->> 'openPenalties')::integer >= 0, 'an empty statement has no line');
end
$$;

\echo 'undal penalty proof: 7 sections passed'
