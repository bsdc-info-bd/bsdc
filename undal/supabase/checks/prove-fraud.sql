-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0200, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-fraud.sql
--
-- The claim: the queue is a list of *findings with evidence*, it never blocks anybody, and it
-- does not manufacture a finding twice. Six sections:
--
--   1. **One open finding per (kind, subject).** A sweep every fifteen minutes produces one row
--      per problem, and a repeat sighting raises the severity instead of adding a row.
--   2. **A finding carries its evidence.** The JSON the detector produced is stored, so a
--      support call next week is answered from what was seen, not from a re-run.
--   3. **The queue is ordered by severity then age**, and says how long each has waited.
--   4. **A decision needs a note in both directions**, and only support may make it.
--   5. **A dismissal is kept**, so a shape dismissed every time can be shown to be a wrong
--      detector rather than a run of innocent people.
--   6. **Nothing here writes to an account's state.** There is no suspend, no block, no role
--      change in this migration: the queue informs a human who acts through existing routes.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal fraud proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is null then
    raise exception 'undal fraud proof failed: % (no error raised)', p_message;
  end if;
end
$$;

create or replace function pg_temp.act_as(p_uid text, p_admin boolean default false)
returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', p_uid,
      'role', 'authenticated',
      'app_metadata', json_build_object('role', case when p_admin then 'admin' else 'customer' end)
    )::text,
    true);
end
$$;

\o

reset role;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('fr-staff', 'admin', 'FR Support'),
  ('fr-customer', 'customer', 'FR Customer')
on conflict (uid) do update set role = excluded.role;

delete from undal.undal_fraud_findings where subject like 'fr-%';

-- ---------------------------------------------------------------------------
-- 1. One open finding per (kind, subject)
-- ---------------------------------------------------------------------------

do $$
declare
  v_first uuid;
  v_second uuid;
begin
  v_first := undal.raise_finding(
    'shared_device', 'fr-device-1', 'watch',
    '3 accounts on one device, ৳300 of invitee credit promised.',
    jsonb_build_object('accounts', 3, 'creditPoisha', 30000));

  -- The same shape and subject again: one row, not two, and the severity is raised.
  v_second := undal.raise_finding(
    'shared_device', 'fr-device-1', 'act',
    '9 accounts on one device, ৳1,400 of invitee credit promised.',
    jsonb_build_object('accounts', 9, 'creditPoisha', 140000));

  perform pg_temp.expect(v_first = v_second, 'a repeat sighting created a second finding');

  perform pg_temp.expect(
    (select count(*) from undal.undal_fraud_findings
      where kind = 'shared_device' and subject = 'fr-device-1') = 1,
    'the queue holds two rows for one problem');

  -- Watch → act is a raise; the evidence is the latest picture.
  perform pg_temp.expect(
    (select severity from undal.undal_fraud_findings where id = v_first) = 'act',
    'a repeat sighting did not raise the severity');

  perform pg_temp.expect(
    (select evidence->>'accounts' from undal.undal_fraud_findings where id = v_first) = '9',
    'the evidence was not refreshed by the repeat sighting');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. A finding carries its evidence
-- ---------------------------------------------------------------------------

do $$
declare
  v_id uuid;
begin
  v_id := undal.raise_finding(
    'cod_shortfall', 'fr-rider-1', 'urgent',
    '৳1,850 of cash collected over 4 shift(s), with no remittance approved.',
    jsonb_build_object(
      'riderUid', 'fr-rider-1', 'shifts', 4, 'collectedPoisha', 185000));

  perform pg_temp.expect(
    (select evidence->>'collectedPoisha' from undal.undal_fraud_findings where id = v_id) = '185000',
    'the finding lost the amount that made it urgent');

  -- A summary with no sentence is refused: "risk 0.8" is not actionable, and neither is "".
  begin
    perform undal.raise_finding('cod_shortfall', 'fr-rider-2', 'watch', 'x', '{}'::jsonb);
    raise exception 'undal fraud proof failed: a one-character summary was accepted';
  exception when check_violation then
    null;
  end;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The queue is ordered by severity, then age
-- ---------------------------------------------------------------------------

do $$
declare
  v_first record;
  v_count integer;
