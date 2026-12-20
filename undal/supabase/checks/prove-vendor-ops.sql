-- ---------------------------------------------------------------------------
-- Undal vendor order operations proof (Response 8) — 0162, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-vendor-ops.sql
--
-- The claims under test are the ones a vendor board makes to a customer:
--
--   1. an order nobody accepted inside two minutes cannot be accepted later;
--   2. the customer's ETA cannot be improved silently while the kitchen cooks;
--   3. a vendor cannot move another store's order, whatever their token says;
--   4. the prep-time promise is bounded at 200 minutes and floored at 5;
--   5. prep reliability is measured against the promise, not against arrival;
--   6. cancelling for silence lands on `vendor_device_unreachable`, which is what
--      the customer's screen says.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal vendor-ops proof failed: %', p_message;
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
    raise exception 'undal vendor-ops proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: one kitchen, one other kitchen, one customer.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('vo-vendor', 'vendor'),
  ('vo-rival', 'vendor'),
  ('vo-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('e0a00000-0000-4000-8000-000000000001', 'vo-vendor', 'restaurant', 'approved',
   'VO Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('e0a00000-0000-4000-8000-000000000002', 'vo-rival', 'restaurant', 'approved',
   'VO Rival', 24.9000, 91.8700, '{}'::jsonb, 25)
on conflict (id) do update set status = 'approved';

delete from undal.undal_orders where customer_uid = 'vo-customer';

-- A helper that makes an order in whatever state the section needs, with the
-- accept window placed where the test wants it.
create or replace function pg_temp.make_order(
  p_id uuid,
  p_store uuid,
  p_age_minutes integer default 0,
  p_status text default 'placed'
) returns uuid language plpgsql as $$
begin
  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values (p_id, 'vo-customer', p_store, p_status::undal.undal_order_status, 20000, 20000);

  -- `stamp_accept_by` fills the deadline from now; move the order (and only the
  -- order) back in time where the section is about an old one.
  update undal.undal_orders
     set created_at = created_at - make_interval(mins => p_age_minutes),
         accept_by = accept_by - make_interval(mins => p_age_minutes)
   where id = p_id;
  return p_id;
end
$$;

-- A caller with the vendor's token.
create or replace function pg_temp.as_vendor(p_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end
$$;

-- ---------------------------------------------------------------------------
-- 1. Every new order is born with a two-minute deadline
-- ---------------------------------------------------------------------------
do $$
declare
  v_accept_by timestamptz;
  v_created timestamptz;
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000001',
                             'e0a00000-0000-4000-8000-000000000001');

  select accept_by, created_at into v_accept_by, v_created
    from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000001';

  perform pg_temp.expect(v_accept_by is not null, 'a placed order has no accept deadline');
  perform pg_temp.expect(
    extract(epoch from (v_accept_by - v_created)) = 120,
    'the accept window is not two minutes');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. An expired window cannot be accepted; a live one can
-- ---------------------------------------------------------------------------
do $$
declare
  v_row undal.undal_orders;
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000002',
                             'e0a00000-0000-4000-8000-000000000001', 3);
  perform pg_temp.as_vendor('vo-vendor');

  perform pg_temp.expect_denied(
    $sql$ select undal.vendor_transition_order(
           'e0b00000-0000-4000-8000-000000000002', 'confirmed') $sql$,
    '23514',
    'a three-minute-old order was still acceptable');

  -- Three minutes old is past the window, so the watchdog takes it.
  reset role;
  reset request.jwt.claims;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The watchdog cancels late orders, and only late ones
-- ---------------------------------------------------------------------------
do $$
declare
  v_cancelled integer := 0;
  v_row undal.undal_orders;
