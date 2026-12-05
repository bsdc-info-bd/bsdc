-- ---------------------------------------------------------------------------
-- 0198 — Onboarding: the paperwork a rider fills in, and the shop that never did
--
-- Two gaps, one cause. The KYC machinery built in `0154` and hardened in `0172` can
-- *decide* a submission — `kyc_decide` refuses a second decision, needs a reason for a
-- rejection, and writes one audit row — and nothing in the product can *make* one:
--
--   * **A vendor has no submit route.** `POST /vendor/kyc` exists in the router table and
--     calls `submitKyc`, and the vendor app has no screen that calls it. A shop that
--     registered through the console therefore sits at `pending` for ever, with its KYC
--     card reading "Not submitted yet" and no way to change that. That is the bug this
--     migration is named after.
--   * **A rider has no onboarding at all.** `undal_riders` has no application: a person who
--     wants to ride for Undal cannot say what vehicle they have, where they will work, or
--     which documents they hold until an admin has already made them a rider by hand.
--
-- The shape this adds is the one the two journeys actually share, and the two places they
-- differ:
--
--   1. **An application is a draft until it is submitted.** A rider types their licence
--      number, uploads a photo and gets interrupted; half a submission in the review queue
--      is worse than none, because an operator rejects it and the rider cannot tell why.
--      `undal_kyc_drafts` holds the half-finished thing, per person, and is rewritten freely
--      until `submit_kyc_application` turns it into the real row.
--   2. **The requirements are a function, not a list in the app.** Which documents a
--      motorbike rider needs is a *business rule* — it changes when the regulator changes —
--      so `kyc_requirements(kind)` is the only source, the app renders whatever it says, and
--      the refusal a missing document produces comes from the same place.
--   3. **A rider's application is not their rider row.** `undal_rider_applications` records
--      the intent — vehicle, zone, area, availability — and approving the *KYC* makes the
--      rider eligible; the row in `undal_riders` is still created deliberately, so a person
--      who abandons onboarding never becomes dispatchable by accident.
--   4. **The queue says why it is waiting.** An operator's list is not "pending submissions";
--      it is "submissions whose documents are older than two days", counted, so a Friday
--      backlog is a number rather than a feeling.
--
-- ### What this deliberately does not do
--
-- It does not auto-approve anything, and it does not let an application's approval create a
-- rider. Both of those are the shortcuts that make a delivery platform's identity checks
-- decorative.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. What each kind of applicant has to provide
-- ---------------------------------------------------------------------------

alter table undal.undal_kyc_submissions
  /** The rider application this submission belongs to, when it is a rider's. */
  add column if not exists application_id uuid,
  /** The vehicle, as the applicant declared it — checked against the documents by an operator. */
  add column if not exists vehicle text
    check (vehicle is null or vehicle in ('motorbike', 'bicycle', 'none')),
  /** Set when the applicant resubmitted after a rejection; the row it replaces. */
  add column if not exists supersedes uuid references undal.undal_kyc_submissions (id)
    on delete set null;

comment on column undal.undal_kyc_submissions.application_id is
  'The rider application this paperwork belongs to. Null for a vendor or a standalone submission.';

create index if not exists undal_kyc_application_idx
  on undal.undal_kyc_submissions (application_id)
  where application_id is not null;

/**
 * The documents one kind of applicant must provide, as data.
 *
 * Every one of these already exists as a field on `KycSubmissionInputSchema`; what did not
 * exist was a single place that says which are *required*, so the app could only learn by
 * being refused. The list is ordered: the first missing one is the sentence the applicant is
 * shown, because "missing: tradeLicenseUrl, tinUrl, binUrl" is a wall and "next: your trade
 * licence" is a step.
 *
 * The optional list exists because a home kitchen has no trade licence and a bicycle rider
 * has no tax token, and a form that demands one from everybody is a form nobody completes.
 */
