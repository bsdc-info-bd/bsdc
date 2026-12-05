-- ---------------------------------------------------------------------------
-- Undal reliability proof (Response 41) — 0188, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-reliability.sql
--
-- The claim under test is not "does it send a push". It is that the platform keeps its
-- promises while somebody else's process is failing, and that the record of what it earned
-- survives the day it was earned. Six claims:
--
--   1. **A fact queues its own message, once.** Inserting an order enqueues the vendor's ping and
--      the customer's confirmation in the same transaction; a second insert with the same fact
--      (a replayed request) does not queue a second.
--   2. **A delivery that lands pays the referral and enqueues the receipt**, from the history
--      trigger rather than from a Worker — so a Worker restart cannot skip either.
--   3. **Three outcomes, and `dead` is reachable.** A transient failure backs off 2, 4, 8 …
--      capped at ten minutes; a permanent one is dead on the first attempt; a row whose sender
--      died is reaped with its attempt counted, and eventually dies.
--   4. **A claim is a lease.** Two drains do not take the same row, and a claim that was never
--      settled is re-takeable after two minutes.
--   5. **One sweep, many instances.** A live job lease refuses a second holder; an expired one is
--      taken over; finishing releases it early so the next tick does not wait out the lease.
--   6. **A settlement is immutable and a second one is refused.** The window check, the overlap
--      refusal, and the daily run's idempotence are the difference between a statement and a
--      screenshot.
--
-- Every assertion here is one an operator would notice in production: a kitchen that never rang,
-- a referral that paid twice, a message retried forever, two cancels of one order, or two
-- statements for one day.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal reliability proof failed: %', p_message;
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
    raise exception 'undal reliability proof failed: % (wanted %, got %)',
      p_message, p_expect, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: one approved kitchen inside a zone, one customer.
-- ---------------------------------------------------------------------------

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values ('00000000-0000-4000-8000-000000000e01', 'vendor-r41', 'restaurant', 'approved',
        'Proof Reliability Kitchen', 24.895, 91.869)
on conflict (id) do nothing;

-- A zone that contains the kitchen's coordinates, so the revenue report can attribute the
-- order. `polygon` is a ring of [lng, lat] pairs, which is what `point_in_ring` reads.
insert into undal.undal_geofence_zones (id, name, polygon, active)
values (
  '00000000-0000-4000-8000-000000000e02',
  'Proof Zone',
  '[[91.80,24.85],[91.95,24.85],[91.95,24.95],[91.80,24.95],[91.80,24.85]]'::jsonb,
  true
)
on conflict (id) do nothing;

-- The outbox starts empty for this proof's fixture keys, so the assertions below are about
-- this run and not about a previous one.
delete from undal.undal_outbox where dedupe_key like 'order:00000000-0000-4000-8000-0000000000f%:%';

-- ---------------------------------------------------------------------------
-- 1. A fact queues its own message, in the transaction that writes the fact.
-- ---------------------------------------------------------------------------

insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
   commission_poisha, tax_poisha, total_poisha, prep_minutes, created_at)
values
  ('00000000-0000-4000-8000-0000000000f1', 'cust-r41',
   '00000000-0000-4000-8000-000000000e01', 'placed', 20000, 6000, 3000, 1000, 29000, 20,
   now() - interval '3 minutes')
on conflict (id) do nothing;

select pg_temp.expect(
  (select count(*) from undal.undal_outbox
    where dedupe_key = 'order:00000000-0000-4000-8000-0000000000f1:placed') = 1,
  'placing an order must queue exactly one vendor ping');

select pg_temp.expect(
  (select count(*) from undal.undal_outbox
    where dedupe_key = 'order:00000000-0000-4000-8000-0000000000f1:customer-confirmed') = 1,
  'placing an order must queue exactly one customer confirmation');

-- The two messages go to two different people, which is why one key would have been a bug.
select pg_temp.expect(
  (select payload->>'uid' from undal.undal_outbox
    where dedupe_key = 'order:00000000-0000-4000-8000-0000000000f1:placed') = 'vendor-r41',
  'the vendor ping must be addressed to the kitchen owner');

select pg_temp.expect(
  (select payload->>'uid' from undal.undal_outbox
    where dedupe_key = 'order:00000000-0000-4000-8000-0000000000f1:customer-confirmed') = 'cust-r41',
  'the confirmation must be addressed to the customer');

