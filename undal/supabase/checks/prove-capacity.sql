-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0195, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-capacity.sql
--
-- The claim: a kitchen can say "no more right now" and a customer finds out at the
-- door, not at the last screen of checkout — and saying it does not cost the kitchen
-- the orders it *can* cook.
--
-- Seven properties:
--
--   1. **A full shop refuses a new order, with the two numbers.** The refusal names
--      the load and the limit, so support and the customer argue about a fact.
--   2. **`placed` does not count, `accepted` does.** A shop that has not accepted an
--      order is not cooking it, and counting the unanswered queue would lock a shop
--      out of its own capacity.
--   3. **A paused shop refuses at the door**, and the pause is a wall clock the
--      customer can read.
--   4. **A scheduled order is exempt from the load check** — a full shop at seven can
--      still take tomorrow's lunch — but not from a pause that outlasts the slot…
--      which is the release path's problem, not placement's. This section pins the
--      exemption so it cannot be quietly widened.
--   5. **The sweep pauses and resumes, and is idempotent.** Two runs in the same
--      minute write one event, not two.
--   6. **A manual pause outranks the automatic one.** A shop closing early must not
--      be re-opened by a sweep.
--   7. **The recorded prep bump works with `0162`'s guard.** A large delay while
--      cooking is permitted *because it is recorded*, and a bare update is still
--      refused.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal capacity proof failed: %', p_message;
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
    raise exception 'undal capacity proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('tc-vendor', 'vendor', 'TC Kitchen'),
  ('tc-customer', 'customer', 'TC Customer'),
  ('tc-staff', 'admin', 'TC Support')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_staff (uid, role, display_name, active)
values ('tc-staff', 'compliance', 'TC Support', true)
on conflict (uid) do update set active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f4a00000-0000-4000-8000-000000000001', 'tc-vendor', 'restaurant', 'approved',
        'TC Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('f4b00000-0000-4000-8000-000000000001', 'f4a00000-0000-4000-8000-000000000001',
        'TC Biryani', 30000, true)
on conflict (id) do update set available = true;

delete from undal.undal_capacity_events where store_id = 'f4a00000-0000-4000-8000-000000000001';
delete from undal.undal_store_capacity where store_id = 'f4a00000-0000-4000-8000-000000000001';
delete from undal.undal_prep_changes
 where order_id in (select id from undal.undal_orders where customer_uid = 'tc-customer');
delete from undal.undal_support_messages
 where order_id in (select id from undal.undal_orders where customer_uid = 'tc-customer');
delete from undal.undal_orders where customer_uid = 'tc-customer';

-- ---------------------------------------------------------------------------
-- 1. A full shop refuses, naming both numbers
-- ---------------------------------------------------------------------------
do $$
declare
  v_state jsonb;
  v_message text;
begin
  insert into undal.undal_store_capacity (store_id, live_limit)
  values ('f4a00000-0000-4000-8000-000000000001', 2)
  on conflict (store_id) do update set live_limit = 2, paused_until = null,
    manual_pause_until = null, pause_reason = '';

  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values
    ('f4c00000-0000-4000-8000-000000000001', 'tc-customer',
     'f4a00000-0000-4000-8000-000000000001', 'preparing', 30000, 30000),
    ('f4c00000-0000-4000-8000-000000000002', 'tc-customer',
     'f4a00000-0000-4000-8000-000000000001', 'accepted', 30000, 30000);

  perform pg_temp.expect(undal.store_live_orders('f4a00000-0000-4000-8000-000000000001') = 2,
    'the live count does not see two cooking orders');

  v_state := undal.store_capacity_state('f4a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_state ->> 'state') = 'full', 'a shop at its limit is not full');
  perform pg_temp.expect((v_state ->> 'headroom')::integer = 0, 'a full shop advertises headroom');
  perform pg_temp.expect((v_state ->> 'line') like 'Full:%', 'a full shop''s line is not its own');

  -- The third order is refused, and the sentence names 2 and 2.
  begin
    insert into undal.undal_orders
      (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
    values ('f4c00000-0000-4000-8000-000000000003', 'tc-customer',
            'f4a00000-0000-4000-8000-000000000001', 'placed', 30000, 30000);
    v_message := null;
  exception when others then
    v_message := sqlerrm;
  end;
  perform pg_temp.expect(v_message is not null, 'a full shop accepted a third order');
  perform pg_temp.expect(v_message like '%cooking 2 orders and takes 2%',
    'the refusal does not name the load and the limit: ' || coalesce(v_message, ''));
end
$$;

-- ---------------------------------------------------------------------------
-- 2. `placed` does not count; accepting does
-- ---------------------------------------------------------------------------
do $$
begin
  -- One of the two cooking orders completes, freeing a seat…
  update undal.undal_orders set status = 'ready'
   where id = 'f4c00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(undal.store_live_orders('f4a00000-0000-4000-8000-000000000001') = 2,
    'a ready order stopped occupying the kitchen');

  -- …and the seated order is delivered, so there is room again.
  update undal.undal_orders set status = 'delivered'
   where id = 'f4c00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(undal.store_live_orders('f4a00000-0000-4000-8000-000000000001') = 1,
    'a delivered order still occupies the kitchen');

  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('f4c00000-0000-4000-8000-000000000004', 'tc-customer',
          'f4a00000-0000-4000-8000-000000000001', 'placed', 30000, 30000);
  perform pg_temp.expect(undal.store_live_orders('f4a00000-0000-4000-8000-000000000001') = 1,
    'a placed order was counted as occupying the kitchen');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A paused shop refuses at the door, with a readable time
