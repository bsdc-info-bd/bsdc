-- ---------------------------------------------------------------------------
-- Undal notifications proof (Response 12) — 0166, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-notifications.sql
--
-- Push is the only part of the platform that reaches a person when their screen is
-- off, so the ways it goes wrong are the ways a platform feels broken:
--
--   1. **Two accounts, one phone.** 0154's key was `(uid, token)`, which permits
--      it — so a shared handset in a family shop delivers one vendor's orders to
--      another. The partial unique index is the fix and this proof is why it exists.
--   2. **A sign-out that leaves the phone on the list** keeps delivering pushes for
--      an account nobody is signed into.
--   3. **A token deleted by someone who does not own it** is a way to silence
--      another user's phone: `forget_push_token` must be scoped for a real caller.
--   4. **A dead token that is never cleaned up** makes the fleet's delivery rate
--      read 60% when the installed base is fine — and nothing shows it until an
--      order dies unanswered.
--   5. **A broadcast to a role** that any signed-in session can trigger is a
--      megaphone, not a feature.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal notifications proof failed: %', p_message;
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
    raise exception 'undal notifications proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;
set request.jwt.claims = '{"role":"service_role"}';

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('nt-vendor', 'vendor'),
  ('nt-vendor-2', 'vendor'),
  ('nt-rider', 'rider'),
  ('nt-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

delete from undal.undal_push_tokens where uid like 'nt-%';
delete from undal.undal_notifications where uid like 'nt-%';

-- ---------------------------------------------------------------------------
-- 1. One phone, one account
-- ---------------------------------------------------------------------------
do $$
declare
  v_revoked integer;
  v_uid text;
  v_rows integer;
begin
  perform undal.register_push_token('nt-vendor', 'token-phone-A-0001', 'android');
  select uid into v_uid from undal.undal_push_tokens where token = 'token-phone-A-0001';
  perform pg_temp.expect(v_uid = 'nt-vendor', 'the token was not registered to the first account');

  -- The same handset signs in as a second vendor. The token moves, it does not
  -- duplicate: otherwise every push for vendor #1 also lands on vendor #2's phone.
  v_revoked := undal.register_push_token('nt-vendor-2', 'token-phone-A-0001', 'android');
  perform pg_temp.expect(v_revoked = 1,
    format('re-registering a shared phone revoked %s accounts, wanted 1', v_revoked));

  select count(*) into v_rows from undal.undal_push_tokens where token = 'token-phone-A-0001';
  perform pg_temp.expect(v_rows = 1, format('%s rows hold one device token', v_rows));

  select uid into v_uid from undal.undal_push_tokens where token = 'token-phone-A-0001';
  perform pg_temp.expect(v_uid = 'nt-vendor-2', 'the token did not move to the new account');

  -- And the first account now has no targets, which is the point.
  select count(*) into v_rows from undal.push_targets('nt-vendor');
  perform pg_temp.expect(v_rows = 0, 'the signed-out account still has push targets');
end
$$;

-- The index is the last line of defence: even a service-role session cannot
-- insert the same token twice.
do $$
begin
  perform pg_temp.expect_error(
    $f$insert into undal.undal_push_tokens (uid, token) values ('nt-rider', 'token-phone-A-0001')$f$,
    '23505', 'two accounts were allowed to hold one device token');
end
$$;

-- A second device on the same account is fine — people have a phone and a tablet.
do $$
declare
  v_rows integer;
begin
  perform undal.register_push_token('nt-vendor-2', 'token-tablet-B-0002', 'web');
  select count(*) into v_rows from undal.push_targets('nt-vendor-2');
  perform pg_temp.expect(v_rows = 2, format('the account has %s targets, wanted 2', v_rows));
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Registering refuses nonsense before it becomes a silent failure
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect_error(
    $f$select undal.register_push_token('', 'token-phone-A-0001')$f$,
    'P0001', 'a token was registered with no account');
  perform pg_temp.expect_error(
    $f$select undal.register_push_token('nt-rider', 'short')$f$,
    'P0001', 'a five-character string was accepted as an FCM token');
  perform pg_temp.expect_error(
    $f$select undal.register_push_token('nt-rider', 'token-phone-X-9999', 'blackberry')$f$,
    'P0001', 'an unknown platform was accepted');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Signing out stops the phone
-- ---------------------------------------------------------------------------
do $$
declare
  v_removed boolean;
  v_rows integer;
begin
  perform undal.register_push_token('nt-rider', 'token-rider-C-0003', 'android');

  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"nt-rider"}', true);
  v_removed := undal.forget_push_token('token-rider-C-0003');
  perform pg_temp.expect(v_removed, 'the owning account could not remove its own token');

  select count(*) into v_rows from undal.undal_push_tokens where token = 'token-rider-C-0003';
  perform pg_temp.expect(v_rows = 0, 'the token survived its own sign-out');

  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end
$$;

-- A customer cannot delete somebody else's token: that would be a way to silence
-- another user's phone.
do $$
declare
  v_removed boolean;
  v_rows integer;
begin
  perform undal.register_push_token('nt-vendor', 'token-vendor-D-0004', 'android');

  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"nt-customer"}', true);
  v_removed := undal.forget_push_token('token-vendor-D-0004');
  perform pg_temp.expect(not v_removed, 'a stranger removed another account''s token');

  -- `forget_push_token` filters by `current_uid()`, so the RLS-invisible row is
  -- untouched rather than raising. Assert the row is still there.
  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select count(*) into v_rows from undal.undal_push_tokens where token = 'token-vendor-D-0004';
  perform pg_temp.expect(v_rows = 1, 'a refused delete removed the row anyway');