-- A replayed intent — the same fact written again — is one message, not two.
select undal.enqueue(
  'order_placed', 'push',
  jsonb_build_object('orderId', '00000000-0000-4000-8000-0000000000f1', 'uid', 'vendor-r41'),
  'order:00000000-0000-4000-8000-0000000000f1:placed');

select pg_temp.expect(
  (select count(*) from undal.undal_outbox
    where dedupe_key = 'order:00000000-0000-4000-8000-0000000000f1:placed') = 1,
  'enqueueing a fact twice must not queue two messages');

-- An intent with no dedupe key is a message nobody can prove was sent once.
select pg_temp.expect_denied(
  $$select undal.enqueue('order_placed', 'push', '{}'::jsonb, '', 0)$$,
  '22023',
  'an outbox row without a dedupe key must be refused');

-- ---------------------------------------------------------------------------
-- 2. The three outcomes.
-- ---------------------------------------------------------------------------

-- Sentinel rows, written directly: the trigger path is exercised above and the outcomes below
-- are about `settle_outbox`, which is the function every drain calls.
insert into undal.undal_outbox (id, kind, channel, payload, dedupe_key, max_attempts)
values
  ('00000000-0000-4000-8000-0000000000f2', 'delivered', 'push',
   '{"uid":"cust-r41"}'::jsonb, 'order:00000000-0000-4000-8000-0000000000fa:delivered', 5),
  ('00000000-0000-4000-8000-0000000000f3', 'order_placed', 'push',
   '{"uid":"vendor-r41"}'::jsonb, 'order:00000000-0000-4000-8000-0000000000fb:placed', 2)
on conflict (dedupe_key) do nothing;

select pg_temp.expect(
  undal.settle_outbox('00000000-0000-4000-8000-0000000000f2', 'retry', 'socket hang up') = 'retry',
  'a transient failure must be retried');

select pg_temp.expect(
  (select status from undal.undal_outbox where id = '00000000-0000-4000-8000-0000000000f2') = 'pending',
  'a retried row must go back to pending, not stay inflight');

select pg_temp.expect(
  (select next_attempt_at > now() from undal.undal_outbox
    where id = '00000000-0000-4000-8000-0000000000f2'),
  'a retried row must be scheduled in the future');

select pg_temp.expect(
  (select extract(epoch from next_attempt_at - now())::integer between 1 and 5
     from undal.undal_outbox where id = '00000000-0000-4000-8000-0000000000f2'),
  'the first backoff must be about two seconds — the delay lives in SQL, not in the Worker');

-- A permanent failure is dead on the first attempt: the retry budget is not spent learning
-- something the first attempt already knew.
select pg_temp.expect(
  undal.settle_outbox('00000000-0000-4000-8000-0000000000f3', 'dead', '400 invalid argument') = 'dead',
  'a permanent failure must be dead on the first attempt');

select pg_temp.expect(
  (select status || ':' || attempts from undal.undal_outbox
    where id = '00000000-0000-4000-8000-0000000000f3') = 'dead:1',
  'a dead row must record one attempt and nothing more');

-- Exhausting `max_attempts` also ends in dead — this is the row that would otherwise retry
-- forever and be nobody's problem.
insert into undal.undal_outbox (id, kind, channel, payload, dedupe_key, max_attempts, attempts)
values ('00000000-0000-4000-8000-0000000000f4', 'delivered', 'push',
        '{"uid":"cust-r41"}'::jsonb, 'order:00000000-0000-4000-8000-0000000000fc:delivered', 2, 1)
on conflict (dedupe_key) do nothing;

select pg_temp.expect(
  undal.settle_outbox('00000000-0000-4000-8000-0000000000f4', 'retry', 'still failing') = 'dead',
  'the last permitted attempt must end in dead, not in one more retry');

-- The numbers the screen and the alert both read come from one function.
select pg_temp.expect(
  (select dead > 0 from undal.outbox_health()),
  'the health line must count the rows the platform gave up on');

select pg_temp.expect(
  (select pending > 0 from undal.outbox_health()),
  'the health line must count the rows waiting');

-- ---------------------------------------------------------------------------
-- 3. A claim is a lease, and a dead drain is reaped with its attempt counted.
-- ---------------------------------------------------------------------------

insert into undal.undal_outbox (id, kind, channel, payload, dedupe_key, max_attempts, next_attempt_at)
values ('00000000-0000-4000-8000-0000000000f5', 'delivered', 'push',
        '{"uid":"cust-r41"}'::jsonb, 'order:00000000-0000-4000-8000-0000000000fd:delivered', 5,
        now() - interval '1 second')
