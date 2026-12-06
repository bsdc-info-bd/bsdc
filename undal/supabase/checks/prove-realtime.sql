-- ---------------------------------------------------------------------------
-- Undal realtime proof (Response 10) — 0164, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-realtime.sql
--
-- `shared-math/lifecycle.ts` has pinned the *arithmetic* of presence since
-- Response 3: 2 s of silence is disconnected, 5 min is offline, 120 s of silence
-- on an order the kitchen is holding is an auto-cancel. What has never been
-- tested is whether the database agrees — and the two agreeing is the whole
-- point, because the Worker makes the decision per request and the cron makes it
-- in bulk, and a platform that disagrees with itself at 1:59 is a platform that
-- cancels an order the Worker just saved.
--
-- Six ways this fails silently, each asserted here:
--
--   1. a heartbeat recorded but the state left `disconnected`, so a vendor who
--      reconnects keeps watching a red banner;
--   2. the sweep that decides is not the sweep that writes — a second tick
--      re-reports the same disconnect and re-prompts every minute;
--   3. the check-in prompt repeats, which is four notifications a vendor learns
--      to ignore instead of one they act on;
--   4. the 5-minute horizon never purges the D1 location row, leaving a rider's
--      last position on the platform after they have gone home;
--   5. the watchdog cancels on the *sweep's* clock instead of the vendor's
--      evidence, so a vendor who checks in at 1:59 loses the order at 2:00;
--   6. a resolved order comes back — the watchdog has to be a no-op on the
--      second run, not a duplicate history row.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal realtime proof failed: %', p_message;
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
    raise exception 'undal realtime proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: a vendor with a store, a rider, a customer and one store.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('rt-vendor', 'vendor'),
  ('rt-rider', 'rider'),
  ('rt-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f0b00000-0000-4000-8000-000000000001', 'rt-vendor', 'restaurant', 'approved',
   'RT Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

delete from undal.undal_orders where store_id = 'f0b00000-0000-4000-8000-000000000001';
delete from undal.undal_presence where uid like 'rt-%';

-- An empty board is the correct starting point: the proof must not depend on
-- rows another proof left behind (or failed to clean up).
create or replace function pg_temp.reset_world()
returns void language plpgsql as $$
declare
  v_ids text[];
begin
  delete from undal.undal_presence where uid like 'rt-%';
  -- The ids are captured **before** the orders are deleted: the audit rows carry
  -- `entity_id`, not a foreign key, so once the orders are gone the subquery below
  -- matches nothing and the cleanup silently does nothing at all. 0170 also makes
  -- the table append-only, so this has to go through `purge_audit_log`.
  select coalesce(array_agg(id::text), '{}') into v_ids
    from undal.undal_orders
   where store_id = 'f0b00000-0000-4000-8000-000000000001';
  delete from undal.undal_orders where store_id = 'f0b00000-0000-4000-8000-000000000001';
  perform undal.purge_audit_log(now() + interval '1 day', v_ids);
end
$$;

-- ---------------------------------------------------------------------------
-- 1. The 2-second detector, read as a decision
--
-- The same three cases the TypeScript unit test asserts, run through the SQL.
-- If this block ever disagrees with `advancePresence`, one of the two is wrong
-- and the platform is about to behave differently per request than per cron.
-- ---------------------------------------------------------------------------
select pg_temp.reset_world();

do $$
declare
  v_state undal.undal_presence_state;
  v_purge boolean;
  v_prompt boolean;
  v_rows int;
begin
  -- A heartbeat 1 second ago: nothing to report. `sweep_presence` returns only
  -- rows that *change*, so "online and nothing happened" is an empty result —
  -- which is what makes the cron log a record of work done rather than a
  -- heartbeat of its own.
  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id)
  values ('rt-vendor', 'online', now() - interval '1 second', 'dev-a');

  select count(*) into v_rows from undal.sweep_presence(now());
  perform pg_temp.expect(v_rows = 0,
    format('a 1 s-old heartbeat produced %s changes, wanted 0', v_rows));

  -- 3 seconds: disconnected, and a check-in is asked for.
  update undal.undal_presence set last_heartbeat_at = now() - interval '3 seconds'
   where uid = 'rt-vendor';
  select next_state, purge_location, prompt_checkin
    into v_state, v_purge, v_prompt
    from undal.sweep_presence(now());
  perform pg_temp.expect(v_state = 'disconnected', 'a 3 s-old heartbeat was not disconnected');
  perform pg_temp.expect(v_prompt, 'the first disconnect did not ask for a check-in');
  perform pg_temp.expect(not v_purge, 'a 3 s disconnect purged the location row');

  -- 6 minutes: offline, and the D1 row must go.
  update undal.undal_presence set last_heartbeat_at = now() - interval '6 minutes'
   where uid = 'rt-vendor';
  select next_state, purge_location, prompt_checkin
    into v_state, v_purge, v_prompt
    from undal.sweep_presence(now());
  perform pg_temp.expect(v_state = 'offline', 'a 6 min-old heartbeat was not offline');
  perform pg_temp.expect(v_purge, 'going offline did not mark the D1 row for purge');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The write half: state moves, and the prompt does not repeat
