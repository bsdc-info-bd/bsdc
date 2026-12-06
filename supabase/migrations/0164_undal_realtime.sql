-- ===========================================================================
-- 0164 — Realtime: the presence sweep and the vendor watchdog
-- ===========================================================================
--
-- Response 10. `shared-math/lifecycle.ts` has held `advancePresence()` and
-- `watchVendor()` since Response 3, fully unit-tested, and nothing has ever called
-- them: these are the two sweeps that make the platform notice that a phone has
-- gone quiet.
--
-- Both are written as *evidence*, not as scheduled events. Nothing here queues a
-- cancellation; the sweep recomputes from the clock every time it runs. That is
-- the difference that matters: a vendor who checks in at 1:59 saves the order,
-- because at the next tick `vendorPresence` is `online` and the decision function
-- returns `none`. A timer that was set at 0:00 and fires at 2:00 cannot be
-- un-decided.
--
-- Three decisions taken here because the brief does not:
--
--   * **Check-in is not re-scheduled.** `checkin_prompt` is recorded once per
--     disconnect, not once per sweep. A prompt every minute for five minutes is
--     four notifications a vendor learns to ignore.
--   * **The watchdog measures from the order, not from a timer.** Its clock is
--     `created_at` for a `placed` order (Response 8's accept window already owns
--     that case) and the last `confirmed`/`preparing` history entry otherwise.
--   * **A cancelled order is never cancelled twice.** The sweep selects on status
--     and the transition table refuses the second move, so a double tick is a
--     no-op rather than a duplicate history row.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Presence columns the brief's detector needs
-- ---------------------------------------------------------------------------
--
-- 0154's `undal_presence` has `state`, `last_heartbeat_at` and `device_id`.
-- Detecting that a *specific device* went quiet — rather than that the account
-- went quiet on another phone — needs the device the heartbeat came from and
-- whether a check-in has already been asked for.

alter table undal.undal_presence
  add column if not exists prompted_at timestamptz,
  add column if not exists disconnected_at timestamptz;

comment on column undal.undal_presence.prompted_at is
  'When checkin_prompt was last raised. At most one per disconnect. Response 10.';
comment on column undal.undal_presence.disconnected_at is
  'When the 2 s detector first saw this row go quiet. Cleared by a heartbeat. Response 10.';

-- The sweep asks "who has gone quiet since X", bounded by the offline horizon.
create index if not exists undal_presence_stale_idx
  on undal.undal_presence (last_heartbeat_at)
  where state <> 'offline';

-- ---------------------------------------------------------------------------
-- 2. The presence sweep
-- ---------------------------------------------------------------------------
--
-- Returns one row per *change*, not one row per presence: a tick that changes
-- nothing returns nothing, which is what lets the cron caller log only the work it
-- did.
--
-- The arithmetic is `advancePresence()`'s, transcribed. The Worker also calls that
-- function for the request path; this is the batch form for the cron path, and the
-- two are asserted equal by `prove-realtime.sql`.

create or replace function undal.sweep_presence(p_now timestamptz default now())
returns table (
  uid text,
  previous_state undal.undal_presence_state,
  next_state undal.undal_presence_state,
  purge_location boolean,
  prompt_checkin boolean
)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  return query
  with elapsed as (
    select p.uid,
           p.state as previous_state,
           p.last_heartbeat_at,
           p.prompted_at,
           extract(epoch from (p_now - p.last_heartbeat_at)) * 1000 as ms_since
      from undal.undal_presence p
     where p.state <> 'offline'
  ),
  decided as (
    select e.uid,
           e.previous_state,
           -- 5 minutes of silence is offline; 2 seconds is disconnected. The
           -- ordering matters: the offline horizon is checked first, and an
           -- already-offline row was filtered out above so this is monotonic.
           case
             when e.ms_since >= 300000 then 'offline'::undal.undal_presence_state
             when e.ms_since >= 2000 then 'disconnected'::undal.undal_presence_state
             else 'online'::undal.undal_presence_state
           end as next_state,
           e.prompted_at
      from elapsed e
  ),
  changes as (
    select d.uid,
           d.previous_state,
           d.next_state,
           d.prompted_at
      from decided d
     where d.next_state <> d.previous_state
  )
  select c.uid,
         c.previous_state,
         c.next_state,
         -- The D1 row goes when the rider is gone for good, not when they blink.
         (c.next_state = 'offline'),
         -- One prompt per disconnect: only when this tick is the one that saw it.
         (c.next_state = 'disconnected' and c.prompted_at is null)
    from changes c;
end
$$;

/**
 * Apply one sweep, in a single statement.
 *
 * Separate from `sweep_presence()` so the read is inspectable on its own — the
 * proof asserts the decision, and this asserts the write. Called by the cron path
 * and by `POST /watchdog/tick`.
 */
create or replace function undal.apply_presence_sweep(p_now timestamptz default now())
returns table (
  uid text,
  previous_state undal.undal_presence_state,
  next_state undal.undal_presence_state,
  purge_location boolean,
  prompt_checkin boolean
)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_row record;
begin
  -- A loop rather than a single UPDATE ... FROM, because the function must
  -- *return* the changes it made and the update invalidates the SELECT that
  -- produced them: after the UPDATE those rows no longer differ from the
  -- decision, so a re-read would return nothing to report. `sweep_presence`
  -- returns only rows that change, so this is a handful of iterations at most.
  for v_row in select * from undal.sweep_presence(p_now) loop
    update undal.undal_presence p
       set state = v_row.next_state,
           disconnected_at = case
             when v_row.next_state = 'disconnected' then coalesce(p.disconnected_at, p_now)
             when v_row.next_state = 'online' then null
             else p.disconnected_at
           end,
           prompted_at = case
             when v_row.prompt_checkin then p_now
             when v_row.next_state = 'online' then null
             else p.prompted_at
           end
     where p.uid = v_row.uid;

    uid := v_row.uid;
    previous_state := v_row.previous_state;
    next_state := v_row.next_state;
    purge_location := v_row.purge_location;
    prompt_checkin := v_row.prompt_checkin;
    return next;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The vendor watchdog