begin
  -- Section 2 left a late order `placed` on purpose; clear it so this section
  -- measures its own two orders and not the leftovers of another.
  delete from undal.undal_orders
   where customer_uid = 'vo-customer' and status = 'placed';

  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000003',
                             'e0a00000-0000-4000-8000-000000000001', 3);
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000004',
                             'e0a00000-0000-4000-8000-000000000001', 0);

  -- The watchdog runs as the platform. Say so: a connection with no `role` claim
  -- is `service_role` for every other guard here, but this one is deliberately
  -- strict because it cancels other people's orders.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  for v_row in select * from undal.expire_unaccepted_orders() loop
    v_cancelled := v_cancelled + 1;
  end loop;
  perform set_config('request.jwt.claims', '', true);

  perform pg_temp.expect(v_cancelled = 1, format('the watchdog cancelled %s orders, wanted 1', v_cancelled));

  select * into v_row from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000003';
  perform pg_temp.expect(v_row.status = 'cancelled', 'the late order was not cancelled');
  perform pg_temp.expect(
    v_row.cancel_reason = 'vendor_device_unreachable',
    'the late order was cancelled for the wrong reason: ' || coalesce(v_row.cancel_reason::text, 'null'));

  select * into v_row from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000004';
  perform pg_temp.expect(v_row.status = 'placed', 'a live order was cancelled by the watchdog');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A vendor cannot act on another store's order
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000005',
                             'e0a00000-0000-4000-8000-000000000002');
  perform pg_temp.as_vendor('vo-vendor');

  perform pg_temp.expect_denied(
    $sql$ select undal.vendor_transition_order(
           'e0b00000-0000-4000-8000-000000000005', 'confirmed') $sql$,
    '42501',
    'a vendor confirmed another store''s order');

  -- ... and the rightful owner can.
  perform pg_temp.as_vendor('vo-rival');
  perform undal.vendor_transition_order('e0b00000-0000-4000-8000-000000000005', 'confirmed');

  reset role;
  reset request.jwt.claims;
  perform pg_temp.expect(
    (select status from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000005') = 'confirmed',
    'the owning vendor could not confirm their own order');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Accepting sets the promise; cooking cannot silently move it
-- ---------------------------------------------------------------------------
do $$
declare
  v_row undal.undal_orders;
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000006',
                             'e0a00000-0000-4000-8000-000000000001');
  perform pg_temp.as_vendor('vo-vendor');

  -- Accept with a promise of 30 minutes.
  perform undal.vendor_transition_order(
    'e0b00000-0000-4000-8000-000000000006', 'confirmed', 30);

  select * into v_row from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000006';
  perform pg_temp.expect(v_row.prep_minutes = 30, 'accepting did not record the promised prep time');

  -- Start cooking. The promise stands.
  perform undal.vendor_transition_order('e0b00000-0000-4000-8000-000000000006', 'preparing');

  -- A plain UPDATE during cooking is refused: this is the quiet-ETA defect.
  perform pg_temp.expect_denied(
    $sql$ update undal.undal_orders set prep_minutes = 90
           where id = 'e0b00000-0000-4000-8000-000000000006' $sql$,
    '23514',
    'a kitchen moved its own ETA upward while cooking');

  -- Shortening is allowed, but only through the recording function.
  perform pg_temp.expect_denied(
    $sql$ update undal.undal_orders set prep_minutes = 20
           where id = 'e0b00000-0000-4000-8000-000000000006' $sql$,
    '23514',
    'a prep change during cooking bypassed undal.record_prep_change()');

  -- Direct RPC calls run under the granted authenticated role, not the proof owner.
  perform set_config('role', 'authenticated', true);
  perform pg_temp.as_vendor('vo-rival');
  perform pg_temp.expect_denied(
    $sql$ select undal.record_prep_change('e0b00000-0000-4000-8000-000000000006', 15) $sql$,
    '42501', 'another vendor changed this kitchen promise');
  perform pg_temp.as_vendor('vo-customer');
  perform pg_temp.expect_denied(
    $sql$ select undal.record_prep_change('e0b00000-0000-4000-8000-000000000006', 15) $sql$,
    '42501', 'a customer changed a kitchen promise directly');
  perform pg_temp.as_vendor('vo-vendor');
  perform pg_temp.expect_denied(
    $sql$ select undal.record_prep_change('e0b00000-0000-4000-8000-000000000006', 35) $sql$,
    '23514', 'a vendor extended a promise directly');
  perform pg_temp.expect_denied(
    $sql$ select undal.record_prep_change('e0b00000-0000-4000-8000-000000000006', 30) $sql$,
    '23514', 'a vendor repeated the same promise directly');
  perform pg_temp.expect_denied(
    $sql$ select undal.vendor_transition_order('e0b00000-0000-4000-8000-000000000006', 'cancelled', null, 'vendor_closed') $sql$,
    '42501', 'a vendor cancelled by bypassing the route');
  perform pg_temp.expect(
    (select prep_minutes = 30 and status = 'preparing' from undal.undal_orders
      where id = 'e0b00000-0000-4000-8000-000000000006'),
    'a denied RPC changed the order');

  perform undal.record_prep_change(
    'e0b00000-0000-4000-8000-000000000006', 20, 'second wok on');

  select * into v_row from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000006';
  perform pg_temp.expect(v_row.prep_minutes = 20, 'the recorded correction was not applied');

  perform pg_temp.expect(
    exists (select 1 from undal.undal_order_status_history
             where order_id = 'e0b00000-0000-4000-8000-000000000006'
               and reason like 'prep 30 -> 20 min%'),
    'the prep change was not written to history');

  -- Once ready, the number is history.
  perform undal.vendor_transition_order('e0b00000-0000-4000-8000-000000000006', 'ready');
  perform pg_temp.expect_denied(
    $sql$ select undal.record_prep_change('e0b00000-0000-4000-8000-000000000006', 10) $sql$,
    '*',
    'a ready order accepted a prep change');

  reset role;
  reset request.jwt.claims;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The prep-time bounds are the brief's: 5 to 200 minutes
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000007',
                             'e0a00000-0000-4000-8000-000000000001');
  perform pg_temp.as_vendor('vo-vendor');

  perform pg_temp.expect_denied(
    $sql$ select undal.vendor_transition_order(
           'e0b00000-0000-4000-8000-000000000007', 'confirmed', 201) $sql$,
    '23514',
    'a 201-minute promise was accepted');

  perform pg_temp.expect_denied(
    $sql$ select undal.vendor_transition_order(
           'e0b00000-0000-4000-8000-000000000007', 'confirmed', 0) $sql$,
    '23514',
    'a zero-minute promise was accepted');

  -- 200 exactly is allowed: the ceiling is inclusive.
  perform undal.vendor_transition_order(
    'e0b00000-0000-4000-8000-000000000007', 'confirmed', 200);
  perform pg_temp.expect(
    (select prep_minutes from undal.undal_orders where id = 'e0b00000-0000-4000-8000-000000000007') = 200,
    'the 200-minute ceiling refused a 200-minute promise');

  reset role;
  reset request.jwt.claims;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. A prep time may not be set on an order that was never accepted
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.make_order('e0b00000-0000-4000-8000-000000000008',
                             'e0a00000-0000-4000-8000-000000000001');

  perform pg_temp.expect_denied(
    $sql$ update undal.undal_orders set prep_minutes = 25
           where id = 'e0b00000-0000-4000-8000-000000000008' $sql$,
    '23514',
    'a placed order was given a prep time before acceptance');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Prep reliability is measured against the promise, not against arrival
