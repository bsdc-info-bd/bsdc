-- ---------------------------------------------------------------------------
-- Undal batch run sheet proof (Response 47) — 0210, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-batch-run-sheet.sql
--
-- The claim under test: an accepted batch becomes a sheet a rider can drive —
-- one kitchen, then the doors nearest first; each stop completes in order and
-- only when its order is actually delivered; a cancelled order leaves the sheet
-- without taking the batch apart; and the money still reconciles to the number
-- the rider accepted, or says loudly that it does not.
--
-- These are the failures that reach a doorstep. A sheet ordered by the plan's
-- `position` sends a rider across town and back. A stop that can be completed
-- out of order invents an arrival time nobody drove, and the ETA, the tracking
-- screen and the payout are all read from that time. A door that can be marked
-- done without a delivered order moves money by tapping a button. And a
-- cancellation that deleted its leg would erase the fact that a rider was asked
-- to carry that bag — which is what a dispute about their earnings is about.
--
-- The sequence and every minute in section 5 are the same numbers
-- `shared-math/src/run-sheet.ts` produces from the same fixture, asserted by
-- `test/run-sheet-parity.test.ts`. Two implementations of one rule that agree
-- on a fixture is the most that can be said about a rule written twice.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal batch run sheet proof failed: %', p_message;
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
    raise exception 'undal batch run sheet proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- Every refusal in 0210 is a bare `raise exception`, so they all carry SQLSTATE P0001 and a
-- sqlstate check cannot tell them apart. This one matches the message, which is the name of
-- the refusal, so a proof that expects OUT_OF_SEQUENCE fails if it gets ALREADY_DONE. Without
-- it, "the sheet refuses this" would pass no matter which refusal fired.
create or replace function pg_temp.expect_refusal(p_sql text, p_expected text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_text text;
begin
  begin
    execute p_sql;
  exception when others then
    v_text := sqlerrm;
    v_ok := (v_text = p_expected);
  end;
  if not v_ok then
    raise exception 'undal batch run sheet proof failed: % (wanted refusal %, got %)',
      p_message, p_expected, coalesce(v_text, 'no error at all');
  end if;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function pg_temp.unbecome()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end
$$;

-- A service-role *claim* without a role switch, which is how the Worker reaches these
-- functions and how the proof can still read the fixtures it seeded. `undal.jwt_role()` reads
-- the claim; table privileges stay with the role the session already has. Switching to
-- `service_role` for real would drop those privileges and prove nothing about the functions.
create or replace function pg_temp.claim_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('role', 'service_role')::text, true);
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: three kitchens, and the coordinates `run-sheet.ts` is tested with.
-- ---------------------------------------------------------------------------
--
-- Zindabazar is the kitchen. The three doors are at increasing distance, and
-- their `position` values are assigned in *reverse* of that distance — the
-- farthest door is position 1. A sheet sorted by position would therefore drive
-- far, mid, near; the correct sheet drives near, mid, far. Nothing about this
-- fixture can pass by accident.

create temp table rs_ids (name text primary key, id uuid) on commit drop;
grant all on rs_ids to authenticated, service_role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values
  ('00000000-0000-4000-8000-0000000000d1', 'vendor-sheet-1', 'restaurant', 'approved',
   'Proof Kitchen Sheet', 24.8949, 91.8687),
  ('00000000-0000-4000-8000-0000000000d2', 'vendor-sheet-2', 'restaurant', 'approved',
   'Proof Kitchen No Coordinates', 24.9000, 91.8700),
  ('00000000-0000-4000-8000-0000000000d3', 'vendor-sheet-3', 'restaurant', 'approved',
   'Proof Kitchen Ledger', 24.9000, 91.8700)
on conflict (id) do nothing;