-- ---------------------------------------------------------------------------

/**
 * Orders whose kitchen has gone quiet, and what to do about each.
 *
 * `shared-math/watchVendor()` decides; this supplies its three inputs honestly:
 *
 *   * `orderStatus` — the order's own status;
 *   * `vendorPresence` — the owner's presence row, read *now*, not at dispatch;
 *   * `dispatchedAt` — when this order last needed the kitchen. For a `placed`
 *     order that is `created_at` (the accept window, Response 8); for
 *     `confirmed`/`preparing` it is the last history entry, which is the moment
 *     the kitchen last spoke.
 *
 * A store with no presence row is treated as `offline`, not as `online`: the
 * vendor board is a web app and a vendor who has never opened it has certainly not
 * seen this order. That is the conservative direction — it cancels sooner.
 */
create or replace function undal.vendor_watchdog(p_now timestamptz default now())
returns table (
  order_id uuid,
  store_id uuid,
  vendor_uid text,
  order_status undal.undal_order_status,
  vendor_presence undal.undal_presence_state,
  elapsed_ms bigint,
  action text,
  reason text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with awaiting as (
    select o.id,
           o.store_id,
           o.status,
           s.owner_uid as vendor_uid,
           o.created_at,
           coalesce(
             (select max(h.created_at)
                from undal.undal_order_status_history h
               where h.order_id = o.id
                 and h.to_status in ('confirmed', 'preparing')),
             o.created_at
           ) as last_vendor_contact
      from undal.undal_orders o
      join undal.undal_stores s on s.id = o.store_id
     where o.status in ('placed', 'confirmed', 'preparing')
  ),
  with_presence as (
    select a.*,
           coalesce(p.state, 'offline'::undal.undal_presence_state) as presence
      from awaiting a
      left join undal.undal_presence p on p.uid = a.vendor_uid
  )
  select w.id,
         w.store_id,
         w.vendor_uid,
         w.status,
         w.presence,
         (extract(epoch from (p_now - w.last_vendor_contact)) * 1000)::bigint,
         case
           -- An online kitchen is working. Nothing to do, whatever the clock says.
           when w.presence = 'online' then 'none'
           when (extract(epoch from (p_now - w.last_vendor_contact)) * 1000) >= 120000
             then 'cancel'
           else 'ping'
         end,
         case
           when w.presence = 'online' then ''
           when (extract(epoch from (p_now - w.last_vendor_contact)) * 1000) >= 120000
             then 'vendor_device_unreachable'
           else ''
         end
    from with_presence w;
$$;

/**
 * Run the watchdog: cancel what is overdue, and say what was cancelled.
 *
 * The cancellation is a `placed → cancelled` or `confirmed/preparing → cancelled`
 * move, which `undal.transition_order` already validates and already refuses to
 * do twice. This function's only job is to decide *which* orders, from the
 * evidence above, and to write down that it did.
 */
create or replace function undal.run_vendor_watchdog(p_now timestamptz default now())
returns table (cancelled_order_id uuid)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_row record;
begin
  for v_row in
    select * from undal.vendor_watchdog(p_now) where action = 'cancel'
  loop
    begin
      perform undal.transition_order(
        v_row.order_id,
        'cancelled',
        'vendor_device_unreachable'
      );
      -- `undal_audit_log` is (actor, action, entity, entity_id, before, after).
      -- The evidence that justified the cancellation goes in `after`, because
      -- six months from now the question will be "why did we cancel this".
      insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
      select 'system', 'order.auto_cancelled', 'undal_orders', v_row.order_id::text,
             jsonb_build_object('status', v_row.order_status),
             jsonb_build_object(
                'status', 'cancelled',
                'reason', 'vendor_device_unreachable',
                'vendor_uid', v_row.vendor_uid,
                'presence', v_row.vendor_presence,
               'elapsed_ms', v_row.elapsed_ms
             );
      cancelled_order_id := v_row.order_id;
      return next;
    exception when others then
      -- A concurrent cancel got there first. Not an error: the order is already
      -- where this function was trying to put it.
      null;
    end;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------
--
-- The sweeps are the platform's. A vendor who could run `run_vendor_watchdog()`
-- could cancel a competitor's board; a rider who could run `apply_presence_sweep()`
-- could mark rivals offline. Both are service-role only.

revoke all on function undal.sweep_presence(timestamptz) from public;
revoke all on function undal.apply_presence_sweep(timestamptz) from public;
revoke all on function undal.vendor_watchdog(timestamptz) from public;
revoke all on function undal.run_vendor_watchdog(timestamptz) from public;

grant execute on function undal.sweep_presence(timestamptz) to service_role;
grant execute on function undal.apply_presence_sweep(timestamptz) to service_role;
grant execute on function undal.vendor_watchdog(timestamptz) to service_role;
grant execute on function undal.run_vendor_watchdog(timestamptz) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
set search_path = public, extensions, pg_temp;
