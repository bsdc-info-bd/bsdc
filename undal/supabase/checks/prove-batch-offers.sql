-- ---------------------------------------------------------------------------
-- Undal batch offers proof (Response 36) — 0181, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-batch-offers.sql
--
-- The claim under test: a plan becomes an offer to exactly one rider; the rider
-- who is already carrying one bag is not offered three; a batch that crosses two
-- kitchens is refused; two live offers never name the same order; accepting takes
-- the **whole** batch or nothing; and an offer nobody answered expires rather
-- than holding two customers' food hostage.
--
-- These are the failures that reach a doorstep: a rider who arrives for a bag
-- somebody else is collecting, a bicycle sent for three orders, and a batch that
-- was half-accepted so the second customer's order sits `ready` with no offer.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal batch offers proof failed: %', p_message;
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
    raise exception 'undal batch offers proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens, four ready orders, a bicycle and a motorbike.
-- ---------------------------------------------------------------------------

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values
  ('00000000-0000-4000-8000-0000000000b1', 'vendor-1', 'restaurant', 'approved', 'Proof Kitchen A', 24.895, 91.869),
  ('00000000-0000-4000-8000-0000000000b2', 'vendor-2', 'restaurant', 'approved', 'Proof Kitchen B', 24.900, 91.870)
on conflict (id) do nothing;

insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   rider_bonus_poisha, delivery_lat, delivery_lng)
values
  ('00000000-0000-4000-8000-0000000000c1', 'cust-1', '00000000-0000-4000-8000-0000000000b1',
   'ready', 30000, 6000, 36000, 0, 24.90, 91.87),
  ('00000000-0000-4000-8000-0000000000c2', 'cust-2', '00000000-0000-4000-8000-0000000000b1',
   'ready', 25000, 5000, 30000, 1000, 24.91, 91.88),
  ('00000000-0000-4000-8000-0000000000c3', 'cust-3', '00000000-0000-4000-8000-0000000000b1',
   'ready', 18000, 4000, 22000, 0, 24.92, 91.86),
  ('00000000-0000-4000-8000-0000000000c4', 'cust-4', '00000000-0000-4000-8000-0000000000b2',
   'ready', 21000, 4500, 25500, 0, 24.93, 91.87)
on conflict (id) do nothing;

select pg_temp.expect(
  (select count(*) from undal.undal_batch_offers) = 0,
  'the table must start empty: no proof may depend on an earlier run');

-- ---------------------------------------------------------------------------
-- 1. Only the platform offers a batch.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c1'::uuid,
                  '00000000-0000-4000-8000-0000000000c2'::uuid],
            5.0, 1.0, 11000, 60, now()) $sql$,
  '42501',
  'a batch must not be offerable without the service role');

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'rider-9', 'role', 'service_role')::text,
  true
);

-- ---------------------------------------------------------------------------
-- 2. The capacity refusals.
-- ---------------------------------------------------------------------------
--
-- A bicycle takes two. Three is not a warning: the third bag has nowhere to go.

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'bicycle',
            array['00000000-0000-4000-8000-0000000000c1'::uuid,
                  '00000000-0000-4000-8000-0000000000c2'::uuid,
                  '00000000-0000-4000-8000-0000000000c3'::uuid],
            8.0, 2.0, 15000, 60, now()) $sql$,
  '22023',
  'a bicycle must be refused a three-order batch');

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c1'::uuid,
                  '00000000-0000-4000-8000-0000000000c2'::uuid,
                  '00000000-0000-4000-8000-0000000000c3'::uuid,
                  '00000000-0000-4000-8000-0000000000c4'::uuid],
            9.0, 2.0, 20000, 60, now()) $sql$,
  '22023',
  'a motorbike must be refused a four-order batch');

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'rocket',
            array['00000000-0000-4000-8000-0000000000c1'::uuid],
            1.0, 0.0, 6000, 60, now()) $sql$,
  '22023',
  'an unknown vehicle must be refused, not silently treated as a bicycle');

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c1'::uuid],
            1.0, 0.0, 6000, 5, now()) $sql$,
  '22023',
  'an offer shorter than 15 seconds must be refused: a rider cannot answer it');

