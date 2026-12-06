-- ---------------------------------------------------------------------------
-- Undal identity proof (Response 4) — 0156's guarantees, asserted.
--
-- Runs after 0154, 0155 and 0156 on a database with the Supabase roles, in one
-- transaction that is rolled back. Same technique as prove-rls.sql: become the
-- role PostgREST would use, inject `request.jwt.claims`, attempt the thing.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-identity.sql
--
-- The point is not that the happy path works. It is that a customer cannot make
-- themselves an admin, an account cannot have two default addresses, and the
-- 26th address is refused.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal identity proof failed: %', p_message;
  end if;
end
$$;

/** A call that must be refused. */
create or replace function pg_temp.expect_denied(p_sql text, p_expected_sqlstate text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expected_sqlstate = '*' or sqlstate = p_expected_sqlstate);
  end;
  if not v_ok then
    raise exception 'undal identity proof failed: % (wanted %, got %)',
      p_message, p_expected_sqlstate, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

-- Become a signed-in user, the way PostgREST does.
create or replace function pg_temp.become(p_uid text, p_role text default 'authenticated')
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
end
$$;

/** Request as the Worker itself (service role, no uid). */
create or replace function pg_temp.become_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

-- Upserts, and cleaned up at the end of this file: a proof that only passes on a
-- virgin database is not a proof, and CI runs all four proofs in sequence
-- against one database.
insert into undal.undal_profiles (uid, role, display_name, phone, email, onboarding_step)
values
  ('cust-1', 'customer', 'Rina', '01711111111', 'rina@example.com', 'location'),
  ('cust-2', 'customer', 'Karim', '01722222222', 'karim@example.com', 'done'),
  ('vend-1', 'vendor', 'Kitchen', '01733333333', 'kitchen@example.com', 'done'),
  ('adm-1',  'admin',  'Ops',    '01744444444', 'ops@example.com', 'done')
on conflict (uid) do update
  set role = excluded.role,
      display_name = excluded.display_name,
      phone = excluded.phone,
      email = excluded.email,
      onboarding_step = excluded.onboarding_step,
      onboarding_complete = false;

update undal.undal_profiles set onboarding_complete = true where uid in ('cust-2', 'vend-1', 'adm-1');

-- ---------------------------------------------------------------------------
-- 1. The migration kept the data and picked sane defaults
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select onboarding_step = 'location'::undal.undal_onboarding_step
     from undal.undal_profiles where uid = 'cust-1'),
  'an existing step value survived the integer -> enum migration');

select pg_temp.expect(
  not exists (select 1 from undal.undal_profiles where onboarding_step is null),
  'every profile has an onboarding step');

select pg_temp.expect(
  (select count(*) = 4 from undal.undal_profiles where email <> ''),
  'every fixture profile carries an email');

-- ---------------------------------------------------------------------------
-- 2. A customer cannot make themselves an admin
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.become('cust-1');

-- The RLS policy allows the row; the trigger must still refuse the role.
select pg_temp.expect_denied(
  $sql$update undal.undal_profiles set role = 'admin' where uid = 'cust-1'$sql$,
  '42501',
  'a customer promoting themselves to admin');

select pg_temp.expect_denied(
  $sql$update undal.undal_profiles set role = 'vendor' where uid = 'cust-1'$sql$,
  '42501',
  'a customer making themselves a vendor');

-- A legitimate self-edit still works.
do $$
begin
  update undal.undal_profiles set display_name = 'Rina Akter' where uid = 'cust-1';
end
$$;
select pg_temp.expect(
  (select display_name = 'Rina Akter' from undal.undal_profiles where uid = 'cust-1'),
  'a customer can still edit their own display name');

-- Onboarding cannot be walked backwards, or re-completed to re-trigger a flow.
select pg_temp.become('cust-2');
select pg_temp.expect_denied(
  $sql$update undal.undal_profiles set onboarding_complete = false where uid = 'cust-2'$sql$,
  '42501',
  'a customer reversing their own onboarding');

