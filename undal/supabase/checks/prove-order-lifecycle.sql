-- ---------------------------------------------------------------------------
-- Undal order lifecycle proof (Response 37) — 0183 and 0184, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-order-lifecycle.sql
--
-- The claim under test: an order's money is re-derived from its lines, never
-- adjusted by a delta; an added dish is priced by the menu and not by the caller;
-- a partial cancel refunds exactly that line's share; cancelling every line
-- cancels the order; nothing changes once the rider has the food; a scheduled
-- order is released when the kitchen needs to begin, not at the delivery time;
-- and dispute evidence is append-only, with its party derived from the order
-- rather than taken from the caller.
--
-- These are the failures that reach a receipt: a total that disagrees with its
-- own lines, a refund larger than the food, two riders for one bag because a
-- scheduled order was released twice, and a dispute where the vendor's photo
-- replaced the customer's.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal order lifecycle proof failed: %', p_message;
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
    raise exception 'undal order lifecycle proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values ('00000000-0000-4000-8000-0000000000a1', 'vendor-l1', 'restaurant', 'approved',
        'Proof Lifecycle Kitchen', 24.895, 91.869)
on conflict (id) do nothing;

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a1',
   'Kacchi Biryani', 21000, true),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000a1',
   'Borhani', 5000, true),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000a1',
   'Sold Out Kabab', 12000, false)
on conflict (id) do nothing;

-- Two orders: one confirmed (the customer may still change it), one picked up
-- (nobody may), and one scheduled for tomorrow.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   prep_minutes, created_at)
values
  ('00000000-0000-4000-8000-0000000000c1', 'cust-l1', '00000000-0000-4000-8000-0000000000a1',
   'confirmed', 21000, 6000, 27000, 20, now() - interval '5 minutes'),
  ('00000000-0000-4000-8000-0000000000c2', 'cust-l2', '00000000-0000-4000-8000-0000000000a1',
   'picked_up', 21000, 6000, 27000, 20, now() - interval '40 minutes'),
  ('00000000-0000-4000-8000-0000000000c3', 'cust-l3', '00000000-0000-4000-8000-0000000000a1',
   'confirmed', 21000, 6000, 27000, 20, now() - interval '1 minute')
on conflict (id) do nothing;

insert into undal.undal_order_items (id, order_id, item_id, qty, unit_price_poisha, line_total_poisha)
values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1',
   '00000000-0000-4000-8000-0000000000b1', 1, 21000, 21000),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000c2',
   '00000000-0000-4000-8000-0000000000b1', 1, 21000, 21000),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000c3',
   '00000000-0000-4000-8000-0000000000b1', 1, 21000, 21000)
on conflict (id) do nothing;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'cust-l1', 'role', 'service_role')::text,
  true
);

-- ---------------------------------------------------------------------------
-- 1. The window.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  undal.modification_window('00000000-0000-4000-8000-0000000000c1') = 'customer',
  'a confirmed order must be the customer''s to change');

select pg_temp.expect(
  undal.modification_window('00000000-0000-4000-8000-0000000000c2') = 'nobody',
  'a picked-up order must be nobody''s to change: the rider has the food');

-- ---------------------------------------------------------------------------
-- 2. Adding a dish: priced by the menu, re-derived from the lines.
-- ---------------------------------------------------------------------------

select undal.add_order_item(
  '00000000-0000-4000-8000-0000000000c1',
  '00000000-0000-4000-8000-0000000000b2',
  2, 'cust-l1', 'extra borhani');

select pg_temp.expect(
  (select subtotal_poisha from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c1') = 31000,
  'the subtotal must be re-derived from the lines: 21000 + 2 x 5000');

select pg_temp.expect(
  (select count(*) from undal.undal_order_items
    where order_id = '00000000-0000-4000-8000-0000000000c1') = 2,
  'the add-on must be a new line');

select pg_temp.expect(
  (select modification_count from undal.undal_orders
    where id = '00000000-0000-4000-8000-0000000000c1') = 1,
  'an add-on must be counted as a modification');

select pg_temp.expect(
  (select total_poisha from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c1')
    > 31000 + 6000,
  'the total must include commission and tax on the added dish, not just its price');

-- The delivery fee did not move: the rider's trip did not change.
select pg_temp.expect(
  (select delivery_fee_poisha from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c1') = 6000,
  'adding a dish must not add a second delivery fee');

select pg_temp.expect_denied(
  $sql$ select undal.add_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000b3', 1, 'cust-l1', '') $sql$,
  'P0001',
  'a sold-out dish must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.add_order_item(
    '00000000-0000-4000-8000-0000000000c2',
    '00000000-0000-4000-8000-0000000000b2', 1, 'cust-l2', '') $sql$,
  'P0001',
  'an order the rider is carrying must not be modifiable');

select pg_temp.expect_denied(
  $sql$ select undal.add_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000b2', 0, 'cust-l1', '') $sql$,
  '22023',
  'adding zero of something must be refused');

-- Move the order into the kitchen: the customer may no longer change it, and the
-- kitchen may.
select undal.transition_order('00000000-0000-4000-8000-0000000000c1', 'preparing', 'proof');

select pg_temp.expect(
  undal.modification_window('00000000-0000-4000-8000-0000000000c1') = 'vendor',
  'once cooking starts the window belongs to the kitchen');

select pg_temp.expect_denied(
  $sql$ select undal.add_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000b2', 1, 'cust-l1', '') $sql$,
  '42501',
  'a customer must not add to a cooking order');

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'vendor-l1', 'role', 'service_role')::text,
  true
);