-- ---------------------------------------------------------------------------
-- 3. One kitchen per batch.
-- ---------------------------------------------------------------------------
--
-- c4 is a different store. Two counters is two queues, and the detour arithmetic
-- that priced this batch assumed one wait.

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c1'::uuid,
                  '00000000-0000-4000-8000-0000000000c4'::uuid],
            6.0, 1.0, 12000, 60, now()) $sql$,
  '23514',
  'a batch crossing two stores must be refused');

-- ---------------------------------------------------------------------------
-- 4. A successful offer.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select undal.offer_batch('rider-9', 'motorbike',
     array['00000000-0000-4000-8000-0000000000c1'::uuid,
           '00000000-0000-4000-8000-0000000000c2'::uuid],
     6.4, 2.1, 12000, 60, now())) is not null,
  'a two-order motorbike batch from one store must be offered');

select pg_temp.expect(
  (select count(*) from undal.undal_batch_offer_items) = 2,
  'the offer must record both orders');

select pg_temp.expect(
  (select count(distinct position) from undal.undal_batch_offer_items) = 2,
  'each stop must have its own position');

select pg_temp.expect(
  (select payout_poisha from undal.undal_batch_offers limit 1) = 12000,
  'the offer must keep the payout it was created with, not recompute it');

select pg_temp.expect(
  (select expires_at > offered_at from undal.undal_batch_offers limit 1),
  'an offer must expire after it was made');

select pg_temp.expect(
  exists (select 1 from undal.undal_dispatch_events where event = 'batch.offered'),
  'offering a batch must leave a dispatch event');

-- One live offer per rider.
select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c3'::uuid],
            3.0, 0.5, 4000, 60, now()) $sql$,
  '23505',
  'a rider with a live batch offer must not be offered a second one');

-- One live offer per order, across both offer tables.
select pg_temp.expect(
  undal.order_has_live_offer('00000000-0000-4000-8000-0000000000c1'),
  'order_has_live_offer must see the batch');

select pg_temp.expect(
  not undal.order_has_live_offer('00000000-0000-4000-8000-0000000000c3'),
  'order_has_live_offer must not claim an unbatched order is offered');

select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-8', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c1'::uuid,
                  '00000000-0000-4000-8000-0000000000c3'::uuid],
            5.0, 1.0, 10000, 60, now()) $sql$,
  '23505',
  'a second batch must not be built around an order that is already offered');

-- ---------------------------------------------------------------------------
-- 5. Accepting is all-or-nothing, and only by the rider offered it.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'rider-9', 'role', 'service_role')::text,
  true
);

select pg_temp.expect_denied(
  $sql$ select undal.accept_batch((select id from undal.undal_batch_offers limit 1),
            'rider-8', now()) $sql$,
  '42501',
  'a batch offer must not be acceptable by another rider');

select pg_temp.expect_denied(
  $sql$ select undal.accept_batch((select id from undal.undal_batch_offers limit 1),
            'rider-9', now() + interval '10 minutes') $sql$,
  'P0001',
  'an expired batch must be refused, not silently accepted');

select pg_temp.expect(
  (select count(*) from undal.accept_batch(
     (select id from undal.undal_batch_offers limit 1), 'rider-9', now())) = 2,
  'accepting must return both orders');

select pg_temp.expect(
  (select count(*) from undal.undal_orders
    where id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2')
      and rider_id = 'rider-9' and status = 'rider_assigned') = 2,
  'both orders must be assigned to the rider, through the state machine');

select pg_temp.expect(
  (select status from undal.undal_batch_offers limit 1) = 'accepted',
  'the offer row must record the acceptance');