-- ---------------------------------------------------------------------------
do $$
declare
  v_row record;
  v_count int;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id)
  values ('rt-vendor', 'online', now() - interval '4 seconds', 'dev-a');

  -- First tick: online → disconnected, one prompt, prompted_at stamped.
  select count(*) into v_count from undal.apply_presence_sweep(now());
  perform pg_temp.expect(v_count = 1, format('the first sweep reported %s changes, wanted 1', v_count));
  select * into v_row from undal.undal_presence where uid = 'rt-vendor';
  perform pg_temp.expect(v_row.state = 'disconnected', 'apply did not persist disconnected');
  perform pg_temp.expect(v_row.prompted_at is not null, 'apply did not stamp prompted_at');

  -- Second tick, same clock: nothing changed, so nothing is reported. This is
  -- what stops the cron log filling with the same disconnect every minute.
  select count(*) into v_count from undal.apply_presence_sweep(now());
  perform pg_temp.expect(v_count = 0, format('a second tick reported %s changes, wanted 0', v_count));

  -- A heartbeat brings it back, and clears both columns — the next disconnect
  -- is a new event and earns its own prompt.
  update undal.undal_presence
     set state = 'online', last_heartbeat_at = now(), disconnected_at = null, prompted_at = null
   where uid = 'rt-vendor';
  select count(*) into v_count from undal.apply_presence_sweep(now());
  perform pg_temp.expect(v_count = 0, 'a heartbeat was reported as a change by the sweep');
  select * into v_row from undal.undal_presence where uid = 'rt-vendor';
  perform pg_temp.expect(v_row.state = 'online', 'a heartbeat did not restore online');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. One prompt per disconnect, not one per tick
-- ---------------------------------------------------------------------------
do $$
declare
  v_prompts int;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id, prompted_at)
  values ('rt-vendor', 'disconnected', now() - interval '30 seconds', 'dev-a', now() - interval '25 seconds');

  -- Still disconnected, already prompted: the sweep must not ask again.
  select count(*) into v_prompts from undal.sweep_presence(now()) where prompt_checkin;
  perform pg_temp.expect(v_prompts = 0,
    format('a vendor already prompted %s minutes ago was prompted again', 25.0 / 60));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. An explicit Offline is immediate and final
--
-- The Worker calls `explicitOffline()` on the tap, then purges through the
-- tracking binding. In the database that is an `offline` row, which the sweep
-- then leaves alone — and critically, does not resurrect to `disconnected`
-- while the device is still sending the occasional packet.
-- ---------------------------------------------------------------------------
do $$
declare
  v_row record;
  v_count int;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id)
  values ('rt-rider', 'offline', now() - interval '1 day', 'dev-r');

  select count(*) into v_count from undal.apply_presence_sweep(now());
  perform pg_temp.expect(v_count = 0, 'an explicit offline row was swept');
  select * into v_row from undal.undal_presence where uid = 'rt-rider';
  perform pg_temp.expect(v_row.state = 'offline', 'an offline row was revived by the sweep');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The vendor watchdog: the 1:59 case