-- ---------------------------------------------------------------------------
do $$
declare
  v_total bigint;
  v_on_time bigint;
  v_ratio numeric;
  v_avg numeric;
begin
  -- Five preps at a 20-minute promise. Four finish inside it (10, 15, 19, 20
  -- minutes) and one overruns (40). Measuring from `created_at` instead of
  -- `confirmed` would shift every number and change the ratio.
  declare
    i integer;
    overrun integer;
    took integer;
  begin
    for i in 1..5 loop
      overrun := case when i = 5 then 40 else (array[10, 15, 19, 20, 20])[i] end;

      -- A delivered order with a frozen promise. Inserted without the prep time
      -- and updated afterwards: the guard rightly refuses a prep time on an
      -- order that was never accepted, and the delivered status is written last
      -- for the same reason.
      insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha,
                                      total_poisha, created_at, accept_by)
      values (('e0c00000-0000-4000-8000-00000000000' || i)::uuid, 'vo-customer',
              'e0a00000-0000-4000-8000-000000000001', 'confirmed', 20000, 20000,
              now() - interval '1 day', now() - interval '1 day');
      update undal.undal_orders set prep_minutes = 20
       where id = ('e0c00000-0000-4000-8000-00000000000' || i)::uuid;
      update undal.undal_orders set status = 'delivered'
       where id = ('e0c00000-0000-4000-8000-00000000000' || i)::uuid;
      took := overrun;

      insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, created_at)
      values (('e0c00000-0000-4000-8000-00000000000' || i)::uuid, 'placed', 'confirmed',
              'vo-vendor', now() - interval '1 day');
      insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, created_at)
      values (('e0c00000-0000-4000-8000-00000000000' || i)::uuid, 'preparing', 'ready',
              'vo-vendor', now() - interval '1 day' + make_interval(mins => took));
    end loop;
  end;

  -- Earlier sections left two of their own measured preps on this store: order
  -- 006 (promised 30, corrected to 20, reached ready) and 007 (promised 200,
  -- never reached ready, so not measured). Only 006 counts. Rather than hunt for
  -- an absolute total, subtract the pre-existing measured preps so the assertion
  -- is about this fixture set.
  declare
    v_before bigint;
  begin
    select count(*) into v_before
      from undal.undal_orders o
      join undal.undal_order_status_history h1 on h1.order_id = o.id and h1.to_status = 'confirmed'
      join undal.undal_order_status_history h2 on h2.order_id = o.id and h2.to_status = 'ready'
     where o.store_id = 'e0a00000-0000-4000-8000-000000000001'
       and o.prep_minutes is not null
       and o.id::text like 'e0b0%';
    perform pg_temp.expect(v_before = 1, format('unexpected leftovers: %s measured earlier preps', v_before));
  end;

  select * into v_total, v_on_time, v_ratio, v_avg
    from undal.vendor_prep_stats('e0a00000-0000-4000-8000-000000000001', 30);

  perform pg_temp.expect(v_total = 6, format('prep stats counted %s preps, wanted 6', v_total));
  -- The five fixtures are on time four times; order 006 was promised 30 minutes
  -- and took 0, so it is a fifth on-time prep.
  perform pg_temp.expect(v_on_time = 5, format('prep stats counted %s on time, wanted 5', v_on_time));
  perform pg_temp.expect(v_ratio = 0.8333, format('on-time ratio was %s, wanted 0.8333', v_ratio));
  -- (10 + 15 + 19 + 20 + 40 + 0) / 6 = 17.3
  perform pg_temp.expect(v_avg = 17.3, format('average prep was %s, wanted 17.3', v_avg));

  -- A store with a thin record reports a NULL ratio, not zero: a new kitchen is
  -- not a bad one, and the ranker treats NULL as neutral.
  select * into v_total, v_on_time, v_ratio, v_avg
    from undal.vendor_prep_stats('e0a00000-0000-4000-8000-000000000002', 30);
  perform pg_temp.expect(v_total = 0, 'the rival store reported preps it never cooked');
  perform pg_temp.expect(v_ratio is null, 'a store with no history reported a ratio instead of NULL');
end
$$;

-- ---------------------------------------------------------------------------
-- 9. The watchdog is the platform's, not a vendor's
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.as_vendor('vo-vendor');
  perform pg_temp.expect_denied(
    $sql$ select undal.expire_unaccepted_orders() $sql$,
    '42501',
    'a vendor could run the expiry watchdog');
  reset role;
  reset request.jwt.claims;
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Leave no fixtures behind
-- ---------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
delete from undal.undal_order_status_history
 where order_id in (select id from undal.undal_orders where customer_uid = 'vo-customer');
delete from undal.undal_order_items
 where order_id in (select id from undal.undal_orders where customer_uid = 'vo-customer');
delete from undal.undal_orders where customer_uid = 'vo-customer';
delete from undal.undal_stores where id in (
  'e0a00000-0000-4000-8000-000000000001',
  'e0a00000-0000-4000-8000-000000000002'
);
delete from undal.undal_profiles where uid in ('vo-vendor', 'vo-rival', 'vo-customer');

\o
select 'vendor-ops proof: all assertions passed' as result;