-- delivery_fee_poisha + rider_bonus_poisha is the rider's share of an order, so batch A's
-- three orders sum to 7500 + 6000 + 5250 = 18750, which is what the offer freezes.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   rider_bonus_poisha, delivery_lat, delivery_lng)
values
  ('00000000-0000-4000-8000-0000000000e1', 'cust-sheet-1', '00000000-0000-4000-8000-0000000000d1',
   'ready', 30000, 7000, 37000, 500, 24.9300, 91.8900),
  ('00000000-0000-4000-8000-0000000000e2', 'cust-sheet-2', '00000000-0000-4000-8000-0000000000d1',
   'ready', 25000, 6000, 31000, 0, 24.9100, 91.8800),
  ('00000000-0000-4000-8000-0000000000e3', 'cust-sheet-3', '00000000-0000-4000-8000-0000000000d1',
   'ready', 18000, 5000, 23000, 250, 24.9000, 91.8750),
  ('00000000-0000-4000-8000-0000000000f1', 'cust-sheet-4', '00000000-0000-4000-8000-0000000000d2',
   'ready', 20000, 4000, 24000, 0, null, null),
  ('00000000-0000-4000-8000-0000000000f2', 'cust-sheet-5', '00000000-0000-4000-8000-0000000000d2',
   'ready', 22000, 4500, 26500, 0, 24.9050, 91.8750),
  ('00000000-0000-4000-8000-00000000ee01', 'cust-sheet-6', '00000000-0000-4000-8000-0000000000d3',
   'ready', 19000, 4000, 23000, 0, 24.9020, 91.8720),
  ('00000000-0000-4000-8000-00000000ee02', 'cust-sheet-7', '00000000-0000-4000-8000-0000000000d3',
   'ready', 21000, 4500, 25500, 100, 24.9080, 91.8790)
on conflict (id) do nothing;

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs) = 0,
  'the legs table must start empty: no proof may depend on an earlier run');

-- ---------------------------------------------------------------------------
-- 1. Only the platform opens a sheet.
-- ---------------------------------------------------------------------------
--
-- A rider who could open their own sheet could also number it, and the numbers
-- are what an arrival time is read from.

select pg_temp.expect_denied(
  $sql$ select undal.open_run_sheet(gen_random_uuid(), 'rider-sheet-1') $sql$,
  '42501',
  'a run sheet must not be openable without the service role');

select pg_temp.expect_denied(
  $sql$ select undal.advance_leg(gen_random_uuid(), 1, 'rider-sheet-1', now()) $sql$,
  '42501',
  'a leg must not be completable without the service role');

select pg_temp.claim_service();

-- ---------------------------------------------------------------------------
-- 2. Three batches, offered and accepted the way 0181 does it.
-- ---------------------------------------------------------------------------

insert into rs_ids (name, id)
values ('batch_a', undal.offer_batch(
  'rider-sheet-1', 'motorbike',
  array['00000000-0000-4000-8000-0000000000e1'::uuid,
        '00000000-0000-4000-8000-0000000000e2'::uuid,
        '00000000-0000-4000-8000-0000000000e3'::uuid],
  4.515, 2.100, 18750, 120, now()));

insert into rs_ids (name, id)
values ('batch_b', undal.offer_batch(
  'rider-sheet-2', 'motorbike',
  array['00000000-0000-4000-8000-0000000000f1'::uuid,
        '00000000-0000-4000-8000-0000000000f2'::uuid],
  2.200, 0.900, 8500, 120, now()));

insert into rs_ids (name, id)
values ('batch_c', undal.offer_batch(
  'rider-sheet-3', 'bicycle',
  array['00000000-0000-4000-8000-00000000ee01'::uuid,
        '00000000-0000-4000-8000-00000000ee02'::uuid],
  1.800, 0.600, 8600, 120, now()));

-- The array order above is what fixes `position`: e1 is 1, e2 is 2, e3 is 3. The nearest door
-- (e3) is therefore position 3, which is the whole point of the fixture.
select pg_temp.expect(
  (select position from undal.undal_batch_offer_items
    where batch_id = (select id from rs_ids where name = 'batch_a')
      and order_id = '00000000-0000-4000-8000-0000000000e3') = 3,
  'the nearest door must be position 3, or the fixture cannot catch a sheet sorted by position');

