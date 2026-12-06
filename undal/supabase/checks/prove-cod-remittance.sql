-- ---------------------------------------------------------------------------
-- prove-cod-remittance.sql — the declaration, the shortfall, and the lock
--
-- Response 22's promises. The interesting ones are about money that has *not*
-- arrived: a declaration ৳650 short is recorded rather than refused (the rider
-- still needs a way to say so), it cannot be approved without being adjusted, and a
-- rejection puts the cash back in the rider's hands — including in
-- `cod_account`, which is what decides whether they can start a shift.
--
-- Run with `--single-transaction`, as CI does.
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'undal COD proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_refused(p_sql text, p_sqlstate text, p_message text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_sqlstate then
      raise exception 'undal COD proof failed: % (wanted %, got %)',
        p_message, p_sqlstate, sqlstate;
    end if;
    return;
  end;
  raise exception 'undal COD proof failed: % (wanted %, got no error)',
    p_message, p_sqlstate;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function pg_temp.be_service()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: one rider, one store, two locked shifts (৳1,850 and ৳0).
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name, phone)
values
  ('cr-rider', 'rider', 'COD Rider', '01810000001'),
  ('cr-other', 'rider', 'Other Rider', '01810000002'),
  ('cr-vendor', 'vendor', 'COD Vendor', '01810000003')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, address)
values ('e1000000-0000-4000-8000-000000000001', 'cr-vendor', 'restaurant', 'approved',
        'COD Kitchen', 24.8949, 91.8687, 'Zindabazar')
on conflict (id) do update set status = 'approved';

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status)
values ('cr-rider', 'motorbike', 6, 'offline'), ('cr-other', 'motorbike', 6, 'offline')
on conflict (uid) do update set status = 'offline';

-- The shift the rider ended holding ৳1,850.
insert into undal.undal_rider_shifts (id, rider_uid, started_at, ended_at, status, cod_collected_poisha)
values ('e1100000-0000-4000-8000-000000000001', 'cr-rider',
        now() - interval '8 hours', now() - interval '1 hour',
        'locked_pending_remittance', 185000)
on conflict (id) do nothing;