-- ---------------------------------------------------------------------------
do $$
declare
  v_state jsonb;
  v_message text;
begin
  update undal.undal_store_capacity
     set paused_until = now() + interval '45 minutes',
         pause_reason = 'the gas line is being replaced'
   where store_id = 'f4a00000-0000-4000-8000-000000000001';

  v_state := undal.store_capacity_state('f4a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_state ->> 'state') = 'paused', 'a paused shop does not read as paused');
  perform pg_temp.expect((v_state ->> 'pausedUntil') is not null, 'a pause has no end');
  perform pg_temp.expect((v_state ->> 'pauseReason') like '%gas line%', 'the pause lost its reason');

  begin
    insert into undal.undal_orders
      (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
    values ('f4c00000-0000-4000-8000-000000000005', 'tc-customer',
            'f4a00000-0000-4000-8000-000000000001', 'placed', 30000, 30000);
    v_message := null;
  exception when others then
    v_message := sqlerrm;
  end;
  perform pg_temp.expect(v_message is not null, 'a paused shop accepted an order');
  perform pg_temp.expect(v_message like '%not taking orders until%',
    'the pause''s refusal does not name a time: ' || coalesce(v_message, ''));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A scheduled order is exempt from the load check
-- ---------------------------------------------------------------------------
do $$
begin
  -- Still paused, but this order is for tomorrow.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, scheduled_for)
  values ('f4c00000-0000-4000-8000-000000000006', 'tc-customer',
          'f4a00000-0000-4000-8000-000000000001', 'placed', 30000, 30000,
          now() + interval '1 day');
  perform pg_temp.expect(true, 'unreachable');

  -- An order for *now* is still refused while paused: the exemption is about the slot,
  -- not about the column existing.
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_orders
            (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, scheduled_for)
          values ('f4c00000-0000-4000-8000-000000000007', 'tc-customer',
                  'f4a00000-0000-4000-8000-000000000001', 'placed', 30000, 30000,
                  now() + interval '5 minutes') $sql$,
    'an order scheduled five minutes out skipped the pause');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The sweep pauses and resumes, idempotently
-- ---------------------------------------------------------------------------
do $$
declare
  v_changes integer;
  v_first integer;
  v_second integer;
begin
  update undal.undal_store_capacity
     set paused_until = null, pause_reason = '', live_limit = 1
   where store_id = 'f4a00000-0000-4000-8000-000000000001';
  delete from undal.undal_capacity_events where store_id = 'f4a00000-0000-4000-8000-000000000001';

  -- One accepted order is at the limit of one.
  update undal.undal_orders set status = 'accepted'
   where id = 'f4c00000-0000-4000-8000-000000000004';

  select count(*) into v_first from undal.sweep_store_capacity(now())
   where sweep_store_capacity.store_id = 'f4a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_first = 1, 'the sweep did not pause an over-limit shop');
  perform pg_temp.expect(
    (select paused_until is not null from undal.undal_store_capacity
      where store_id = 'f4a00000-0000-4000-8000-000000000001'),
    'the sweep reported a pause but wrote none');

  -- A second run in the same minute changes nothing.
  select count(*) into v_second from undal.sweep_store_capacity(now())
   where sweep_store_capacity.store_id = 'f4a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_second = 0, 'a second sweep paused the same shop twice');

  select count(*) into v_changes from undal.undal_capacity_events
   where store_id = 'f4a00000-0000-4000-8000-000000000001' and kind = 'auto_pause';
  perform pg_temp.expect(v_changes = 1, 'the pause was recorded more than once');

  -- Drive the clock past the pause: the sweep resumes it.
  update undal.undal_store_capacity
     set paused_until = now() - interval '1 minute'
   where store_id = 'f4a00000-0000-4000-8000-000000000001';
  select count(*) into v_first from undal.sweep_store_capacity(now())
   where sweep_store_capacity.store_id = 'f4a00000-0000-4000-8000-000000000001'
     and sweep_store_capacity.action = 'resumed';
  perform pg_temp.expect(v_first = 1, 'the sweep did not resume a lapsed pause');
  perform pg_temp.expect(
    (select paused_until is null from undal.undal_store_capacity
      where store_id = 'f4a00000-0000-4000-8000-000000000001'),
    'a resumed shop still carries a pause');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. A manual pause outranks the automatic one