select pg_temp.expect(
  (select undal.add_order_item(
     '00000000-0000-4000-8000-0000000000c1',
     '00000000-0000-4000-8000-0000000000b2', 1, 'vendor-l1', '')) is not null,
  'the kitchen must be able to add to a cooking order');

-- ---------------------------------------------------------------------------
-- 3. Cancelling part of a line.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select refund_poisha from undal.cancel_order_item(
     '00000000-0000-4000-8000-0000000000c3',
     '00000000-0000-4000-8000-0000000000d3',
     1, 'cust-l3', 'changed my mind')) = 21000,
  'cancelling the only unit of a line must refund that line''s price');

select pg_temp.expect(
  (select refunded_poisha from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c3') = 21000,
  'the refund must be recorded on the order, not only returned');

select pg_temp.expect(
  (select status from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c3') = 'cancelled',
  'an order with every line cancelled must be cancelled, not left preparing');

select pg_temp.expect_denied(
  $sql$ select undal.cancel_order_item(
    '00000000-0000-4000-8000-0000000000c2',
    '00000000-0000-4000-8000-0000000000d2', 1, 'cust-l2', 'too late') $sql$,
  'P0001',
  'a picked-up order must not be partially cancelled by a customer');

select pg_temp.expect_denied(
  $sql$ select undal.cancel_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000d1', 1, 'cust-l1', 'no') $sql$,
  '42501',
  'a customer must not cancel a line once prep has started');

select pg_temp.expect_denied(
  $sql$ select undal.cancel_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000d1', 1, 'vendor-l1', 'x') $sql$,
  '22023',
  'a cancellation must carry a reason of at least three characters');

-- The refund can never exceed what the order cost, even if a bug asks it to.
select pg_temp.expect_denied(
  $sql$ update undal.undal_orders
        set refunded_poisha = total_poisha + 1
        where id = '00000000-0000-4000-8000-0000000000c2' $sql$,
  '23514',
  'a refund must never exceed the order total');

-- A cancellation cannot exceed the line's quantity.
select pg_temp.expect_denied(
  $sql$ update undal.undal_order_items set cancelled_qty = qty + 1
        where id = '00000000-0000-4000-8000-0000000000d1' $sql$,
  '23514',
  'a cancelled quantity must never exceed the quantity');

-- ---------------------------------------------------------------------------
-- 4. Substitution.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select price_delta_poisha from undal.substitute_order_item(
     '00000000-0000-4000-8000-0000000000c1',
     '00000000-0000-4000-8000-0000000000d1',
     '00000000-0000-4000-8000-0000000000b2',
     'vendor-l1', 'we ran out of biryani')) = -16000,
  'swapping a 210 BDT dish for a 50 BDT one is a 160 BDT difference');

select pg_temp.expect(
  (select substituted_from from undal.undal_order_items
    where order_id = '00000000-0000-4000-8000-0000000000c1' and cancelled_qty = 0
    order by substituted_from limit 1) <> '',
  'the replacement line must say what it replaced');

select pg_temp.expect_denied(
  $sql$ select undal.substitute_order_item(
    '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000d1',
    '00000000-0000-4000-8000-0000000000b2',
    'cust-l1', 'give me something cheaper') $sql$,
  '42501',
  'a customer must not substitute a dish');

-- ---------------------------------------------------------------------------
-- 5. Scheduling.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'cust-l3', 'role', 'service_role')::text,
  true
);

select pg_temp.expect_denied(
  $sql$ select undal.schedule_order(
    '00000000-0000-4000-8000-0000000000c2', now() + interval '1 day', 'cust-l2') $sql$,
  'P0001',
  'an order the rider is carrying must not be rescheduled');

select pg_temp.expect_denied(
  $sql$ select undal.schedule_order('00000000-0000-4000-8000-0000000000c3',
    now() - interval '1 hour', 'cust-l3') $sql$,
  '22007',
  'a time that has passed must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.schedule_order('00000000-0000-4000-8000-0000000000c3',
    now() + interval '30 days', 'cust-l3') $sql$,
  '22007',
  'a slot beyond the platform''s horizon must be refused');