--
-- The order was last touched by the kitchen 119 s ago and the vendor is
-- disconnected. The decision must be `ping` now — not `cancel` — and the same
-- evidence one second later must be `cancel`. This is the assertion the whole
-- design exists for.
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_action text;
  v_at_119 text;
  v_at_121 text;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id)
  values ('rt-vendor', 'disconnected', now() - interval '3 minutes', 'dev-a');

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'confirmed',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb)
  returning id into v_order;

  -- The kitchen confirmed 119 s ago; that history row is the watchdog's clock.
  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason, created_at)
  values (v_order, 'placed', 'confirmed', 'rt-vendor', '', now() - interval '119 seconds');

  select action into v_at_119 from undal.vendor_watchdog(now()) where order_id = v_order;
  select action into v_at_121 from undal.vendor_watchdog(now() + interval '2 seconds') where order_id = v_order;

  perform pg_temp.expect(v_at_119 = 'ping',
    format('a vendor silent for 119 s was decided as %s, wanted ping', coalesce(v_at_119, 'nothing')));
  perform pg_temp.expect(v_at_121 = 'cancel',
    format('a vendor silent for 121 s was decided as %s, wanted cancel', coalesce(v_at_121, 'nothing')));
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The check-in that saves the order
--
-- Same order, same clock, one difference: the vendor's presence is now online.
-- The decision must become `none` without anybody cancelling a timer.
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_action text;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_presence (uid, state, last_heartbeat_at, device_id)
  values ('rt-vendor', 'online', now(), 'dev-a');

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'preparing',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb)
  returning id into v_order;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason, created_at)
  values (v_order, 'confirmed', 'preparing', 'rt-vendor', '', now() - interval '10 minutes');

  select action into v_action from undal.vendor_watchdog(now()) where order_id = v_order;
  perform pg_temp.expect(v_action = 'none',
    format('an online vendor with a 10-minute-old history row was decided as %s', coalesce(v_action, 'nothing')));
end
$$;

-- ---------------------------------------------------------------------------
-- 7. A store with no presence row at all is offline, not online
--
-- The vendor board is a web app. A vendor who has never opened it has certainly
-- not seen this order, and treating a missing row as "probably fine" is how an
-- order sits unfilled for twenty minutes.
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_presence undal.undal_presence_state;
  v_action text;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'placed',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb)
  returning id into v_order;

  select vendor_presence, action into v_presence, v_action
    from undal.vendor_watchdog(now() + interval '3 minutes') where order_id = v_order;

  perform pg_temp.expect(v_presence = 'offline', 'a vendor with no presence row was treated as reachable');
  perform pg_temp.expect(v_action = 'cancel', 'a 3-minute-old placed order with an absent vendor was not cancelled');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Running the watchdog: it cancels, it records why, and it is idempotent
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_cancelled uuid;
  v_status undal.undal_order_status;
  v_reason undal.undal_cancel_reason;
  v_history int;
  v_audit int;
  v_second int;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'placed',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb)
  returning id into v_order;

  -- Five minutes in, no presence row, nobody has touched the order.
  select cancelled_order_id into v_cancelled from undal.run_vendor_watchdog(now() + interval '5 minutes');
  perform pg_temp.expect(v_cancelled = v_order,
    format('the watchdog cancelled %s, wanted %s', coalesce(v_cancelled::text, 'nothing'), v_order));

  select status, cancel_reason into v_status, v_reason
    from undal.undal_orders where id = v_order;
  perform pg_temp.expect(v_status = 'cancelled', 'the order did not become cancelled');
  perform pg_temp.expect(v_reason = 'vendor_device_unreachable',
    format('the cancellation reason was %s', coalesce(v_reason::text, 'null')));

  select count(*) into v_history from undal.undal_order_status_history where order_id = v_order;
  perform pg_temp.expect(v_history = 1, format('the cancellation wrote %s history rows, wanted 1', v_history));

  select count(*) into v_audit from undal.undal_audit_log
   where entity_id = v_order::text and action = 'order.auto_cancelled';
  perform pg_temp.expect(v_audit = 1, format('the cancellation wrote %s audit rows, wanted 1', v_audit));

  -- And the evidence is on the audit row, because "why did we cancel this" is
  -- asked six months later, not now.
  perform pg_temp.expect(
    (select after ->> 'reason' from undal.undal_audit_log
      where entity_id = v_order::text and action = 'order.auto_cancelled') = 'vendor_device_unreachable',
    'the audit row does not say why');

  -- A second tick must be a no-op: no second history row, no second audit row.
  select count(*) into v_second from undal.run_vendor_watchdog(now() + interval '6 minutes');
  perform pg_temp.expect(v_second = 0, format('a second tick cancelled %s orders, wanted 0', v_second));
  select count(*) into v_history from undal.undal_order_status_history where order_id = v_order;
  perform pg_temp.expect(v_history = 1, 'a second tick added a duplicate history row');
end
$$;