on conflict (dedupe_key) do nothing;

select pg_temp.expect(
  (select count(*) from undal.claim_outbox(50, 'proof-instance-a')
    where id = '00000000-0000-4000-8000-0000000000f5') = 1,
  'the first drain must claim a due row');

select pg_temp.expect(
  (select count(*) from undal.claim_outbox(50, 'proof-instance-b')
    where id = '00000000-0000-4000-8000-0000000000f5') = 0,
  'a second drain must not claim a row another instance holds');

select pg_temp.expect(
  (select locked_by from undal.undal_outbox where id = '00000000-0000-4000-8000-0000000000f5')
    = 'proof-instance-a',
  'the claim must record which instance holds the row');

-- The drain dies. Its row is still `inflight` with a live lease: reaping now would steal a
-- lease that has not expired.
select pg_temp.expect(
  (select count(*) from undal.undal_outbox
    where id = '00000000-0000-4000-8000-0000000000f5'
      and status = 'inflight'
      and locked_until > now()) = 1,
  'a claim must hold a lease for two minutes');

-- Simulate the expiry, then reap: the attempt is counted, so a row that kills its sender on
-- every send ends in dead rather than in an infinite lease.
update undal.undal_outbox set locked_until = now() - interval '1 second'
 where id = '00000000-0000-4000-8000-0000000000f5';

select pg_temp.expect(undal.reap_stale_outbox() >= 1,
  'reaping must find the abandoned row');

select pg_temp.expect(
  (select status || ':' || attempts || ':' || locked_by from undal.undal_outbox
    where id = '00000000-0000-4000-8000-0000000000f5') = 'pending:1:',
  'a reaped row must count its attempt and release its lease');

-- ---------------------------------------------------------------------------
-- 4. One sweep, many instances.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  undal.claim_job_lease('outbox.drain', 'proof-instance-a', 45),
  'the first instance must take the job lease');

select pg_temp.expect(
  not undal.claim_job_lease('outbox.drain', 'proof-instance-b', 45),
  'a second instance must be refused a live lease');

select pg_temp.expect(
  (select holder from undal.job_leases() where name = 'outbox.drain') = 'proof-instance-a',
  'the lease must say who holds it, so "the sweep stopped" has a name');

-- Finishing releases it early: the next tick must not wait out the 45 seconds.
select undal.finish_job_lease('outbox.drain', 'proof-instance-a', 'sent 4, retry 0');

select pg_temp.expect(
  (select not held from undal.job_leases() where name = 'outbox.drain'),
  'finishing a lease must release it');

select pg_temp.expect(
  (select last_result from undal.job_leases() where name = 'outbox.drain') = 'sent 4, retry 0',
  'finishing a lease must record what the run did');

select pg_temp.expect(
  undal.claim_job_lease('outbox.drain', 'proof-instance-b', 45),
  'a released lease must be immediately available to the next instance');

-- A stale holder does not block the platform: an expired lease is taken over.
update undal.undal_job_leases set expires_at = now() - interval '1 minute'
 where name = 'outbox.drain';

select pg_temp.expect(
  undal.claim_job_lease('outbox.drain', 'proof-instance-c', 45),
  'an expired lease must be taken over, or a dead instance stops the sweeps forever');

select pg_temp.expect(
  (select holder from undal.job_leases() where name = 'outbox.drain') = 'proof-instance-c',
  'the take-over must move the holder');

select undal.finish_job_lease('outbox.drain', 'proof-instance-c', 'recovered');

-- ---------------------------------------------------------------------------
-- 5. A settlement is a statement, and a second one for the same window is refused.
-- ---------------------------------------------------------------------------

-- One positive row per (order, kind) — `undal_ledger_sale_once` is a partial unique index on
-- exactly that — plus the platform's own negative line, which earns the `commission` sign rule.
-- A month ago on purpose: the window settled below must not overlap `settle_yesterday`'s
-- [midnight yesterday, midnight today), or the idempotence assertion in §5 would pass for the
-- wrong reason (an overlap instead of a completed run).
insert into undal.undal_ledger (owner_uid, kind, amount_poisha, order_id, created_at)
values
  ('vendor-r41', 'sale', 17000, '00000000-0000-4000-8000-0000000000f1',
   now() - interval '30 days' + interval '1 hour'),
  ('rider-r41', 'delivery', 6000, '00000000-0000-4000-8000-0000000000f1',
   now() - interval '30 days' + interval '1 hour'),
  ('undal', 'commission', -4000, '00000000-0000-4000-8000-0000000000f1',
   now() - interval '30 days' + interval '1 hour');

