-- ---------------------------------------------------------------------------
-- 0200 — The fraud queue: the signals the platform already computes, in one place
--
-- The platform has been accumulating risk signals for ten responses and never put them
-- anywhere an operator could look:
--
--   * `0193` computes a **fraud signal** on every referral (same device, same address, same
--     phone prefix) and holds the invitation. The held row is a status; nothing counts them.
--   * `0197` allows **several accounts to spend one voucher** — the per-customer limit is per
--     *customer*, and forty sign-ups on one phone are forty customers.
--   * `0196` lets a rider be **penalised three times in a week** before anything notices.
--   * `0189`/R42's COD surface lets a rider **collect cash and not remit it**, and that is the
--     single most expensive fraud in this market.
--   * `0199` records what people **searched and did not find**, which is a demand signal and
--     also, in volume, a scraping signal.
--
-- Each of those is already in the database and none of them is in a queue. This migration is
-- that queue, and it is deliberately built out of **queries, not new tracking**: every signal
-- here is derivable from a table that already exists, so turning the queue off loses no data
-- and turning it on collects none.
--
-- ### The five decisions
--
--   1. **A signal is a finding with a reason, not a score.** "Seven accounts, one device,
--      ৳1,400 of credit" is actionable; "risk 0.82" is not, because an operator cannot act on
--      a number they cannot explain.
--   2. **A finding carries its own evidence.** `undal_fraud_findings.evidence` is the JSON the
--      query produced — the uids, the amounts, the order ids — so a support call can be
--      answered without re-running a detection against a database that has moved on.
--   3. **Dismissing is a decision with a reason.** A finding can be dismissed, and the reason
--      and the person are stored: the second-dismissal of the same shape by the same operator
--      is how a blind spot becomes visible.
--   4. **Nothing here blocks anybody.** The queue informs a human and the human acts through
--      the routes that already exist (suspend a store, hold a referral, reverse a credit).
--      A detector that suspends an account is a detector that will, one Friday, suspend a
--      restaurant at dinner time.
--   5. **A sweep is idempotent per shape and subject.** The same rider with the same three
--      penalties produces one finding, not one per sweep, because `(kind, subject)` is unique
--      among open findings.
--
-- ### Deliberately not added
--
-- No ML, no third-party scoring, no device fingerprinting beyond the client id the referrals
-- table already stores. Each of those would be a new stream of personal data and this migration
-- is careful to need none.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The findings
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_fraud_findings (
  id           uuid primary key default gen_random_uuid(),
  /** The detector that produced it. Stable strings, because a report groups by them. */
  kind         text not null check (kind in (
    'shared_device',          -- several accounts, one device id
    'shared_address',         -- several accounts, one delivery address
    'voucher_farming',        -- many accounts spending one code
    'cod_shortfall',          -- a rider collected cash and did not remit it
    'penalty_cluster',        -- a rider penalised three or more times in a week
    'refund_cluster',         -- a customer refunded three or more times in a month
    'search_scraping'         -- one term typed hundreds of times, unfound
  )),
  /** The uid, store id or code the finding is about. Text: it is not always a uid. */
  subject      text not null check (char_length(subject) between 1 and 200),
  /** How serious, in three steps a human can act on. */
  severity     text not null default 'watch' check (severity in ('watch', 'act', 'urgent')),
  /** The sentence an operator reads first. */
  summary      text not null check (char_length(summary) between 8 and 400),
  /** What the detector saw: uids, amounts, counts. Never contains a card or a password. */
  evidence     jsonb not null default '{}'::jsonb,
  status       text not null default 'open'
    check (status in ('open', 'dismissed', 'actioned')),
  /** Who decided, what they decided and why. Empty while open. */
  decided_by   text not null default '',
  decision     text not null default '' check (char_length(decision) <= 500),
  detected_at  timestamptz not null default now(),
  decided_at   timestamptz
);

-- One open finding per shape and subject: a sweep every fifteen minutes must not produce
-- ninety-six rows about the same rider. A dismissed one can be raised again if the behaviour
-- continues, because a second look at a known shape is the point of a queue.
create unique index if not exists undal_fraud_findings_open_once
  on undal.undal_fraud_findings (kind, subject)
  where status = 'open';

create index if not exists undal_fraud_findings_queue_idx
  on undal.undal_fraud_findings (status, severity, detected_at desc)
  where status = 'open';

comment on table undal.undal_fraud_findings is
  'One row per thing an operator should look at, with the evidence that produced it. Informs a human; blocks nobody.';

alter table undal.undal_fraud_findings enable row level security;

