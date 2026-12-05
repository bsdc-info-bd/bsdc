-- ---------------------------------------------------------------------------
-- 0195 — The kitchen's throughput: capacity, the auto-pause, and the promise
--        a kitchen is allowed to move
--
-- `0194` gave a kitchen a way to say "ten more minutes". Writing the proof for it
-- surfaced a contradiction that had been sitting in the schema since `0162`:
-- `guard_prep_minutes` refuses an *increase* while an order is `preparing`, on the
-- reasoning that a kitchen already cooking can only be early. That reasoning was
-- right for the feature `0162` shipped — a downward correction — and wrong for the
-- feature `0194` shipped, because the moment a delay is *discovered* is exactly the
-- moment the food is on the fire. A guard that makes the honest path impossible
-- pushes the kitchen into one of two worse outcomes: say nothing and be late, or
-- cancel the order.
--
-- So this migration does five things.
--
--   1. **Replaces the guard** with one that keeps 0162's rule for an *unrecorded*
--      change and permits a *recorded* one either way. Recorded means "through a
--      function that stamped who and why", which is what `0194`'s
--      `undal_prep_changes` row is.
--   2. **Replaces `bump_prep_time`** to stamp that session variable, because `0194`'s
--      version updated `prep_minutes` directly and would have been refused by the
--      very guard it was meant to work with. `CREATE OR REPLACE` rather than editing
--      `0194`: a migration that has shipped is a fact, and rewriting it would leave
--      two databases with different definitions and one history file.
--   3. **Adds kitchen capacity.** A shop that can cook twenty orders an hour and
--      accepts thirty is not a shop with a queue; it is a shop whose thirtieth
--      customer waits ninety minutes for cold food. Capacity is a *placement* gate:
--      refusing an order at checkout costs the customer thirty seconds, refusing it
--      at accept costs them the evening.
--   4. **Adds the pause.** A kitchen that is drowning has one honest lever today:
--      close the shop, which also stops the orders it *could* cook. A pause is
--      narrower — "no new orders for forty minutes" — and it records why, so the
--      next shift can see what happened.
--   5. **Adds the throughput read model.** Headroom, the current pause, and the
--      orders that will break their promise in the next ten minutes.
--
-- ### The rule this migration keeps
--
-- Every refusal names the number that caused it. "The kitchen is busy" tells a
-- customer nothing and tells support less; "this shop is cooking 24 orders and takes
-- 20 at a time" is a fact somebody can act on — ring the shop, or order elsewhere.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The promise a kitchen may move
-- ---------------------------------------------------------------------------

/**
 * `0162`'s guard, widened by exactly one case.
 *
 * Kept refusals:
 *   * no prep time before the order is accepted — there is no promise to make;
 *   * no prep time once the order is `ready` or beyond — that number is history;
 *   * no *unrecorded* change while cooking — a bare `update` is how a delay is hidden.
 *
 * The new case: a change made through a function that stamped
 * `undal.prep_change = 'recorded'` may move either way. `0194`'s `bump_prep_time`
 * does that stamping, writes the `undal_prep_changes` row with the actor and the
 * reason, and messages the customer when the move is large enough to matter.
 */
create or replace function undal.guard_prep_minutes()
returns trigger
language plpgsql
as $$
begin
  if new.prep_minutes is null or new.prep_minutes is not distinct from old.prep_minutes then
    return new;
  end if;

  if old.status = 'placed' then
    raise exception 'an order must be accepted before a prep time is set'
      using errcode = '23514';
  end if;

  if old.status in ('ready', 'rider_assigned', 'picked_up', 'on_the_way', 'delivered',
                    'cancelled', 'refunded') then
    raise exception 'the prep time for a % order is history', old.status
      using errcode = '23514';
  end if;

  if old.status = 'preparing' then
    -- Recorded changes are allowed in both directions: the kitchen discovering the
    -- mutton needs twenty more minutes is the case this branch exists for.
    if coalesce(current_setting('undal.prep_change', true), '') = 'recorded' then
      return new;
    end if;
    if new.prep_minutes >= old.prep_minutes then
      raise exception 'a kitchen that is already cooking can only shorten its estimate unless the change is recorded in undal_prep_changes'
        using errcode = '23514';
    end if;
    raise exception 'a prep change while cooking must go through undal.bump_prep_time()'
      using errcode = '23514';
  end if;

  return new;
end
$$;

comment on function undal.guard_prep_minutes is
  'Refuses a bare prep-time edit before acceptance or after readiness. A recorded change (0194''s undal_prep_changes) may move either way while cooking.';