-- ---------------------------------------------------------------------------
-- 3. A sheet exists only for a batch somebody accepted.
-- ---------------------------------------------------------------------------

select pg_temp.expect_refusal(
  format($sql$ select undal.open_run_sheet('%s', 'rider-sheet-1') $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_NOT_ACCEPTED',
  'an offer nobody has answered has no rider at a counter, so it has no sheet');

select undal.accept_batch((select id from rs_ids where name = 'batch_a'), 'rider-sheet-1', now());
select undal.accept_batch((select id from rs_ids where name = 'batch_b'), 'rider-sheet-2', now());
select undal.accept_batch((select id from rs_ids where name = 'batch_c'), 'rider-sheet-3', now());

select pg_temp.expect_refusal(
  format($sql$ select undal.open_run_sheet('%s', 'rider-sheet-9') $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_NOT_YOURS',
  'a second rider must not open a sheet belonging to the first: that is two people, one bag');

select pg_temp.expect_refusal(
  $sql$ select undal.open_run_sheet(gen_random_uuid(), 'rider-sheet-1') $sql$,
  'RUN_SHEET_NO_BATCH',
  'a batch that does not exist has no sheet');

-- ---------------------------------------------------------------------------
-- 4. An order with no coordinates has no sheet.
-- ---------------------------------------------------------------------------
--
-- "Nearest first" is not a question that can be asked about a null. Refusing is
-- the difference between a sheet a rider can drive and one whose second stop is
-- wherever a null happens to sort.

select pg_temp.expect_refusal(
  format($sql$ select undal.open_run_sheet('%s', 'rider-sheet-2') $sql$,
         (select id from rs_ids where name = 'batch_b')),
  'RUN_SHEET_NO_COORDINATES',
  'a batch containing an order with no delivery coordinates must be refused, not sequenced');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_b')) = 0,
  'a refused sheet must leave no legs behind: a half-written sheet is worse than none');

-- ---------------------------------------------------------------------------
-- 5. The sequence, and every minute on it.
-- ---------------------------------------------------------------------------

select undal.open_run_sheet((select id from rs_ids where name = 'batch_a'), 'rider-sheet-1');

-- One kitchen, then three doors: four stops, and the kitchen is stop 1.
select pg_temp.expect(
  (select string_agg(kind, ',' order by seq) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a'))
    = 'pickup,dropoff,dropoff,dropoff',
  'a batch is one kitchen visit and then a door each, never a counter queue per order');

-- Nearest first, measured from the kitchen — which is *not* the plan's position order.
select pg_temp.expect(
  (select string_agg(order_id::text, ',' order by seq) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and kind = 'dropoff')
    = '00000000-0000-4000-8000-0000000000e3,00000000-0000-4000-8000-0000000000e2,00000000-0000-4000-8000-0000000000e1',
  'the doors must be driven nearest first from the kitchen, not in position order');

-- The pickup carries the nearest order's position, because a sheet row has to name an order
-- and the rider collects that one's bag first. Same choice in TypeScript and here.
select pg_temp.expect(
  (select position from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and kind = 'pickup') = 3,
  'the kitchen stop must carry the nearest order, matching run-sheet.ts');

-- The numbers. leg_km * 3 minutes per km + 3 minutes of stop overhead, to one decimal, and the
-- running arrival total. These four rows are the parity claim: run-sheet.ts produces exactly
-- 0/3.0/3.0, 0.852/5.6/8.6, 1.221/6.7/15.3 and 2.442/10.3/25.6 from the same coordinates.
select pg_temp.expect(
  (select string_agg(
      seq || '|' || kind || '|' || leg_km::text || '|' || leg_minutes::text
      || '|' || arrive_by_minutes::text, ',' order by seq)
    from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a'))
    = '1|pickup|0.000|3.0|3.0,2|dropoff|0.852|5.6|8.6,3|dropoff|1.221|6.7|15.3,4|dropoff|2.442|10.3|25.6',
  'the legs must carry the same kilometres, minutes and arrival totals as run-sheet.ts');

-- The kitchen's own leg is zero: the ride *to* the kitchen is the rider's, and `pickupEtaMinutes`
-- priced it when the offer was made. Charging it again would bill the batch twice for one trip.
select pg_temp.expect(
  (select leg_km from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and kind = 'pickup') = 0,
  'the pickup leg must be zero kilometres; only its overhead is charged');

-- ---------------------------------------------------------------------------
-- 6. Opening the sheet twice returns the sheet, not a second one.
-- ---------------------------------------------------------------------------
--
-- A rider's phone retries. A retry that rebuilt the legs would renumber them
-- under a stop the rider had already completed, and the progress they had made
-- would be about a different sheet.

select undal.open_run_sheet((select id from rs_ids where name = 'batch_a'), 'rider-sheet-1');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')) = 4,
  'opening a sheet twice must be idempotent: four stops, not eight');

-- ---------------------------------------------------------------------------
-- 7. Legs complete in order, and only in order.
-- ---------------------------------------------------------------------------

select pg_temp.expect_refusal(
  format($sql$ select undal.advance_leg('%s', 9, 'rider-sheet-1', now()) $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_NO_LEG',
  'a stop that is not on the sheet cannot be completed');

select pg_temp.expect_refusal(
  format($sql$ select undal.advance_leg('%s', 3, 'rider-sheet-1', now()) $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_OUT_OF_SEQUENCE',
  'the sheet is an order, not a set: stop 3 cannot be completed before stop 1');

-- The kitchen, which needs no delivered order because nothing has been collected yet.
select undal.advance_leg((select id from rs_ids where name = 'batch_a'), 1, 'rider-sheet-1', now());

select pg_temp.expect_refusal(
  format($sql$ select undal.advance_leg('%s', 1, 'rider-sheet-1', now()) $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_ALREADY_DONE',
  'a double tap must not complete the same stop twice: it would move an arrival time twice');

-- ---------------------------------------------------------------------------
-- 8. A door is not done until its order is delivered.
-- ---------------------------------------------------------------------------

select pg_temp.expect_refusal(
  format($sql$ select undal.advance_leg('%s', 2, 'rider-sheet-1', now()) $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_ORDER_NOT_DELIVERED',
  'a door whose order is still on the rider must be refused, or a tap moves a payout');

update undal.undal_orders set status = 'delivered'
 where id = '00000000-0000-4000-8000-0000000000e3';

select undal.advance_leg((select id from rs_ids where name = 'batch_a'), 2, 'rider-sheet-1', now());

select pg_temp.expect(
  (select state from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 2) = 'done',
  'a delivered order''s door must complete once the delivery is real');

select pg_temp.expect(
  (select completed_at from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 2) is not null,
  'a completed leg must carry the instant it was completed');

-- ---------------------------------------------------------------------------
-- 9. Progress is derived from completions, and the ledger still reconciles.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select next_seq from undal.batch_progress((select id from rs_ids where name = 'batch_a'))) = 3,
  'with two stops done, the next stop is the third');

select pg_temp.expect(
  (select stops_done from undal.batch_progress((select id from rs_ids where name = 'batch_a'))) = 2
  and (select stops_total from undal.batch_progress((select id from rs_ids where name = 'batch_a'))) = 4,
  'progress must count two done of four, derived from the legs rather than stored beside them');

select pg_temp.expect(
  (select count(*) from undal.run_sheet_of('rider-sheet-1') where is_next and seq = 3) = 1,
  'exactly one stop is next on the rider''s own sheet');

-- What the batch pays, per order, against the number frozen at offer time.
select pg_temp.expect(
  (select bool_and(agrees) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))),
  'every order must reconcile while all three are live');

select pg_temp.expect(
  (select max(frozen_total_poisha) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))) = 18750
  and (select max(summed_share_poisha) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))) = 18750,
  'the frozen payout and the summed rider shares must both be 18750 before anything changes');

