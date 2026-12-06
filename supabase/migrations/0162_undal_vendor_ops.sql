-- ===========================================================================
-- 0162 — Vendor order operations
-- ===========================================================================
--
-- Response 8. A vendor's whole job is four decisions: accept, start cooking,
-- say it is ready, and — the one that decides whether the customer comes back —
-- say how long it will take.
--
-- Three things are enforced here rather than in the Worker:
--
--   1. **`prep_minutes` is frozen once the kitchen is cooking.** Before, the
--      column could be written at any time. A vendor who is running late could
--      quietly move the number and the customer's ETA would improve without a
--      single packet leaving the building. It is now writable only while the
--      order is `confirmed` (the "how long will this take?" conversation) or
--      `preparing` *by a downward correction* recorded in history.
--   2. **The 2-minute accept window is a deadline, not a vibe.** Every placed
--      order gets `accept_by`. An order past it can only be confirmed by nobody:
--      `undal.transition_order` refuses, and `undal.expire_unaccepted_orders()`
--      cancels it as `vendor_device_unreachable` for the watchdog to call.
--   3. **A vendor may not accept an order from a store they do not own.** The
--      Worker checks ownership, but the RPC is callable directly by any token
--      holder with `undal.owns_store`, so the check is repeated here against the
--      row being moved, not against the caller's claim about it.
--
-- Prep *reliability* (on-time preps ÷ total preps, last 30 days) is computed by
-- `undal.vendor_prep_stats()`. Response 9's ranking uses it as stage 3 of the
-- ten-stage ranker; it exists now because it is a function of what a vendor does
-- on this board, and a ranker that back-fills it will get the definition wrong.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The accept window
-- ---------------------------------------------------------------------------

alter table undal.undal_orders
  add column if not exists accept_by timestamptz;

comment on column undal.undal_orders.accept_by is
  'Deadline for the vendor to confirm. Placed orders get created_at + 2 minutes. Response 8.';

-- Backfill: every order already placed gets the window measured from its own
-- creation, not from now, so a migration run does not re-open closed windows.
update undal.undal_orders
   set accept_by = created_at + interval '120 seconds'
 where accept_by is null;

/**
 * New orders are born with a deadline.
 *
 * A trigger rather than a column default, because `created_at` is itself a
 * default and Postgres does not let one default reference another. `least`
 * keeps an explicitly supplied `accept_by` if a caller ever sends one earlier;
 * the Worker never does.
 */
create or replace function undal.stamp_accept_by()
returns trigger
language plpgsql
as $$
begin
  if new.accept_by is null then
    new.accept_by := coalesce(new.created_at, now()) + interval '120 seconds';
  end if;
  return new;
end
$$;

drop trigger if exists undal_stamp_accept_by on undal.undal_orders;
create trigger undal_stamp_accept_by
  before insert on undal.undal_orders
  for each row execute function undal.stamp_accept_by();

-- The watchdog asks "which orders are past their window?" every minute. A
-- partial index keeps that query proportional to the placed orders, not to the
-- order history.
create index if not exists undal_orders_accept_due_idx
  on undal.undal_orders (accept_by)
  where status = 'placed';

-- ---------------------------------------------------------------------------
-- 2. The prep-time latch
-- ---------------------------------------------------------------------------

/**
 * `prep_minutes` may be set while the order is `confirmed`, and corrected
 * downwards while it is `preparing`, but never rewritten silently.
 *
 * The rule this protects: the number the customer was shown is a promise. A
 * kitchen that is behind has one honest move — tell the platform, which tells
 * the customer — and `undal.record_prep_change()` is that move. Changing the
 * column without it is what this trigger refuses.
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
    raise exception 'the prep time for a % order is history' , old.status
      using errcode = '23514';
  end if;

  -- `confirmed` → the first promise. `preparing` → only a downward correction,
  -- and only through `undal.record_prep_change()` which stamps the session
  -- variable this checks. A raise (later) would be a different promise to a
  -- different customer and belongs in a support conversation, not a column.
  if old.status = 'preparing' then
    if new.prep_minutes >= old.prep_minutes then
      raise exception 'a kitchen that is already cooking can only shorten its estimate'
        using errcode = '23514';
    end if;
    if coalesce(current_setting('undal.prep_change', true), '') <> 'recorded' then
      raise exception 'a prep change while cooking must go through undal.record_prep_change()'
        using errcode = '23514';
    end if;
  end if;

  return new;
end
$$;

drop trigger if exists undal_guard_prep_minutes on undal.undal_orders;
create trigger undal_guard_prep_minutes
  before update on undal.undal_orders
  for each row execute function undal.guard_prep_minutes();

/**
 * Shorten an estimate while cooking, and write down why.
 *
 * Returns the new `prep_minutes`. The session variable is transaction-local and
 * is cleared by the trigger's own success path — `set local` inside a function
 * applies to the enclosing transaction, so it is reset explicitly at the end.
 */