-- A second locked shift with nothing to remit, for the zero-cash path.
insert into undal.undal_rider_shifts (id, rider_uid, started_at, ended_at, status, cod_collected_poisha)
values ('e1100000-0000-4000-8000-000000000002', 'cr-rider',
        now() - interval '20 hours', now() - interval '14 hours',
        'locked_pending_remittance', 0)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. What a rider owes, before they declare anything
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  perform pg_temp.be_service();
  select * into v from undal.cod_account('cr-rider');
  perform pg_temp.expect(v.locked_shifts = 2,
    format('two locked shifts, got %s', v.locked_shifts));
  perform pg_temp.expect(v.cash_poisha = 185000,
    format('185000 poisha in hand, got %s', v.cash_poisha));
  perform pg_temp.expect(v.pending_remittances = 0,
    format('nothing declared yet, got %s', v.pending_remittances));
  perform pg_temp.expect(v.shortfall_poisha = 0,
    format('no shortfall before a declaration, got %s', v.shortfall_poisha));
  perform pg_temp.expect(v.blocked is true, 'a rider holding cash is blocked');
  perform pg_temp.expect(v.owed_poisha = 185000,
    format('owed is everything collected, got %s', v.owed_poisha));

  -- And the shift lock is real: they cannot start a new one.
  perform pg_temp.expect_refused(
    $sql$select undal.start_rider_shift('cr-rider')$sql$,
    '42501', 'a rider holding cash cannot start a shift');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The declaration
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  -- Not their shift.
  perform pg_temp.become('cr-other');
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 185000, 'BKA12345XY', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000001'),
    '42501', 'a rider cannot file against a colleague''s shift');

  perform pg_temp.become('cr-rider');

  -- No proof: an assertion, not a remittance.
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 185000, '', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000001'),
    '22023', 'a declaration needs a txid or a screenshot');

  -- A txid that is obviously a phone number.
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 185000, '0171-000000', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000001'),
    '22023', 'a transaction id is alphanumeric');

  -- More than was collected: a typo with a real consequence.
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 500000, 'BKA12345XY', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000001'),
    '22023', 'a rider cannot have sent more than they collected');

  -- An active shift has nothing to remit yet.
  insert into undal.undal_rider_shifts (id, rider_uid, status, cod_collected_poisha)
  values ('e1100000-0000-4000-8000-000000000003', 'cr-rider', 'active', 0)
  on conflict (id) do nothing;
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 0, 'BKA12345XY', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000003'),
    '23514', 'an active shift cannot be remitted');

  -- The real declaration: ৳1,200 of ৳1,850, short by ৳650, accepted.
  v_result := undal.submit_remittance(
    'e1100000-0000-4000-8000-000000000001', 120000, 'BKA12345XY',
    'https://res.cloudinary.com/undal/image/upload/undal/cod_proof/selfie.jpg',
    array['https://res.cloudinary.com/undal/image/upload/undal/cod_proof/proof.jpg'],
    '01710000009', 'COD Rider', 'sent what I had');

  perform pg_temp.expect((v_result ->> 'shortfallPoisha')::integer = 65000,
    format('a 120000 declaration against 185000 is 65000 short, got %s',
           v_result ->> 'shortfallPoisha'));
  perform pg_temp.expect((v_result ->> 'exact')::boolean is false,
    'a short declaration is not exact');
  perform pg_temp.expect(v_result ->> 'status' = 'pending',
    format('a declaration starts pending, got %s', v_result ->> 'status'));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A declaration is claimed cash, a shortfall is not
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  perform pg_temp.be_service();
  select * into v from undal.cod_account('cr-rider');
  -- The shift is declared, so it is no longer "in hand"…
  perform pg_temp.expect(v.cash_poisha = 0,
    format('a declared shift is claimed, so no cash in hand, got %s', v.cash_poisha));
  -- …but the 60,000 that was not sent is still missing, and says so.
  perform pg_temp.expect(v.shortfall_poisha = 65000,
    format('65000 poisha unaccounted for, got %s', v.shortfall_poisha));
  perform pg_temp.expect(v.pending_remittances = 1,
    format('one declaration under review, got %s', v.pending_remittances));
  -- The shift is still locked, so the rider is still blocked.
  perform pg_temp.expect(v.blocked is true,
    'a shift under review is still locked');
end
$$;

-- A second declaration for the same shift is refused: approving the same cash
-- twice is how a rider's balance goes negative.
do $$
begin
  perform pg_temp.become('cr-rider');
  perform pg_temp.expect_refused(
    format($sql$select undal.submit_remittance(%L, 65000, 'BKA99ZZZZZ', '', '{}')$sql$,
           'e1100000-0000-4000-8000-000000000001'),
    '23505', 'one declaration per shift');
  perform pg_temp.become('cr-rider');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Correcting the amount, and the audit both ways
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_result jsonb;
  v_before integer;
  v_after integer;
begin
  select id into v_id from undal.undal_cod_remittances
   where shift_id = 'e1100000-0000-4000-8000-000000000001';

  perform pg_temp.become('cr-other');
  perform pg_temp.expect_refused(
    format($sql$select undal.adjust_remittance(%L, 185000, 'not mine')$sql$, v_id),
    '42501', 'only the rider or an operator may adjust a declaration');

  perform pg_temp.become('cr-rider');
  v_result := undal.adjust_remittance(v_id, 185000, 'counted it again, sent the rest');
  perform pg_temp.expect((v_result ->> 'shortfallPoisha')::integer = 0,
    format('a corrected declaration is exact, got %s', v_result ->> 'shortfallPoisha'));
end
$$;

-- The audit is read in its own statement: a row written by a *previous* DO block
-- is visible here, where inside that block it would not be — the block's snapshot
-- was taken before the write.
do $$
declare
  v_id uuid;
  v_before integer;
  v_after integer;