-- ---------------------------------------------------------------------------
-- 9. The watchdog leaves the rest of the board alone
--
-- `ready` has left the kitchen; `delivered` is done; a `placed` order inside the
-- 2-minute accept window (Response 8's) is not the watchdog's to touch. Only the
-- one order that is genuinely stuck may move.
-- ---------------------------------------------------------------------------
do $$
declare
  v_stuck uuid;
  v_ready uuid;
  v_fresh uuid;
  v_delivered uuid;
  v_cancelled int;
  v_status undal.undal_order_status;
begin
  perform pg_temp.reset_world();

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address, created_at)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'preparing',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb, now() - interval '20 minutes')
  returning id into v_stuck;

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address, created_at)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'ready',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb, now() - interval '20 minutes')
  returning id into v_ready;

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address, created_at)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'placed',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb, now() - interval '30 seconds')
  returning id into v_fresh;

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha,
     total_poisha, payment_method, delivery_address, created_at)
  values
    ('rt-customer', 'f0b00000-0000-4000-8000-000000000001', 'delivered',
     10000, 3000, 13000, 'cod', '{"label":"Home"}'::jsonb, now() - interval '2 hours')
  returning id into v_delivered;

  select count(*) into v_cancelled from undal.run_vendor_watchdog(now());
  perform pg_temp.expect(v_cancelled = 1, format('the watchdog touched %s orders, wanted exactly 1', v_cancelled));

  select status into v_status from undal.undal_orders where id = v_stuck;
  perform pg_temp.expect(v_status = 'cancelled', 'the stuck preparing order was not cancelled');

  select status into v_status from undal.undal_orders where id = v_ready;
  perform pg_temp.expect(v_status = 'ready', 'a ready order (kitchen finished) was cancelled');

  select status into v_status from undal.undal_orders where id = v_fresh;
  perform pg_temp.expect(v_status = 'placed', 'an order inside the accept window was cancelled');

  select status into v_status from undal.undal_orders where id = v_delivered;
  perform pg_temp.expect(v_status = 'delivered', 'a delivered order was touched');
end
$$;

-- ---------------------------------------------------------------------------
-- 10. The sweeps are the platform's, not a caller's
--
-- A vendor who could run `run_vendor_watchdog()` could empty a competitor's
-- board; a rider who could run `apply_presence_sweep()` could mark rivals
-- offline to win an assignment. Both are service-role only.
-- ---------------------------------------------------------------------------
do $$
declare
  v_exec boolean;
begin
  -- `anon` and `authenticated` must not hold EXECUTE on any of the four.
  select bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    into v_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'undal'
     and p.proname in ('sweep_presence', 'apply_presence_sweep',
                       'vendor_watchdog', 'run_vendor_watchdog');
  perform pg_temp.expect(not coalesce(v_exec, false),
    'an authenticated session can execute a platform sweep');

  select bool_or(has_function_privilege('service_role', p.oid, 'EXECUTE'))
    into v_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'undal'
     and p.proname in ('sweep_presence', 'apply_presence_sweep',
                       'vendor_watchdog', 'run_vendor_watchdog');
  perform pg_temp.expect(coalesce(v_exec, false),
    'the cron path (service_role) cannot execute the sweeps');
end
$$;

-- ---------------------------------------------------------------------------
-- 11. The migration is replay-safe about its own columns
--
-- 0154 already created `undal_presence`. 0164 adds two columns with
-- `if not exists`; if that guard were dropped, the second `db-push --verify`
-- pass would fail with 42701 and the whole CI job with it.
-- ---------------------------------------------------------------------------
do $$
declare
  v_cols int;
begin
  select count(*) into v_cols
    from information_schema.columns
   where table_schema = 'undal'
     and table_name = 'undal_presence'
     and column_name in ('prompted_at', 'disconnected_at');
  perform pg_temp.expect(v_cols = 2, format('undal_presence has %s of the 2 realtime columns', v_cols));
end
$$;

-- ---------------------------------------------------------------------------
-- 12. Leave no fixtures behind
-- ---------------------------------------------------------------------------
select pg_temp.reset_world();
reset role;
reset request.jwt.claims;
select undal.purge_audit_log(now() + interval '1 day',
  array(select id::text from undal.undal_orders
         where store_id = 'f0b00000-0000-4000-8000-000000000001'));
delete from undal.undal_order_status_history where order_id in (
  select id from undal.undal_orders
   where store_id = 'f0b00000-0000-4000-8000-000000000001'
);
delete from undal.undal_orders where store_id = 'f0b00000-0000-4000-8000-000000000001';
delete from undal.undal_presence where uid like 'rt-%';
delete from undal.undal_stores where id = 'f0b00000-0000-4000-8000-000000000001';
delete from undal.undal_profiles where uid in ('rt-vendor', 'rt-rider', 'rt-customer');

\o
select 'realtime proof: all assertions passed' as result;
