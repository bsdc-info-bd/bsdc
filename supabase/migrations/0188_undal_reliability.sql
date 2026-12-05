-- Undal reliability and analytics (Response 41).
--
-- R1–R40 answered "does the platform do the thing". This migration answers the two questions
-- that decide whether it keeps doing the thing at a scale nobody is watching:
--
--   * **what happens when a dependency is slow, or down, or lies?** A push, a tracking mirror
--     and a dispatch call are all network calls to somebody else's process. Today each one is
--     fire-and-forget with its failure swallowed, which is correct per call and wrong in
--     aggregate: a flaky FCM looks exactly like a quiet evening, and the first person to find
--     out is a customer whose order never rang.
--   * **what does the platform actually earn, per zone, per kitchen, per hour?** The operator
--     screen shows a live snapshot. An enterprise operator needs the trend, and a trend needs
--     a settlement run rather than a query over a mutating table.
--
-- ### The three pieces
--
--   1. **`undal_outbox`** — an intent to deliver something, written in the same transaction as
--      the fact that caused it, drained by the cron with an exponential backoff and a dead
--      letter. This is the reliable-delivery spine: *no notification is lost because the
--      Worker that would have sent it was restarting.*
--   2. **`undal_job_leases`** + `claim_job_lease` — the multi-instance lock. Two Workers running
--      the same sweep must not both cancel the same order; a lease with a hard expiry is what
--      makes "one cron, many instances" safe.
--   3. **`undal_settlement_runs`** + `undal_settlement_lines` — the periodic, immutable statement
--      of what the ledger said at a moment. A dashboard over `undal_ledger` answers "what is
--      true now"; a settlement run answers "what was true on the 3rd", which is the question
--      finance actually asks.
--
-- No `begin;`/`commit;`: the runner applies each migration inside one transaction.

-- ---------------------------------------------------------------------------
-- 1. Outbox
-- ---------------------------------------------------------------------------

/**
 * An intent to deliver something outside this database.
 *
 * The row is written in the same statement as the fact that caused it (`place_order`,
 * `complete_delivery`, a vendor's accept) — not afterwards, from the Worker — so there is no
 * window where the order exists and the notification that announces it does not.
 *
 * `dedupe_key` is the reason this is idempotent rather than merely retried: a unique index on
 * it means a caller that writes the same intent twice (a retried request, a replayed tick)
 * enqueues one message, not two. The key is the *fact*, not the attempt: `order:<id>:accepted`,
 * never a uuid.
 *
 * `next_attempt_at` with an index is the whole scheduler. Drain = `select … where status =
 * 'pending' and next_attempt_at <= now() order by next_attempt_at for update skip locked`.
 */
create table if not exists undal.undal_outbox (
  id              uuid primary key default gen_random_uuid(),
  -- The thing to do: a notification type, or an internal job kind.
  kind            text not null check (char_length(kind) between 1 and 40),
  -- `push` is a device message; `internal` is a call to another Worker; `webhook` is a partner.
  channel         text not null default 'push' check (channel in ('push','internal','webhook')),
  payload         jsonb not null default '{}'::jsonb,
  dedupe_key      text not null check (char_length(dedupe_key) between 1 and 120),
  status          text not null default 'pending'
    check (status in ('pending','inflight','sent','dead','cancelled')),
  attempts        integer not null default 0 check (attempts >= 0),
  max_attempts    integer not null default 5 check (max_attempts between 1 and 20),
  next_attempt_at timestamptz not null default now(),
  -- The lease: a drain that dies mid-send must not leave the row inflight forever. `locked_by`
  -- names the instance so a stuck row can be attributed to a release, not just to "the cron".
  locked_by       text not null default '',
  locked_until    timestamptz,
  last_error      text not null default '' check (char_length(last_error) <= 300),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);

-- One intent per fact. This is what makes a retried request enqueue one message.
create unique index if not exists undal_outbox_dedupe_once
  on undal.undal_outbox (dedupe_key);

-- The drain's only query. Partial on `pending`, because a table of sent rows is history and
-- history must not be in the hot index.
create index if not exists undal_outbox_due_idx
  on undal.undal_outbox (next_attempt_at)
  where status = 'pending';