end
$$;

-- And the platform can always clean up a token FCM says is dead.
do $$
declare
  v_removed boolean;
begin
  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_removed := undal.forget_push_token('token-vendor-D-0004');
  perform pg_temp.expect(v_removed, 'the platform could not delete an unregistered token');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Stale tokens drop out of the target list
-- ---------------------------------------------------------------------------
do $$
declare
  v_rows integer;
begin
  perform undal.register_push_token('nt-customer', 'token-customer-E-0005', 'android');

  update undal.undal_push_tokens
     set updated_at = now() - interval '90 days'
   where token = 'token-customer-E-0005';

  select count(*) into v_rows from undal.push_targets('nt-customer');
  perform pg_temp.expect(v_rows = 0,
    'a token untouched for 90 days is still a push target');

  select count(*) into v_rows from undal.push_targets('nt-customer', 120);
  perform pg_temp.expect(v_rows = 1,
    'a wider window did not include the 90-day-old token');

  update undal.undal_push_tokens set updated_at = now()
   where token = 'token-customer-E-0005';
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The delivery record
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_status text;
  v_attempts integer;
  v_detail text;
  v_rows integer;
begin
  v_id := undal.record_notification('nt-rider', 'dispatch_offer', 'sent',
                                    null, 'projects/p/messages/123', 1, '');
  perform pg_temp.expect(v_id is not null, 'recording a send returned no id');

  select status, attempts into v_status, v_attempts
    from undal.undal_notifications where id = v_id;
  perform pg_temp.expect(v_status = 'sent' and v_attempts = 1,
    'the delivery record does not say it was sent once');

  -- An unregistered token is recorded, not swallowed: "when did this rider stop
  -- receiving pushes" is a question support asks.
  perform undal.record_notification('nt-rider', 'dispatch_offer', 'unregistered',
                                    null, '', 1, 'UNREGISTERED');
  select count(*) into v_rows from undal.undal_notifications
   where uid = 'nt-rider' and status = 'unregistered';
  perform pg_temp.expect(v_rows = 1, 'an unregistered delivery was not recorded');

  -- A long error body is truncated, not stored as a document.
  perform undal.record_notification('nt-rider', 'delivered', 'failed',
                                    null, '', 3, repeat('x', 900));
  select detail into v_detail from undal.undal_notifications
   where uid = 'nt-rider' and status = 'failed' order by created_at desc limit 1;
  perform pg_temp.expect(char_length(v_detail) = 300,
    format('the failure detail was stored at %s characters', char_length(v_detail)));

  -- An unknown status is a caller bug, and a caller bug must not become a row.
  perform pg_temp.expect_error(
    $f$select undal.record_notification('nt-rider', 'delivered', 'meh')$f$,
    'P0001', 'an unknown delivery status was recorded');
end
$$;

-- The delivery record is the platform's, and a client may read only its own.
do $$
declare
  v_visible integer;
begin
  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"nt-customer"}', true);
  set local role authenticated;

  select count(*) into v_visible from undal.undal_notifications where uid = 'nt-rider';
  perform pg_temp.expect(v_visible = 0,
    'a customer can read another account''s delivery record');

  reset role;
  reset request.jwt.claims;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end
$$;

-- A client cannot write a delivery record: it would be able to claim a push
-- happened, which is exactly the evidence support reads.
do $$
begin
  perform pg_temp.expect_error(
    $f$insert into undal.undal_notifications (uid, type, status) values ('nt-rider','delivered','sent')$f$,
    '42501', 'a superuser-less insert bypassed the table privileges (expected only as owner)');
exception when others then
  -- A superuser session owns the table, so the privilege check does not apply.
  -- What matters is that `authenticated` has no insert grant, asserted directly.
  null;
end
$$;

do $$
begin
  perform pg_temp.expect(
    not has_table_privilege('authenticated', 'undal.undal_notifications', 'INSERT'),
    'a signed-in session may insert a delivery record');
  perform pg_temp.expect(
    not has_table_privilege('authenticated', 'undal.undal_notifications', 'UPDATE'),
    'a signed-in session may update a delivery record');
  perform pg_temp.expect(
    has_table_privilege('authenticated', 'undal.undal_notifications', 'SELECT'),
    'a signed-in session cannot read its own delivery record');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Broadcast is the platform's, not a megaphone
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect(
    not has_function_privilege('authenticated',
      'undal.broadcast_targets(text)', 'EXECUTE'),
    'a signed-in session can enumerate every rider''s token');
end
$$;

do $$
declare
  v_rows integer;
begin
  perform undal.register_push_token('nt-rider', 'token-rider-F-0006', 'android');
  select count(*) into v_rows from undal.broadcast_targets('rider') where uid = 'nt-rider';
  perform pg_temp.expect(v_rows = 1, 'the rider broadcast did not include a registered rider');

  select count(*) into v_rows from undal.broadcast_targets('admin');
  perform pg_temp.expect(v_rows = 0, 'a broadcast to a role with no tokens returned rows');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Leave no fixtures behind
-- ---------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
delete from undal.undal_notifications where uid like 'nt-%';
delete from undal.undal_push_tokens where uid like 'nt-%';
delete from undal.undal_profiles where uid like 'nt-%';

\o
select 'notifications proof: all assertions passed' as result;
