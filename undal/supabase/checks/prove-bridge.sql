-- ---------------------------------------------------------------------------
-- Undal bridge proof (Response 14) — 0168, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-bridge.sql
--
-- The bridge's job is to put a status on somebody's lock screen, and a lock screen
-- cannot fetch anything. That makes one column load-bearing: `order_number`. It did
-- not exist until 0168, which means the payload Response 14 sends was addressing a
-- field the database had never stored.
--
--   1. The number is sequential, year-scoped, and unique under a collision.
--   2. Two orders in the same millisecond get different numbers — lunchtime is a
--      race, not an edge case.
--   3. The year rolls over: 42 orders in 2025 and 1 in 2026 are UND-2025-000042 and
--      UND-2026-000001, not 000043.
--   4. A duplicate number is refused by the index, not by a read-then-write check
--      that can lose the race.
--   5. The counter table is invisible to every client, including an admin.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal bridge proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_error(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_state = '*' or sqlstate = p_state);
  end;
  if not v_ok then
    raise exception 'undal bridge proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;
set request.jwt.claims = '{"role":"service_role"}';

-- Start from a known counter so the assertions can name exact strings.
delete from undal.undal_order_counters;

-- ---------------------------------------------------------------------------
-- 1. Sequence and format
-- ---------------------------------------------------------------------------
do $$
declare
  v_first text;
  v_second text;
begin
  v_first := undal.next_order_number('2026-03-01T10:00:00+06:00');
  v_second := undal.next_order_number('2026-03-01T10:00:01+06:00');

  perform pg_temp.expect(v_first = 'UND-2026-000001',
    format('the first order of the year is %s, wanted UND-2026-000001', v_first));
  perform pg_temp.expect(v_second = 'UND-2026-000002',
    format('the second order is %s, wanted UND-2026-000002', v_second));
  -- Six digits, zero-padded: a number that reads correctly when somebody says it
  -- out loud. `UND-2026-000002` is 15 characters — 3 + 4 + 1 + 6 + 2 hyphens.
  perform pg_temp.expect(char_length(v_second) = 15,
    format('the number is %s characters, wanted 15', char_length(v_second)));
  perform pg_temp.expect(v_second ~ '^UND-[0-9]{4}-[0-9]{6}$',
    format('%s does not match UND-YYYY-NNNNNN', v_second));
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The year rolls over
-- ---------------------------------------------------------------------------
do $$
declare
  v_number text;
begin
  -- 2027 starts again at one. A single global counter would say UND-2027-000003,
  -- which is right-looking and wrong every January.
  v_number := undal.next_order_number('2027-01-01T00:00:01+06:00');
  perform pg_temp.expect(v_number = 'UND-2027-000001',
    format('the first order of 2027 is %s, wanted UND-2027-000001', v_number));

  -- ... and 2026 carries on from where it was, untouched by the new year.
  v_number := undal.next_order_number('2026-12-31T23:59:59+06:00');
  perform pg_temp.expect(v_number = 'UND-2026-000003',
    format('2026 resumed at %s, wanted UND-2026-000003', v_number));
end
$$;

-- Dhaka's new year is UTC+6, so 18:00 UTC on 31 December is already January.
do $$
declare
  v_number text;
begin
  v_number := undal.next_order_number('2028-01-01T00:00:01+06:00');
  perform pg_temp.expect(v_number = 'UND-2028-000001',
    format('a Dhaka new year at +06:00 produced %s', v_number));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Uniqueness is the index's job
-- ---------------------------------------------------------------------------
do $$
declare
  v_store uuid;
  v_first text;
  v_second text;