drop policy if exists undal_fraud_findings_staff on undal.undal_fraud_findings;
create policy undal_fraud_findings_staff on undal.undal_fraud_findings
  for select
  using (undal.is_admin());

/** Raise one finding. The only writer, so `evidence` and `summary` are always together. */
create or replace function undal.raise_finding(
  p_kind text,
  p_subject text,
  p_severity text,
  p_summary text,
  p_evidence jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into undal.undal_fraud_findings (kind, subject, severity, summary, evidence)
  values (p_kind, left(p_subject, 200), p_severity, left(p_summary, 400), coalesce(p_evidence, '{}'::jsonb))
  on conflict (kind, subject) where status = 'open'
    do update set
      -- A repeat sighting raises the severity and refreshes the evidence, rather than adding a
      -- row: the operator wants the current picture, not a log of sweeps.
      severity = case
        when undal.undal_fraud_findings.severity = 'urgent' then 'urgent'
        when p_severity = 'urgent' then 'urgent'
        when undal.undal_fraud_findings.severity = 'act' or p_severity = 'act' then 'act'
        else 'watch' end,
      summary = excluded.summary,
      evidence = excluded.evidence
    returning id into v_id;
  return v_id;
end
$$;

comment on function undal.raise_finding is
  'Upsert an open finding: a repeat sighting raises the severity and refreshes the evidence instead of adding a row.';

-- ---------------------------------------------------------------------------
-- 2. The detectors
-- ---------------------------------------------------------------------------
-- Each returns the number of findings it touched, so the sweep's answer is auditable.

/**
 * Several accounts behind one client id.
 *
 * `undal_referrals` already stores the client id `0193` used for its signal; this reads the same
 * column across *all* invitations, including paid ones, because the shape this catches is
 * "twenty accounts, twenty credits, no food" and by the time they are paid the money is gone.
 *
 * Three accounts is the threshold: two is a family sharing a phone, which is normal in this
 * market and would bury the real finding in noise.
 */
create or replace function undal.detect_shared_device()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      coalesce(nullif(btrim(client_id), ''), '') as device,
      count(distinct invitee_uid) as accounts,
      count(distinct inviter_uid) as inviters,
      sum(invitee_credit_poisha) as credit,
      min(created_at) as first_seen,
      max(created_at) as last_seen
    from undal.undal_referrals
    where coalesce(btrim(client_id), '') <> ''
    group by 1
    having count(distinct invitee_uid) >= 3
  loop
    perform undal.raise_finding(
      'shared_device',
      v_row.device,
      case when v_row.accounts >= 8 then 'urgent' when v_row.accounts >= 5 then 'act' else 'watch' end,
      format('%s accounts on one device, ৳%s of invitee credit promised.',
             v_row.accounts, coalesce(v_row.credit, 0) / 100),
      jsonb_build_object(
        'device', v_row.device,
        'accounts', v_row.accounts,
        'inviters', v_row.inviters,
        'creditPoisha', coalesce(v_row.credit, 0),
        'firstSeen', v_row.first_seen,
        'lastSeen', v_row.last_seen));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_shared_device is
  'Three or more accounts behind one client id. Two is a family sharing a phone; eight is a farm.';

/**
 * Several accounts delivering to one address.
 *
 * A hostel is one address and forty students, so the threshold is higher than the device's and
 * the finding is `watch` until the credit involved is real. The signal is the *combination*: an
 * address alone is not suspicious, and an address whose accounts all cite each other is.
 */
create or replace function undal.detect_shared_address()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      lower(btrim(o.delivery_address)) as address,
      count(distinct o.customer_uid) as customers,
      count(*) as orders,
      sum(o.total_poisha) as spend,
      count(*) filter (where o.status = 'refunded') as refunds
    from undal.undal_orders o
    where char_length(btrim(o.delivery_address)) >= 10
      and o.created_at >= now() - interval '60 days'
    group by 1
    having count(distinct o.customer_uid) >= 6
       and count(*) filter (where o.status = 'refunded') >= 2
  loop
    perform undal.raise_finding(
      'shared_address',
      left(v_row.address, 200),
      case when v_row.refunds >= 5 then 'urgent' when v_row.refunds >= 3 then 'act' else 'watch' end,
      format('%s accounts at one address, %s refunds in 60 days.',
             v_row.customers, v_row.refunds),
      jsonb_build_object(
        'address', v_row.address,
        'customers', v_row.customers,
        'orders', v_row.orders,
        'spendPoisha', coalesce(v_row.spend, 0),
        'refunds', v_row.refunds));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_shared_address is
  'Six or more accounts at one address with two or more refunds. An address alone is a hostel; the combination is the signal.';

/**
 * One voucher, many accounts.
 *
 * `0197`'s per-customer limit is per customer, and a farm is many customers. The measure is the
 * *concentration*: a code spent ten times by ten different customers inside an hour, where the
 * same accounts share a device, is different from a lunchtime promotion.
 *
 * This reads `undal_promo_redemptions` with the referrals' client ids joined on the customer —
 * the join is what makes it a finding rather than a popular code.
 */
create or replace function undal.detect_voucher_farming()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      p.code,
      count(distinct r.customer_uid) as customers,
      count(distinct coalesce(nullif(btrim(rf.client_id), ''), r.customer_uid)) as devices,
      sum(r.discount_poisha) as discount,
      min(r.reserved_at) as first_use,
      max(r.reserved_at) as last_use
    from undal.undal_promo_redemptions r
    join undal.undal_promos p on p.id = r.promo_id
    left join undal.undal_referrals rf on rf.invitee_uid = r.customer_uid
    where r.status = 'spent'
      and r.reserved_at >= now() - interval '14 days'
    group by p.code
    having count(distinct r.customer_uid) >= 4
       and count(distinct coalesce(nullif(btrim(rf.client_id), ''), r.customer_uid))
           < count(distinct r.customer_uid)
  loop
    perform undal.raise_finding(
      'voucher_farming',
      v_row.code,
      case when v_row.discount >= 100000 then 'urgent'
           when v_row.discount >= 30000 then 'act' else 'watch' end,
      format('%s spent ৳%s across %s customers on %s device(s) in 14 days.',
             v_row.code, coalesce(v_row.discount, 0) / 100, v_row.customers, v_row.devices),
      jsonb_build_object(
        'code', v_row.code,
        'customers', v_row.customers,
        'devices', v_row.devices,
        'discountPoisha', coalesce(v_row.discount, 0),
        'firstUse', v_row.first_use,
        'lastUse', v_row.last_use));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_voucher_farming is
  'A code spent by more customers than there were devices. The count of devices is the signal, not the count of redemptions.';

/**
 * Cash collected and not remitted.
 *
 * The most expensive fraud in this market and the simplest to detect: a shift's
 * `cod_collected_poisha` against whether an approved remittance exists for that shift. `0154`
 * records a remittance as a bKash transaction plus a human approval, with no amount column of its
 * own — the amount is the shift's — so the signal is an *absence*: cash collected, three days
 * past the shift, and nothing approved.
 *
 * A shortfall of ৳500 is the floor. Below it is a rounding argument between a rider and a
 * cashier; above it is a person who needs to be asked a question.
 */
create or replace function undal.detect_cod_shortfall()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      s.rider_uid,
      count(*) as shifts,
      sum(s.cod_collected_poisha) as collected,
      max(s.ended_at) as latest
    from undal.undal_rider_shifts s
    where s.status in ('ended', 'locked_pending_remittance')
      and s.ended_at <= now() - interval '3 days'
      and s.ended_at >= now() - interval '30 days'
      and s.cod_collected_poisha > 0
      /* A shift is "remitted" when an approved claim exists against it. `0154`'s remittance
         table records the bKash transaction, the selfie and the screenshot, and a human
         approves it — so the absence of an approved row is the finding, not a missing amount.
         There is no money column on it by design: the cash total is the shift's. */
      and not exists (
        select 1 from undal.undal_cod_remittances r
         where r.shift_id = s.id and r.status = 'approved')
    group by s.rider_uid
    having sum(s.cod_collected_poisha) >= 50000
  loop
    perform undal.raise_finding(
      'cod_shortfall',
      v_row.rider_uid,
      case when v_row.collected >= 500000 then 'urgent'
           when v_row.collected >= 150000 then 'act' else 'watch' end,
      format('৳%s of cash collected over %s shift(s), three days after closing, with no remittance approved.',
             v_row.collected / 100, v_row.shifts),
      jsonb_build_object(
        'riderUid', v_row.rider_uid,
        'shifts', v_row.shifts,
        'collectedPoisha', coalesce(v_row.collected, 0),
        'latestShiftEndedAt', v_row.latest));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_cod_shortfall is
  'Cash collected on shifts older than three days with no approved remittance. The floor is ৳500.';

/**
 * A rider fined three times in a week.
 *
 * `0196` caps the money at a third of the week and says nothing about the count. Three penalties
 * in seven days is not a rider having a bad week — it is either a rider the platform should
 * stop dispatching to, or an operator using the penalty tool as a management style. The finding
 * leaves that judgement to a human and puts both numbers in front of them.
 */
create or replace function undal.detect_penalty_cluster()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      p.rider_uid,
      count(*) as penalties,
      sum(p.amount_poisha) as amount,
      count(distinct p.rule) as rules,
      count(distinct p.raised_by) as raisers,
      max(p.created_at) as latest
    from undal.undal_rider_penalties p
    where p.created_at >= now() - interval '7 days'
      and p.status <> 'waived'
    group by p.rider_uid
    having count(*) >= 3
  loop
    perform undal.raise_finding(
      'penalty_cluster',
      v_row.rider_uid,
      case when v_row.penalties >= 5 or v_row.raisers = 1 then 'act' else 'watch' end,
      format('%s penalties (৳%s) in seven days from %s operator(s).',
             v_row.penalties, coalesce(v_row.amount, 0) / 100, v_row.raisers),
      jsonb_build_object(
        'riderUid', v_row.rider_uid,
        'penalties', v_row.penalties,
        'amountPoisha', coalesce(v_row.amount, 0),
        'rules', v_row.rules,
        'raisers', v_row.raisers,
        'latest', v_row.latest));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_penalty_cluster is
  'Three or more live penalties in seven days. One operator raising all of them is a management problem, not a rider one.';

/**
 * A term typed hundreds of times and never found.
 *
 * `0199` logged searches for the catalogue team. In volume, from one address or one device, the
 * same unfound term hundreds of times is somebody mapping the catalogue — and the cheapest way
 * to tell is that no human types the same misspelling two hundred times.
 */
create or replace function undal.detect_search_scraping()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select
      lower(l.term) as term,
      count(*) as attempts,
      max(l.searched_at) as latest
    from undal.undal_search_log l
    where l.results = 0
      and l.searched_at >= now() - interval '1 day'
    group by 1
    having count(*) >= 200
  loop
    perform undal.raise_finding(
      'search_scraping',
      v_row.term,
      'watch',
      format('“%s” typed %s times in a day with no results.', v_row.term, v_row.attempts),
      jsonb_build_object('term', v_row.term, 'attempts', v_row.attempts, 'latest', v_row.latest));
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

comment on function undal.detect_search_scraping is
  'One unfound term typed 200+ times a day. No human types the same dead end that many times.';

/** Every detector, in one call. The sweep's answer is the sum, and its silence is a zero. */
create or replace function undal.run_fraud_sweep()
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_device integer;
  v_address integer;
  v_voucher integer;
  v_cod integer;
  v_penalty integer;
  v_scrape integer;
begin
  v_device := undal.detect_shared_device();
  v_address := undal.detect_shared_address();
  v_voucher := undal.detect_voucher_farming();
  v_cod := undal.detect_cod_shortfall();
  v_penalty := undal.detect_penalty_cluster();
  v_scrape := undal.detect_search_scraping();

  return jsonb_build_object(
    'sharedDevice', v_device,
    'sharedAddress', v_address,
    'voucherFarming', v_voucher,
    'codShortfall', v_cod,
    'penaltyCluster', v_penalty,
    'searchScraping', v_scrape,
    'total', v_device + v_address + v_voucher + v_cod + v_penalty + v_scrape);
end
$$;

comment on function undal.run_fraud_sweep is
  'Every detector, returning how many findings each touched. Idempotent per open finding.';

-- ---------------------------------------------------------------------------
-- 3. The queue, and the decision
-- ---------------------------------------------------------------------------

/**
 * The queue an operator works through.
 *
 * Ordered by severity then age, because an `urgent` finding from this morning outranks a `watch`
 * from last week. `age_hours` travels with each row: a queue whose rows do not say how long they
 * have waited is a queue nobody triages.
 */
create or replace function undal.fraud_queue(p_limit integer default 50)
returns table (
  finding_id uuid,
  kind text,
  subject text,
  severity text,
  summary text,
  evidence jsonb,
  age_hours integer,
  detected_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    f.id,
    f.kind,
    f.subject,
    f.severity,
    f.summary,
    f.evidence,
    floor(extract(epoch from (now() - f.detected_at)) / 3600)::integer,
    f.detected_at
  from undal.undal_fraud_findings f
  where f.status = 'open'
  order by
    case f.severity when 'urgent' then 0 when 'act' then 1 else 2 end,
    f.detected_at asc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

comment on function undal.fraud_queue is
  'Open findings, urgent first and then oldest. The age is the number that makes a backlog real.';

/**
 * Decide one finding.
 *
 * Two outcomes and both need a sentence: an *actioned* finding without a note is an operator who
 * did something nobody can review, and a *dismissed* one without a note is the blind spot that
 * goes unnoticed. The same eight characters `kyc_decide` demands, for the same reason.
 */
create or replace function undal.decide_finding(
  p_finding uuid,
  p_actioned boolean,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_note text := btrim(coalesce(p_note, ''));
  v_row undal.undal_fraud_findings;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only support may decide a finding' using errcode = '42501';
  end if;
  if char_length(v_note) < 8 then
    raise exception 'say what you did, in at least eight characters' using errcode = '22023';
  end if;

  select * into v_row from undal.undal_fraud_findings where id = p_finding for update;
  if not found then
    raise exception 'no such finding' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'this finding is already %', v_row.status using errcode = '23505';
  end if;

  update undal.undal_fraud_findings
     set status = case when p_actioned then 'actioned' else 'dismissed' end,
         decided_by = v_actor,
         decision = v_note,
         decided_at = now()
   where id = p_finding;

  return jsonb_build_object(
    'findingId', p_finding,
    'status', case when p_actioned then 'actioned' else 'dismissed' end,
    'line', case when p_actioned
      then format('Actioned: %s', v_note)
      else format('Dismissed: %s', v_note) end);
end
$$;

comment on function undal.decide_finding is
  'Close a finding with a note. Both outcomes need one: an action with no note cannot be reviewed, and a dismissal with no note hides a blind spot.';

/**
 * What a finding says about a *person*, for the support call.
 *
 * One read, no joins to anything private: the findings about a subject, the decisions taken, and
 * how many times the same shape has been dismissed. The third number is the one that matters —
 * a shape dismissed eleven times by four operators is a detector that is wrong, not eleven
 * innocent people.
 */
create or replace function undal.fraud_history(p_subject text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_findings jsonb;
  v_dismissed integer;
  v_actioned integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id,
           'kind', f.kind,
           'severity', f.severity,
           'status', f.status,
           'summary', f.summary,
           'detectedAt', f.detected_at,
           'decidedAt', f.decided_at,
           'decidedBy', f.decided_by,
           'decision', f.decision) order by f.detected_at desc), '[]'::jsonb)
    into v_findings
    from undal.undal_fraud_findings f
   where f.subject = p_subject;

  select
    count(*) filter (where status = 'dismissed'),
    count(*) filter (where status = 'actioned')
    into v_dismissed, v_actioned
    from undal.undal_fraud_findings
   where subject = p_subject;

  return jsonb_build_object(
    'subject', p_subject,
    'findings', v_findings,
    'count', jsonb_array_length(v_findings),
    'dismissed', v_dismissed,
    'actioned', v_actioned,
    'line', case
      when jsonb_array_length(v_findings) = 0 then 'Nothing has been flagged about this subject.'
      when v_actioned > 0 then format('%s finding(s), %s actioned.', jsonb_array_length(v_findings), v_actioned)
      when v_dismissed = jsonb_array_length(v_findings) then
        format('%s finding(s), every one dismissed. The detector may be wrong here.',
               jsonb_array_length(v_findings))
      else format('%s finding(s), %s open.', jsonb_array_length(v_findings),
                  jsonb_array_length(v_findings) - v_dismissed - v_actioned) end);
end
$$;

comment on function undal.fraud_history is
  'Everything flagged about one subject, with the dismissals counted: a shape dismissed every time is a wrong detector.';

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.raise_finding(text, text, text, text, jsonb) from public;
revoke all on function undal.detect_shared_device() from public;
revoke all on function undal.detect_shared_address() from public;
revoke all on function undal.detect_voucher_farming() from public;
revoke all on function undal.detect_cod_shortfall() from public;
revoke all on function undal.detect_penalty_cluster() from public;
revoke all on function undal.detect_search_scraping() from public;
revoke all on function undal.run_fraud_sweep() from public;
revoke all on function undal.fraud_queue(integer) from public;
revoke all on function undal.decide_finding(uuid, boolean, text) from public;
revoke all on function undal.fraud_history(text) from public;

grant execute on function undal.raise_finding(text, text, text, text, jsonb) to service_role;
grant execute on function undal.detect_shared_device() to service_role;
grant execute on function undal.detect_shared_address() to service_role;
grant execute on function undal.detect_voucher_farming() to service_role;
grant execute on function undal.detect_cod_shortfall() to service_role;
grant execute on function undal.detect_penalty_cluster() to service_role;
grant execute on function undal.detect_search_scraping() to service_role;
grant execute on function undal.run_fraud_sweep() to service_role;
grant execute on function undal.fraud_queue(integer) to service_role;
grant execute on function undal.decide_finding(uuid, boolean, text) to service_role;
grant execute on function undal.fraud_history(text) to service_role;

set search_path = public, extensions, pg_temp;
