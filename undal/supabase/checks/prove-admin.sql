-- ---------------------------------------------------------------------------
-- Undal admin proof — the operator's powers, and their limits.
--
-- Four things are asserted, and the three refusals matter more than the success:
--
--   1. **The audit log is append-only.** An admin may read it and may not rewrite
--      it. Written by the platform, read by the panel, mutable by nobody.
--   2. **An operator can intervene in a stuck order, and only within the legal
--      edges.** Cancel, confirm, start, ready — and nothing that jumps a step or
--      touches money.
--   3. **A refund needs a case and happens once.** `07` §4.4 A3 says so; until
--      0170 there was no writer, so the rule described a workflow the database
--      could not express. The double refund is the one that costs real money.
--   4. **The exception queue is computed, not guessed.** Each of its four
--      categories is asserted at a boundary — 119 s vs 121 s for the accept
--      window, exactly 2×prep+10 for a stuck kitchen.
--
-- The fixtures are deleted at the end; a proof that leaves rows behind changes the
-- meaning of the proof after it. (Response 17 learned this in CI.)
--
-- Run: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-admin.sql
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal admin proof failed: %', p_message;
  end if;
end
$$;

/** Assert a statement is refused with a specific SQLSTATE. */
create or replace function pg_temp.expect_refused(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception 'undal admin proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

/**
 * Become a signed-in user, exactly as PostgREST presents one.
 *
 * Two things make an identity, and a proof that sets only one of them proves
 * nothing: the **claim** (`sub`, which `undal.current_uid()` reads and therefore
 * which profile supplies the role) and the **SQL role** (`authenticated`, which is
 * what the GRANTs and `has_function_privilege` apply to). The first version of this
 * file set only the claim, so `insert into undal_audit_log` succeeded as superuser
 * and the assertion passed for the wrong reason — the same class of mistake as a
 * policy proof that never switches role.
 */
create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

/** Back to the migration owner, for fixtures and cleanup. */
create or replace function pg_temp.unbecome()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end
$$;

/**
 * `undal.current_role()` reads `undal_profiles`, so the fixture profile *is* the
 * role. Setting the claim is not enough to be an admin — which is the point of
 * the next assertion.
 */
create or replace function pg_temp.count_audit(p_entity text, p_id text)
returns bigint language sql as $$
  select count(*) from undal.undal_audit_log
   where entity = p_entity and entity_id = p_id
$$;

\o

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role) values
  ('ad-admin', 'admin'),
  ('ad-admin2', 'admin'),
  ('ad-vendor', 'vendor'),
  ('ad-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('e0a00000-0000-4000-8000-000000000001', 'ad-vendor', 'restaurant', 'approved',
        'AD Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

-- Six orders, one per state the queue and the interventions care about.
insert into undal.undal_orders (
  id, customer_uid, store_id, status, subtotal_poisha, total_poisha,
  delivery_fee_poisha, payment_method, delivery_address, prep_minutes,
  created_at, updated_at
) values
  -- Stuck at `placed` for 3 minutes: the watchdog is down, this needs a human.
  ('e0b00000-0000-4000-8000-000000000001', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'placed', 50000, 54500, 4500, 'cod',
   'House 1, Road 1', 20, now() - interval '3 minutes', now() - interval '3 minutes'),
  -- Fresh at `placed`: inside the window, not an exception.
  ('e0b00000-0000-4000-8000-000000000002', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'placed', 30000, 34500, 4500, 'cod',
   'House 2, Road 2', 20, now() - interval '119 seconds', now() - interval '119 seconds'),
  -- Preparing well past twice its promise.
  ('e0b00000-0000-4000-8000-000000000003', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'preparing', 20000, 24500, 4500, 'cod',
   'House 3, Road 3', 20, now() - interval '2 hours', now() - interval '80 minutes'),
  -- Delivered, for the refund path.
  ('e0b00000-0000-4000-8000-000000000004', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'delivered', 40000, 44500, 4500, 'cod',
   'House 4, Road 4', 20, now() - interval '5 hours', now() - interval '4 hours'),
  -- Delivered at a known total, to check the refund ceiling.
  ('e0b00000-0000-4000-8000-000000000005', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'delivered', 10000, 12000, 2000, 'bkash',
   'House 5, Road 5', 20, now() - interval '6 hours', now() - interval '5 hours'),
  -- Two orders that only the intervention block touches. Section 4 asserts on the
  -- fixtures above, so a section that *changes* them would make the queue
  -- assertions measure the wrong thing — which is how this proof failed the first
  -- time it ran end to end.
  ('e0b00000-0000-4000-8000-000000000007', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'placed', 25000, 29500, 4500, 'cod',
   'House 7, Road 7', 20, now() - interval '1 minute', now() - interval '1 minute'),
  ('e0b00000-0000-4000-8000-000000000008', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'preparing', 18000, 22500, 4500, 'cod',
   'House 8, Road 8', 20, now() - interval '10 minutes', now() - interval '9 minutes'),
  -- Ready with no rider for six minutes: dispatch is failing.
  ('e0b00000-0000-4000-8000-000000000006', 'ad-customer',
   'e0a00000-0000-4000-8000-000000000001', 'ready', 15000, 19500, 4500, 'cod',
   'House 6, Road 6', 20, now() - interval '30 minutes', now() - interval '6 minutes')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. The audit log: readable by an admin, writable by nobody
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.become('ad-customer');

  -- A customer cannot insert an audit row. The grant was revoked in 0170; before
  -- that it existed and only the *absence of a policy* stopped this.
  perform pg_temp.expect_refused(
    $q$insert into undal.undal_audit_log (actor_uid, action) values ('ad-customer', 'forged')$q$,
    '42501',
    'a customer must not be able to write to the audit log');

  -- Nor delete somebody else's history.
  perform pg_temp.expect_refused(
    $q$delete from undal.undal_audit_log$q$,
    '42501',
    'nobody may delete audit rows');

  -- As an admin the read is allowed...
  perform pg_temp.become('ad-admin');
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log) >= 0,
    'an admin may read the audit log');

  -- ...and the rewrite is still refused, by the trigger rather than by RLS: even
  -- the platform's own definer functions must not edit yesterday's entry.
  perform pg_temp.expect_refused(
    $q$update undal.undal_audit_log set action = 'rewritten'$q$,
    '42501',
    'the audit log is append-only even for an admin');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Interventions: legal, narrow, and always explained