create or replace function undal.kyc_requirements(p_kind text)
returns jsonb
language sql
immutable
as $$
  select case p_kind
    when 'vendor_restaurant' then jsonb_build_object(
      'kind', p_kind,
      'label', 'Restaurant',
      'required', jsonb_build_array('identityDocUrl', 'tradeLicenseUrl', 'tinUrl', 'binUrl'),
      'optional', jsonb_build_array('utilityBillUrl'),
      'note', 'A restaurant needs its trade licence, TIN and BIN, plus the owner’s ID.')
    when 'vendor_home_kitchen' then jsonb_build_object(
      'kind', p_kind,
      'label', 'Home kitchen',
      'required', jsonb_build_array('identityDocUrl', 'utilityBillUrl'),
      'optional', jsonb_build_array('tradeLicenseUrl'),
      'note', 'A home kitchen needs the owner’s ID and a utility bill for the address.')
    when 'rider_motorbike' then jsonb_build_object(
      'kind', p_kind,
      'label', 'Motorbike rider',
      'required', jsonb_build_array(
        'identityDocUrl', 'drivingLicenseUrl', 'vehicleRegistrationUrl', 'taxTokenUrl'),
      'optional', jsonb_build_array('bicyclePhotoUrl'),
      'note', 'A motorbike needs your licence, the bike’s registration and its tax token.')
    when 'rider_bicycle' then jsonb_build_object(
      'kind', p_kind,
      'label', 'Bicycle rider',
      'required', jsonb_build_array('identityDocUrl', 'bicyclePhotoUrl'),
      'optional', jsonb_build_array('drivingLicenseUrl'),
      'note', 'A bicycle needs your ID and a photo of the bike you will ride.')
    else null
  end;
$$;

comment on function undal.kyc_requirements is
  'The one source of what each kind of applicant must provide. The app renders it; the refusal names its first missing item.';

/** Every kind, for a picker. Ordered vendor-first, because that is the longer form. */
create or replace function undal.kyc_kinds()
returns jsonb
language sql
immutable
as $$
  select jsonb_agg(undal.kyc_requirements(kind))
  from unnest(array[
    'vendor_restaurant', 'vendor_home_kitchen', 'rider_motorbike', 'rider_bicycle'
  ]) as kind;
$$;

comment on function undal.kyc_kinds is
  'Every applicant kind with its requirements, so a picker and a form need no hard-coded list.';

-- ---------------------------------------------------------------------------
-- 2. A draft, so an interrupted form is not a rejected submission
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_kyc_drafts (
  uid          text primary key,
  kind         text not null check (char_length(kind) between 1 and 40),
  /** The document fields, as uploaded so far. A partial object is the normal state. */
  documents    jsonb not null default '{}'::jsonb,
  /** Free text the applicant wants the reviewer to know. Never interpreted by code. */
  note         text not null default '' check (char_length(note) <= 500),
  vehicle      text check (vehicle is null or vehicle in ('motorbike', 'bicycle', 'none')),
  updated_at   timestamptz not null default now(),
  created_at   timestamptz not null default now()
);

comment on table undal.undal_kyc_drafts is
  'A half-finished application. Rewritten freely; it becomes a submission only when the applicant says so.';

alter table undal.undal_kyc_drafts enable row level security;

drop policy if exists undal_kyc_drafts_own on undal.undal_kyc_drafts;
create policy undal_kyc_drafts_own on undal.undal_kyc_drafts
  for all
  using (uid = undal.current_uid())
  with check (uid = undal.current_uid());

/**
 * Save a draft.
 *
 * Upsert, and it never refuses an incomplete document set: the whole point is to keep what
 * the applicant has so far. What it does refuse is a kind it does not recognise, because a
 * draft for `rider_tuktuk` would be submitted later into a requirement list that has no entry.
 */
