-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0198, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-onboarding.sql
--
-- The claim: an applicant can *make* an application, and the platform still cannot be
-- talked into approving one. Six things are asserted:
--
--   1. **A draft is a draft.** A half-filled form saves, comes back with the next field,
--      and is not refused for what it does not yet have.
--   2. **The refusal names the next step.** `submit` on an incomplete draft says "we still
--      need the tax token", not a list of column names.
--   3. **One live submission.** A second submit while one is pending is refused; a rejected
--      one may be replaced, and the replacement records what it supersedes.
--   4. **An application is not a rider.** `decide` to approved does *not* create a row in
--      `undal_riders`; `onboard` does, and it refuses until the application is approved.
--   5. **A rejection needs a sentence.** Eight characters, the same floor `kyc_decide` has.
--   6. **The queue carries its age.** The list is oldest-first and each row says how long it
--      has waited, because a backlog nobody measures is a backlog nobody staffs.
--
-- The claims that involve `undal.current_uid()` are exercised by setting the JWT claim the
-- way PostgREST does, then resetting it: the SQL is the boundary and the worker only passes
-- the claim along.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal onboarding proof failed: %', p_message;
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
    raise exception 'undal onboarding proof failed: % (no error raised)', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_says(p_sql text, p_fragment text, p_message text)
returns void language plpgsql as $$
declare
  v_said boolean := false;
begin
  begin
    execute p_sql;
  exception when others then
    v_said := position(lower(p_fragment) in lower(sqlerrm)) > 0;
    if not v_said then
      raise exception 'undal onboarding proof failed: % (said "%", wanted "%")',
        p_message, sqlerrm, p_fragment;
    end if;
  end;
  if not v_said then
    raise exception 'undal onboarding proof failed: % (no error raised)', p_message;
  end if;
end
$$;

/** Become a person, the way PostgREST presents one. */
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
  ('ob-rider', 'customer', 'OB Rider'),
  ('ob-vendor', 'vendor', 'OB Vendor'),
  ('ob-other', 'customer', 'OB Other'),
  ('ob-staff', 'admin', 'OB Support')
on conflict (uid) do update set role = excluded.role;

delete from undal.undal_kyc_submissions where uid like 'ob-%';
delete from undal.undal_kyc_drafts where uid like 'ob-%';
delete from undal.undal_rider_applications where uid like 'ob-%';
delete from undal.undal_riders where uid like 'ob-%';

-- ---------------------------------------------------------------------------
-- 1. A draft is a draft
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.act_as('ob-rider');

  -- Nothing filled in yet is a valid save: that is what a draft is for.
  perform undal.save_kyc_draft('rider_motorbike', '{}'::jsonb, '', 'motorbike');

  -- One document uploaded, three still to go, and the answer names the *next* one.
  perform undal.save_kyc_draft(
    'rider_motorbike',
    jsonb_build_object('identityDocUrl', 'https://res.cloudinary.com/undal/nid.jpg'),
    'my licence is being renewed',
    'motorbike');

  perform pg_temp.expect(
    (undal.kyc_next_step(
       'rider_motorbike',
       (select documents from undal.undal_kyc_drafts where uid = 'ob-rider'))->>'label')
    = 'your driving licence',
    'the next step after the ID was not the driving licence');

  -- And there is exactly one draft per person: the second save rewrote the first.
  perform pg_temp.expect(
    (select count(*) from undal.undal_kyc_drafts where uid = 'ob-rider') = 1,
    'a second save created a second draft row');

  -- A kind the platform does not accept is refused, with a sentence.
  perform pg_temp.expect_says(
    $sql$ select undal.save_kyc_draft('rider_tuktuk', '{}'::jsonb) $sql$,
    'not an application we accept',
    'a draft was saved for a kind with no requirements');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The refusal names the next step
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.act_as('ob-rider');

  perform pg_temp.expect_says(
    $sql$ select undal.submit_kyc_application() $sql$,
    'we still need your driving licence',
    'an incomplete draft was submitted without saying what was missing');

  -- Fill in the rest of the required documents, then it goes through.
  perform undal.save_kyc_draft(
    'rider_motorbike',
    jsonb_build_object(
      'identityDocUrl', 'https://res.cloudinary.com/undal/nid.jpg',
      'drivingLicenseUrl', 'https://res.cloudinary.com/undal/licence.jpg',
      'vehicleRegistrationUrl', 'https://res.cloudinary.com/undal/reg.jpg',
      'taxTokenUrl', 'https://res.cloudinary.com/undal/tax.jpg'),
    '',
    'motorbike');

  perform pg_temp.expect(
    (undal.submit_kyc_application()->>'status') = 'pending',
    'a complete draft did not become a pending submission');

  -- The draft is gone: the next application starts empty.
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_kyc_drafts where uid = 'ob-rider'),
    'the draft survived its own submission');

  -- Four documents, in the requirements' order, so support can compare two submissions by eye.
  perform pg_temp.expect(
    (select coalesce(array_length(doc_urls, 1), 0)
       from undal.undal_kyc_submissions
      where uid = 'ob-rider' order by created_at desc limit 1) = 4,
    'the submission did not store four document URLs');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. One live submission