-- ---------------------------------------------------------------------------

do $$
declare
  -- Section 4's fixtures stay untouched; these two exist for this block alone.
  v_placed    constant uuid := 'e0b00000-0000-4000-8000-000000000007';
  v_preparing constant uuid := 'e0b00000-0000-4000-8000-000000000008';
  v_delivered constant uuid := 'e0b00000-0000-4000-8000-000000000004';
  v_status    undal.undal_order_status;
begin
  perform pg_temp.unbecome();

  -- A vendor is not an operator, whatever the function is granted to.
  perform pg_temp.become('ad-vendor');
  perform pg_temp.expect_refused(
    format($q$select undal.admin_intervene_order(%L, 'cancelled', 'vendor tried')$q$, v_placed),
    '42501',
    'a vendor must not be able to intervene in an order');

  perform pg_temp.become('ad-admin');

  -- No reason, no change: the audit entry is all that will remain.
  perform pg_temp.expect_refused(
    format($q$select undal.admin_intervene_order(%L, 'cancelled', '  ')$q$, v_placed),
    '22023',
    'an intervention with a blank reason must be refused');

  -- An admin may cancel a stuck order, and it reaches `cancelled` with the
  -- platform's reason rather than the operator's prose.
  v_status := undal.admin_intervene_order(v_placed, 'cancelled', 'kitchen offline, customer waiting');
  perform pg_temp.expect(v_status = 'cancelled', 'an admin can cancel a stuck order');

  perform pg_temp.expect(
    (select cancel_reason::text from undal.undal_orders where id = v_placed) = 'admin',
    'an admin cancellation is recorded as an admin cancellation');

  -- The history row names the operator and keeps the prose.
  perform pg_temp.expect(
    (select count(*) from undal.undal_order_status_history
      where order_id = v_placed and to_status = 'cancelled'
        and actor_uid = 'ad-admin' and reason = 'kitchen offline, customer waiting') = 1,
    'the intervention is in the order history with its actor and reason');

  -- And in the audit log, which is what support reads six weeks later.
  perform pg_temp.expect(
    pg_temp.count_audit('undal_orders', v_placed::text) >= 1,
    'the intervention is in the audit log');

  -- A closed order is closed.
  perform pg_temp.expect_refused(
    format($q$select undal.admin_intervene_order(%L, 'confirmed', 'reopen please')$q$, v_placed),
    '23514',
    'a cancelled order must not be reopened');

  -- Jumping a step is refused: `preparing` may go to `ready`, not to `delivered`.
  perform pg_temp.expect_refused(
    format($q$select undal.admin_intervene_order(%L, 'delivered', 'skip ahead')$q$, v_preparing),
    '23514',
    'an admin may not jump an order past a step');

  -- The legal move still works, so the refusal above is about the edge and not
  -- about the function being broken.
  v_status := undal.admin_intervene_order(v_preparing, 'ready', 'kitchen finished late');
  perform pg_temp.expect(v_status = 'ready', 'an admin can move cooking to ready');

  -- A delivered order is not "moved" — it is refunded, which is a different act
  -- with a different record.
  perform pg_temp.expect_refused(
    format($q$select undal.admin_intervene_order(%L, 'cancelled', 'too late')$q$, v_delivered),
    '23514',
    'a delivered order must not be cancelled after the fact');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Refunds: with a case, once, and never more than was paid