-- ---------------------------------------------------------------------------
-- 2. The bump that works with the guard
-- ---------------------------------------------------------------------------

/**
 * Move an order's promised time, before pickup, with a stated reason.
 *
 * The contract is `0194`'s, unchanged; what this version adds is the transaction-local
 * stamp the trigger above looks for, and the reset afterwards. The reset matters: the
 * setting is `set_config(..., true)`, which lasts for the *transaction*, and a caller
 * that bumps two orders in one transaction must not have the second stamped by the
 * first's permission.
 *
 * Refusals, each with its sentence:
 *
 *   * `only the kitchen may change the promised time` (42501)
 *   * `this order is already <status>` (P0001)
 *   * `a promised time is between 1 and 200 minutes` (23514)
 *   * `the new time must differ from the current one` (23514)
 *   * `explain the change in five characters or more` (23514)
 *   * `you have already changed this order's time 3 times` (P0001)
 */
create or replace function undal.bump_prep_time(
  p_order_id uuid,
  p_actor_uid text,
  p_minutes integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_from integer;
  v_role text;
  v_changes integer;
  v_notified boolean;
begin
  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;

  if undal.undal_store_owned_by(v_order.store_id, p_actor_uid) then
    v_role := 'vendor';
  elsif exists (
    select 1 from undal.undal_staff s
     where s.uid = p_actor_uid and s.active and s.role in ('owner', 'admin', 'dispatch')
  ) then
    v_role := 'admin';
  else
    raise exception 'only the kitchen may change the promised time' using errcode = '42501';
  end if;

  if v_order.status not in ('confirmed', 'preparing') then
    raise exception 'this order is already %', v_order.status using errcode = 'P0001';
  end if;

  if p_minutes is null or p_minutes < 1 or p_minutes > 200 then
    raise exception 'a promised time is between 1 and 200 minutes' using errcode = '23514';
  end if;

  v_from := coalesce(v_order.prep_minutes, 20);
  if p_minutes = v_from then
    raise exception 'the new time must differ from the current one' using errcode = '23514';
  end if;

  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'explain the change in five characters or more' using errcode = '23514';
  end if;

  select count(*) into v_changes
  from undal.undal_prep_changes
  where order_id = p_order_id and created_at > now() - interval '2 hours';
  if v_changes >= 3 then
    raise exception 'you have already changed this order''s time 3 times' using errcode = 'P0001';
  end if;

  -- Stamp first, then write. `guard_prep_minutes` reads this and permits the move.
  perform set_config('undal.prep_change', 'recorded', true);

  update undal.undal_orders
     set prep_minutes = p_minutes,
         updated_at = now()
   where id = p_order_id;

  perform set_config('undal.prep_change', '', true);

  v_notified := p_minutes - v_from >= 10;

  insert into undal.undal_prep_changes (
    order_id, from_minutes, to_minutes, delta_minutes, actor_uid, actor_role, reason, notified_customer
  )
  values (
    p_order_id, v_from, p_minutes, p_minutes - v_from, p_actor_uid, v_role, btrim(p_reason),
    v_notified
  );

  if v_notified then
    insert into undal.undal_support_messages (
      order_id, sender_uid, from_role, body, client_token
    )
    values (
      p_order_id, 'system', 'support',
      format('the kitchen asked for %s more minutes. New estimate: %s minutes. They said: %s',
             p_minutes - v_from, p_minutes, btrim(p_reason)),
      'prep-' || gen_random_uuid()::text
    );
  end if;

  return jsonb_build_object(
    'fromMinutes', v_from,
    'minutes', p_minutes,
    'deltaMinutes', p_minutes - v_from,
    'customerNotified', v_notified,
    'changesToday', v_changes + 1,
    'line', case
      when p_minutes > v_from then
        format('The kitchen needs %s more minutes — %s in total.', p_minutes - v_from, p_minutes)
      else
        format('The kitchen is ahead: %s minutes, %s fewer.', p_minutes, v_from - p_minutes)
    end);
end
$$;

comment on function undal.bump_prep_time is
  'Move an order''s promised time before pickup, with a stated reason, at most three times in two hours, and tell the customer when it moves by ten minutes or more.';

-- ---------------------------------------------------------------------------
-- 3. Capacity
-- ---------------------------------------------------------------------------

/**
 * How much a kitchen can cook at once, and when it stops taking orders by itself.
 *
 * `live_limit` is a count of *orders in progress* (accepted, preparing, ready), not a rate.
 * A rate would need a window and a clock; a count is something a kitchen manager can hold
 * in their head, and it is what the board already shows.
 *
 * `pause_minutes` is the auto-pause's own length: when the shop is past its limit the
 * storefront stops taking new orders for this long, and then tries again. Self-healing by
 * default, because a pause that needs a human to clear it is a pause that lasts all night.
 */
create table if not exists undal.undal_store_capacity (
  store_id       uuid primary key references undal.undal_stores (id) on delete cascade,
  live_limit     integer not null default 20 check (live_limit between 1 and 200),
  pause_minutes  integer not null default 30 check (pause_minutes between 5 and 240),
  /**
   * A manual pause is separate from the automatic one and outranks it: a shop that is
   * closing early must not be re-opened by the sweep.
   */
  manual_pause_until timestamptz,
  paused_until   timestamptz,
  pause_reason   text not null default '' check (char_length(pause_reason) <= 200),
  updated_at     timestamptz not null default now()
);

comment on table undal.undal_store_capacity is
  'Per-shop live-order limit and the pause window. Absent row means the default limit and no pause.';

alter table undal.undal_store_capacity enable row level security;

drop policy if exists undal_store_capacity_read on undal.undal_store_capacity;
create policy undal_store_capacity_read on undal.undal_store_capacity
  for select
  using (undal.undal_store_owned_by(store_id, undal.current_uid()));

/**
 * Every pause and unpause, with its cause.
 *
 * Kept because a pause is the one action that directly costs revenue, and "why was the
 * shop closed at eight" is a question that arrives the next morning. The auto-pause writes
 * here too, so a shop cannot blame the platform for a pause the platform can show them.
 */
create table if not exists undal.undal_capacity_events (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references undal.undal_stores (id) on delete cascade,
  kind        text not null check (kind in ('auto_pause', 'manual_pause', 'resume', 'capacity_raised', 'capacity_lowered')),
  live_orders integer not null default 0 check (live_orders >= 0),
  limit_orders integer not null default 0 check (limit_orders >= 0),
  reason      text not null default '' check (char_length(reason) <= 200),
  actor_uid   text not null default '' check (char_length(actor_uid) <= 80),
  created_at  timestamptz not null default now()
);

create index if not exists undal_capacity_events_store_idx
  on undal.undal_capacity_events (store_id, created_at desc);

comment on table undal.undal_capacity_events is
  'Why a shop stopped taking orders: the auto-pause, the manual pause, and every change to the limit.';

alter table undal.undal_capacity_events enable row level security;

drop policy if exists undal_capacity_events_read on undal.undal_capacity_events;
create policy undal_capacity_events_read on undal.undal_capacity_events
  for select
  using (undal.undal_store_owned_by(store_id, undal.current_uid()));

/**
 * How many orders a store has in progress right now.
 *
 * `accepted`, `preparing` and `ready` are the states that occupy a kitchen. `placed` does
 * not: a shop that has not accepted an order is not yet cooking it, and counting placed
 * orders would let an unanswered queue lock a shop out of its own capacity.
 */
create or replace function undal.store_live_orders(p_store uuid)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select count(*)::integer
  from undal.undal_orders o
  where o.store_id = p_store
    and o.status in ('confirmed', 'preparing', 'ready');
$$;

comment on function undal.store_live_orders is
  'Orders occupying the kitchen: accepted, preparing, ready. Placement does not count until the shop accepts.';

/**
 * The capacity picture: limit, load, headroom, and whether the shop is paused.
 *
 * `state` is one of `open`, `busy` (above eighty per cent), `full` (at or over the limit),
 * `paused` (a pause window is live). Four words, because a vendor screen shows one colour
 * and a customer screen shows one sentence, and both need the same vocabulary as support.
 */
create or replace function undal.store_capacity_state(p_store uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_cap undal.undal_store_capacity;
  v_live integer;
  v_limit integer;
  v_paused_until timestamptz;
  v_state text;
begin
  select * into v_cap from undal.undal_store_capacity where store_id = p_store;
  v_limit := coalesce(v_cap.live_limit, 20);
  v_live := undal.store_live_orders(p_store);

  v_paused_until := greatest(
    coalesce(v_cap.paused_until, '-infinity'::timestamptz),
    coalesce(v_cap.manual_pause_until, '-infinity'::timestamptz)
  );
  if v_paused_until = '-infinity'::timestamptz then
    v_paused_until := null;
  end if;

  v_state := case
    when v_paused_until is not null and v_paused_until > now() then 'paused'
    when v_live >= v_limit then 'full'
    when v_live * 5 >= v_limit * 4 then 'busy'
    else 'open'
  end;

  return jsonb_build_object(
    'state', v_state,
    'liveOrders', v_live,
    'limit', v_limit,
    'headroom', greatest(v_limit - v_live, 0),
    'pausedUntil', v_paused_until,
    'pauseReason', coalesce(v_cap.pause_reason, ''),
    'pauseMinutes', coalesce(v_cap.pause_minutes, 30),
    'line', case v_state
      when 'paused' then 'Not taking new orders right now.'
      when 'full' then format('Full: %s orders cooking, %s at a time.', v_live, v_limit)
      when 'busy' then format('Busy: %s of %s orders cooking.', v_live, v_limit)
      else format('%s of %s orders cooking.', v_live, v_limit)
    end);
end
$$;

comment on function undal.store_capacity_state is
  'Limit, load, headroom and one of four states — the number every storefront, board and support screen reads.';

-- ---------------------------------------------------------------------------
-- 4. The placement gate
-- ---------------------------------------------------------------------------

/**
 * Refuse a new order at a paused or full shop, at the moment it is placed.
 *
 * A **before insert** trigger rather than a check in the checkout function, for the same
 * reason every other rule in this schema is a constraint: the checkout path is not the only
 * writer. An admin comping an order, a scheduled order being released, a re-order — all of
 * them insert rows, and a rule that lived in one function would be a rule the others skip.
 *
 * Refusals:
 *   * `this shop is not taking orders until <time>` (P0001) — and it names the time, because
 *     "try later" is not an answer a hungry customer can plan around.
 *   * `this shop is cooking <n> orders and takes <m> at a time` (P0001).
 *
 * Scheduled orders (`scheduled_for` in the future) are **exempt from the load check**: a
 * shop that is full at seven in the evening can still take tomorrow's lunch, and the release
 * path re-checks when the order goes live.
 */
create or replace function undal.guard_store_capacity()
returns trigger
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_state jsonb;
begin
  -- An order already scheduled for later is not competing for tonight's hob.
  if new.scheduled_for is not null and new.scheduled_for > now() + interval '30 minutes' then
    return new;
  end if;

  v_state := undal.store_capacity_state(new.store_id);

  if (v_state ->> 'state') = 'paused' then
    raise exception 'this shop is not taking orders until %',
      to_char((v_state ->> 'pausedUntil')::timestamptz at time zone 'Asia/Dhaka', 'HH24:MI')
      using errcode = 'P0001';
  end if;

  if (v_state ->> 'state') = 'full' then
    raise exception 'this shop is cooking % orders and takes % at a time',
      (v_state ->> 'liveOrders')::integer, (v_state ->> 'limit')::integer
      using errcode = 'P0001';
  end if;

  return new;
end
$$;

comment on function undal.guard_store_capacity is
  'Refuses a new order at a paused or full shop, with the number that caused the refusal.';

drop trigger if exists undal_orders_capacity_guard on undal.undal_orders;
create trigger undal_orders_capacity_guard
  before insert on undal.undal_orders
  for each row execute function undal.guard_store_capacity();

-- ---------------------------------------------------------------------------
-- 5. The sweep that pauses and resumes
-- ---------------------------------------------------------------------------

/**
 * Pause every shop that is past its limit; resume every shop whose pause has lapsed.
 *
 * Called by the same cron as the other sweeps. It is **idempotent** — a shop already paused
 * is not paused again, and a resume clears the automatic window without touching a manual
 * one — because a sweep that runs every minute must not write an event every minute.
 *
 * Returns the shops it changed, so the notification worker can tell each one. A pause
 * nobody is told about is a shop watching orders vanish and assuming the app is broken.
 */
create or replace function undal.sweep_store_capacity(p_now timestamptz default now())
returns table (store_id uuid, action text, live_orders integer, limit_orders integer)
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_stores;
  v_cap undal.undal_store_capacity;
  v_live integer;
  v_limit integer;
begin
  for v_row in
    select s.* from undal.undal_stores s where s.status = 'approved'
  loop
    select * into v_cap from undal.undal_store_capacity where store_id = v_row.id for update;
    v_limit := coalesce(v_cap.live_limit, 20);
    v_live := undal.store_live_orders(v_row.id);

    if v_cap.store_id is null then
      -- No settings row: the default limit applies and an auto-pause creates the row.
      if v_live >= v_limit then
        insert into undal.undal_store_capacity (store_id, paused_until, pause_reason)
        values (v_row.id, p_now + make_interval(mins => 30),
                format('%s orders cooking, %s at a time', v_live, v_limit))
        on conflict (store_id) do nothing;
        insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason)
        values (v_row.id, 'auto_pause', v_live, v_limit, 'over the live-order limit');
        store_id := v_row.id; action := 'paused'; live_orders := v_live; limit_orders := v_limit;
        return next;
      end if;
      continue;
    end if;

    if v_cap.paused_until is not null and v_cap.paused_until <= p_now then
      update undal.undal_store_capacity
         set paused_until = null, pause_reason = '', updated_at = p_now
       where store_id = v_row.id;
      insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason)
      values (v_row.id, 'resume', v_live, v_limit, 'the pause window ended');
      store_id := v_row.id; action := 'resumed'; live_orders := v_live; limit_orders := v_limit;
      return next;
      continue;
    end if;

    if v_cap.paused_until is null and v_live >= v_limit then
      update undal.undal_store_capacity
         set paused_until = p_now + make_interval(mins => v_cap.pause_minutes),
             pause_reason = format('%s orders cooking, %s at a time', v_live, v_limit),
             updated_at = p_now
       where store_id = v_row.id;
      insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason)
      values (v_row.id, 'auto_pause', v_live, v_limit, 'over the live-order limit');
      store_id := v_row.id; action := 'paused'; live_orders := v_live; limit_orders := v_limit;
      return next;
    end if;
  end loop;