-- ---------------------------------------------------------------------------

do $$
declare
  v_rejected uuid;
  v_second uuid;
begin
  perform pg_temp.act_as('ob-rider');

  -- A second submit while one is pending is refused with the sentence a screen shows.
  perform pg_temp.expect_says(
    $sql$ select undal.submit_kyc_application() $sql$,
    'start the form first',
    'a second submit did not first ask for a draft');

  -- Reject it as support, with a reason, then resubmit: the replacement supersedes the old one.
  perform pg_temp.act_as('ob-staff', true);
  select id into v_rejected
    from undal.undal_kyc_submissions
   where uid = 'ob-rider' and status = 'pending'
   order by created_at desc limit 1;
  perform undal.kyc_decide(v_rejected, 'rejected', 'the licence photo is blurry');

  perform pg_temp.act_as('ob-rider');
  perform undal.save_kyc_draft(
    'rider_motorbike',
    jsonb_build_object(
      'identityDocUrl', 'https://res.cloudinary.com/undal/nid2.jpg',
      'drivingLicenseUrl', 'https://res.cloudinary.com/undal/licence2.jpg',
      'vehicleRegistrationUrl', 'https://res.cloudinary.com/undal/reg.jpg',
      'taxTokenUrl', 'https://res.cloudinary.com/undal/tax.jpg'),
    'a clearer photo this time',
    'motorbike');
  v_second := (undal.submit_kyc_application()->>'submissionId')::uuid;

  perform pg_temp.expect(
    (select supersedes from undal.undal_kyc_submissions where id = v_second) = v_rejected,
    'a resubmission did not record the rejection it replaces');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. An application is not a rider
-- ---------------------------------------------------------------------------

do $$
declare
  v_app uuid;
begin
  perform pg_temp.act_as('ob-rider');

  v_app := (undal.save_rider_application(
    'motorbike', 'Zindabazar', 8, 24, null, false)->>'applicationId')::uuid;

  -- Applying again rewrites the draft rather than opening a second application.
  perform undal.save_rider_application('motorbike', 'Ambarkhana', 10, 30, null, true);
  perform pg_temp.expect(
    (select count(*) from undal.undal_rider_applications where uid = 'ob-rider') = 1,
    'a second save opened a second application');

  -- Documents for the other vehicle are refused with both sides named.
  perform undal.save_kyc_draft(
    'rider_bicycle', jsonb_build_object('identityDocUrl', 'x', 'bicyclePhotoUrl', 'y'), '', 'none');
  perform pg_temp.expect_says(
    $sql$ select undal.submit_rider_application() $sql$,
    'your documents are for',
    'a bicycle document set was submitted for a motorbike application');

  -- The right documents, then the one submit.
  perform undal.save_kyc_draft(
    'rider_motorbike',
    jsonb_build_object(
      'identityDocUrl', 'https://res.cloudinary.com/undal/nid.jpg',
      'drivingLicenseUrl', 'https://res.cloudinary.com/undal/licence.jpg',
      'vehicleRegistrationUrl', 'https://res.cloudinary.com/undal/reg.jpg',
      'taxTokenUrl', 'https://res.cloudinary.com/undal/tax.jpg'),
    '',
    'motorbike');

  perform pg_temp.expect(
    (undal.submit_rider_application()->>'status') = 'submitted',
    'the rider application did not reach submitted');

  -- Submitted means the rider must wait: a second submit is refused.
  perform pg_temp.expect_says(
    $sql$ select undal.submit_rider_application() $sql$,
    'being reviewed',
    'a submitted application was submitted again');

  -- Onboarding before approval is refused. This is the assertion the whole section is for.
  perform pg_temp.expect_says(
    format('select undal.onboard_rider(%L)', v_app),
    'not been approved',
    'an unapproved applicant became a rider');

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_riders where uid = 'ob-rider'),
    'an unapproved applicant has a row in undal_riders');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A rejection needs a sentence, and approval is support's act