create index if not exists undal_outbox_dead_idx
  on undal.undal_outbox (created_at desc)
  where status = 'dead';

comment on table undal.undal_outbox is
  'Deliveries to the outside world, written with the fact that caused them and drained by the cron. Unique on dedupe_key: one intent per fact, however many times it is written.';

alter table undal.undal_outbox enable row level security;
-- No policy: nothing a customer or a vendor can read. The cron uses the service role, and a
-- partner webhook payload is not a customer's document.

/**
 * Enqueue one intent. Idempotent on `dedupe_key`.
 *
 * Returns the id of the row that exists afterwards — the new one or the one already there —
 * so a caller can log "this was already queued" without a second query and without failing.
 */
create or replace function undal.enqueue(
  p_kind text,
  p_channel text,
  p_payload jsonb,
  p_dedupe_key text,
  p_delay_seconds integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  if coalesce(btrim(p_kind), '') = '' then
    raise exception 'an outbox row needs a kind' using errcode = '22023';
  end if;
  if coalesce(btrim(p_dedupe_key), '') = '' then
    raise exception 'an outbox row needs a dedupe key, or it is a message nobody can prove was sent once' using errcode = '22023';
  end if;

  insert into undal.undal_outbox (kind, channel, payload, dedupe_key, next_attempt_at)
  values (
    p_kind,
    coalesce(nullif(btrim(p_channel), ''), 'push'),
    coalesce(p_payload, '{}'::jsonb),
    p_dedupe_key,
    now() + make_interval(secs => greatest(coalesce(p_delay_seconds, 0), 0))
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from undal.undal_outbox where dedupe_key = p_dedupe_key;
  end if;

  return v_id;
end
$$;

comment on function undal.enqueue is
  'Queue one delivery, idempotent on the fact it describes. Returns the existing row''s id when the intent was already queued.';

/**
 * Claim a batch for one drain.
 *
 * `for update skip locked` is the whole concurrency story: two instances draining at once take
 * different rows, and neither waits for the other. `locked_until` is the lease in case the
 * holder dies between claiming and sending.
 */
create or replace function undal.claim_outbox(p_limit integer, p_instance text)
returns setof undal.undal_outbox
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  return query
  with due as (
    select o.id
    from undal.undal_outbox o
    where (o.status = 'pending' and o.next_attempt_at <= now())
       or (o.status = 'inflight' and o.locked_until is not null and o.locked_until < now())
    order by o.next_attempt_at asc
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  )
  update undal.undal_outbox o
     set status = 'inflight',
         locked_by = coalesce(p_instance, ''),
         locked_until = now() + interval '2 minutes'
   where o.id in (select id from due)
   returning o.*;
end
$$;

comment on function undal.claim_outbox is
  'Claim due deliveries for one drain instance. Skip-locked, with a two-minute lease so a dead drain does not strand a row.';

/**
 * Settle one attempt.
 *
 * Three outcomes, and the difference between them is the point:
 *   * **sent** — done, whatever it took;
 *   * **retry** — a transient failure: back off exponentially (`2^attempts` seconds, capped at
 *     ten minutes) and try again, until `max_attempts`;
 *   * **dead** — the row has run out of attempts, or the failure was permanent. A dead row is
 *     *visible*: it is what the operator screen and the alert count. A retry loop with no dead
 *     letter is a message that is either delivered or silently forgotten.
 */
create or replace function undal.settle_outbox(
  p_id uuid,
  p_outcome text,
  p_error text default ''
)
returns text
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_outbox;
  v_next integer;
  v_delay integer;
begin
  select * into v_row from undal.undal_outbox where id = p_id for update;
  if not found then
    raise exception 'no such outbox row' using errcode = 'P0002';
  end if;

  if p_outcome = 'sent' then
    update undal.undal_outbox
       set status = 'sent', sent_at = now(), locked_by = '', locked_until = null,
           attempts = attempts + 1, last_error = ''
     where id = p_id;
    return 'sent';
  end if;

  if p_outcome not in ('retry', 'dead') then
    raise exception 'unknown outcome %', p_outcome using errcode = '22023';
  end if;

  v_next := v_row.attempts + 1;

  if p_outcome = 'dead' or v_next >= v_row.max_attempts then
    update undal.undal_outbox
       set status = 'dead', attempts = v_next, locked_by = '', locked_until = null,
           last_error = left(coalesce(p_error, ''), 300)
     where id = p_id;
    return 'dead';
  end if;

  -- 2, 4, 8, 16 … capped at ten minutes. The cap matters: an outage that lasts an hour must
  -- not push the next attempt an hour and a half out, or the recovery itself is invisible.
  v_delay := least(power(2, v_next)::integer, 600);

  update undal.undal_outbox
     set status = 'pending', attempts = v_next, locked_by = '', locked_until = null,
         next_attempt_at = now() + make_interval(secs => v_delay),
         last_error = left(coalesce(p_error, ''), 300)
   where id = p_id;

  return 'retry';
end
$$;

comment on function undal.settle_outbox is
  'Record one delivery attempt: sent, retry with exponential backoff, or dead. A dead row is visible, not forgotten.';

/**
 * The queue's health, as one row.
 *
 * The operator screen and the alert both need the same numbers, and computing them in two
 * places is how one says "0 pending" while the other says "412". `oldest_pending_seconds` is
 * the number that matters: a backlog of five that clears in a second is not an incident, and a
 * backlog of one that has waited twenty minutes is.
 */
create or replace function undal.outbox_health()
returns table (
  pending integer,
  inflight integer,
  dead integer,
  sent_last_hour integer,
  oldest_pending_seconds integer
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    count(*) filter (where status = 'pending')::integer,
    count(*) filter (where status = 'inflight')::integer,
    count(*) filter (where status = 'dead')::integer,
    count(*) filter (where status = 'sent' and sent_at > now() - interval '1 hour')::integer,
    coalesce(extract(epoch from now() - min(next_attempt_at)
             filter (where status = 'pending'))::integer, 0)
  from undal.undal_outbox;
$$;

comment on function undal.outbox_health is
  'Pending, inflight, dead, sent-in-the-last-hour and the age of the oldest pending row — the five numbers the drain screen and the alert both read.';

/**
 * Give up on rows that have been inflight past their lease.
 *
 * Called at the start of every drain. Without it a Worker that was killed between `claim` and
 * `settle` leaves a row inflight, and `claim_outbox` does re-take it eventually — but the
 * *attempt* is not counted, so a row that kills its worker on every send retries forever. This
 * counts the attempt, and the retry budget then ends it in `dead`.
 */
create or replace function undal.reap_stale_outbox()
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer := 0;
begin
  update undal.undal_outbox
     set status = case when attempts + 1 >= max_attempts then 'dead' else 'pending' end,
         attempts = attempts + 1,
         next_attempt_at = now() + make_interval(secs => least(power(2, attempts + 1)::integer, 600)),
         last_error = 'the drain holding this row stopped responding',
         locked_by = '',
         locked_until = null
   where status = 'inflight'
     and locked_until is not null
     and locked_until < now();

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

comment on function undal.reap_stale_outbox is
  'Count the attempt for a row whose drain died mid-send, so a message that kills its sender still ends in `dead`.';

-- ---------------------------------------------------------------------------
-- 2. Job leases: one sweep, many instances
-- ---------------------------------------------------------------------------

/**
 * A named lock with an expiry.
 *
 * Cloudflare runs as many isolates as it likes; two of them calling the same sweep at the same
 * second is normal, not exceptional. `undal_job_leases` is the mutex: a job either takes the
 * lease or is told who holds it and until when.
 *
 * The expiry is not a nicety. A lease without one is a deadlock the first time an instance dies
 * holding it, and the platform then stops sweeping with no error anywhere.
 */
create table if not exists undal.undal_job_leases (
  name         text primary key check (char_length(name) between 1 and 80),
  holder       text not null default '',
  expires_at   timestamptz not null,
  last_run_at  timestamptz,
  last_result  text not null default '' check (char_length(last_result) <= 200),
  runs         bigint not null default 0
);

comment on table undal.undal_job_leases is
  'A named lock with an expiry, so one cron across many instances runs a sweep once and a dead holder cannot stop the platform.';

alter table undal.undal_job_leases enable row level security;

/**
 * Take a lease, or report that somebody else has it.
 *
 * Returns true when this caller now holds it. The `on conflict … where expires_at < now()`
 * is the atomic test-and-set: a lease that has expired is taken over, a live one is not.
 */
create or replace function undal.claim_job_lease(p_name text, p_holder text, p_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_taken boolean := false;
begin
  insert into undal.undal_job_leases (name, holder, expires_at)
  values (p_name, coalesce(p_holder, ''), now() + make_interval(secs => greatest(coalesce(p_seconds, 60), 5)))
  on conflict (name) do update
    set holder = excluded.holder,
        expires_at = excluded.expires_at
    where undal.undal_job_leases.expires_at < now()
  returning true into v_taken;

  -- `returning` does not fire when the `do update … where` declined the row, so a null here
  -- means "somebody else holds a live lease" and not "the insert failed".
  return coalesce(v_taken, false);
end
$$;

comment on function undal.claim_job_lease is
  'Atomic test-and-set for a named job. Takes over an expired lease; refuses a live one.';

/** Record what the run did, while still holding the lease. */
create or replace function undal.finish_job_lease(p_name text, p_holder text, p_result text)
returns void
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  update undal.undal_job_leases
     set last_run_at = now(),
         last_result = left(coalesce(p_result, ''), 200),
         runs = runs + 1,
         expires_at = least(expires_at, now())
   where name = p_name and holder = p_holder;
end
$$;

comment on function undal.finish_job_lease is
  'Record the outcome of a leased run and release it early, so the next tick does not wait out the full lease.';

/** Every lease, as the operator screen shows it: held by whom, until when, last result. */
create or replace function undal.job_leases()
returns table (
  name text,
  holder text,
  expires_at timestamptz,
  held boolean,
  last_run_at timestamptz,
  last_result text,
  runs bigint
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select l.name, l.holder, l.expires_at, l.expires_at > now(), l.last_run_at, l.last_result, l.runs
  from undal.undal_job_leases l
  order by l.name asc;
$$;

comment on function undal.job_leases is
  'Every job lease with whether it is currently held — the line an operator reads when a sweep "stopped running".';

-- ---------------------------------------------------------------------------
-- 3. Settlement: what the ledger said, on a date
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_settlement_runs (
  id            uuid primary key default gen_random_uuid(),
  period_start  timestamptz not null,
  period_end    timestamptz not null,
  -- `manual` is an operator asking for one; `daily` is the cron. The distinction is what tells
  -- a finance reader whether a gap in the series is a bug or a Saturday.
  -- Named `source`, not `trigger`: `trigger` is reserved, and a column that needs quoting in
  -- every statement is a column somebody will mis-quote once.
  source        text not null default 'manual' check (source in ('manual','daily','weekly')),
  created_by    text not null default '',
  lines         integer not null default 0,
  gross_poisha  bigint not null default 0,
  net_poisha    bigint not null default 0,
  created_at    timestamptz not null default now(),
  constraint undal_settlement_window check (period_end > period_start)
);

comment on table undal.undal_settlement_runs is
  'An immutable statement of what the ledger said between two instants. A dashboard answers "now"; finance asks "on the 3rd".';

create table if not exists undal.undal_settlement_lines (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references undal.undal_settlement_runs (id) on delete cascade,
  kind          text not null,
  owner_uid     text not null,
  -- Positive is money the owner earned, negative is money the platform kept.
  amount_poisha  bigint not null,
  entries       integer not null,
  created_at    timestamptz not null default now()
);

create index if not exists undal_settlement_lines_run_idx
  on undal.undal_settlement_lines (run_id, kind);
create index if not exists undal_settlement_runs_period_idx
  on undal.undal_settlement_runs (period_start desc);

comment on table undal.undal_settlement_lines is
  'Per (kind, owner) totals frozen at settlement time. One row per pair, not one per ledger entry: a statement is a summary, the ledger is the evidence.';

alter table undal.undal_settlement_runs enable row level security;
alter table undal.undal_settlement_lines enable row level security;

/**
 * Settle a window into a run.
 *
 * Refuses a window that overlaps an existing run: two overlapping settlements are two answers
 * to "what did the 3rd earn", and finance cannot tell which one is the truth. A correction is a
 * *new* run for a non-overlapping window, or an adjustment entry — never a rewritten statement.
 *
 * The lines are aggregated from `undal_ledger` by `(kind, owner_uid)`, which is the shape a
 * statement is read in. `gross` is what owners earned, `net` is what the platform kept, and the
 * two are computed separately because netting them is how a commission line disappears.
 */
create or replace function undal.settle(
  p_from timestamptz,
  p_to timestamptz,
  p_trigger text default 'manual',
  p_actor text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_id uuid;
  v_lines integer;
  v_gross bigint;
  v_net bigint;
begin
  if p_to <= p_from then
    raise exception 'a settlement window must end after it starts' using errcode = '22023';
  end if;
  if p_to > now() then
    raise exception 'a settlement window cannot end in the future' using errcode = '22023';
  end if;
  if exists (
    select 1 from undal.undal_settlement_runs r
    where r.period_start < p_to and r.period_end > p_from
  ) then
    raise exception 'that window overlaps a settlement that already exists' using errcode = 'P0001';
  end if;

  insert into undal.undal_settlement_runs (period_start, period_end, source, created_by)
  values (p_from, p_to, coalesce(nullif(btrim(p_trigger), ''), 'manual'), coalesce(p_actor, ''))
  returning id into v_id;

  insert into undal.undal_settlement_lines (run_id, kind, owner_uid, amount_poisha, entries)
  select v_id, l.kind::text, l.owner_uid, sum(l.amount_poisha)::bigint, count(*)::integer
  from undal.undal_ledger l
  where l.created_at >= p_from and l.created_at < p_to
  group by l.kind::text, l.owner_uid;

  get diagnostics v_lines = row_count;

  select
    coalesce(sum(l.amount_poisha) filter (where l.amount_poisha > 0), 0),
    coalesce(sum(l.amount_poisha) filter (where l.amount_poisha < 0), 0)
  into v_gross, v_net
  from undal.undal_ledger l
  where l.created_at >= p_from and l.created_at < p_to;

  update undal.undal_settlement_runs
     set lines = v_lines, gross_poisha = v_gross, net_poisha = v_net
   where id = v_id;

  return v_id;
end
$$;

comment on function undal.settle is
  'Freeze a window of the ledger into an immutable run. Refuses an overlap: two settlements of one window are two answers to one question.';

/**
 * The daily run, for the cron.
 *
 * Idempotent by construction: it settles *yesterday* in Dhaka terms, and the overlap check
 * refuses a second run for the same day — so a cron that fires twice, or an instance that
 * retries, produces one statement. Returns null when the day is already settled, which is not
 * an error.
 */
create or replace function undal.settle_yesterday(p_trigger text default 'daily')
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_to timestamptz := date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka';
  v_from timestamptz := v_to - interval '1 day';
begin
  if exists (
    select 1 from undal.undal_settlement_runs r
    where r.period_start = v_from and r.period_end = v_to
  ) then
    return null;
  end if;
  return undal.settle(v_from, v_to, p_trigger, 'cron');
exception
  when raise_exception then
    -- An overlap from a manual run is not a failure of the cron; the day is settled.
    return null;
end
$$;

comment on function undal.settle_yesterday is
  'Settle the previous Dhaka day, once. A second call is a no-op, so a doubled cron is one statement.';

-- ---------------------------------------------------------------------------
-- 4. Analytics: the numbers an operator acts on, from the ledger
-- ---------------------------------------------------------------------------

/**
 * Revenue and volume for a window, by day, zone and kitchen.
 *
 * Deliberately computed from `undal_ledger` and `undal_orders`, never from a summary table that
 * a bug could have written: a revenue dashboard that disagrees with the ledger is worse than no
 * dashboard, because it is believed.
 *
 * `take_rate_pct` is the platform's commission plus its tax share over the food subtotal — the
 * number that decides whether a zone is worth operating. It is a percentage of *subtotal*, not
 * of total: a delivery fee is pass-through to the rider and counting it as revenue is how a
 * platform convinces itself it is profitable.
 */
create or replace function undal.revenue_report(
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  day date,
  zone_id uuid,
  zone_name text,
  orders integer,
  delivered integer,
  cancelled integer,
  subtotal_poisha bigint,
  delivery_poisha bigint,
  commission_poisha bigint,
  tax_poisha bigint,
  take_rate_pct numeric
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    (o.created_at at time zone 'Asia/Dhaka')::date as day,
    z.id as zone_id,
    z.name as zone_name,
    count(*)::integer as orders,
    count(*) filter (where o.status = 'delivered')::integer as delivered,
    count(*) filter (where o.status = 'cancelled')::integer as cancelled,
    coalesce(sum(o.subtotal_poisha), 0)::bigint as subtotal_poisha,
    coalesce(sum(o.delivery_fee_poisha), 0)::bigint as delivery_poisha,
    coalesce(sum(o.commission_poisha), 0)::bigint as commission_poisha,
    coalesce(sum(o.tax_poisha), 0)::bigint as tax_poisha,
    case
      when coalesce(sum(o.subtotal_poisha), 0) = 0 then 0
      else round(
        (sum(o.commission_poisha) + sum(o.tax_poisha))::numeric * 100
          / sum(o.subtotal_poisha)::numeric, 2)
    end as take_rate_pct
  from undal.undal_orders o
  left join undal.undal_stores s on s.id = o.store_id
  -- The zone a store's kitchen sits in, resolved by containment at report time against the
  -- polygon 0154 stores. A store that moves between zones changes tomorrow's report and not
  -- yesterday's, which is what a date-ranged report is for, and the `where active` is what
  -- stops a retired zone from appearing in a fresh report as if it still existed.
  left join lateral (
    select g.id, g.name
    from undal.undal_geofence_zones g
    where g.active
      -- `point_in_ring(p_lng, p_lat, p_ring)` — the ring is [lng, lat] pairs, which is the order
      -- the column stores and the order the dashboards draw.
      and undal.point_in_ring(s.lng, s.lat, g.polygon)
    limit 1
  ) z on true
  where o.created_at >= p_from and o.created_at < p_to
  group by (o.created_at at time zone 'Asia/Dhaka')::date, z.id, z.name
  order by day desc, orders desc;
$$;

comment on function undal.revenue_report is
  'Revenue and volume by day and zone, computed from orders and the ledger. Take rate is a percentage of food subtotal, not of total.';

/**
 * The kitchen league table for a window.
 *
 * `accept_seconds` is the median time from `placed` to `confirmed` read out of the status
 * history, because a kitchen that accepts in four minutes and one that accepts in four seconds
 * have the same acceptance *rate* and completely different customers.
 */
create or replace function undal.store_report(
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  store_id uuid,
  store_name text,
  orders integer,
  delivered integer,
  cancelled integer,
  revenue_poisha bigint,
  avg_rating numeric,
  prepare_seconds integer,
  cancel_rate_pct numeric
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    s.id,
    s.name,
    count(o.id)::integer,
    count(o.id) filter (where o.status = 'delivered')::integer,
    count(o.id) filter (where o.status = 'cancelled')::integer,
    coalesce(sum(o.subtotal_poisha) filter (where o.status = 'delivered'), 0)::bigint,
    s.avg_rating,
    coalesce((
      select extract(epoch from percentile_cont(0.5) within group (
               order by (h.created_at - o2.created_at)
             ))::integer
      from undal.undal_orders o2
      join undal.undal_order_status_history h
        on h.order_id = o2.id and h.to_status = 'confirmed'
      where o2.store_id = s.id
        and o2.created_at >= p_from and o2.created_at < p_to
    ), 0) as prepare_seconds,
    case
      when count(o.id) = 0 then 0
      else round(
        count(o.id) filter (where o.status = 'cancelled')::numeric * 100 / count(o.id)::numeric, 2)
    end as cancel_rate_pct
  from undal.undal_stores s
  left join undal.undal_orders o
    on o.store_id = s.id and o.created_at >= p_from and o.created_at < p_to
  where s.status = 'approved'
  group by s.id, s.name, s.avg_rating
  order by count(o.id) filter (where o.status = 'delivered') desc, s.name asc;
$$;

comment on function undal.store_report is
  'The kitchen league table: volume, revenue, rating, median accept time and cancel rate. Acceptance speed is the median, not the mean.';

/**
 * Cohort retention: of the customers whose first delivered order was in one week, how many
 * ordered again in the following weeks.
 *
 * The one number that answers "is the platform growing or buying its own orders". A weekly
 * cohort read over `undal_orders` — no summary table, because a retention number computed from
 * a materialised view is a retention number that stops being true and nobody notices.
 */
create or replace function undal.retention(p_weeks integer default 8)
returns table (
  cohort_week date,
  cohort_size integer,
  week_offset integer,
  returned integer,
  retention_pct numeric
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with span as (
    select greatest(1, least(coalesce(p_weeks, 8), 26)) as weeks
  ),
  firsts as (
    select
      o.customer_uid,
      date_trunc('week', min(o.created_at) at time zone 'Asia/Dhaka')::date as first_week
    from undal.undal_orders o
    where o.status = 'delivered'
    group by o.customer_uid
  ),
  cohorts as (
    select f.customer_uid, f.first_week
    from firsts f, span
    where f.first_week >= date_trunc('week', (now() at time zone 'Asia/Dhaka'))::date
                            - make_interval(weeks => span.weeks)
  ),
  activity as (
    select
      c.customer_uid,
      c.first_week,
      -- Whole weeks between the cohort week and this order's week.
      ((date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date - c.first_week) / 7)::integer
        as week_offset
    from cohorts c
    join undal.undal_orders o
      on o.customer_uid = c.customer_uid
     and o.status = 'delivered'
  ),
  sizes as (
    select first_week, count(distinct customer_uid)::integer as cohort_size
    from cohorts
    group by first_week
  )
  select
    a.first_week as cohort_week,
    s.cohort_size,
    a.week_offset,
    count(distinct a.customer_uid)::integer as returned,
    case
      when s.cohort_size = 0 then 0
      else round(count(distinct a.customer_uid)::numeric * 100 / s.cohort_size::numeric, 1)
    end as retention_pct
  from activity a
  join sizes s on s.first_week = a.first_week
  where a.week_offset between 0 and (select weeks from span)
  group by a.first_week, s.cohort_size, a.week_offset
  order by a.first_week desc, a.week_offset asc;
$$;

comment on function undal.retention is
  'Weekly cohort retention from delivered orders, computed live. A retention number from a stale summary table is worse than none.';

-- ---------------------------------------------------------------------------
-- 5. Wiring: the facts that must enqueue, not the Worker that hopes
-- ---------------------------------------------------------------------------

/**
 * A new order announces itself, in the transaction that creates it.
 *
 * The old path called the notifications Worker from `placeOrder` *after* the insert. A Worker
 * that restarts between the two leaves an order no kitchen ever heard about, and nothing
 * anywhere recorded that it should have heard. The trigger writes the intent; the drain sends it.
 *
 * `order_placed` and the vendor's ping share one key per (order, type), so a retried place —
 * which `client_token` already makes one order — enqueues one message.
 */
create or replace function undal.enqueue_order_placed()
returns trigger
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_owner text;
begin
  select owner_uid into v_owner from undal.undal_stores where id = new.store_id;

  if v_owner is not null then
    perform undal.enqueue(
      'order_placed', 'push',
      jsonb_build_object('orderId', new.id, 'storeId', new.store_id, 'uid', v_owner),
      'order:' || new.id::text || ':placed');
  end if;

  -- The customer's own confirmation is a different document to a different person on a
  -- different screen; sharing a dedupe key with the vendor's would drop one of them.
  perform undal.enqueue(
    'order_confirmed', 'push',
    jsonb_build_object('orderId', new.id, 'uid', new.customer_uid),
    'order:' || new.id::text || ':customer-confirmed');

  return new;
end
$$;

drop trigger if exists undal_orders_enqueue_placed on undal.undal_orders;
create trigger undal_orders_enqueue_placed
  after insert on undal.undal_orders
  for each row execute function undal.enqueue_order_placed();

/**
 * A delivery that lands enqueues the receipt and pays the referral.
 *
 * Both are facts about *the same instant*, and both must happen exactly once per order even
 * though the transition is guarded — `transition_order` refuses a second `delivered`, so a
 * duplicate cannot occur; the dedupe key is the second, independent guard for a replayed
 * history row.
 */
create or replace function undal.enqueue_on_delivery()
returns trigger
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  if new.to_status = 'delivered' then
    perform undal.enqueue(
      'delivered', 'push',
      jsonb_build_object('orderId', new.order_id, 'uid', new.actor_uid),
      'order:' || new.order_id::text || ':delivered');
    -- R40's referral, now paid from the trigger rather than from a Worker call that a restart
    -- could skip. `qualify_referral` is idempotent by status, so this is one payment per order.
    perform undal.qualify_referral(new.order_id);
  end if;
  return new;
end
$$;

drop trigger if exists undal_history_enqueue_delivered on undal.undal_order_status_history;
create trigger undal_history_enqueue_delivered
  after insert on undal.undal_order_status_history
  for each row execute function undal.enqueue_on_delivery();

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.enqueue(text, text, jsonb, text, integer) from public;
revoke all on function undal.claim_outbox(integer, text) from public;
revoke all on function undal.settle_outbox(uuid, text, text) from public;
revoke all on function undal.outbox_health() from public;
revoke all on function undal.reap_stale_outbox() from public;
revoke all on function undal.claim_job_lease(text, text, integer) from public;
revoke all on function undal.finish_job_lease(text, text, text) from public;
revoke all on function undal.job_leases() from public;
revoke all on function undal.settle(timestamptz, timestamptz, text, text) from public;
revoke all on function undal.settle_yesterday(text) from public;
revoke all on function undal.revenue_report(timestamptz, timestamptz) from public;
revoke all on function undal.store_report(timestamptz, timestamptz) from public;
revoke all on function undal.retention(integer) from public;
-- The two trigger functions are invoked by the trigger, never by a client, so they are revoked
-- and deliberately *not* granted: an `execute` grant on a function that writes an outbox row is
-- the ability to send notifications as the platform.
revoke all on function undal.enqueue_order_placed() from public;
revoke all on function undal.enqueue_on_delivery() from public;

grant execute on function undal.enqueue(text, text, jsonb, text, integer) to service_role;
grant execute on function undal.claim_outbox(integer, text) to service_role;
grant execute on function undal.settle_outbox(uuid, text, text) to service_role;
grant execute on function undal.outbox_health() to service_role;
grant execute on function undal.reap_stale_outbox() to service_role;
grant execute on function undal.claim_job_lease(text, text, integer) to service_role;
grant execute on function undal.finish_job_lease(text, text, text) to service_role;
grant execute on function undal.job_leases() to service_role;
grant execute on function undal.settle(timestamptz, timestamptz, text, text) to service_role;
grant execute on function undal.settle_yesterday(text) to service_role;
grant execute on function undal.revenue_report(timestamptz, timestamptz) to service_role;
grant execute on function undal.store_report(timestamptz, timestamptz) to service_role;
grant execute on function undal.retention(integer) to service_role;

grant select on undal.undal_outbox to service_role;
grant select on undal.undal_job_leases to service_role;
grant select on undal.undal_settlement_runs to service_role;
grant select on undal.undal_settlement_lines to service_role;

-- A settlement statement is a vendor's own money: readable by its owner, and nobody else.
grant select on undal.undal_settlement_lines to authenticated;
grant select on undal.undal_settlement_runs to authenticated;

drop policy if exists undal_settlement_lines_own on undal.undal_settlement_lines;
create policy undal_settlement_lines_own on undal.undal_settlement_lines
  for select
  using (owner_uid = undal.current_uid());

drop policy if exists undal_settlement_runs_read on undal.undal_settlement_runs;
create policy undal_settlement_runs_read on undal.undal_settlement_runs
  for select
  using (exists (
    select 1 from undal.undal_settlement_lines l
    where l.run_id = undal.undal_settlement_runs.id
      and l.owner_uid = undal.current_uid()
  ));

set search_path = public, extensions, pg_temp;