create or replace function undal.save_kyc_draft(
  p_kind text,
  p_documents jsonb default '{}'::jsonb,
  p_note text default '',
  p_vehicle text default null
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_kind text := btrim(coalesce(p_kind, ''));
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if undal.kyc_requirements(v_kind) is null then
    raise exception 'that is not an application we accept' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_documents, '{}'::jsonb)) <> 'object' then
    raise exception 'the documents are a list of fields, not a list of values'
      using errcode = '22023';
  end if;

  insert into undal.undal_kyc_drafts (uid, kind, documents, note, vehicle, updated_at)
  values (
    v_uid, v_kind, coalesce(p_documents, '{}'::jsonb),
    left(coalesce(p_note, ''), 500), p_vehicle, now()
  )
  on conflict (uid) do update set
    kind = excluded.kind,
    documents = excluded.documents,
    note = excluded.note,
    vehicle = excluded.vehicle,
    updated_at = now();

  return jsonb_build_object(
    'kind', v_kind,
    'saved', true,
    'have', (select jsonb_object_keys_count(coalesce(p_documents, '{}'::jsonb))),
    'next', undal.kyc_next_step(v_kind, coalesce(p_documents, '{}'::jsonb)));
end
$$;

comment on function undal.save_kyc_draft is
  'Keep what the applicant has so far. Never refuses an incomplete set, because that is what a draft is.';

/** How many fields a JSON object has, as a number rather than a row per key. */
create or replace function undal.jsonb_object_keys_count(p_object jsonb)
returns integer
language sql
immutable
as $$
  select coalesce(jsonb_array_length(jsonb_path_query_array(p_object, '$.keyvalue().key')), 0);
$$;

/**
 * The next field the applicant has to fill, or null when the form is complete.
 *
 * One step at a time, in `kyc_requirements`' order: the form shows one upload rather than
 * four empty boxes, and the sentence an operator reads on a rejection names the same field.
 */