begin
  perform undal.raise_finding('shared_address', 'fr-address-1', 'watch',
    '6 accounts at one address, 2 refunds in 60 days.',
    jsonb_build_object('customers', 6));

  -- Backdate the watch findings so age alone would put them first.
  update undal.undal_fraud_findings
     set detected_at = now() - interval '5 days'
   where subject like 'fr-%' and severity <> 'urgent';

  select count(*) into v_count from undal.fraud_queue(50) where subject like 'fr-%';
  perform pg_temp.expect(v_count >= 3, 'the queue lost a fixture finding');

  -- Severity outranks age: the urgent one from today is first.
  select * into v_first from undal.fraud_queue(50) where subject like 'fr-%' limit 1;
  perform pg_temp.expect(v_first.severity = 'urgent', 'an older watch finding outranked an urgent one');
  perform pg_temp.expect(
    (v_first.subject) = 'fr-rider-1',
    'the urgent finding was not the one about the rider');

  -- And the age is reported, because a queue without it is a queue nobody triages.
  select * into v_first from undal.fraud_queue(50) where subject = 'fr-address-1';
  perform pg_temp.expect(v_first.age_hours >= 100, 'the queue did not report the age of a finding');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A decision needs a note, and only support may make it
-- ---------------------------------------------------------------------------

do $$
declare
  v_id uuid;
begin
  select id into v_id from undal.undal_fraud_findings where subject = 'fr-address-1' limit 1;

  -- A customer cannot decide.
  perform pg_temp.act_as('fr-customer');
  perform pg_temp.expect_denied(
    format('select undal.decide_finding(%L, true, ''looked into it properly'')', v_id),
    'a customer decided a finding');

  -- Support, with a note that says nothing, cannot decide either.
  perform pg_temp.act_as('fr-staff', true);
  perform pg_temp.expect_denied(
    format('select undal.decide_finding(%L, false, ''ok'')', v_id),
    'a two-character note was accepted');

  -- With a real note, the dismissal goes through.
  perform undal.decide_finding(v_id, false, 'a hostel with forty students; the refunds are genuine');
  perform pg_temp.expect(
    (select status from undal.undal_fraud_findings where id = v_id) = 'dismissed',
    'the dismissal did not take');

  -- And a decided finding is final: two operators with the queue open is the normal case.
  perform pg_temp.expect_denied(
    format('select undal.decide_finding(%L, true, ''changing my mind about this one'')', v_id),
    'a decided finding was decided again');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A dismissal is kept, so a wrong detector is visible
-- ---------------------------------------------------------------------------

do $$
declare
  v_history jsonb;
begin
  -- The dismissed finding can be raised again if the behaviour continues: a second look at a
  -- known shape is the point of a queue.
  perform undal.raise_finding('shared_address', 'fr-address-1', 'act',
    '11 accounts at one address, 5 refunds in 60 days.',
    jsonb_build_object('customers', 11, 'refunds', 5));

  perform pg_temp.expect(
    (select count(*) from undal.undal_fraud_findings
      where subject = 'fr-address-1') = 2,
    'a dismissed finding blocked a new one');

  v_history := undal.fraud_history('fr-address-1');
  perform pg_temp.expect((v_history->>'count')::int = 2, 'the history lost a finding');
  perform pg_temp.expect((v_history->>'dismissed')::int = 1, 'the history lost the dismissal');
  perform pg_temp.expect(
    v_history->>'line' ilike '%1 open%' or v_history->>'line' ilike '%open%',
    'the history line did not say one is still open');

  -- A subject nobody has flagged says so, rather than returning an empty object.
  perform pg_temp.expect(
    undal.fraud_history('fr-nobody')->>'line' ilike '%nothing has been flagged%',
    'an unknown subject did not get the empty sentence');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Nothing here changes an account's state
-- ---------------------------------------------------------------------------

do $$
declare
  v_body text;
begin
  -- The migration's own text: no update of a profile, a store or a rider. The queue informs a
  -- human, and the human uses the routes that already exist.
  select string_agg(pg_get_functiondef(p.oid), E'\n')
    into v_body
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'undal'
     and p.proname in (
       'raise_finding', 'detect_shared_device', 'detect_shared_address',
       'detect_voucher_farming', 'detect_cod_shortfall', 'detect_penalty_cluster',
       'detect_search_scraping', 'run_fraud_sweep', 'fraud_queue', 'decide_finding',
       'fraud_history');

  perform pg_temp.expect(v_body is not null, 'the detector functions are not installed');
  perform pg_temp.expect(
    v_body not ilike '%update undal.undal_profiles%',
    'a detector changes a profile — the queue must inform, not suspend');
  perform pg_temp.expect(
    v_body not ilike '%update undal.undal_stores%',
    'a detector changes a store — the queue must inform, not suspend');
  perform pg_temp.expect(
    v_body not ilike '%insert into undal.undal_rider_penalties%',
    'a detector raises a penalty — that is a human decision');
end
$$;

\echo 'prove-fraud.sql: 0200 holds — a queue of findings with evidence that informs a human and blocks nobody.'