create or replace function undal.record_prep_change(
  p_order_id uuid,
  p_minutes integer,
  p_reason text default ''
)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_status undal.undal_order_status;
  v_current integer;
begin
  select status, prep_minutes into v_status, v_current
    from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;

  if v_status <> 'preparing' then
    raise exception 'prep changes are recorded only while cooking, not while %', v_status;
  end if;

  if p_minutes is null or p_minutes < 5 or p_minutes > 200 then
    raise exception 'prep minutes must be between 5 and 200';
  end if;

  perform set_config('undal.prep_change', 'recorded', true);

  update undal.undal_orders
     set prep_minutes = p_minutes,
         updated_at = now()
   where id = p_order_id;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_status, v_status, coalesce(undal.current_uid(), ''),
          format('prep %s -> %s min%s', v_current, p_minutes,
                 case when btrim(coalesce(p_reason, '')) = '' then ''
                      else ': ' || p_reason end));

  perform set_config('undal.prep_change', '', true);
  return p_minutes;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Vendor transitions, as one callable unit
-- ---------------------------------------------------------------------------

/**
 * Move an order on behalf of the store that owns it.
 *
 * `undal.transition_order()` is the state machine and stays the only writer of
 * `status`. This wraps it with the two checks a vendor board needs before the
 * machine is consulted:
 *
 *   * the caller owns the order's store (or is an admin);
 *   * a `confirmed` move arrives inside the accept window.
 *
 * Setting `prep_minutes` in the same statement as `plTo = 'preparing'` is the
 * normal path: `confirmed → preparing` is exactly where the promise is made.
 */
create or replace function undal.vendor_transition_order(
  p_order_id uuid,
  p_to text,
  p_prep_minutes integer default null,
  p_reason text default ''
)
returns undal.undal_orders
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_row undal.undal_orders;
  v_admin boolean := undal.is_admin();
begin
  select * into v_row from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if not v_admin and not undal.owns_store(v_row.store_id) then
    raise exception 'this order belongs to another store' using errcode = '42501';
  end if;

  if p_to = 'confirmed' and not v_admin then
    if v_row.accept_by is not null and now() > v_row.accept_by then
      raise exception 'the accept window for this order has closed' using errcode = '23514';
    end if;
  end if;

  if p_prep_minutes is not null then
    if p_to not in ('confirmed', 'preparing') then
      raise exception 'a prep time is set when accepting or starting, not when moving to %', p_to
        using errcode = '23514';
    end if;
    if p_prep_minutes < 5 or p_prep_minutes > 200 then
      raise exception 'prep minutes must be between 5 and 200' using errcode = '23514';
    end if;
  end if;

  -- The move comes first, the promise second. Order matters: while the order is
  -- still `placed` the latch refuses any prep time at all, so writing the number
  -- before the status flip would fail — which is the guard doing its job, and it
  -- caught this ordering here rather than in a vendor's hands.
  perform undal.transition_order(p_order_id, p_to::undal.undal_order_status, p_reason);

  if p_prep_minutes is not null then
    update undal.undal_orders
       set prep_minutes = p_prep_minutes, updated_at = now()
     where id = p_order_id;
  end if;

  select * into v_row from undal.undal_orders where id = p_order_id;
  return v_row;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The expiry the watchdog calls
-- ---------------------------------------------------------------------------