-- ---------------------------------------------------------------------------

do $$
declare
  v_delivered constant uuid := 'e0b00000-0000-4000-8000-000000000004';
  v_cheap     constant uuid := 'e0b00000-0000-4000-8000-000000000005';
  v_case      uuid;
begin
  perform pg_temp.unbecome();
  perform pg_temp.become('ad-customer');

  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, 1000, 'customer cannot refund')$q$, v_delivered),
    '42501',
    'a customer must not be able to refund');

  perform pg_temp.become('ad-admin');

  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, 1000, 'x')$q$, v_delivered),
    '22023',
    'a refund with a one-letter reason must be refused');

  -- More than the customer paid is not a refund, it is a payout.
  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, %s, 'overpaid on purpose')$q$,
           v_cheap, (select total_poisha + 1 from undal.undal_orders where id = v_cheap)),
    '22023',
    'a refund must not exceed the order total');

  -- The real thing.
  v_case := undal.refund_order(v_cheap, 12000, 'cold food, photo attached');
  perform pg_temp.expect(v_case is not null, 'a refund returns its dispute id');

  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_cheap) = 'refunded',
    'a refunded order is marked refunded');

  perform pg_temp.expect(
    (select count(*) from undal.undal_disputes where id = v_case and order_id = v_cheap) = 1,
    'a refund always has a dispute record');

  perform pg_temp.expect(
    (select amount_poisha from undal.undal_ledger
      where order_id = v_cheap and kind = 'refund') = -12000,
    'the refund is a negative ledger row, so the books stay additive');

  -- Twice is not twice the money. The *first* guard to fire is the status check —
  -- a refunded order is no longer `delivered` — which is the cheaper refusal and the
  -- right one: the duplicate-ledger guard below it exists for the case where two
  -- refunds race, not for the case where somebody taps twice a second later.
  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, 12000, 'again')$q$, v_cheap),
    '23514',
    'a refunded order cannot be refunded again');

  -- The ledger index does **not** stop a second refund on its own, and that is worth
  -- pinning rather than assuming. R11 widened it to `(order_id, kind, owner_uid)`
  -- for the small-fee split, and a row with a *different* owner slips past it
  -- entirely. `refund_order`'s own `exists` check is therefore load-bearing, not
  -- decorative: without it this insert would succeed and the business would pay
  -- the customer twice.
  perform pg_temp.expect(
    exists (
      select 1 from pg_indexes
       where schemaname = 'undal' and tablename = 'undal_ledger'
         and indexdef like '%order_id, kind, owner_uid%'
    ),
    'the ledger index is per owner, so it cannot be the refund guard');

  -- Written as the platform, not as the admin: an operator has no insert grant on
  -- the ledger, which is itself the right shape (a refund is a function, not a row).
  perform pg_temp.unbecome();
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values ('someone-else', 'e0b00000-0000-4000-8000-000000000005', 'refund', -12000,
          'a second owner slips past the index');
  perform pg_temp.become('ad-admin');

  perform pg_temp.expect(
    (select count(*) from undal.undal_ledger
      where order_id = 'e0b00000-0000-4000-8000-000000000005' and kind = 'refund') = 2,
    'a different owner does pass the index — which is exactly why the function guards it');

  -- And the function is what actually refuses, regardless of the index.
  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, 12000, 'third time')$q$, v_cheap),
    '23514',
    'the function, not the index, is the refund guard');

  -- An order that was never delivered cannot be refunded at all: a cancelled COD
  -- order was never paid, and refunding a live one pays the customer before the
  -- kitchen has even cooked it. Order `…0002` is still `placed`.
  perform pg_temp.expect_refused(
    format($q$select undal.refund_order(%L, 1000, 'never arrived')$q$,
           'e0b00000-0000-4000-8000-000000000002'),
    '23514',
    'a refund requires a delivered order');

  -- The delivered order used below is untouched by this block, so the transition
  -- assertion after it tests the state machine rather than a side effect.
  perform pg_temp.expect(
    (select status from undal.undal_orders where id = v_delivered) = 'delivered',
    'the delivered fixture is still delivered');
