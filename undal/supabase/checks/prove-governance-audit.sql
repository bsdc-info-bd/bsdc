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
-- Reservation uniqueness is enforced for direct writes too, not only an RPC pre-check.
insert into undal.undal_ledger (id, owner_uid, kind, amount_poisha)
values ('92340000-0000-4000-8000-000000000101', 'proof-claim-payee', 'delivery', 100),
       ('92340000-0000-4000-8000-000000000102', 'proof-claim-payee', 'delivery', 200);
insert into undal.undal_payouts (id, payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
values ('92340000-0000-4000-8000-000000000111', 'rider', 'proof-claim-payee', 100,
        array['92340000-0000-4000-8000-000000000101'::uuid], 'proof-gov-finance');
select pg_temp.expect((select payout_id from undal.undal_payout_ledger_claims
  where ledger_id = '92340000-0000-4000-8000-000000000101') = '92340000-0000-4000-8000-000000000111',
  'a pending payout reserves the row');
select pg_temp.denied($sql$ insert into undal.undal_payouts (payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
  values ('rider', 'proof-claim-payee', 100, array['92340000-0000-4000-8000-000000000101'::uuid], 'other') $sql$, '23505');
select pg_temp.denied($sql$ insert into undal.undal_payouts (payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
  values ('rider', 'proof-claim-payee', 200, array['92340000-0000-4000-8000-000000000102'::uuid, '92340000-0000-4000-8000-000000000102'::uuid], 'other') $sql$, '23514');
select pg_temp.denied($sql$ insert into undal.undal_payouts (payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
  values ('rider', 'proof-claim-payee', 200, array[null::uuid], 'other') $sql$, '23514');
select pg_temp.denied($sql$ insert into undal.undal_payouts (payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
  values ('rider', 'proof-claim-payee', 200, array['92340000-0000-4000-8000-000000000199'::uuid], 'other') $sql$, '23503');
update undal.undal_payouts set status = 'rejected' where id = '92340000-0000-4000-8000-000000000111';
select pg_temp.expect(not exists (select 1 from undal.undal_payout_ledger_claims
  where ledger_id = '92340000-0000-4000-8000-000000000101'), 'rejection releases a row');
insert into undal.undal_payouts (id, payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
values ('92340000-0000-4000-8000-000000000112', 'rider', 'proof-claim-payee', 100,
        array['92340000-0000-4000-8000-000000000101'::uuid], 'proof-gov-finance');
select pg_temp.denied($sql$ update undal.undal_payouts set status = 'pending'
  where id = '92340000-0000-4000-8000-000000000111' $sql$, '23505');
select pg_temp.expect((select status from undal.undal_payouts where id = '92340000-0000-4000-8000-000000000111') = 'rejected',
  'a failed reactivation rolls back');
update undal.undal_payouts set status = 'approved', approved_by = 'proof-gov-admin', approved_at = now()
  where id = '92340000-0000-4000-8000-000000000112';
update undal.undal_payouts set status = 'paid', paid_by = 'proof-gov-finance', paid_at = now()
  where id = '92340000-0000-4000-8000-000000000112';
select pg_temp.denied($sql$ delete from undal.undal_payouts where id = '92340000-0000-4000-8000-000000000112' $sql$, '42501');
select pg_temp.denied($sql$ update undal.undal_payouts set amount_poisha = 1 where id = '92340000-0000-4000-8000-000000000112' $sql$, '42501');
select pg_temp.expect(not has_table_privilege('service_role', 'undal.undal_payout_ledger_claims', 'insert')
  and not has_table_privilege('authenticated', 'undal.undal_payout_ledger_claims', 'select'),
  'only the trigger owner can mutate reservations');
-- The surrounding transaction is rolled back, including the permanent paid fixture.
delete from undal.undal_payouts where id = '92340000-0000-4000-8000-000000000111';
delete from undal.undal_ledger where id = '92340000-0000-4000-8000-000000000102';
delete from undal.undal_staff where uid in ('proof-gov-finance', 'proof-gov-compliance');
rollback;