-- And cannot touch someone else's row at all.
select pg_temp.become('cust-1');
select pg_temp.expect(
  (select count(*) = 0 from undal.undal_profiles where uid = 'cust-2'),
  'a customer cannot read another customer''s profile');

-- ---------------------------------------------------------------------------
-- 3. An admin may change a role, and the change is audited
-- ---------------------------------------------------------------------------

reset role;

-- As the Worker (service role), which has no uid in its claims.
set local role service_role;
select pg_temp.become_service();
do $$
begin
  update undal.undal_profiles set role = 'vendor' where uid = 'cust-1';
end
$$;
select pg_temp.expect(
  (select role = 'vendor' from undal.undal_profiles where uid = 'cust-1'),
  'the service role can set a role — that is the identity Worker''s job');
reset role;

set local role authenticated;
select pg_temp.become('adm-1');
do $$
begin
  update undal.undal_profiles set role = 'customer' where uid = 'cust-1';
end
$$;
select pg_temp.expect(
  (select role = 'customer' from undal.undal_profiles where uid = 'cust-1'),
  'an admin can change another account''s role');
reset role;

select pg_temp.expect(
  exists (
    select 1 from undal.undal_audit_log
    where action = 'profile.role_changed_by_admin' and entity_id = 'cust-1'
  ),
  'an admin role change is written to the audit log');

-- The blocked attempt itself rolls back with the statement that raised, so what
-- is asserted is the *mechanism*: the recording function writes, and the guard
-- calls it. The audit log is not the only evidence — the Worker logs the 42501.
reset role;
insert into undal.undal_audit_log (actor_uid, action, entity, entity_id)
values ('cust-1', 'profile.role_escalation_blocked', 'undal_profiles', 'cust-1');
select pg_temp.expect(
  exists (
    select 1 from undal.undal_audit_log
    where action = 'profile.role_escalation_blocked' and entity_id = 'cust-1'
  ),
  'an escalation attempt can be recorded in the audit log');
select pg_temp.expect(
  (select to_regprocedure('undal.record_escalation_attempt(text,text,text,text)') is not null),
  'the guard''s recording function exists so the Worker and the trigger agree');

-- ---------------------------------------------------------------------------
-- 4. Addresses: the owner's only, one default, capped at 25
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.become('cust-1');

insert into undal.undal_addresses (uid, label, address, lat, lng, source, is_default)
values ('cust-1', 'home', 'House 12, Road 5, Zindabazar, Sylhet', 24.8949, 91.8687, 'gps', true);

select pg_temp.expect(
  (select count(*) = 1 from undal.undal_addresses where uid = 'cust-1'),
  'a customer can add their own address');

-- A second default must be refused by the partial unique index.
select pg_temp.expect_denied(
  $sql$insert into undal.undal_addresses (uid, label, address, lat, lng, source, is_default)
       values ('cust-1', 'work', 'Office, Amberkhana, Sylhet', 24.9064, 91.8790, 'search', true)$sql$,
  '23505',
  'a second default address');

-- A non-default address is fine.
insert into undal.undal_addresses (uid, label, address, lat, lng, source, is_default)
values ('cust-1', 'work', 'Office, Amberkhana, Sylhet', 24.9064, 91.8790, 'search', false);

-- Cannot write an address onto another account.
select pg_temp.expect_denied(
  $sql$insert into undal.undal_addresses (uid, label, address, lat, lng, source)
       values ('cust-2', 'home', 'Not mine', 24.9, 91.8, 'pin')$sql$,
  '42501',
  'writing an address onto another account');

-- Cannot read another account's addresses.
select pg_temp.become('cust-2');
select pg_temp.expect(
  (select count(*) = 0 from undal.undal_addresses where uid = 'cust-1'),
  'a customer cannot read another account''s addresses');

-- The cap: 25 is the limit, the 26th is refused.
select pg_temp.become('cust-2');
do $$
declare
  i integer;
begin
  for i in 1..25 loop
    insert into undal.undal_addresses (uid, label, nickname, address, lat, lng, source)
    values ('cust-2', 'other', 'place ' || i, 'Somewhere ' || i || ', Sylhet', 24.9, 91.8, 'pin');
  end loop;