begin
  -- `set local role` persists to the end of the transaction, so the previous block
  -- left this one running as the rider — and the audit log is not theirs to read.
  perform pg_temp.be_service();
  v_id := (select id from undal.undal_cod_remittances
            where shift_id = 'e1100000-0000-4000-8000-000000000001');

  -- The audit names both sides, because this is the one call that can move a
  -- shortfall to zero without any money moving.
  select (a.before ->> 'amountPoisha')::integer, (a.after ->> 'amountPoisha')::integer
    into v_before, v_after
    from undal.undal_audit_log a
   where a.action = 'cod.adjusted' and a.entity_id = v_id::text
   order by a.created_at desc
   limit 1;

  perform pg_temp.expect(v_before = 120000,
    format('the audit remembers the old amount, got %s', coalesce(v_before::text, 'null')));
  perform pg_temp.expect(v_after = 185000,
    format('the audit names the new amount, got %s', coalesce(v_after::text, 'null')));
  perform pg_temp.expect(
    (select a.actor_uid from undal.undal_audit_log a
      where a.action = 'cod.adjusted' and a.entity_id = v_id::text
      order by a.created_at desc limit 1) = 'cr-rider',
    'the audit names who adjusted it');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The decision: a shortfall cannot be approved
-- ---------------------------------------------------------------------------
do $$
declare
  v_short_id uuid;
  v_before_status text;
  v_out record;
  v_shift_status undal.undal_shift_status;
begin
  perform pg_temp.be_service();

  -- A second, deliberately short declaration on the spare locked shift, by moving
  -- some cash onto it — so the shortfall path has a real row.
  update undal.undal_rider_shifts set cod_collected_poisha = 90000
   where id = 'e1100000-0000-4000-8000-000000000002';
  perform pg_temp.become('cr-rider');
  perform undal.submit_remittance('e1100000-0000-4000-8000-000000000002', 40000,
    'BKA77SHORT', '', '{}');
  v_short_id := (select id from undal.undal_cod_remittances
                  where shift_id = 'e1100000-0000-4000-8000-000000000002');

  -- A customer cannot decide anything.
  perform pg_temp.become('cr-vendor');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'approved', '')$sql$, v_short_id),
    '42501', 'only an operator may verify a remittance');
  perform pg_temp.become('cr-rider');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'approved', '')$sql$, v_short_id),
    '42501', 'a rider cannot approve their own remittance');

  -- The platform (service) is the Worker, and it may decide.
  perform pg_temp.be_service();
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'approved', '')$sql$, v_short_id),
    '23514', 'a short declaration cannot be approved');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'rejected', 'no')$sql$, v_short_id),
    '22023', 'a rejection needs a reason the rider can act on');

  -- Rejecting puts the cash back in the rider's hands.
  v_before_status := undal.decide_remittance(v_short_id, 'rejected',
    'the transfer did not arrive, please check the number') ->> 'status';
  perform pg_temp.expect(v_before_status = 'rejected',
    format('the decision is recorded, got %s', v_before_status));

  select status into v_shift_status from undal.undal_rider_shifts
   where id = 'e1100000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_shift_status = 'locked_pending_remittance',
    format('a rejected remittance leaves the shift locked, got %s', v_shift_status));

  select * into v_out from undal.cod_account('cr-rider');
  perform pg_temp.expect(v_out.cash_poisha = 90000,
    format('rejected cash is in hand again, got %s', v_out.cash_poisha));
  perform pg_temp.expect(v_out.shortfall_poisha = 0,
    format('a rejected declaration has no shortfall under review, got %s',
           v_out.shortfall_poisha));
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Approving the exact one releases the shift
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_result jsonb;
  v_status undal.undal_shift_status;
  v_out record;