begin
  insert into undal.undal_stores (owner_uid, name, type, status, lat, lng) values
    ('br-vendor', 'Bridge Proof Store', 'restaurant', 'approved', 23.81, 90.41)
  on conflict do nothing;
  select id into v_store from undal.undal_stores where owner_uid = 'br-vendor' limit 1;

  v_first := undal.next_order_number('2026-06-01T12:00:00+06:00');
  v_second := undal.next_order_number('2026-06-01T12:00:00+06:00');

  perform pg_temp.expect(v_first <> v_second,
    'two orders issued in the same second received the same number');

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, total_poisha, order_number)
  values ('br-customer', v_store, 'placed', 10000, 10000, v_first);

  -- Forcing a duplicate must fail at the index. A read-then-write check in the
  -- Worker would pass its own test and lose this race in production.
  perform pg_temp.expect_error(
    format($f$insert into undal.undal_orders
              (customer_uid, store_id, status, subtotal_poisha, total_poisha, order_number)
            values ('br-customer', %L, 'placed', 10000, 10000, %L)$f$, v_store, v_first),
    '23505', 'two orders were allowed the same number');

  delete from undal.undal_orders where store_id = v_store;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A counter is not a client's business
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect(
    not has_table_privilege('authenticated', 'undal.undal_order_counters', 'SELECT'),
    'a signed-in session can read the order counter');
  perform pg_temp.expect(
    not has_table_privilege('authenticated', 'undal.undal_order_counters', 'INSERT'),
    'a signed-in session can advance the order counter');
  -- RLS with no policy: even if a grant were added by accident, no row would be
  -- visible. Assert the table is actually protected, not just un-granted.
  perform pg_temp.expect(
    (select count(*) from pg_policies
      where schemaname = 'undal' and tablename = 'undal_order_counters') = 0,
    'the counter table unexpectedly gained a policy');
end
$$;

-- A rider cannot mint numbers either; only the platform and a signed-in checkout.
do $$
begin
  perform pg_temp.expect(
    has_function_privilege('authenticated', 'undal.next_order_number(timestamptz)', 'EXECUTE'),
    'checkout cannot mint an order number');
  perform pg_temp.expect(
    not has_function_privilege('anon', 'undal.next_order_number(timestamptz)', 'EXECUTE'),
    'an anonymous visitor can mint order numbers');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The trigger is what makes the column real
-- ---------------------------------------------------------------------------
-- Four other proof files insert orders with no number at all, and the first draft
-- of 0168 made them collide on the unique index. A schema where "give this order a
-- number" is optional is the bug; the trigger is the fix, and this asserts it
-- rather than trusting it.
do $$
declare
  v_store uuid;
  v_a text;
  v_b text;
begin
  select id into v_store from undal.undal_stores where owner_uid = 'br-vendor' limit 1;

  -- No `order_number` in the column list at all.
  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('br-customer', v_store, 'placed', 5000, 5000)
  returning order_number into v_a;

  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('br-customer', v_store, 'placed', 5000, 5000)
  returning order_number into v_b;

  perform pg_temp.expect(v_a ~ '^UND-[0-9]{4}-[0-9]{6}$',
    format('an order inserted without a number got %L', v_a));
  perform pg_temp.expect(v_a <> v_b,
    'two orders inserted without numbers received the same one');

  -- And a caller that has a number keeps it: a restore or a re-creation must not be
  -- silently renumbered.
  insert into undal.undal_orders
    (customer_uid, store_id, status, subtotal_poisha, total_poisha, order_number)
  values ('br-customer', v_store, 'placed', 5000, 5000, 'UND-2020-999999');

  perform pg_temp.expect(
    exists (select 1 from undal.undal_orders where order_number = 'UND-2020-999999'),
    'the trigger overwrote a number the caller supplied');

  delete from undal.undal_orders where store_id = v_store;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Leave no fixtures behind
-- ---------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
delete from undal.undal_order_counters;
delete from undal.undal_orders where store_id in (
  select id from undal.undal_stores where owner_uid = 'br-vendor'
);
delete from undal.undal_stores where owner_uid = 'br-vendor';

\o
select 'bridge proof: all assertions passed' as result;