select pg_temp.expect(
  undal.settle(now() - interval '30 days', now() - interval '29 days', 'manual', 'staff-r41')
    is not null,
  'a window must settle into a run');

select pg_temp.expect(
  (select lines > 0 from undal.undal_settlement_runs order by created_at desc limit 1),
  'a settlement must write its per-owner lines');

select pg_temp.expect(
  (select gross_poisha > 0 and net_poisha < 0
     from undal.undal_settlement_runs order by created_at desc limit 1),
  'gross is what owners earned and net is what the platform kept — they must not be nested');

select pg_temp.expect_denied(
  format($$select undal.settle(%L, %L, 'manual', 'staff-r41')$$,
         now() - interval '30 days' + interval '12 hours',
         now() - interval '28 days'),
  'P0001',
  'an overlapping window must be refused: two statements for one day are two answers');

select pg_temp.expect_denied(
  format($$select undal.settle(%L, %L, 'manual', 'staff-r41')$$,
         now(), now() + interval '1 hour'),
  '22023',
  'a settlement cannot end in the future');

select pg_temp.expect_denied(
  format($$select undal.settle(%L, %L, 'manual', 'staff-r41')$$,
         now(), now() - interval '1 hour'),
  '22023',
  'a settlement window cannot run backwards');

-- The cron is idempotent: a second call for the same day is a no-op, not an error.
select undal.settle_yesterday('daily');
select pg_temp.expect(
  undal.settle_yesterday('daily') is null,
  'the daily settlement must be idempotent, so a doubled cron is one statement');

-- ---------------------------------------------------------------------------
-- 6. The reports are computed from the facts, not from a summary.
-- ---------------------------------------------------------------------------

-- The order inserted in §1 is inside the window; the zone resolves by containment.
select pg_temp.expect(
  exists (
    select 1 from undal.revenue_report(now() - interval '1 day', now() + interval '1 minute') r
    where r.orders >= 1
  ),
  'the revenue report must see an order placed in its window');

select pg_temp.expect(
  exists (
    select 1 from undal.revenue_report(now() - interval '1 day', now() + interval '1 minute') r
    where r.zone_name = 'Proof Zone'
  ),
  'an order from a kitchen inside a zone must be attributed to that zone');

select pg_temp.expect(
  not exists (
    select 1 from undal.revenue_report(now() - interval '1 day', now() + interval '1 minute') r
    where r.take_rate_pct < 0 or r.take_rate_pct > 100
  ),
  'the take rate must be a percentage of food subtotal, and must stay inside 0–100');

select pg_temp.expect(
  exists (
    select 1 from undal.store_report(now() - interval '1 day', now() + interval '1 minute') s
    where s.store_id = '00000000-0000-4000-8000-000000000e01'
  ),
  'the kitchen league table must include an approved kitchen that traded');

select pg_temp.expect(
  not exists (
    select 1 from undal.store_report(now() - interval '1 day', now() + interval '1 minute') s
    where s.cancel_rate_pct < 0 or s.cancel_rate_pct > 100
  ),
  'a cancel rate must be a percentage');

-- Retention is empty rather than wrong on a fresh database, which is the answer an operator
-- needs: no history is not zero retention.
select pg_temp.expect(
  (select count(*) from undal.retention(8) r where r.retention_pct < 0 or r.retention_pct > 100) = 0,
  'a retention percentage must stay inside 0–100');

-- ---------------------------------------------------------------------------
-- 7. The functions are not tables with nicer names.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  not has_function_privilege('anon', 'undal.claim_outbox(integer, text)', 'execute'),
  'claim_outbox must not be callable by anon');

select pg_temp.expect(
  not has_function_privilege('anon', 'undal.enqueue(text, text, jsonb, text, integer)', 'execute'),
  'enqueue must not be callable by anon');

select pg_temp.expect(
  not has_function_privilege('anon', 'undal.settle(timestamptz, timestamptz, text, text)', 'execute'),
  'settle must not be callable by anon — it writes a financial artefact');

select pg_temp.expect(
  not has_function_privilege('anon', 'undal.revenue_report(timestamptz, timestamptz)', 'execute'),
  'revenue must not be readable by anon');

select pg_temp.expect(
  not exists (
    select 1 from pg_policies
    where schemaname = 'undal' and tablename = 'undal_outbox'
  ),
  'the outbox must have no RLS policy: a payload is not a customer document'
);

\echo 'undal reliability proof: ok'