select pg_temp.expect(
  (select rider_share_poisha from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))
    where order_id = '00000000-0000-4000-8000-0000000000e1') = 7500,
  'a rider''s share is the whole delivery fee plus the bonus: 7000 + 500');

-- ---------------------------------------------------------------------------
-- 10. A cancellation takes a door out of the sheet, not the batch apart.
-- ---------------------------------------------------------------------------

update undal.undal_orders set status = 'cancelled'
 where id = '00000000-0000-4000-8000-0000000000e2';

select undal.skip_cancelled_legs((select id from rs_ids where name = 'batch_a'), now());

-- The row is kept and marked, not deleted. A deleted row loses the fact that the rider was
-- asked to carry that bag, and a dispute about their earnings is eventually about that fact.
select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')) = 4,
  'a cancelled order must leave its leg on the sheet as a record, not delete it');

select pg_temp.expect(
  (select state from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')
      and order_id = '00000000-0000-4000-8000-0000000000e2') = 'skipped',
  'the cancelled door must be marked skipped');

-- The sequence closes up: the remaining door becomes stop 3, and the skipped row goes last so
-- it can never be "next".
select pg_temp.expect(
  (select string_agg(order_id::text || ':' || state, ',' order by seq)
     from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a'))
    = '00000000-0000-4000-8000-0000000000e3:done,00000000-0000-4000-8000-0000000000e3:done,'
      || '00000000-0000-4000-8000-0000000000e1:pending,00000000-0000-4000-8000-0000000000e2:skipped',
  'the sheet must close up around a cancelled door and leave the skipped row last');

select pg_temp.expect(
  (select seq from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')
      and order_id = '00000000-0000-4000-8000-0000000000e1' and state = 'pending') = 3,
  'the last remaining door must become stop 3, so the rider is not sent looking for a fourth');

select pg_temp.expect(
  (select next_seq from undal.batch_progress((select id from rs_ids where name = 'batch_a'))) = 3
  and (select stops_skipped from undal.batch_progress(
         (select id from rs_ids where name = 'batch_a'))) = 1,
  'the next stop must be the renumbered door, and the skip must be counted');

-- A cancelled door has no stop number, so there is no number that reaches it. This is stronger
-- than "the skipped row sorts last": a rider cannot complete it by tapping anything, and no
-- screen has to know which numbers to skip when it renders the sheet.
select pg_temp.expect(
  (select seq from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')
      and order_id = '00000000-0000-4000-8000-0000000000e2') is null,
  'a cancelled door must have no stop number at all');

select pg_temp.expect_refusal(
  format($sql$ select undal.advance_leg('%s', 4, 'rider-sheet-1', now()) $sql$,
         (select id from rs_ids where name = 'batch_a')),
  'RUN_SHEET_NO_LEG',
  'the sheet has three stops now, so a fourth is not on it');

-- The row is still there, and still says where it would have been.
select pg_temp.expect(
  (select planned_seq from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')
      and order_id = '00000000-0000-4000-8000-0000000000e2') = 3,
  'the cancelled door must keep the stop number it was planned at, for the record');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq is null) = 1
  and (select count(*) from undal.undal_batch_legs
        where batch_id = (select id from rs_ids where name = 'batch_a') and seq is not null) = 3,
  'exactly one door left the sequence and three stops remain in it');

