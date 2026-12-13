-- Scratch-only proof. Run with psql -v ON_ERROR_STOP=1 --single-transaction.
-- Fixtures are rolled back explicitly, including when psql succeeds.
\set ON_ERROR_STOP on
set search_path = undal, public, extensions, pg_temp;
create function pg_temp.expect(ok boolean, message text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'governance audit proof: %', message; end if;
end $$;
create function pg_temp.denied(sql text, expected text) returns void language plpgsql as $$
declare state text;
begin
  begin execute sql; exception when others then state := sqlstate; end;
  if state is distinct from expected then
    raise exception 'governance audit proof: expected %, got %', expected, coalesce(state, 'success');
  end if;
end $$;
insert into undal.undal_staff (uid, role, display_name, totp_secret, totp_confirmed_at)
values ('proof-gov-finance', 'finance', 'Proof Finance', 'JBSWY3DPEHPK3PXP', null),
       ('proof-gov-compliance', 'compliance', 'Proof Compliance', 'JBSWY3DPEHPK3PXP', null);

select pg_temp.expect(not has_function_privilege('anon', 'undal.confirm_totp(text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'undal.confirm_totp(text,boolean)', 'execute')
  and has_function_privilege('service_role', 'undal.confirm_totp(text,boolean)', 'execute'),
  'only the service can assert code verification');
select pg_temp.expect(undal.confirm_totp('proof-gov-finance', false) = false, 'false code');
select pg_temp.expect(not exists (select 1 from undal.undal_audit_log where actor_uid = 'proof-gov-finance'),
  'false code must not record a confirmation');
select pg_temp.expect(undal.confirm_totp('proof-gov-finance', true), 'successful confirmation');
select pg_temp.expect(exists (select 1 from undal.undal_audit_log
  where actor_uid = 'proof-gov-finance' and action = 'staff.mfa_confirmed' and entity = 'undal_staff'
    and entity_id = 'proof-gov-finance' and before = '{}'::jsonb and after = '{}'::jsonb),
  'confirmation must have an attributable audit row without the secret');

select set_config('request.jwt.claims', '{"sub":"proof-gov-compliance","role":"authenticated"}', true);
select pg_temp.expect(undal.log_read('proof_resource', 'target', array['field'], 'review') is not null,
  'a read with an actor must be recorded');
select pg_temp.expect(exists (select 1 from undal.undal_read_audit
  where actor_uid = 'proof-gov-compliance' and actor_role = 'compliance' and resource = 'proof_resource'),
  'read audit must identify the actor and staff role');
select pg_temp.denied($sql$ update undal.undal_read_audit set reason = 'edited' where resource = 'proof_resource' $sql$, '42501');
select pg_temp.denied($sql$ delete from undal.undal_read_audit where resource = 'proof_resource' $sql$, '42501');
select pg_temp.expect(undal.has_scope('payouts.read') and not undal.has_scope('payouts.approve'),
  'compliance must have read-only payout scope');
select pg_temp.denied($sql$ select undal.raise_payout('rider', 'payee', array[gen_random_uuid()], 'bkash', '', 'proof-gov-compliance') $sql$, '42501');
select pg_temp.expect(not has_function_privilege('authenticated', 'undal.raise_payout(text,text,uuid[],text,text,text)', 'execute')
  and has_function_privilege('service_role', 'undal.raise_payout(text,text,uuid[],text,text,text)', 'execute'),
  'payout request RPC must remain service-only');
select set_config('request.jwt.claims', '', true);
select pg_temp.denied($sql$ select undal.log_read('proof_resource') $sql$, '42501');
delete from undal.undal_staff where uid in ('proof-gov-finance', 'proof-gov-compliance');
rollback;