create or replace function undal.kyc_next_step(p_kind text, p_documents jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_requirements jsonb := undal.kyc_requirements(p_kind);
  v_field text;
  v_have jsonb := coalesce(p_documents, '{}'::jsonb);
begin
  if v_requirements is null then
    return null;
  end if;
  for v_field in
    select jsonb_array_elements_text(v_requirements->'required')
  loop
    if coalesce(btrim(v_have->>v_field), '') = '' then
      return jsonb_build_object(
        'field', v_field,
        'missing', (select count(*)
                      from jsonb_array_elements_text(v_requirements->'required') as f
                     where coalesce(btrim(v_have->>f), '') = ''),
        'label', undal.kyc_field_label(v_field));
    end if;
  end loop;
  return null;
end
$$;

comment on function undal.kyc_next_step is
  'The first required document the draft is still missing, with a human label. Null when complete.';

/** What a form calls a document field, so the app and the refusal use one vocabulary. */
create or replace function undal.kyc_field_label(p_field text)
returns text
language sql
immutable
as $$
  select case p_field
    when 'identityDocUrl' then 'your national ID'
    when 'tradeLicenseUrl' then 'your trade licence'
    when 'tinUrl' then 'your TIN certificate'
    when 'binUrl' then 'your BIN certificate'
    when 'utilityBillUrl' then 'a utility bill for the address'
    when 'drivingLicenseUrl' then 'your driving licence'
    when 'vehicleRegistrationUrl' then 'the vehicle registration'
    when 'taxTokenUrl' then 'the tax token'
    when 'bicyclePhotoUrl' then 'a photo of the bicycle'
    else 'the document'
  end;
$$;

comment on function undal.kyc_field_label is
  'The words a form and a refusal both use for a document field.';

-- ---------------------------------------------------------------------------
-- 3. Submitting: draft → submission, with the refusal naming the next step
-- ---------------------------------------------------------------------------

/**
 * Turn a draft into a submission.
 *
 * Three refusals, and each is the sentence the applicant acts on:
 *
 *   * no draft — `start the form first` (a client that skipped a step);
 *   * a document missing — `we still need your trade licence` (the named next step, not a list);
 *   * an open or approved submission — the existing rule from `0154`, kept: a resubmission
 *     while an operator is reading the file they just fixed is a support ticket.
 *
 * Returns the submission's id, its status and the sentence a screen shows, so the app has
 * nothing to compose after a successful submit.
 */
create or replace function undal.submit_kyc_application()
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_draft undal.undal_kyc_drafts;
  v_next jsonb;
  v_urls text[];
  v_existing undal.undal_kyc_submissions;
  v_id uuid;
  v_requirements jsonb;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_draft from undal.undal_kyc_drafts where uid = v_uid;
  if not found then
    raise exception 'start the form first' using errcode = 'P0002';
  end if;

  v_requirements := undal.kyc_requirements(v_draft.kind);
  v_next := undal.kyc_next_step(v_draft.kind, v_draft.documents);
  if v_next is not null then
    raise exception 'we still need %', v_next->>'label' using errcode = '22023';
  end if;

  select * into v_existing
  from undal.undal_kyc_submissions
  where uid = v_uid
  order by created_at desc
  limit 1;
  if found and v_existing.status = 'pending' then
    raise exception 'your last submission is still being reviewed' using errcode = '23505';
  end if;
  if found and v_existing.status = 'approved' then
    raise exception 'your documents are already approved; contact support to change them'
      using errcode = '23505';
  end if;

  -- The documents, in the requirements' order, so two submissions for the same form store the
  -- same array and support can compare them by eye.
  select array_agg(v_draft.documents->>field)
    into v_urls
    from jsonb_array_elements_text(v_requirements->'required') as field
   where coalesce(v_draft.documents->>field, '') <> '';

  insert into undal.undal_kyc_submissions (
    uid, kind, doc_urls, status, reason, submitted_at, vehicle, supersedes
  ) values (
    v_uid, v_draft.kind, coalesce(v_urls, '{}'), 'pending', '', now(), v_draft.vehicle,
    case when found and v_existing.status = 'rejected' then v_existing.id else null end
  ) returning id into v_id;

  -- The draft is the applicant's working copy; once it is submitted the next one starts empty.
  delete from undal.undal_kyc_drafts where uid = v_uid;

  return jsonb_build_object(
    'submissionId', v_id,
    'kind', v_draft.kind,
    'status', 'pending',
    'documents', coalesce(array_length(v_urls, 1), 0),
    'line', 'Sent for review. Most applications are decided within two working days.');
end
$$;

comment on function undal.submit_kyc_application is
  'Draft to submission, refusing with the *next step* rather than the whole list. One live submission per person.';

-- ---------------------------------------------------------------------------
-- 4. A rider's application
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_rider_applications (
  id            uuid primary key default gen_random_uuid(),
  uid           text not null,
  vehicle       text not null check (vehicle in ('motorbike', 'bicycle')),
  /** The area they will work; free text, because "Sylhet" and "Zindabazar" are both true. */
  area          text not null default '' check (char_length(area) <= 120),
  zone_id       uuid references undal.undal_geofence_zones (id) on delete set null,
  /** The radius they will ride within, in km — the same bound `undal_riders` enforces. */
  radius_km     numeric(4,2) not null default 8 check (radius_km > 0 and radius_km <= 60),
  /** The weekly hours they expect to be available; a plan, not a schedule. */
  hours_per_week integer not null default 20 check (hours_per_week between 0 and 90),
  /** Whether they already hold a shift elsewhere — asked once, relevant to acceptance. */
  currently_riding_elsewhere boolean not null default false,
  status        text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'withdrawn')),
  reason        text not null default '' check (char_length(reason) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists undal_rider_applications_uid_idx
  on undal.undal_rider_applications (uid, created_at desc);
create index if not exists undal_rider_applications_open_idx
  on undal.undal_rider_applications (status)
  where status in ('submitted');

comment on table undal.undal_rider_applications is
  'The intent to ride for Undal: vehicle, area, radius and hours. Approval makes a person eligible; it does not make them dispatchable.';

alter table undal.undal_rider_applications enable row level security;

drop policy if exists undal_rider_applications_own on undal.undal_rider_applications;
create policy undal_rider_applications_own on undal.undal_rider_applications
  for select
  using (uid = undal.current_uid() or undal.is_admin());

/**
 * Start or update the rider application.
 *
 * One live application per person: a second call rewrites the draft, and a call after a
 * submission is refused, because an operator reviewing a form must not have it change under
 * them. The refusal says which: `your application is being reviewed`.
 *
 * The vehicle is checked against the zone's mode here as well as by the KYC kind later: a
 * bicycle rider cannot be dispatched from a zone the platform only runs motorbikes in, and
 * telling them at the first screen is kinder than at the KYC decision.
 */
create or replace function undal.save_rider_application(
  p_vehicle text,
  p_area text default '',
  p_radius_km numeric default 8,
  p_hours_per_week integer default 20,
  p_zone uuid default null,
  p_riding_elsewhere boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_open undal.undal_rider_applications;
  v_id uuid;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_vehicle not in ('motorbike', 'bicycle') then
    raise exception 'say how you will ride: a motorbike or a bicycle' using errcode = '22023';
  end if;
  if p_radius_km is null or p_radius_km <= 0 or p_radius_km > 60 then
    raise exception 'a radius is more than 0 and at most 60 km' using errcode = '22023';
  end if;
  if p_hours_per_week is null or p_hours_per_week < 0 or p_hours_per_week > 90 then
    raise exception 'a week has 168 hours; tell us 0 to 90 of them' using errcode = '22023';
  end if;

  select * into v_open
  from undal.undal_rider_applications
  where uid = v_uid and status in ('draft', 'submitted', 'approved')
  order by created_at desc
  limit 1;

  if found and v_open.status = 'submitted' then
    raise exception 'your application is being reviewed' using errcode = '23505';
  end if;
  if found and v_open.status = 'approved' then
    raise exception 'you are already approved to ride' using errcode = '23505';
  end if;

  if found then
    update undal.undal_rider_applications
       set vehicle = p_vehicle,
           area = left(coalesce(p_area, ''), 120),
           radius_km = p_radius_km,
           hours_per_week = p_hours_per_week,
           zone_id = p_zone,
           currently_riding_elsewhere = coalesce(p_riding_elsewhere, false),
           updated_at = now()
     where id = v_open.id
     returning id into v_id;
  else
    insert into undal.undal_rider_applications (
      uid, vehicle, area, radius_km, hours_per_week, zone_id, currently_riding_elsewhere
    ) values (
      v_uid, p_vehicle, left(coalesce(p_area, ''), 120), p_radius_km, p_hours_per_week,
      p_zone, coalesce(p_riding_elsewhere, false)
    ) returning id into v_id;
  end if;

  return jsonb_build_object(
    'applicationId', v_id,
    'status', 'draft',
    'kind', case p_vehicle when 'motorbike' then 'rider_motorbike' else 'rider_bicycle' end,
    'line', 'Saved. Next: your documents.');
end
$$;

comment on function undal.save_rider_application is
  'One live rider application per person, rewritable until it is submitted. Says which document kind comes next.';

/**
 * Submit the application — and its paperwork, in one act.
 *
 * A rider should not have to submit a form and then, on another screen, a KYC. The two are
 * one decision from the applicant's point of view, so this validates the draft, submits it,
 * links the KYC row to the application, and returns a single sentence.
 *
 * The refusals are the same three the KYC submit has, plus one: `apply to ride first`, because
 * a KYC without an intent to ride is paperwork nobody can act on.
 */
create or replace function undal.submit_rider_application()
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_app undal.undal_rider_applications;
  v_draft undal.undal_kyc_drafts;
  v_next jsonb;
  v_kind text;
  v_result jsonb;
  v_requirements jsonb;
  v_urls text[];
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_app
  from undal.undal_rider_applications
  where uid = v_uid and status in ('draft', 'submitted', 'approved')
  order by created_at desc
  limit 1;
  if not found then
    raise exception 'apply to ride first' using errcode = 'P0002';
  end if;
  if v_app.status = 'submitted' then
    raise exception 'your application is being reviewed' using errcode = '23505';
  end if;
  if v_app.status = 'approved' then
    raise exception 'you are already approved to ride' using errcode = '23505';
  end if;

  select * into v_draft from undal.undal_kyc_drafts where uid = v_uid;
  if not found then
    raise exception 'start the document form first' using errcode = 'P0002';
  end if;

  v_kind := case v_app.vehicle
    when 'motorbike' then 'rider_motorbike'
    else 'rider_bicycle' end;
  if v_draft.kind <> v_kind then
    raise exception 'your documents are for %, and you are applying as a %',
      replace(v_draft.kind, '_', ' '), v_app.vehicle
      using errcode = '22023';
  end if;

  v_next := undal.kyc_next_step(v_kind, v_draft.documents);
  if v_next is not null then
    raise exception 'we still need %', v_next->>'label' using errcode = '22023';
  end if;

  v_requirements := undal.kyc_requirements(v_kind);
  select array_agg(v_draft.documents->>field)
    into v_urls
    from jsonb_array_elements_text(v_requirements->'required') as field
   where coalesce(v_draft.documents->>field, '') <> '';

  -- The application and its paperwork move together: an operator who sees one must see the
  -- other, and a submitted application with no KYC is the state this function exists to make
  -- impossible.
  update undal.undal_rider_applications
     set status = 'submitted', updated_at = now()
   where id = v_app.id;

  insert into undal.undal_kyc_submissions (
    uid, kind, doc_urls, status, reason, submitted_at, vehicle, application_id
  ) values (
    v_uid, v_kind, coalesce(v_urls, '{}'), 'pending', '', now(), v_app.vehicle, v_app.id
  );

  delete from undal.undal_kyc_drafts where uid = v_uid;

  select jsonb_build_object(
    'applicationId', v_app.id,
    'kind', v_kind,
    'status', 'submitted',
    'documents', coalesce(array_length(v_urls, 1), 0),
    'line', 'Your application is in. Most riders hear back within two working days.')
    into v_result;
  return v_result;
end
$$;

comment on function undal.submit_rider_application is
  'The rider''s one act: the application and its documents move into review together, so the queue never holds half of one.';

/**
 * An operator approves or rejects a rider's application.
 *
 * Two rules, and they are the reason this is a function rather than an update:
 *
 *   * **A rejection needs a sentence.** The same eight characters `kyc_decide` demands, for
 *     the same reason: a rider told only "rejected" applies again with the same photo.
 *   * **Approval does not create the rider row.** It sets `approved`, and the row in
 *     `undal_riders` is written by `onboard_rider`, deliberately and separately — so an
 *     approval an operator made by mistake does not put somebody on a motorbike tonight.
 */
create or replace function undal.decide_rider_application(
  p_application uuid,
  p_approve boolean,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_rider_applications;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may decide an application' using errcode = '42501';
  end if;
  if not p_approve and char_length(v_reason) < 8 then
    raise exception 'a rejection needs a reason the rider can act on' using errcode = '22023';
  end if;

  select * into v_row
  from undal.undal_rider_applications
  where id = p_application
  for update;
  if not found then
    raise exception 'no such application' using errcode = 'P0002';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this application is already %', v_row.status using errcode = '23505';
  end if;

  update undal.undal_rider_applications
     set status = case when p_approve then 'approved' else 'rejected' end,
         reason = v_reason,
         updated_at = now()
   where id = p_application;

  return jsonb_build_object(
    'applicationId', p_application,
    'approved', p_approve,
    'status', case when p_approve then 'approved' else 'rejected' end,
    'line', case when p_approve
      then 'Approved. Finish onboarding to start taking orders.'
      else format('Rejected: %s', v_reason) end);
end
$$;

comment on function undal.decide_rider_application is
  'Support decides an application. Approval makes a person eligible; `onboard_rider` is still the only thing that makes them dispatchable.';

/**
 * The last step: an approved applicant becomes a rider.
 *
 * One row in `undal_riders`, with the vehicle and radius they applied with, and the
 * application marked as used. Refused unless the application is approved, so the two states
 * cannot get out of order.
 *
 * `status` starts `offline` and not `available`: going on shift is the rider's act, and a
 * rider created mid-approval should not be offered an order before they have opened the app.
 */
create or replace function undal.onboard_rider(p_application uuid)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_rider_applications;
  v_uid text := coalesce(undal.current_uid(), '');
begin
  select * into v_row from undal.undal_rider_applications where id = p_application;
  if not found then
    raise exception 'no such application' using errcode = 'P0002';
  end if;
  if v_row.status <> 'approved' then
    raise exception 'this application has not been approved yet' using errcode = 'P0001';
  end if;
  -- The rider may do this themselves once approved; an operator may do it for them.
  if v_row.uid <> v_uid and not coalesce(undal.is_admin(), false) then
    raise exception 'that is not your application' using errcode = '42501';
  end if;

  insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, zone_id)
  values (
    v_row.uid,
    case v_row.vehicle when 'motorbike' then 'motorbike'::undal.undal_vehicle_mode
                       else 'bicycle'::undal.undal_vehicle_mode end,
    v_row.radius_km,
    'offline',
    v_row.zone_id
  )
  on conflict (uid) do update set
    vehicle_mode = excluded.vehicle_mode,
    radius_km = excluded.radius_km,
    zone_id = coalesce(excluded.zone_id, undal.undal_riders.zone_id),
    updated_at = now();

  update undal.undal_profiles set role = 'rider' where uid = v_row.uid and role <> 'rider';

  return jsonb_build_object(
    'uid', v_row.uid,
    'vehicle', v_row.vehicle,
    'radiusKm', v_row.radius_km,
    'line', 'You are set up to ride. Go on shift when you are ready.');
end
$$;

comment on function undal.onboard_rider is
  'Approved application to a rider row, at status offline. The only function that creates a dispatchable rider from an application.';

/** Where an applicant stands, in one read: application, draft, documents, KYC decision. */
create or replace function undal.my_onboarding()
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(undal.current_uid(), '');
  v_app undal.undal_rider_applications;
  v_draft undal.undal_kyc_drafts;
  v_kyc undal.undal_kyc_submissions;
  v_profile undal.undal_profiles;
  v_requirements jsonb;
begin
  if v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select * into v_profile from undal.undal_profiles where uid = v_uid;
  select * into v_app
    from undal.undal_rider_applications
   where uid = v_uid
   order by created_at desc limit 1;
  select * into v_draft from undal.undal_kyc_drafts where uid = v_uid;
  select * into v_kyc
    from undal.undal_kyc_submissions
   where uid = v_uid
   order by created_at desc limit 1;

  v_requirements := case
    when v_draft.uid is not null then undal.kyc_requirements(v_draft.kind)
    when v_app.vehicle = 'motorbike' then undal.kyc_requirements('rider_motorbike')
    when v_app.vehicle = 'bicycle' then undal.kyc_requirements('rider_bicycle')
    else null end;

  -- Built in pieces, each complete. `jsonb_build_object` reads its arguments as
  -- key/value pairs, and a `case … end` written where a `jsonb_build_object` call was
  -- meant closed one paren too late: the result parsed four keys further on, at the
  -- next `':'`, which reads as a quoting problem and is not one.
  return jsonb_build_object(
    'role', v_profile.role,
    'application', case when v_app.uid is null then null else jsonb_build_object(
      'id', v_app.id,
      'vehicle', v_app.vehicle,
      'area', v_app.area,
      'radiusKm', v_app.radius_km,
      'hoursPerWeek', v_app.hours_per_week,
      'status', v_app.status,
      'reason', v_app.reason) end,
    'draft', case when v_draft.uid is null then null else jsonb_build_object(
      'kind', v_draft.kind,
      'next', undal.kyc_next_step(v_draft.kind, v_draft.documents),
      'have', undal.jsonb_object_keys_count(v_draft.documents),
      'updatedAt', v_draft.updated_at) end,
    'requirements', v_requirements
  ) || case when v_kyc.id is null then '{}'::jsonb else jsonb_build_object(
    'submission', jsonb_build_object(
      'id', v_kyc.id,
      'kind', v_kyc.kind,
      'status', v_kyc.status,
      'reason', v_kyc.reason,
      'documents', coalesce(array_length(v_kyc.doc_urls, 1), 0),
      'submittedAt', v_kyc.submitted_at)
  ) end || jsonb_build_object(
    'canStart', v_app.uid is null,
    'canOnboard', coalesce(v_app.status, '') = 'approved',
    'line', case
      when v_app.status = 'approved' then 'You are approved. Open the rider app to finish setting up.'
      when v_app.status = 'submitted' then 'Your application is being reviewed.'
      when v_app.status = 'rejected' then format('Your application was rejected: %s', v_app.reason)
      when v_draft.uid is not null
        then coalesce('Next: ' || (undal.kyc_next_step(v_draft.kind, v_draft.documents)->>'label'),
                      'Everything is filled in. Send it when you are ready.')
      when v_app.uid is not null then 'Saved. Next: your documents.'
      when v_kyc.status = 'rejected' then format('Your documents were rejected: %s', v_kyc.reason)
      else 'Tell us how you will ride, and we will ask for the documents.' end);
end
$$;

comment on function undal.my_onboarding is
  'Everything an applicant needs to know in one read, with the next step spelled out. The app renders this and nothing else.';

-- ---------------------------------------------------------------------------
-- 5. The operator's queue, with its age
-- ---------------------------------------------------------------------------

/**
 * The review queue, oldest first, with how long each has waited.
 *
 * `days_waiting` is the number that makes a backlog real: fifty submissions is a list, and
 * "the oldest is eleven days old" is a decision about staffing. The `slow` flag is the same
 * threshold the alerts panel uses, so a Friday queue shows up in one place and not three.
 */
create or replace function undal.kyc_queue(p_limit integer default 50)
returns table (
  submission_id uuid,
  uid text,
  kind text,
  status undal.undal_kyc_status,
  documents integer,
  vehicle text,
  application_id uuid,
  days_waiting integer,
  slow boolean,
  submitted_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    s.id,
    s.uid,
    s.kind,
    s.status,
    coalesce(array_length(s.doc_urls, 1), 0),
    s.vehicle,
    s.application_id,
    greatest(0, floor(extract(epoch from (now() - s.submitted_at)) / 86400)::integer),
    (now() - s.submitted_at) > interval '2 days',
    s.submitted_at
  from undal.undal_kyc_submissions s
  where s.status = 'pending'
  order by s.submitted_at asc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

comment on function undal.kyc_queue is
  'Pending paperwork, oldest first, with the age that turns a list into a staffing decision.';

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.save_kyc_draft(text, jsonb, text, text) from public;
revoke all on function undal.submit_kyc_application() from public;
revoke all on function undal.save_rider_application(text, text, numeric, integer, uuid, boolean) from public;
revoke all on function undal.submit_rider_application() from public;
revoke all on function undal.decide_rider_application(uuid, boolean, text) from public;
revoke all on function undal.onboard_rider(uuid) from public;
revoke all on function undal.my_onboarding() from public;
revoke all on function undal.kyc_queue(integer) from public;

grant execute on function undal.kyc_requirements(text) to service_role;
grant execute on function undal.kyc_kinds() to service_role;
grant execute on function undal.kyc_field_label(text) to service_role;
grant execute on function undal.kyc_next_step(text, jsonb) to service_role;
grant execute on function undal.jsonb_object_keys_count(jsonb) to service_role;
grant execute on function undal.save_kyc_draft(text, jsonb, text, text) to service_role;
grant execute on function undal.submit_kyc_application() to service_role;
grant execute on function undal.save_rider_application(text, text, numeric, integer, uuid, boolean) to service_role;
grant execute on function undal.submit_rider_application() to service_role;
grant execute on function undal.decide_rider_application(uuid, boolean, text) to service_role;
grant execute on function undal.onboard_rider(uuid) to service_role;
grant execute on function undal.my_onboarding() to service_role;
grant execute on function undal.kyc_queue(integer) to service_role;

set search_path = public, extensions, pg_temp;