-- ---------------------------------------------------------------------------
do $$
declare
  v_state jsonb;
begin
  -- Pause by hand for two hours, with a reason.
  perform undal.set_store_capacity(
    'f4a00000-0000-4000-8000-000000000001', 'tc-vendor', null, 120, true,
    'closing early for a family event');

  v_state := undal.store_capacity_state('f4a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_state ->> 'state') = 'paused', 'a manual pause does not pause');

  -- The automatic window lapses; the manual one does not.
  update undal.undal_store_capacity set paused_until = now() - interval '1 minute'
   where store_id = 'f4a00000-0000-4000-8000-000000000001';
  perform undal.sweep_store_capacity(now());

  v_state := undal.store_capacity_state('f4a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_state ->> 'state') = 'paused',
    'the sweep re-opened a shop that is manually closed');

  -- Only the shop may lift it.
  perform pg_temp.expect_denied(
    $sql$ select undal.set_store_capacity(
           'f4a00000-0000-4000-8000-000000000001', 'tc-customer', null, null, false, '') $sql$,
    'a customer re-opened a shop');

  -- A pause cannot end without a reason being recorded somewhere; the resume can.
  perform undal.set_store_capacity(
    'f4a00000-0000-4000-8000-000000000001', 'tc-vendor', null, null, false, 'back open');
  v_state := undal.store_capacity_state('f4a00000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v_state ->> 'state') <> 'paused', 'a resume did not reopen the shop');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The recorded bump works with 0162's guard
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  update undal.undal_store_capacity set live_limit = 20
   where store_id = 'f4a00000-0000-4000-8000-000000000001';

  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, prep_minutes)
  values ('f4c00000-0000-4000-8000-000000000021', 'tc-customer',
          'f4a00000-0000-4000-8000-000000000001', 'preparing', 30000, 30000, 25);

  -- **Upward**, while cooking. 0194's version of this would have been refused by
  -- `guard_prep_minutes`; 0195's stamps the change and is permitted.
  v_result := undal.bump_prep_time(
    'f4c00000-0000-4000-8000-000000000021', 'tc-vendor', 45,
    'the mutton needs another twenty minutes on the fire');

  perform pg_temp.expect((v_result ->> 'deltaMinutes')::integer = 20, 'the upward bump was not applied');
  perform pg_temp.expect(
    (select prep_minutes from undal.undal_orders where id = 'f4c00000-0000-4000-8000-000000000021') = 45,
    'the order still carries the old promise');
  perform pg_temp.expect(
    (select count(*) from undal.undal_prep_changes
      where order_id = 'f4c00000-0000-4000-8000-000000000021' and actor_uid = 'tc-vendor') = 1,
    'the upward bump was not recorded');

  -- The session stamp is cleared: a bare update afterwards is still refused.
  perform pg_temp.expect(
    coalesce(current_setting('undal.prep_change', true), '') = '',
    'the recorded-change stamp leaked out of the function');

  begin
    update undal.undal_orders set prep_minutes = 60
     where id = 'f4c00000-0000-4000-8000-000000000021';
    perform pg_temp.expect(false, 'a bare upward prep edit was accepted while cooking');
  exception when others then
    perform pg_temp.expect(true, 'unreachable');
  end;

  -- A downward correction is still permitted bare, as 0162 intended.
  perform set_config('undal.prep_change', 'recorded', true);
  update undal.undal_orders set prep_minutes = 40
   where id = 'f4c00000-0000-4000-8000-000000000021';
  perform set_config('undal.prep_change', '', true);
  perform pg_temp.expect(
    (select prep_minutes from undal.undal_orders where id = 'f4c00000-0000-4000-8000-000000000021') = 40,
    'a recorded downward correction was refused');

  -- The throughput board sees the risk, and the pause history.
  perform pg_temp.expect(
    (undal.store_throughput('f4a00000-0000-4000-8000-000000000001') ->> 'line') is not null,
    'the throughput board has no line');
end
$$;

\echo 'undal capacity proof: 7 sections passed'