-- The leg into the last door was re-measured, because the stop before it is gone: it is now
-- reached from the near door rather than the middle one, and those are not the same distance.
-- These three numbers are `sheetWithoutOrder(buildRunSheet(fixture), 'order-mid')` in
-- `shared-math`: 3.663 km, 14.0 minutes, arrival at 22.6. A sheet that kept the old leg would
-- quote 2.442 km and 10.3 minutes, and an ETA built on them, for a drive nobody is making.
select pg_temp.expect(
  (select leg_km from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 3) = 3.663,
  'the last door''s leg must be re-measured from the stop that now precedes it');

select pg_temp.expect(
  (select leg_minutes from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 3) = 14.0,
  'the re-measured leg must carry the minutes that follow from it');

select pg_temp.expect(
  (select arrive_by_minutes from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 3) = 22.6,
  'the last door must arrive at 3.0 + 5.6 + 14.0 = 22.6 minutes, not at the cancelled sheet''s total');

select pg_temp.expect(
  (select leg_km from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a') and seq = 1) = 0,
  'the kitchen''s leg must stay zero after a cancellation: that ride was priced at offer time');

-- And the money now disagrees, which is the point of reconciling at all.
select pg_temp.expect(
  (select bool_and(not agrees) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))),
  'a cancelled order must make the batch stop reconciling, loudly, rather than silently');

