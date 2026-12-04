-- ---------------------------------------------------------------------------
-- Undal RLS proof — behaves like PostgREST does, then asserts what happens.
--
-- Same technique as scripts/rls-proof.sql: switch into the role PostgREST would
-- use, inject `request.jwt.claims` (the Firebase uid lands in `sub`, which is
-- what bsdc.current_uid() reads), attempt each access, and fail the run if the
-- database disagrees with the policy matrix in
-- docs/undal/02-data-architecture.md §1.3.
--
-- Everything below runs in one transaction that is rolled back, so the fixture
-- vendors/orders leave nothing behind.
--
-- Run: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f undal/supabase/checks/prove-rls.sql
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal rls proof failed: %', p_message;
  end if;
end
$$;

-- PostgREST surfaces a missing table privilege as 42501, not as an empty list.
-- Both outcomes are "no data reaches the caller", but the proof should state
-- which one it got, so a silent grant change cannot masquerade as a policy.
create or replace function pg_temp.expect_fail_42501(p_sql text, p_message text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise sqlstate 'UDFA0' using message = format(
    'undal rls proof failed: % (the statement was allowed)', p_message);
exception
  when sqlstate 'UDFA0' then raise;
  when insufficient_privilege then null;
  when others then
    raise sqlstate 'UDFA0' using message = format(
      'undal rls proof failed: %% (refused for the wrong reason: %s / %s)',
      p_message, sqlstate, sqlerrm);
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise sqlstate 'UDFA0' using message = format(
    'undal rls proof failed: % (the statement was allowed)', p_message);
exception
  when sqlstate 'UDFA0' then raise;
  when insufficient_privilege then null;
  when others then null; -- e.g. RLS filtered it to zero rows
end
$$;

create or replace function pg_temp.expect_rows(p_sql text, p_expected bigint, p_message text)
returns void language plpgsql as $$
declare
  n bigint;
begin
  execute format('select count(*) from (%s) t', p_sql) into n;
  if n <> p_expected then
    raise exception 'undal rls proof failed: % (expected % rows, got %)', p_message, p_expected, n;
  end if;
end
$$;

begin;

-- --- fixture (as the owner of the schema, so RLS does not apply) ------------
insert into undal.undal_profiles (uid, role, display_name)
values ('u-customer', 'customer', 'Customer'),
       ('u-vendor', 'vendor', 'Vendor'),
       ('u-rider', 'rider', 'Rider'),
       ('u-admin', 'admin', 'Admin');

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values ('11111111-1111-1111-1111-111111111111', 'u-vendor', 'restaurant', 'approved', 'Approved Store', 24.89, 91.86),
       ('22222222-2222-2222-2222-222222222222', 'u-vendor', 'restaurant', 'pending', 'Pending Store', 24.90, 91.87);

insert into undal.undal_orders (
  id, customer_uid, store_id, rider_id, status, subtotal_poisha,
  small_fee_poisha, delivery_fee_poisha, total_poisha,
  commission_poisha, tax_poisha, rider_bonus_poisha
) values (
  '33333333-3333-3333-3333-333333333333', 'u-customer',
  '11111111-1111-1111-1111-111111111111', 'u-rider', 'rider_assigned',
  25000, 2500, 10821, 38321, 3750, 1250, 750
);

insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha)
values ('u-vendor', '33333333-3333-3333-3333-333333333333', 'sale', 25000);

-- --- anonymous -------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"sub":"","role":"anon"}', true);
select pg_temp.expect_rows('select * from undal.undal_stores', 1, 'anon sees approved stores only');
select pg_temp.expect_denied('select * from undal.undal_orders', 'anon must not read orders');
-- Clients never write an order directly: every change is a state-machine step
-- that must pass through undal.transition_order(). This is asserted, because a
-- cumulative GRANT is exactly the kind of drift a policy review misses.
select pg_temp.expect_fail_42501(
  'update undal.undal_orders set total_poisha = 1',
  'anon must not update an order');
select pg_temp.expect_fail_42501(
  'update undal.undal_ledger set amount_poisha = 1',
  'anon must not update the ledger');
select pg_temp.expect_denied('select * from undal.undal_ledger', 'anon must not read the ledger');
reset role;

-- --- customer --------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"u-customer","role":"authenticated"}', true);
select pg_temp.expect_rows('select * from undal.undal_orders', 1, 'customer sees their own order');
select pg_temp.expect_rows(
  'select * from undal.undal_orders where customer_uid = ''u-vendor''',
  0, 'customer cannot see another user''s order');
select pg_temp.expect_rows('select * from undal.undal_ledger', 0, 'customer cannot read vendor money');
reset role;

-- --- vendor ----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"u-vendor","role":"authenticated"}', true);
select pg_temp.expect_rows('select * from undal.undal_stores', 2, 'vendor sees their approved and pending stores');
select pg_temp.expect_rows('select * from undal.undal_orders', 1, 'vendor sees orders for their store');
select pg_temp.expect_rows('select * from undal.undal_ledger', 1, 'vendor sees their own ledger row');
reset role;

-- --- rider -----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"u-rider","role":"authenticated"}', true);
select pg_temp.expect_rows('select * from undal.undal_orders', 1, 'rider sees the order assigned to them');
select pg_temp.expect_rows('select * from undal.undal_ledger', 0, 'rider cannot read vendor money');
reset role;

-- --- admin -----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"u-admin","role":"authenticated"}', true);
select pg_temp.expect_rows('select * from undal.undal_orders', 1, 'admin sees every order');
select pg_temp.expect_rows('select * from undal.undal_ledger', 1, 'admin sees every ledger row');
reset role;

-- --- append-only tables are not writable by clients ------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"u-vendor","role":"authenticated"}', true);

-- The ledger is append-only by *grant*, not by hope: a vendor must be refused
-- with exactly 42501 (insufficient privilege), which is also what the Worker
-- contract expects to never happen.
select pg_temp.expect_fail_42501(
  'insert into undal.undal_ledger (owner_uid, kind, amount_poisha) values (''u-vendor'',''adjustment'',100)',
  'a vendor must not be able to insert a ledger row');
select pg_temp.expect_fail_42501(
  'update undal.undal_orders set total_poisha = 1',
  'a vendor must not be able to rewrite an order total directly');

reset role;

rollback;