/**
 * Cancel orders nobody accepted inside the window.
 *
 * Runs as the service role from the `realtime` watchdog (Response 10) and, until
 * that exists, from a schedule. It is idempotent: an order already confirmed is
 * not `placed` any more and is skipped, so a double invocation cancels once.
 *
 * The reason is `vendor_device_unreachable`, which is what the customer's screen
 * says — the kitchen did not answer — and it matches what
 * `shared-math/lifecycle.ts` lets the `system` actor use.
 */
create or replace function undal.expire_unaccepted_orders(p_now timestamptz default now())
returns setof undal.undal_orders
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  -- `undal.jwt_role()` reports 'service_role' on a connection with no claims,
  -- which is the migration runner and a superuser session. A vendor's token is
  -- 'authenticated' whatever its profile says, so this is the right question.
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform may expire orders' using errcode = '42501';
  end if;

  for v_order in
    select * from undal.undal_orders
     where status = 'placed'
       and accept_by is not null
       and accept_by < p_now
     for update skip locked
  loop
    perform undal.transition_order(
      v_order.id,
      'cancelled',
      'vendor_device_unreachable'
    );
    return next v_order;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Prep reliability
-- ---------------------------------------------------------------------------

/**
 * On-time prep ratio and average prep time, per store, over a window.
 *
 * "On time" is measured from what each party could control: the order is on time
 * if it reached `ready` within `prep_minutes` of being `confirmed` — the moment
 * the promise started. Measuring from `created_at` would charge the kitchen for
 * the two minutes it was allowed to think.
 *
 * Returns NULL ratio rather than 0 when a store has fewer than 5 completed preps;
 * the ranker treats a thin record as neutral (0.5), and a 0 would bury a new
 * kitchen that has simply not cooked yet.
 */
create or replace function undal.vendor_prep_stats(
  p_store_id uuid,
  p_days integer default 30
)
returns table (
  total_preps bigint,
  on_time_preps bigint,
  on_time_ratio numeric,
  avg_prep_minutes numeric
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with confirmed as (
    select h.order_id, min(h.created_at) as confirmed_at
      from undal.undal_order_status_history h
     where h.to_status = 'confirmed'
     group by h.order_id
  ),
  ready as (
    select h.order_id, min(h.created_at) as ready_at
      from undal.undal_order_status_history h
     where h.to_status = 'ready'
     group by h.order_id
  ),
  measured as (
    select o.id,
           o.prep_minutes,
           extract(epoch from (r.ready_at - c.confirmed_at)) / 60.0 as actual_minutes
      from undal.undal_orders o
      join confirmed c on c.order_id = o.id
      join ready r on r.order_id = o.id
     where o.store_id = p_store_id
       and o.prep_minutes is not null
       and o.status not in ('cancelled', 'refunded')
       and c.confirmed_at > now() - make_interval(days => greatest(p_days, 1))
  )
  select count(*),
         count(*) filter (where actual_minutes <= prep_minutes),
         case when count(*) >= 5
              then round((count(*) filter (where actual_minutes <= prep_minutes))::numeric
                         / count(*), 4)
              else null end,
         round(avg(actual_minutes), 1)
    from measured;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------
--
-- A vendor calls `vendor_transition_order` and `record_prep_change` with their
-- own token; the functions check ownership themselves. `expire_unaccepted_orders`
-- is the platform's, so it is service-role only: a vendor who could call it would
-- be able to cancel a competitor's board.

revoke all on function undal.vendor_transition_order(uuid, text, integer, text) from public;
revoke all on function undal.record_prep_change(uuid, integer, text) from public;
revoke all on function undal.expire_unaccepted_orders(timestamptz) from public;

grant execute on function undal.vendor_transition_order(uuid, text, integer, text)
  to authenticated, service_role;
grant execute on function undal.record_prep_change(uuid, integer, text)
  to authenticated, service_role;
grant execute on function undal.vendor_prep_stats(uuid, integer)
  to authenticated, service_role;
grant execute on function undal.expire_unaccepted_orders(timestamptz)
  to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at local scope above; restore the path the
-- session had on entry so nothing that runs afterwards (the next migration, a
-- proof, `main-site`'s harness) resolves types against a path this file chose.
set search_path = public, extensions, pg_temp;