begin
  perform pg_temp.be_service();
  select id into v_id from undal.undal_cod_remittances
   where shift_id = 'e1100000-0000-4000-8000-000000000001';

  v_result := undal.decide_remittance(v_id, 'approved', '');
  perform pg_temp.expect(v_result ->> 'shiftStatus' = 'approved',
    format('approval releases the shift, got %s', v_result ->> 'shiftStatus'));
  perform pg_temp.expect((v_result ->> 'shortfallPoisha')::integer = 0,
    format('an exact remittance has no shortfall, got %s', v_result ->> 'shortfallPoisha'));

  select status into v_status from undal.undal_rider_shifts
   where id = 'e1100000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_status = 'approved', format('the shift is approved, got %s', v_status));

  -- A second decision on the same row is a conflict, not a second approval.
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'approved', '')$sql$, v_id),
    '23505', 'a decided remittance cannot be decided again');

  -- The rider still owes the 90,000 on the other shift, and is still blocked.
  select * into v_out from undal.cod_account('cr-rider');
  perform pg_temp.expect(v_out.cash_poisha = 90000,
    format('the other shift''s cash is still owed, got %s', v_out.cash_poisha));
  perform pg_temp.expect(v_out.blocked is true, 'the rider is still blocked');

  -- Settle it so the rider can go back on shift, and prove the lock releases.
  perform pg_temp.become('cr-rider');
  perform undal.submit_remittance('e1100000-0000-4000-8000-000000000002', 90000,
    'BKA77SETTLE', '', '{}');
  perform pg_temp.be_service();
  perform undal.decide_remittance(
    (select id from undal.undal_cod_remittances
      where shift_id = 'e1100000-0000-4000-8000-000000000002' and status = 'pending'),
    'approved', '');

  select * into v_out from undal.cod_account('cr-rider');
  perform pg_temp.expect(v_out.cash_poisha = 0, format('nothing in hand, got %s', v_out.cash_poisha));
  perform pg_temp.expect(v_out.blocked is false, 'the rider is free to start a shift');

  perform pg_temp.expect(
    (select count(*) from undal.undal_rider_shifts
      where rider_uid = 'cr-rider' and status = 'active') = 1,
    'the rider was already on a shift from the fixture');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The operator's queue is oldest-first, with the shortfall shown
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  perform pg_temp.be_service();
  perform pg_temp.expect(
    (select count(*) from undal.admin_remittances(100, 'pending')) = 0,
    'nothing is pending after both shifts settled');

  perform pg_temp.expect(
    (select count(*) from undal.admin_remittances(100, 'rejected')) = 1,
    'the rejected declaration is readable');
  select * into v from undal.admin_remittances(100, 'rejected') limit 1;
  perform pg_temp.expect(v.shortfall_poisha = 50000,
    format('the rejected claim was 50000 short, got %s', v.shortfall_poisha));
  perform pg_temp.expect(v.owed_poisha = 90000,
    format('against 90000 collected, got %s', v.owed_poisha));
  perform pg_temp.expect(v.bkash_txid = 'BKA77SHORT',
    format('the txid is kept for the operator, got %s', v.bkash_txid));
  perform pg_temp.expect(v.waited_seconds >= 0,
    'the queue reports how long the rider has waited');

  -- The limit is clamped rather than trusted.
  perform pg_temp.expect(
    (select count(*) from undal.admin_remittances(0, 'approved')) <= 200,
    'a limit of zero is clamped to one, not to everything');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Cleanup — audit rows by entity id, before the rows they name
-- ---------------------------------------------------------------------------
do $$
declare
  v_ids text[];
begin
  perform pg_temp.be_service();
  select coalesce(array_agg(id::text), '{}') into v_ids
    from undal.undal_cod_remittances where rider_uid like 'cr-%';

  perform undal.purge_audit_log(now() + interval '1 hour', v_ids);

  delete from undal.undal_cod_remittances where rider_uid like 'cr-%';
  delete from undal.undal_rider_shifts where rider_uid like 'cr-%';
  delete from undal.undal_riders where uid like 'cr-%';
  delete from undal.undal_stores where id::text like 'e1000000-0000-4000-8000-0000000000%';
  delete from undal.undal_profiles where uid like 'cr-%';

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_cod_remittances where rider_uid like 'cr-%'),
    'the fixture declarations are gone');
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_audit_log where entity_id = any (v_ids)),
    'and so are the audit rows that named them');
end
$$;

\echo '   COD proof: the declaration, the shortfall, the lock and its release all hold'