select pg_temp.expect(
  (select max(frozen_total_poisha) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))) = 18750
  and (select max(summed_share_poisha) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_a'))) = 12750,
  'the frozen 18750 must stay what the rider accepted while the live sum falls to 12750');

-- The remaining door still completes, so the batch is not lost with it.
update undal.undal_orders set status = 'delivered'
 where id = '00000000-0000-4000-8000-0000000000e1';

select undal.advance_leg((select id from rs_ids where name = 'batch_a'), 3, 'rider-sheet-1', now());

select pg_temp.expect(
  (select finished from undal.batch_progress((select id from rs_ids where name = 'batch_a'))),
  'a batch with a cancelled door must still finish once the remaining doors are driven');

select pg_temp.expect(
  (select next_seq from undal.batch_progress((select id from rs_ids where name = 'batch_a'))) is null,
  'a finished sheet has no next stop');

-- ---------------------------------------------------------------------------
-- 11. A fee that moved after the offer is visible, not silent.
-- ---------------------------------------------------------------------------

select undal.open_run_sheet((select id from rs_ids where name = 'batch_c'), 'rider-sheet-3');

select pg_temp.expect(
  (select bool_and(agrees) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_c'))),
  'batch C must reconcile before anything is changed');

update undal.undal_orders set delivery_fee_poisha = delivery_fee_poisha + 500
 where id = '00000000-0000-4000-8000-00000000ee01';

select pg_temp.expect(
  (select bool_and(not agrees) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_c'))),
  'an order whose economics moved after the offer must stop reconciling');

select pg_temp.expect(
  (select max(frozen_total_poisha) from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_c'))) = 8600,
  'the number the rider accepted must not move when an order''s fee does');

select pg_temp.expect(
  (select rider_share_poisha from undal.reconcile_batch_ledger(
     (select id from rs_ids where name = 'batch_c'))
    where order_id = '00000000-0000-4000-8000-00000000ee01') = 4500,
  'the moved order must show its new share, 4000 + 500, beside the frozen total');

-- ---------------------------------------------------------------------------
-- 12. A rider reads their own legs and nobody else's.
-- ---------------------------------------------------------------------------

select pg_temp.unbecome();
select pg_temp.become('rider-sheet-1');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs) = 4,
  'a rider must read the four legs of the batch they accepted');

select pg_temp.expect(
  (select count(*) from undal.run_sheet_of('rider-sheet-1')) = 4,
  'the rider''s own sheet must show all four stops');

select pg_temp.unbecome();
select pg_temp.become('rider-sheet-3');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id = (select id from rs_ids where name = 'batch_a')) = 0,
  'a different rider must not read another rider''s legs');

select pg_temp.expect(
  (select count(*) from undal.run_sheet_of('rider-sheet-1')) = 0,
  'the sheet read must be scoped to the rider asking, not to the rider in the argument');

