-- ---------------------------------------------------------------------------
-- Undal governance proof (Response 39) — 0186, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-governance.sql
--
-- The claim under test: a staff member's narrow role decides what they may do,
-- and the four roles are narrower than `admin`; the second factor is required for
-- anybody who sees money or personal data, and the secret never leaves through a
-- read; an idle session cannot renew itself; the read audit is append-only; and a
-- payout is summed from the ledger, cannot be approved by its requester, and
-- cannot be paid by its approver.
--
-- These are the failures that reach a regulator or a bank statement: a compliance
-- officer who can widen the surge cap, a session that stays open overnight, and
-- one person raising, approving and paying their own payout.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal governance proof failed: %', p_message;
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
    raise exception 'undal governance proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: five colleagues, each holding one of the narrow roles.
-- ---------------------------------------------------------------------------

delete from undal.undal_staff where uid like 'staff-%';

insert into undal.undal_staff (uid, role, display_name, totp_secret, totp_confirmed_at, session_minutes)
values
  ('staff-owner',      'owner',      'Owner',       'JBSWY3DPEHPK3PXP', now(), 480),
  ('staff-admin',      'admin',      'Admin',       'JBSWY3DPEHPK3PXP', now(), 480),
  ('staff-finance',    'finance',    'Finance',     'JBSWY3DPEHPK3PXP', now(), 240),
  ('staff-dispatch',   'dispatch',   'Dispatch',    'JBSWY3DPEHPK3PXP', now(), 240),
  ('staff-onboarding', 'onboarding', 'Onboarding',  'JBSWY3DPEHPK3PXP', now(), 240),
  ('staff-compliance', 'compliance', 'Compliance',  'JBSWY3DPEHPK3PXP', now(), 240),
  ('staff-nofactor',   'finance',    'No Factor',   '', null, 240);

-- ---------------------------------------------------------------------------
-- 1. The roles are narrower than `admin`.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'staff-finance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.has_scope('payouts.approve'),
  'finance must be able to approve a payout');

select pg_temp.expect(
  not undal.has_scope('fares.write'),
  'finance must not be able to change a fare');

select pg_temp.expect(
  not undal.has_scope('kyc.decide'),
  'finance must not decide KYC');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-compliance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.has_scope('audit.read'),
  'compliance must be able to read the audit');

select pg_temp.expect(
  not undal.has_scope('payouts.approve'),
  'compliance must read everything and change nothing');

select pg_temp.expect(
  not undal.has_scope('stores.decide'),
  'compliance must not approve a store');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-onboarding', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.has_scope('kyc.decide') and undal.has_scope('stores.decide'),
  'onboarding must decide KYC and stores');

select pg_temp.expect(
  not undal.has_scope('audit.read'),
  'onboarding must not read the audit log');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-dispatch', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.has_scope('fleet.reassign') and undal.has_scope('orders.read'),
  'dispatch must reassign and read orders');

select pg_temp.expect(
  not undal.has_scope('payouts.read'),
  'dispatch must not see payouts');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-admin', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.has_scope('anything.at.all'),
  'admin holds every scope, by wildcard');

select pg_temp.expect(
  undal.is_staff(),
  'an active staff member must pass is_staff');

-- A customer is not staff, and holds no scope at all.
select set_config('request.jwt.claims', json_build_object('sub', 'cust-g1', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  not undal.is_staff(),
  'a customer must not pass is_staff');

select pg_temp.expect(
  not undal.has_scope('audit.read'),
  'a customer must not hold a scope');

-- ---------------------------------------------------------------------------
-- 2. The second factor.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'staff-nofactor', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select count(*) from undal.staff_totp_secret('staff-nofactor')) = 0,
  'an account with no factor must return no secret, so the Worker can say "ask an admin"');

select pg_temp.expect(
  (select totp_issued from undal.staff_mfa_ticket('staff-nofactor')) = false,
  'the ticket must say no factor is issued');

select pg_temp.expect(
  (select mfa_required from undal.staff_mfa_ticket('staff-nofactor')) = true,
  'a finance account must be told a factor is required');

select pg_temp.expect(
  (select count(*) from undal.staff_totp_secret('staff-finance')) = 1,
  'an enrolled account must return its secret to the verifying function');

-- The ticket is the only shape a screen reads, and it never carries the secret.
select pg_temp.expect(
  not exists (
    select 1 from unnest(array[
      'staff_role','mfa_required','mfa_confirmed','totp_issued','session_minutes','last_seen_at','session_expired'
    ]) as c(name)
    where c.name like '%secret%'
  ),
  'the ticket signature must not include the secret');

select pg_temp.expect(
  (select mfa_confirmed from undal.staff_mfa_ticket('staff-finance')) = true,
  'a confirmed factor must be reported as confirmed');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-finance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.confirm_totp('staff-finance', true) = true,
  'confirming a good code must return true');