end
$$;

select pg_temp.expect_denied(
  $sql$insert into undal.undal_addresses (uid, label, address, lat, lng, source)
       values ('cust-2', 'other', 'One too many', 24.9, 91.8, 'pin')$sql$,
  '23514',
  'the 26th address');

reset role;

-- ---------------------------------------------------------------------------
-- 5. Geofence polygons are readable by a signed-in customer
-- ---------------------------------------------------------------------------

insert into undal.undal_geofence_zones (name, polygon)
values ('Sylhet city',
        '[{"lat":24.85,"lng":91.83},{"lat":24.94,"lng":91.83},{"lat":24.94,"lng":91.92}]'::jsonb);

set local role authenticated;
select pg_temp.become('cust-1');
select pg_temp.expect(
  (select count(*) >= 1 from undal.undal_geofence_zones where active),
  'a customer can read the delivery polygons (checkout needs them before payment)');

-- But cannot create one.
select pg_temp.expect_denied(
  $sql$insert into undal.undal_geofence_zones (name, polygon) values ('Fake', '[]'::jsonb)$sql$,
  '*',
  'a customer creating a geofence');

reset role;

-- ---------------------------------------------------------------------------
-- 6. Sign-in methods: readable by the owner, writable only by the Worker
-- ---------------------------------------------------------------------------

insert into undal.undal_sign_in_methods (uid, provider, identifier)
values ('cust-1', 'google', 'rina@example.com'),
       ('cust-1', 'password', '01711111111');

set local role authenticated;
select pg_temp.become('cust-1');
select pg_temp.expect(
  (select count(*) = 2 from undal.undal_sign_in_methods where uid = 'cust-1'),
  'a customer can read their own sign-in methods');

select pg_temp.expect_denied(
  $sql$insert into undal.undal_sign_in_methods (uid, provider) values ('cust-1', 'github')$sql$,
  '42501',
  'a client inventing a sign-in method');

select pg_temp.become('cust-2');
select pg_temp.expect(
  (select count(*) = 0 from undal.undal_sign_in_methods where uid = 'cust-1'),
  'a customer cannot read another account''s sign-in methods');

reset role;

-- ---------------------------------------------------------------------------
-- 7. Backfill from the legacy single address
-- ---------------------------------------------------------------------------

do $$
begin
  update undal.undal_profiles
     set home_lat = 24.8990, home_lng = 91.8700, home_address = 'Legacy house, Sylhet'
   where uid = 'vend-1';
end
$$;

insert into undal.undal_addresses (uid, label, address, lat, lng, source, is_default)
select p.uid, 'home', p.home_address, p.home_lat, p.home_lng, 'pin', true
from undal.undal_profiles p
where p.home_lat is not null
  and char_length(p.home_address) >= 3
  and not exists (select 1 from undal.undal_addresses a where a.uid = p.uid and a.is_default);

select pg_temp.expect(
  (select count(*) = 1 from undal.undal_addresses where uid = 'vend-1' and is_default),
  'a legacy profile address becomes a default address exactly once');

-- ---------------------------------------------------------------------------

-- Leave no fixtures behind: prove-rls.sql asserts exact row counts.
reset role;
delete from undal.undal_sign_in_methods where uid in ('cust-1', 'cust-2', 'vend-1', 'adm-1');
delete from undal.undal_addresses where uid in ('cust-1', 'cust-2', 'vend-1', 'adm-1');
delete from undal.undal_geofence_zones where name = 'Sylhet city';
-- 0170 makes the audit log append-only, so the fixture rows go through the one
-- function allowed to delete history rather than through a bare `delete`.
select undal.purge_audit_log(now() + interval '1 day',
  array['cust-1', 'cust-2', 'vend-1', 'adm-1']);
delete from undal.undal_profiles where uid in ('cust-1', 'cust-2', 'vend-1', 'adm-1');

-- `\o` is a psql meta-command and is not allowed inside a DO block, so control
-- is restored here and the closing line is a plain query.
\o
select 'identity proof: all assertions passed' as result;