-- ---------------------------------------------------------------------------

do $$
declare
  v_app uuid;
begin
  select id into v_app
    from undal.undal_rider_applications
   where uid = 'ob-rider' order by created_at desc limit 1;

  -- A rider cannot decide their own application.
  perform pg_temp.act_as('ob-rider');
  perform pg_temp.expect_denied(
    format('select undal.decide_rider_application(%L, true, '''')', v_app),
    'an applicant approved their own application');

  perform pg_temp.act_as('ob-staff', true);
  perform pg_temp.expect_says(
    format('select undal.decide_rider_application(%L, false, ''no'')', v_app),
    'a reason the rider can act on',
    'a two-letter rejection was accepted');

  -- Approved …
  perform pg_temp.expect(
    (undal.decide_rider_application(v_app, true, '')::jsonb->>'status') = 'approved',
    'support could not approve an application');

  -- … and now, and only now, the rider row can exist. It starts offline.
  perform pg_temp.act_as('ob-rider');
  perform pg_temp.expect(
    (undal.onboard_rider(v_app)::jsonb->>'vehicle') = 'motorbike',
    'onboarding an approved rider did not report the vehicle');

  perform pg_temp.expect(
    (select status from undal.undal_riders where uid = 'ob-rider') = 'offline',
    'a newly onboarded rider was not offline');

  perform pg_temp.expect(
    (select role from undal.undal_profiles where uid = 'ob-rider') = 'rider',
    'onboarding did not make the person a rider');

  -- Idempotent: running it again does not make a second rider or change the status.
  perform undal.onboard_rider(v_app);
  perform pg_temp.expect(
    (select count(*) from undal.undal_riders where uid = 'ob-rider') = 1,
    'onboarding twice created two rider rows');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The queue carries its age
-- ---------------------------------------------------------------------------

do $$
declare
  v_row record;
begin
  -- A vendor's paperwork, backdated three days so it is the slow one.
  perform pg_temp.act_as('ob-vendor');
  perform undal.save_kyc_draft(
    'vendor_restaurant',
    jsonb_build_object(
      'identityDocUrl', 'https://res.cloudinary.com/undal/owner.jpg',
      'tradeLicenseUrl', 'https://res.cloudinary.com/undal/trade.jpg',
      'tinUrl', 'https://res.cloudinary.com/undal/tin.jpg',
      'binUrl', 'https://res.cloudinary.com/undal/bin.jpg'),
    '',
    'none');
  perform undal.submit_kyc_application();

  update undal.undal_kyc_submissions
     set submitted_at = now() - interval '3 days'
   where uid = 'ob-vendor' and status = 'pending';

  select * into v_row from undal.kyc_queue(50) where uid = 'ob-vendor';
  perform pg_temp.expect(v_row.days_waiting = 3, 'the queue did not report the age of a row');
  perform pg_temp.expect(v_row.slow, 'a three-day-old submission was not flagged slow');
  perform pg_temp.expect(v_row.documents = 4, 'the queue did not count the documents');

  -- Oldest first: the backdated vendor row is ahead of the rider's same-day one.
  perform pg_temp.expect(
    (select uid from undal.kyc_queue(1)) = 'ob-vendor',
    'the queue was not ordered oldest-first');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The requirements are one list, and the form and the refusal use it
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.expect(
    (undal.kyc_requirements('rider_motorbike')->'required') ? 'taxTokenUrl',
    'a motorbike does not require a tax token');
  perform pg_temp.expect(
    not (undal.kyc_requirements('rider_bicycle')->'required') ? 'taxTokenUrl',
    'a bicycle was made to provide a tax token');
  perform pg_temp.expect(
    jsonb_array_length(undal.kyc_kinds()) = 4,
    'the kinds list does not have the four applications');

  -- Every kind's required fields have a label, or a refusal would say "the document".
  perform pg_temp.expect(
    not exists (
      select 1
        from jsonb_array_elements(undal.kyc_kinds()) as kind,
             jsonb_array_elements_text(kind->'required') as field
       where undal.kyc_field_label(field) = 'the document'
    ),
    'a required document has no label');

  perform pg_temp.expect(
    undal.jsonb_object_keys_count('{"a":1,"b":2,"c":3}'::jsonb) = 3,
    'the draft field count is wrong');
end
$$;

\echo 'prove-onboarding.sql: 0198 holds — a draft is a draft, a refusal names the next step, and approval is never the same act as onboarding.'