end
$$;

comment on function undal.sweep_store_capacity is
  'Pauses a shop over its limit and resumes one whose window lapsed. Idempotent, and it reports what it changed.';

-- ---------------------------------------------------------------------------
-- 6. The vendor's own controls
-- ---------------------------------------------------------------------------

/**
 * Set the limit, or pause and resume by hand.
 *
 * Three acts, each recorded:
 *   * `p_live_limit` — a capacity change, logged with both numbers so the history reads
 *     "20 → 25" and not "someone changed it".
 *   * `p_pause_minutes` (null = resume) — a manual pause, which outranks the automatic one.
 *   * `p_reason` — required for a pause, because a pause is a decision a customer is owed.
 */
create or replace function undal.set_store_capacity(
  p_store uuid,
  p_actor_uid text,
  p_live_limit integer default null,
  p_pause_minutes integer default null,
  p_pause boolean default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_existing undal.undal_store_capacity;
  v_limit integer;
  v_live integer;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not undal.undal_store_owned_by(p_store, p_actor_uid) then
    raise exception 'only the kitchen may change its capacity' using errcode = '42501';
  end if;
  if p_pause and char_length(v_reason) < 5 then
    raise exception 'say why the shop is pausing' using errcode = '23514';
  end if;

  select * into v_existing from undal.undal_store_capacity where store_id = p_store for update;
  v_limit := coalesce(p_live_limit, v_existing.live_limit, 20);
  if v_limit < 1 or v_limit > 200 then
    raise exception 'a live-order limit is between 1 and 200' using errcode = '23514';
  end if;

  insert into undal.undal_store_capacity (store_id, live_limit, pause_minutes)
  values (p_store, v_limit, coalesce(p_pause_minutes, v_existing.pause_minutes, 30))
  on conflict (store_id) do update
    set live_limit = excluded.live_limit,
        pause_minutes = coalesce(p_pause_minutes, undal.undal_store_capacity.pause_minutes),
        updated_at = now();

  v_live := undal.store_live_orders(p_store);

  if p_pause is true then
    update undal.undal_store_capacity
       set manual_pause_until = greatest(
             now() + make_interval(mins => coalesce(p_pause_minutes, v_existing.pause_minutes, 30)),
             coalesce(manual_pause_until, now())
           ),
           pause_reason = v_reason,
           updated_at = now()
     where store_id = p_store;
    insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason, actor_uid)
    values (p_store, 'manual_pause', v_live, v_limit, v_reason, p_actor_uid);
  elsif p_pause is false then
    update undal.undal_store_capacity
       set manual_pause_until = null, paused_until = null, pause_reason = '', updated_at = now()
     where store_id = p_store;
    insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason, actor_uid)
    values (p_store, 'resume', v_live, v_limit, v_reason, p_actor_uid);
  end if;

  if p_live_limit is not null and p_live_limit <> coalesce(v_existing.live_limit, 20) then
    insert into undal.undal_capacity_events (store_id, kind, live_orders, limit_orders, reason, actor_uid)
    values (
      p_store,
      case when p_live_limit > coalesce(v_existing.live_limit, 20) then 'capacity_raised' else 'capacity_lowered' end,
      v_live, p_live_limit, coalesce(nullif(v_reason, ''), 'the kitchen set its own limit'), p_actor_uid);
  end if;

  return undal.store_capacity_state(p_store);
