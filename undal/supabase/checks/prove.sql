-- ---------------------------------------------------------------------------
-- Undal schema proof — run against the database built from nothing by
-- scripts/db-push.mjs --verify (see .github/workflows/undal-database.yml).
--
-- What it proves, in one rolled-back transaction:
--   1. Every undal_ table has RLS enabled. No exceptions.
--   2. Every SECURITY DEFINER / public-callable function pins its search_path.
--   3. A fresh database returns EMPTY LISTS, not errors and not fake rows —
--      the zero-mock rule is a tested property, not a promise.
--   4. The order state machine rejects illegal transitions and demands a
--      cancel reason (docs/undal/04-ai-math-statemachines.md §4.1).
--   5. Money invariants hold: no zero ledger rows, no second sale per order.
--
-- Run: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f undal/supabase/checks/prove.sql
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

-- Self-transactional: the fixtures below are rolled back at the end, so the
-- proof is safe to run against a database that also holds real data.
begin;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_error(p_sql text, p_message text)
returns void language plpgsql as $$
begin
  execute p_sql;
  -- A dedicated SQLSTATE marks the one error that is *ours* (the statement
  -- wrongly succeeded). Every other error is the behaviour under test, so it
  -- must be swallowed rather than re-raised.
  raise sqlstate 'UDFA0' using message = format(
    'undal proof failed: expected an error (%) but the statement succeeded: %',
    p_message, p_sql
  );
exception
  when sqlstate 'UDFA0' then raise;
  when others then null;
end
$$;

-- --- 1. RLS on every table -------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into v_missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'undal'
    and c.relkind = 'r'
    and c.relname like 'undal\_%'
    and not c.relrowsecurity;

  perform pg_temp.expect(v_missing is null, 'tables without RLS: ' || coalesce(v_missing, ''));
end
$$;

-- --- 2. Functions pin search_path -----------------------------------------
do $$
declare
  v_bad text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into v_bad
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'undal'
    and p.prosecdef
    and lower(coalesce(array_to_string(p.proconfig, ','), '')) not like '%search_path=%';

  perform pg_temp.expect(v_bad is null, 'SECURITY DEFINER functions without search_path: ' || coalesce(v_bad, ''));
end
$$;

-- --- 3. Empty states ------------------------------------------------------
do $$
begin
  perform pg_temp.expect((select count(*) from undal.undal_stores) = 0, 'stores table is not empty on a fresh database');
  perform pg_temp.expect((select count(*) from undal.undal_menu_items) = 0, 'menu items table is not empty on a fresh database');
  perform pg_temp.expect((select count(*) from undal.undal_orders) = 0, 'orders table is not empty on a fresh database');
  -- Categories are reference data seeded by 0157, not user content. The rule
  -- this assertion protects — "no invented vendors, menus or orders" — is
  -- untouched; what changed is that a fresh database now legitimately carries
  -- the category tree every vendor picks from.
  perform pg_temp.expect(
    (select count(*) from undal.undal_categories) >= 100,
    'the category tree the vendor onboarding depends on is missing');
  perform pg_temp.expect((select count(*) from undal.undal_riders) = 0, 'riders table is not empty on a fresh database');
  perform pg_temp.expect((select count(*) from undal.undal_ledger) = 0, 'ledger table is not empty on a fresh database');
end
$$;

-- --- 4. Order state machine ----------------------------------------------
do $$
declare
  v_store uuid;
  v_order uuid;
  v_status undal.undal_order_status;
begin
  insert into undal.undal_stores (owner_uid, type, status, name, lat, lng)
  values ('proof-vendor', 'restaurant', 'approved', 'Proof Store', 24.8949, 91.8687)
  returning id into v_store;

  insert into undal.undal_orders (
    customer_uid, store_id, status, subtotal_poisha, small_fee_poisha,
    delivery_fee_poisha, total_poisha, commission_poisha, tax_poisha, rider_bonus_poisha
  ) values (
    'proof-customer', v_store, 'placed', 25000, 2500, 10821, 38321, 3750, 1250, 750
  ) returning id into v_order;

  -- Legal: placed -> confirmed
  perform undal.transition_order(v_order, 'confirmed', '');
  -- Illegal: confirmed -> delivered (must go through every stage)
  perform pg_temp.expect_error(
    format('select undal.transition_order(%L, %L, %L)', v_order, 'delivered', ''),
    'confirmed -> delivered must be rejected'
  );
  -- Illegal: cancel without a reason
  perform pg_temp.expect_error(
    format('select undal.transition_order(%L, %L, %L)', v_order, 'cancelled', '   '),
    'cancel with a blank reason must be rejected'
  );
  -- Legal: confirmed -> preparing -> ready -> cancelled with a reason
  perform undal.transition_order(v_order, 'preparing', '');
  perform undal.transition_order(v_order, 'ready', '');
  perform undal.transition_order(v_order, 'cancelled', 'vendor_device_unreachable');
  select status into v_status from undal.undal_orders where id = v_order;
  perform pg_temp.expect(v_status = 'cancelled', 'order did not end cancelled');

  -- History recorded every move (4 legal moves above).
  perform pg_temp.expect(
    (select count(*) from undal.undal_order_status_history where order_id = v_order) = 4,
    'status history did not record every legal transition'
  );
end
$$;

-- --- 5. Money invariants --------------------------------------------------
do $$
declare
  v_store uuid;
  v_order uuid;
begin
  insert into undal.undal_stores (owner_uid, type, status, name, lat, lng)
  values ('proof-vendor-2', 'home_kitchen', 'approved', 'Proof Kitchen', 24.9000, 91.8700)
  returning id into v_store;

  insert into undal.undal_orders (
    customer_uid, store_id, status, subtotal_poisha, small_fee_poisha,
    delivery_fee_poisha, total_poisha, commission_poisha, tax_poisha, rider_bonus_poisha
  ) values (
    'proof-customer-2', v_store, 'delivered', 10000, 0, 3100, 13100, 1500, 500, 300
  ) returning id into v_order;

  -- Zero-amount ledger rows are impossible.
  perform pg_temp.expect_error(
    format(
      'insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha) values (%L, %L, %L, 0)',
      'proof-vendor-2', v_order, 'sale'
    ),
    'a zero-amount ledger row must be rejected'
  );

  -- A sale is credited once per order, never twice.
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha)
  values ('proof-vendor-2', v_order, 'sale', 10000);
  perform pg_temp.expect_error(
    format(
      'insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha) values (%L, %L, %L, 10000)',
      'proof-vendor-2', v_order, 'sale'
    ),
    'a second sale row for the same order must be rejected'
  );

  -- Direction: commission is a debit, never a credit.
  perform pg_temp.expect_error(
    format(
      'insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha) values (%L, %L, %L, 500)',
      'proof-vendor-2', v_order, 'commission'
    ),
    'a positive commission row must be rejected'
  );
end
$$;

-- --- 6. Geo helper sanity -------------------------------------------------
do $$
declare
  v_km double precision;
begin
  -- Dhaka (24.8949, 91.8687) -> Sylhet (24.8949, 91.8687) is 0 km.
  v_km := undal.km_between(24.8949, 91.8687, 24.8949, 91.8687);
  perform pg_temp.expect(abs(v_km) < 0.001, 'identical points must be 0 km apart');

  -- Dhaka -> Chattogram is ~216 km; allow a generous band for the sphere model.
  v_km := undal.km_between(23.8103, 90.4125, 22.3569, 91.7832);
  perform pg_temp.expect(v_km between 200 and 240, 'Dhaka -> Chattogram distance is implausible: ' || v_km);
end
$$;

rollback;