select pg_temp.expect(
  (select count(*) from undal.undal_dispatch_events where event = 'batch.accepted') = 2,
  'each order in the batch must get its own accepted event');

select pg_temp.expect_denied(
  $sql$ select undal.accept_batch((select id from undal.undal_batch_offers limit 1),
            'rider-9', now()) $sql$,
  'P0001',
  'a second accept of the same batch must be refused');

-- ---------------------------------------------------------------------------
-- 6. Capacity counts what the rider is already carrying.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'rider-9', 'role', 'service_role')::text,
  true
);

-- rider-9 now holds two orders, and a motorbike takes three: a two-order batch would
-- make four.
select pg_temp.expect_denied(
  $sql$ select undal.offer_batch('rider-9', 'motorbike',
            array['00000000-0000-4000-8000-0000000000c3'::uuid,
                  '00000000-0000-4000-8000-0000000000c4'::uuid],
            7.0, 1.0, 9000, 60, now()) $sql$,
  '23514',
  'capacity must count the orders a rider already holds');

select pg_temp.expect(
  (select undal.offer_batch('rider-8', 'motorbike',
     array['00000000-0000-4000-8000-0000000000c3'::uuid],
     3.0, 0.0, 4000, 60, now())) is not null,
  'a rider holding nothing must still be offerable');

-- ---------------------------------------------------------------------------
-- 7. Rejecting and expiring.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$ select undal.reject_batch((select id from undal.undal_batch_offers
            where rider_uid = 'rider-8' limit 1), 'rider-9', 'not mine', now()) $sql$,
  '42501',
  'a batch offer must not be rejectable by another rider');

select pg_temp.expect_denied(
  $sql$ select undal.reject_batch((select id from undal.undal_batch_offers
            where rider_uid = 'rider-8' limit 1), 'rider-8',
            repeat('x', 501), now()) $sql$,
  '22023',
  'a rejection reason longer than 500 characters must be refused');

select undal.reject_batch((select id from undal.undal_batch_offers
  where rider_uid = 'rider-8' limit 1), 'rider-8', 'too far', now());

select pg_temp.expect(
  (select status from undal.undal_batch_offers where rider_uid = 'rider-8' limit 1) = 'rejected',
  'a rejection must be recorded on the offer');

select pg_temp.expect(
  exists (select 1 from undal.undal_dispatch_events where event = 'batch.rejected'),
  'a rejection must leave a dispatch event');

-- The rejected order is free again, and a new offer can be built around it.
select pg_temp.expect(
  not undal.order_has_live_offer('00000000-0000-4000-8000-0000000000c3'),
  'a rejected batch must not keep its orders marked as offered');

-- An offer nobody answered expires, and the sweep is idempotent.
select pg_temp.expect(
  (select undal.offer_batch('rider-7', 'motorbike',
     array['00000000-0000-4000-8000-0000000000c3'::uuid],
     3.0, 0.0, 4000, 60, now())) is not null,
  'a fresh offer on a freed order must succeed');

select pg_temp.expect(
  (select undal.expire_batch_offers(now()) ) = 0,
  'the sweep must not expire an offer that is still live');

select pg_temp.expect(
  (select undal.expire_batch_offers(now() + interval '5 minutes')) = 1,
  'the sweep must expire exactly the offer that ran out');

select pg_temp.expect(
  (select status from undal.undal_batch_offers where rider_uid = 'rider-7' limit 1) = 'expired',
  'an expired offer must say expired rather than naming a rider who declined');

select pg_temp.expect(
  (select undal.expire_batch_offers(now() + interval '5 minutes')) = 0,
  'the sweep must be idempotent: a second run expires nothing');

select pg_temp.expect(
  not undal.order_has_live_offer('00000000-0000-4000-8000-0000000000c3'),
  'an expired batch must return its order to the board');

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal batch offers proof: ok (0181 — plans are offered, answered and expired)'