end
$$;

comment on function undal.set_store_capacity is
  'The kitchen sets its own live-order limit and pauses or resumes by hand. Every act is recorded with a reason.';

/**
 * The throughput board: the capacity picture, the orders that will break their promise in
 * the next ten minutes, and what the shop has been doing all evening.
 *
 * `at_risk` is a *forward* look, which is the difference between this and `0194`'s late
 * list: an order accepted forty minutes ago with a fifty-minute promise is not late yet, and
 * the kitchen that finds out now can still do something about it.
 */
create or replace function undal.store_throughput(p_store uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_state jsonb;
  v_risk jsonb;
  v_events jsonb;
  v_late integer;
begin
  v_state := undal.store_capacity_state(p_store);

  select coalesce(jsonb_agg(row_to_json(x) order by x.minutes_left), '[]'::jsonb)
    into v_risk
  from (
    select
      o.id as order_id,
      o.status::text as status,
      o.prep_minutes,
      floor(extract(epoch from now() - coalesce(
        (select max(h.created_at) from undal.undal_order_status_history h
          where h.order_id = o.id and h.to_status = 'confirmed'),
        o.created_at)) / 60)::integer as minutes_elapsed,
      coalesce(o.prep_minutes, 20) - floor(extract(epoch from now() - coalesce(
        (select max(h.created_at) from undal.undal_order_status_history h
          where h.order_id = o.id and h.to_status = 'confirmed'),
        o.created_at)) / 60)::integer as minutes_left
    from undal.undal_orders o
    where o.store_id = p_store
      and o.status in ('confirmed', 'preparing')
      and coalesce(o.prep_minutes, 20) - floor(extract(epoch from now() - coalesce(
        (select max(h.created_at) from undal.undal_order_status_history h
          where h.order_id = o.id and h.to_status = 'confirmed'),
        o.created_at)) / 60)::integer <= 10
  ) x;

  select count(*)::integer into v_late
  from undal.undal_orders o
  where o.store_id = p_store
    and o.status in ('confirmed', 'preparing')
    and coalesce(o.prep_minutes, 20) <= floor(extract(epoch from now() - coalesce(
      (select max(h.created_at) from undal.undal_order_status_history h
        where h.order_id = o.id and h.to_status = 'confirmed'),
      o.created_at)) / 60);

  select coalesce(jsonb_agg(row_to_json(e) order by e.created_at desc), '[]'::jsonb)
    into v_events
  from (
    select kind, live_orders, limit_orders, reason, created_at
    from undal.undal_capacity_events
    where store_id = p_store
    order by created_at desc
    limit 10
  ) e;

  return jsonb_build_object(
    'capacity', v_state,
    'atRisk', v_risk,
    'atRiskCount', jsonb_array_length(v_risk),
    'late', v_late,
    'recent', v_events,
    'line', case
      when v_late > 0 then format('%s late, %s about to be.', v_late, jsonb_array_length(v_risk))
      when jsonb_array_length(v_risk) > 0 then
        format('%s orders will break their promise in ten minutes.', jsonb_array_length(v_risk))
      else 'Every order is inside its promise.'
    end);
end
$$;

comment on function undal.store_throughput is
  'Capacity, the forward risk list, and the pause history — the vendor''s throughput board in one call.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.store_live_orders(uuid) from public;
revoke all on function undal.store_capacity_state(uuid) from public;
revoke all on function undal.guard_store_capacity() from public;
revoke all on function undal.sweep_store_capacity(timestamptz) from public;
revoke all on function undal.set_store_capacity(uuid, text, integer, integer, boolean, text) from public;
revoke all on function undal.store_throughput(uuid) from public;

grant execute on function undal.store_live_orders(uuid) to service_role;
grant execute on function undal.store_capacity_state(uuid) to service_role;
grant execute on function undal.sweep_store_capacity(timestamptz) to service_role;
grant execute on function undal.set_store_capacity(uuid, text, integer, integer, boolean, text) to service_role;
grant execute on function undal.store_throughput(uuid) to service_role;

set search_path = public, extensions, pg_temp;