-- A fresh order, scheduled three hours out.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   prep_minutes, created_at)
values
  ('00000000-0000-4000-8000-0000000000c4', 'cust-l4', '00000000-0000-4000-8000-0000000000a1',
   'confirmed', 21000, 6000, 27000, 20, now())
on conflict (id) do nothing;

select undal.schedule_order(
  '00000000-0000-4000-8000-0000000000c4', now() + interval '3 hours', 'cust-l4');

select pg_temp.expect(
  (select scheduled_for is not null from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c4'),
  'a scheduled order must record its slot');

-- Nothing is released yet: the prep window is three hours away.
select pg_temp.expect(
  (select count(*) from undal.release_scheduled_orders(now())) = 0,
  'a slot three hours out must not be released now');

-- At the prep boundary it is released, exactly once.
select pg_temp.expect(
  (select count(*) from undal.release_scheduled_orders(now() + interval '2 hours 45 minutes')) = 1,
  'a scheduled order must be released when the kitchen needs to begin');

select pg_temp.expect(
  (select count(*) from undal.release_scheduled_orders(now() + interval '2 hours 45 minutes')) = 0,
  'a released order must not be released again');

select pg_temp.expect(
  (select scheduled_for is null from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000c4'),
  'releasing must clear the slot, so a second tick cannot dispatch it twice');

-- ---------------------------------------------------------------------------
-- 6. Dispute evidence: append-only, party derived, not taken.
-- ---------------------------------------------------------------------------

insert into undal.undal_disputes (id, order_id, opened_by, status)
values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000c2', 'cust-l2', 'open')
on conflict (id) do nothing;

select pg_temp.expect(
  (select undal.file_dispute_evidence(
     '00000000-0000-4000-8000-0000000000e1', 'cust-l2', 'photo', 'disputes/x/y/z', '')) is not null,
  'the customer must be able to file a photo');

select pg_temp.expect(
  (select party from undal.undal_dispute_evidence
    where dispute_id = '00000000-0000-4000-8000-0000000000e1') = 'customer',
  'the party must be derived from the order, not taken from the caller');

select pg_temp.expect_denied(
  $sql$ select undal.file_dispute_evidence(
    '00000000-0000-4000-8000-0000000000e1', 'stranger', 'photo', 'disputes/x/y/w', '') $sql$,
  '42501',
  'somebody who is not a party must not file evidence');

select pg_temp.expect_denied(
  $sql$ select undal.file_dispute_evidence(
    '00000000-0000-4000-8000-0000000000e1', 'cust-l2', 'photo', '', '') $sql$,
  '23514',
  'a photo with no object must be refused: a claim with no evidence');

select pg_temp.expect_denied(
  $sql$ select undal.file_dispute_evidence(
    '00000000-0000-4000-8000-0000000000e1', 'cust-l2', 'note', '', '') $sql$,
  '23514',
  'a note with no text must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.file_dispute_evidence(
    '00000000-0000-4000-8000-0000000000e1', 'cust-l2', 'ticket', '', 'the kitchen ticket') $sql$,
  '42501',
  'a customer must not file the kitchen''s own ticket');

select pg_temp.expect_denied(
  $sql$ update undal.undal_dispute_evidence set body = 'edited'
        where dispute_id = '00000000-0000-4000-8000-0000000000e1' $sql$,
  '42501',
  'evidence must be append-only: a dispute whose photographs can be replaced is not a dispute');

select pg_temp.expect_denied(
  $sql$ delete from undal.undal_dispute_evidence
        where dispute_id = '00000000-0000-4000-8000-0000000000e1' $sql$,
  '42501',
  'evidence must not be deletable either');

select pg_temp.expect(
  (select (undal.dispute_file('00000000-0000-4000-8000-0000000000e1') #>> '{evidence,0,kind}')) = 'photo',
  'the dispute file must carry its evidence');

select pg_temp.expect(
  (select jsonb_array_length(undal.dispute_file('00000000-0000-4000-8000-0000000000e1') -> 'timeline')) >= 0,
  'the dispute file must carry the order''s timeline');

select pg_temp.expect(
  (select (undal.dispute_file('00000000-0000-4000-8000-0000000000e1') #>> '{order,number}')) is not null,
  'the dispute file must carry the order number a support agent reads aloud');

-- A resolved dispute takes no more evidence.
update undal.undal_disputes set status = 'resolved', resolution = 'refunded the biryani'
 where id = '00000000-0000-4000-8000-0000000000e1';

select pg_temp.expect_denied(
  $sql$ select undal.file_dispute_evidence(
    '00000000-0000-4000-8000-0000000000e1', 'cust-l2', 'note', '', 'one more thing') $sql$,
  'P0001',
  'a resolved dispute must take no new evidence');

select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal order lifecycle proof: ok (0183/0184 — modify, cancel, schedule, substitute, evidence)'