select pg_temp.unbecome();

-- ---------------------------------------------------------------------------
-- 13. No write path exists for a rider at all.
-- ---------------------------------------------------------------------------
--
-- The sheet is written only by the three `security definer` functions. A rider
-- who could insert a leg could complete their own stops.

select pg_temp.unbecome();
select pg_temp.become('rider-sheet-1');

select pg_temp.expect_denied(
  $sql$ insert into undal.undal_batch_legs (batch_id, order_id, position, kind, seq)
        values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000e1',
                1, 'dropoff', 5) $sql$,
  '42501',
  'a rider must not be able to insert a leg');

select pg_temp.expect_denied(
  $sql$ update undal.undal_batch_legs set state = 'done', completed_at = now() $sql$,
  '42501',
  'a rider must not be able to complete a leg by writing a row');

select pg_temp.expect_denied(
  $sql$ delete from undal.undal_batch_legs $sql$,
  '42501',
  'a rider must not be able to delete a leg');

select pg_temp.unbecome();

-- ---------------------------------------------------------------------------
-- Cleanup — and the reason it is not optional.
--
-- `psql --single-transaction` rolls back on failure and **commits on success**, so a proof
-- that passes leaves every row it did not delete in the database CI's next proof step runs
-- against. "The database is ephemeral" is true of the job and false of the step.
--
-- That is not a hypothetical here. This proof accepts three batches, `accept_batch` writes
-- one `batch.accepted` dispatch event per order, and `undal_dispatch_events.order_id` is
-- `on delete set null` — so deleting the fixture orders *orphans* those events rather than
-- removing them. `prove-batch-offers.sql`, which runs next, counts
-- `where event = 'batch.accepted'` across the whole table and expects exactly two. It failed
-- on real Postgres with "each order in the batch must get its own accepted event" while
-- passing in isolation, which is the signature of a proof that pollutes: green alone, red in
-- sequence, and the red one is somebody else's file.
-- ---------------------------------------------------------------------------

select pg_temp.claim_service();

-- Before the orders go, while `order_id` still points at them; the payload's `batchId` is the
-- belt, for events written against an order this proof does not own.
delete from undal.undal_dispatch_events
 where order_id in (select id from undal.undal_orders
                     where customer_uid like 'cust-sheet-%')
    or payload->>'batchId' in (select id::text from rs_ids);

delete from undal.undal_batch_legs
 where batch_id in (select id from rs_ids);
delete from undal.undal_batch_offer_items
 where batch_id in (select id from rs_ids);
delete from undal.undal_batch_offers
 where id in (select id from rs_ids);
delete from undal.undal_rider_assignments
 where order_id in (select id from undal.undal_orders
                     where customer_uid like 'cust-sheet-%');
delete from undal.undal_order_status_history
 where order_id in (select id from undal.undal_orders
                     where customer_uid like 'cust-sheet-%');
delete from undal.undal_orders where customer_uid like 'cust-sheet-%';
delete from undal.undal_stores where owner_uid like 'vendor-sheet-%';

-- Scoped to this proof's own batches rather than counted absolutely, for the same reason the
-- events are deleted: an absolute count makes this proof fail because of a row some *other*
-- proof committed, which is a failure whose message points at the wrong file.
select pg_temp.expect(
  (select count(*) from undal.undal_batch_legs
    where batch_id in (select id from rs_ids)) = 0,
  'the proof must leave no legs of its own behind');

select pg_temp.expect(
  (select count(*) from undal.undal_dispatch_events
    where payload->>'batchId' in (select id::text from rs_ids)) = 0,
  'the proof must leave no batch events behind for the next proof to count');

select pg_temp.expect(
  (select count(*) from undal.undal_orders
    where customer_uid like 'cust-sheet-%') = 0,
  'the proof must leave no orders of its own behind');

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal batch run sheet proof: ok (0210 — the sheet is driven one stop at a time)'