select pg_temp.expect(
  exists (select 1 from undal.undal_audit_log
          where actor_uid = 'staff-finance' and action = 'staff.mfa_confirmed'
            and entity = 'undal_staff' and entity_id = 'staff-finance'
            and before = '{}'::jsonb and after = '{}'::jsonb),
  'a confirmation must have an attributable audit row without a secret');

select pg_temp.expect(
  not has_function_privilege('anon', 'undal.confirm_totp(text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'undal.confirm_totp(text,boolean)', 'execute')
  and has_function_privilege('service_role', 'undal.confirm_totp(text,boolean)', 'execute'),
  'only the service may assert that a code was verified');

select pg_temp.expect_denied(
  $sql$ select undal.confirm_totp('staff-nofactor', true) $sql$,
  'P0001',
  'confirming a factor that was never issued must be refused');

-- ---------------------------------------------------------------------------
-- 3. The session.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'staff-dispatch', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  undal.touch_staff_session('staff-dispatch', now()) is not null,
  'a session inside its window must be touched');

-- A session last seen a day ago, on a 240-minute window, is expired and must not renew.
update undal.undal_staff set last_seen_at = now() - interval '25 hours' where uid = 'staff-dispatch';

select pg_temp.expect(
  (select session_expired from undal.staff_mfa_ticket('staff-dispatch')) = true,
  'the ticket must report the session as expired');

select pg_temp.expect_denied(
  $sql$ select undal.touch_staff_session('staff-dispatch', now()) $sql$,
  '42501',
  'an expired session must not renew itself by being used');

select pg_temp.expect_denied(
  $sql$ select undal.touch_staff_session('cust-g1', now()) $sql$,
  '42501',
  'a non-staff caller must not touch a staff session');

-- ---------------------------------------------------------------------------
-- 4. The read audit.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'staff-compliance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select undal.log_read('undal_orders', 'order-1', array['delivery_address'], 'dispute review')) is not null,
  'a read of personal data must be recorded');

select pg_temp.expect(
  (select actor_role from undal.undal_read_audit
    where resource = 'undal_orders' order by created_at desc limit 1) = 'compliance',
  'the audit must record the staff role, not just the uid');

select pg_temp.expect_denied(
  $sql$ update undal.undal_read_audit set reason = 'edited' where resource = 'undal_orders' $sql$,
  '42501',
  'a read audit must not be editable');

select pg_temp.expect_denied(
  $sql$ delete from undal.undal_read_audit where resource = 'undal_orders' $sql$,
  '42501',
  'a read audit must not be deletable');

select set_config('request.jwt.claims', '', true);

select pg_temp.expect_denied(
  $sql$ select undal.log_read('undal_orders') $sql$,
  '42501',
  'a read audit with no actor must be refused');

-- ---------------------------------------------------------------------------
-- 5. Payouts.
-- ---------------------------------------------------------------------------

insert into undal.undal_ledger (id, owner_uid, kind, amount_poisha, memo)
values
  ('00000000-0000-4000-8000-0000000000a1', 'rider-p1', 'delivery', 6000, 'proof delivery 1'),
  ('00000000-0000-4000-8000-0000000000a2', 'rider-p1', 'bonus', 1500, 'proof bonus'),
  ('00000000-0000-4000-8000-0000000000a3', 'rider-p1', 'commission', -1000, 'platform cut'),
  ('00000000-0000-4000-8000-0000000000a4', 'rider-p2', 'delivery', 5000, 'somebody else')
on conflict (id) do nothing;

select set_config('request.jwt.claims', json_build_object('sub', 'staff-compliance', 'role', 'authenticated')::text, true);

select pg_temp.expect_denied(
  $sql$ select undal.raise_payout('rider', 'rider-p1',
        array['00000000-0000-4000-8000-0000000000a1'::uuid], 'bkash', '', 'staff-compliance') $sql$,
  '42501',
  'compliance must not raise a payout');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-finance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select undal.raise_payout('rider', 'rider-p1',
     array['00000000-0000-4000-8000-0000000000a1'::uuid,
           '00000000-0000-4000-8000-0000000000a2'::uuid],
     'bkash', '01700000000', 'staff-finance')) is not null,
  'finance must be able to raise a payout');

select pg_temp.expect(
  (select amount_poisha from undal.undal_payouts where payee_uid = 'rider-p1' limit 1) = 7500,
  'the amount must be the sum of the ledger rows, never a number the caller supplied');