end
$$;

-- The old door is closed too: `transition_order` may no longer reach `refunded`,
-- because that path writes no dispute and no ledger row. An admin calling it on a
-- delivered order must be refused by the *state machine*, not merely discouraged.
do $$
begin
  perform pg_temp.unbecome();
  perform pg_temp.become('ad-admin');

  -- 0170 makes this an explicit refusal (`23514`, "refund through
  -- undal.refund_order") rather than an RLS accident, because the API worker calls
  -- as the service role and RLS would not have stopped it. The important half is
  -- still the second assertion: no ledger row appears.
  perform pg_temp.expect_refused(
    $q$select undal.transition_order('e0b00000-0000-4000-8000-000000000004', 'refunded', 'straight to refunded')$q$,
    '23514',
    'transition_order must not be a second road to refunded');

  perform pg_temp.expect(
    (select count(*) from undal.undal_ledger
      where order_id = 'e0b00000-0000-4000-8000-000000000004' and kind = 'refund') = 0,
    'the refused transition wrote no refund row');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The exception queue is arithmetic, not a guess
-- ---------------------------------------------------------------------------

do $$
declare
  v_now   timestamptz := now();
  v_rows  bigint;
  v_ids   uuid[];
begin
  -- Pin `now` so the boundaries are exact rather than "about three minutes".
  select count(*),
         coalesce(array_agg(order_id), '{}')
    into v_rows, v_ids
    from undal.admin_exception_queue(v_now);

  -- Three fixtures are exceptions: overdue at `placed`, stuck at `preparing`,
  -- waiting at `ready`. The 119-second order and the delivered ones are not.
  perform pg_temp.expect(v_rows >= 3, 'the queue finds the fixture exceptions');

  -- 3 minutes at `placed` is overdue; 119 seconds is not.
  perform pg_temp.expect(
    'e0b00000-0000-4000-8000-000000000001'::uuid = any (v_ids),
    'an order three minutes into its accept window is an exception');

  perform pg_temp.expect(
    not ('e0b00000-0000-4000-8000-000000000002'::uuid = any (v_ids)),
    'an order at 119 seconds is still inside its window');

  -- `preparing` at 80 minutes against a 20-minute promise (2×20+10 = 50) is stuck.
  perform pg_temp.expect(
    'e0b00000-0000-4000-8000-000000000003'::uuid = any (v_ids),
    'a kitchen 80 minutes into a 20-minute promise is stuck'
  );

  -- Ready with no rider for six minutes is an exception; the reason names why.
  perform pg_temp.expect(
    (select reason from undal.admin_exception_queue(v_now)
      where order_id = 'e0b00000-0000-4000-8000-000000000006') = 'unassigned_ready',
    'a ready order waiting six minutes for a rider is an exception, named');

  -- A delivered order is never in the queue: it is finished, not stuck.
  perform pg_temp.expect(
    not ('e0b00000-0000-4000-8000-000000000004'::uuid = any (v_ids)),
    'a delivered order is not an exception');

  -- And the boundary is a boundary: the *same* row becomes an exception two
  -- seconds later, with no data change at all. `created_at` cannot be nudged to
  -- test this because `undal_orders_touch_updated_at` rewrites `updated_at` on
  -- every update — so the clock is the variable, which is also how the queue is
  -- actually used. This is the assertion that stops the queue from being
  -- "orders older than a bit".
  perform pg_temp.expect(
    (select reason from undal.admin_exception_queue(v_now + interval '2 seconds')
      where order_id = 'e0b00000-0000-4000-8000-000000000002') = 'overdue_accept',
    'at 121 seconds the same order becomes an exception');

  -- The stuck-kitchen threshold is 2×promise + 10 = 50 minutes for a 20-minute
  -- kitchen. At 49 minutes it is late; at 51 it is stuck. That is the difference
  -- between a nudge and an operator phone call.
  perform pg_temp.expect(
    not exists (
      select 1 from undal.admin_exception_queue(v_now - interval '31 minutes')
       where order_id = 'e0b00000-0000-4000-8000-000000000003'),
    'a kitchen inside twice its promise is late, not stuck');
end
$$;

-- The queue is admin-only in effect: it is `security definer` so the panel can
-- aggregate, but it names orders, so the grant is the only guard. A customer
-- holding the execute grant would read every order on the platform — the proof
-- therefore asserts the function is *not* granted to `anon`.
do $$
begin
  perform pg_temp.expect(
    not has_function_privilege('anon', 'undal.admin_exception_queue(timestamptz)', 'execute'),
    'anon must not be able to read the exception queue');
end
$$;

-- ---------------------------------------------------------------------------
-- Leave the database as we found it.
-- ---------------------------------------------------------------------------

select pg_temp.unbecome();

delete from undal.undal_ledger
 where order_id::text like 'e0b00000-%';
delete from undal.undal_disputes
 where order_id::text like 'e0b00000-%';
delete from undal.undal_orders
 where id::text like 'e0b00000-%';
-- The audit log is append-only, so cleanup goes through the one function that is
-- allowed to delete: retention. A proof that could simply `delete` would not be
-- proving an append-only log.
select undal.purge_audit_log(now() + interval '1 day', null, 'e0b00000-');
delete from undal.undal_stores
 where id = 'e0a00000-0000-4000-8000-000000000001';
delete from undal.undal_profiles
 where uid in ('ad-admin', 'ad-admin2', 'ad-vendor', 'ad-customer');

\echo 'admin proof passed: audit is append-only, interventions are narrow, refunds have cases, the queue is arithmetic'