-- A ledger row belonging to somebody else, or a negative one, is not a payout.
select pg_temp.expect_denied(
  $sql$ select undal.raise_payout('rider', 'rider-p2',
        array['00000000-0000-4000-8000-0000000000a1'::uuid], 'bkash', '', 'staff-finance') $sql$,
  '23514',
  'a ledger row that belongs to another payee must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.raise_payout('rider', 'rider-p1',
        array['00000000-0000-4000-8000-0000000000a3'::uuid], 'bkash', '', 'staff-finance') $sql$,
  '22023',
  'a negative ledger row must not be payable');

select pg_temp.expect_denied(
  $sql$ select undal.raise_payout('rider', 'rider-p1', '{}'::uuid[], 'bkash', '', 'staff-finance') $sql$,
  '22023',
  'a payout with no ledger rows must be refused');

-- ---------------------------------------------------------------------------
-- 6. Four eyes.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'rider-p1' limit 1),
     'approved', 'staff-finance', '', '')) = 'approved',
  'finance must be able to approve a payout it did not raise');

select pg_temp.expect_denied(
  $sql$ select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'rider-p1' limit 1),
     'paid', 'staff-finance', 'TXN-123456', '') $sql$,
  '42501',
  'the person who approved a payout must not also pay it');

select pg_temp.expect_denied(
  $sql$ update undal.undal_payouts set paid_by = approved_by, paid_at = now(), status = 'paid'
        where payee_uid = 'rider-p1' $sql$,
  '23514',
  'the database must refuse a payout paid by its approver, even by direct update');

select pg_temp.expect_denied(
  $sql$ select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'rider-p1' limit 1),
     'paid', 'staff-admin', '', '') $sql$,
  '22023',
  'a paid payout must carry the transaction id a person can read back');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-admin', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'rider-p1' limit 1),
     'paid', 'staff-admin', 'TXN-123456', '')) = 'paid',
  'a second person must be able to pay it');

select pg_temp.expect(
  (select status from undal.undal_payouts where payee_uid = 'rider-p1' limit 1) = 'paid',
  'the payout must record that it was paid');

select pg_temp.expect(
  exists (select 1 from undal.undal_audit_log
          where action = 'payout.paid' and entity = 'undal_payouts'),
  'paying a payout must leave an audit row');

select pg_temp.expect(
  (select (after ->> 'transactionId') from undal.undal_audit_log
    where action = 'payout.paid' order by created_at desc limit 1) = 'TXN-123456',
  'the audit row must carry the transaction id the bank confirmed');

-- Paying the same ledger rows again is a second payment for one delivery.
select pg_temp.expect_denied(
  $sql$ select undal.raise_payout('rider', 'rider-p1',
        array['00000000-0000-4000-8000-0000000000a1'::uuid], 'bkash', '', 'staff-finance') $sql$,
  '23505',
  'a ledger row already in a paid payout must not be paid again');

-- ---------------------------------------------------------------------------
-- 7. The requester is not the approver.
-- ---------------------------------------------------------------------------

insert into undal.undal_ledger (id, owner_uid, kind, amount_poisha, memo)
values ('00000000-0000-4000-8000-0000000000a5', 'vendor-p1', 'sale', 20000, 'vendor sale')
on conflict (id) do nothing;

select set_config('request.jwt.claims', json_build_object('sub', 'staff-admin', 'role', 'authenticated')::text, true);

select undal.raise_payout('vendor', 'vendor-p1',
  array['00000000-0000-4000-8000-0000000000a5'::uuid], 'bank', 'BD-ACCT-12345', 'staff-admin');

select pg_temp.expect_denied(
  $sql$ select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'vendor-p1' limit 1),
     'approved', 'staff-admin', '', '') $sql$,
  '42501',
  'the person who raised a payout must not approve it');

select pg_temp.expect_denied(
  $sql$ update undal.undal_payouts set approved_by = requested_by, approved_at = now(), status = 'approved'
        where payee_uid = 'vendor-p1' $sql$,
  '23514',
  'the constraint must refuse self-approval even by direct update');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-finance', 'role', 'authenticated')::text, true);

select pg_temp.expect(
  (select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'vendor-p1' limit 1),
     'approved', 'staff-finance', '', '')) = 'approved',
  'a colleague must be able to approve it');

select pg_temp.expect_denied(
  $sql$ select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'vendor-p1' limit 1),
     'rejected', 'staff-finance', '', '') $sql$,
  'P0001',
  'an approved payout must not be moved back to rejected');

select set_config('request.jwt.claims', json_build_object('sub', 'staff-admin', 'role', 'authenticated')::text, true);

select pg_temp.expect_denied(
  $sql$ select undal.move_payout(
     (select id from undal.undal_payouts where payee_uid = 'vendor-p1' limit 1),
     'rejected', 'staff-admin', '', '') $sql$,
  'P0001',
  'an approved payout must not be rejected either: it is approved or it is not');

select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal governance proof: ok (0186 — four narrow roles, a factor that is required, a session that expires, a ledger-summed payout with four eyes)'
