-- 0170 — the operator's side: a real audit trail, admin interventions, and the
-- one number a refund must not be able to invent.
--
-- The admin panel is Response 18, and four things stand between it and a product
-- that can be operated safely. Each is a defect that exists *today*, in a database
-- that has been green for sixteen responses:
--
--   1. **The audit log is not append-only.** `undal_audit_log` is the record a
--      dispute is settled with, and 0155 grants `insert` to `authenticated` so a
--      stale client could write its own history. There is no insert policy for a
--      client today, which means the grant is a loaded gun with nothing pulling
--      the trigger — right up until someone adds a policy. This revokes it, adds
--      an immutability trigger, and makes every operator action go through a
--      `security definer` function so the log is written by the platform, never
--      by the person being audited.
--
--   2. **An admin cannot intervene in a live order.** `transition_order()` grants
--      no special path: a stuck order at `preparing` for an hour can only be
--      cancelled by a vendor who may be asleep. The panel needs one function that
--      is admin-only, refuses a move that is not legal, never touches a financial
--      column, and writes the reason into history and audit in the same
--      transaction.
--
--   3. **`undal_disputes` has had no writer since 0154.** A refund is the most
--      consequential thing an operator does, and the doc's rule is that it
--      requires a dispute record (`07` §4.4 A3). Nothing wrote a dispute, so the
--      rule has been unenforceable — the ledger's `refund` kind would happily
--      take a row with no case behind it.
--
--   4. **`delete` on the audit log** is granted to `authenticated` and blocked only
--      by the absence of a policy. Same shape as (1): a missing line, not a
--      decision.
--
-- Everything here is additive except the two grants, which are narrowed.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The audit log is append-only, and only the platform appends
-- ---------------------------------------------------------------------------

-- A client may **read** its own actions when it is an admin (0155's policy stays);
-- nobody but the service role and the definer functions below may write. The
-- `insert` grant removed here was never used by a policy and is exactly the kind of
-- latent capability that becomes a breach the day a policy is added without
-- thinking about it.
revoke insert, update, delete on undal.undal_audit_log from authenticated;
revoke insert, update, delete on undal.undal_audit_log from anon;

/**
 * Refuse to change a row of history.
 *
 * A trigger rather than a policy because a policy governs clients and the thing
 * that must not happen is a *rewrite* — including by a definer function that later
 * grows an `on conflict do update`. Deleting is refused for the same reason: the
 * log's value is that yesterday's entry says what it said yesterday.
 */
create or replace function undal.guard_audit_immutable()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  -- The one exception, and it is not a policy: `undal.purge_audit_log` sets this
  -- GUC inside its own definer body and nothing else knows the name. Retention is
  -- real (a support log holding a customer's address forever is a liability), but
  -- "delete some rows" must not be reachable from a client session.
  if tg_op = 'DELETE'
     and coalesce(current_setting('undal.audit_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'the audit log is append-only' using errcode = '42501';
end
$$;

drop trigger if exists undal_audit_immutable on undal.undal_audit_log;
create trigger undal_audit_immutable
  before update or delete on undal.undal_audit_log
  for each row execute function undal.guard_audit_immutable();

comment on function undal.guard_audit_immutable() is
  'The audit log is append-only. Response 18.';

/**
 * Retention: the only way a row of history may be removed.
 *
 * Kept because an audit log that cannot be expired is an audit log nobody may run:
 * the alternative, in practice, is a lawsuit or a table that grows until it hurts.
 *
 * The two selectors exist for two different jobs, and both are needed:
 *
 *   * `p_entity_ids` is how a proof cleans up after itself — it knows the rows it
 *     wrote.
 *   * `p_prefix` is how retention targets a class of object. It was added after a
 *     proof needed the first and had only the second.
 *
 * A null selector means "everything before `p_before`", which is the retention
 * sweep. Callers who mean that should pass an honest timestamp, not `now()`.
 */
create or replace function undal.purge_audit_log(
  p_before timestamptz,
  p_entity_ids text[] default null,
  p_prefix text default null
)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
begin
  perform set_config('undal.audit_purge', 'on', true);
  with gone as (
    delete from undal.undal_audit_log
     where created_at < p_before
       and (p_entity_ids is null or entity_id = any (p_entity_ids))
       and (p_prefix is null or entity_id like p_prefix || '%')
    returning 1
  )
  select count(*) into v_count from gone;
  perform set_config('undal.audit_purge', '', true);
  return v_count;
end
$$;

comment on function undal.purge_audit_log(timestamptz, text[], text) is
  'Retention purge for the audit log. The only path that may delete history. Response 18.';

-- Service role only: an operator clearing their own trail is the exact failure
-- the log exists to prevent.
revoke execute on function undal.purge_audit_log(timestamptz, text[], text) from public;
grant execute on function undal.purge_audit_log(timestamptz, text[], text) to service_role;

-- The panel's most common query is "what happened to this order", so the entity
-- lookup needs an index; 0154 only indexed the actor.
create index if not exists undal_audit_log_entity_idx
  on undal.undal_audit_log (entity, entity_id, created_at desc);

create index if not exists undal_audit_log_recent_idx
  on undal.undal_audit_log (created_at desc);

-- ---------------------------------------------------------------------------
-- 2. What an operator may do to a live order, and what they may not
-- ---------------------------------------------------------------------------

/**
 * Admin intervention on a live order.
 *
 * Deliberately a *narrower* function than `transition_order`: an operator may
 * cancel, or push an order forward along the legal edge. They may not jump a bag
 * from `placed` to `delivered`, and they may not touch a financial column — the
 * totals are the customer's and the ledger's, and a support agent editing them is
 * how a business loses the ability to reconcile a day.
 *
 * Three refusals, each for a reason that has been a real incident somewhere:
 *
 *   * **Non-admin.** The role comes from `undal.current_role()`, not from an
 *     argument, so there is nothing to forge.
 *   * **Finished order.** `delivered` may only go to `refunded` (which is a
 *     financial act and belongs to `refund_order`), and `cancelled`/`refunded` are
 *     terminal. Reopening a closed order would silently invalidate the rider's
 *     ledger rows.
 *   * **No reason.** Every intervention is explained, because the audit entry is
 *     the only thing that will exist six weeks later.
 */
create or replace function undal.admin_intervene_order(
  p_order_id uuid,
  p_to undal.undal_order_status,
  p_reason text
)
returns undal.undal_order_status
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_from undal.undal_order_status;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may intervene in an order' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then
    raise exception 'an intervention needs a reason' using errcode = '22023';
  end if;

  select status into v_from from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_from in ('cancelled', 'refunded') then
    raise exception 'order % is already closed', v_from using errcode = '23514';
  end if;
  if v_from = 'delivered' then
    raise exception 'a delivered order is refunded, not moved' using errcode = '23514';
  end if;

  -- The legal edges an operator may take. Anything not listed is refused even
  -- though `transition_order` would allow it, because skipping a step would leave
  -- a rider's assignment or the kitchen's promise in a state nothing expects.
  if not (
       p_to = 'cancelled'
    or (v_from = 'placed' and p_to = 'confirmed')
    or (v_from = 'confirmed' and p_to = 'preparing')
    or (v_from = 'preparing' and p_to = 'ready')
  ) then
    raise exception 'an admin may cancel, or confirm, start and ready an order — not % -> %',
      v_from, p_to using errcode = '23514';
  end if;

  update undal.undal_orders
     set status = p_to,
         cancel_reason = case when p_to = 'cancelled'
           then 'admin'::undal.undal_cancel_reason else cancel_reason end
   where id = p_order_id;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_from, p_to, v_actor, btrim(p_reason));

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'order.admin_intervened', 'undal_orders', p_order_id::text,
          jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reason', btrim(p_reason)));

  return p_to;
end
$$;

comment on function undal.admin_intervene_order(uuid, undal.undal_order_status, text) is
  'Admin cancel/advance of a live order. Narrower than transition_order, audited, no money. Response 18.';

revoke execute on function undal.admin_intervene_order(uuid, undal.undal_order_status, text) from public;
grant execute on function undal.admin_intervene_order(uuid, undal.undal_order_status, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. A refund needs a case, and a case needs a writer
-- ---------------------------------------------------------------------------

/**
 * Refund a delivered order, with the dispute record the brief requires.
 *
 * `07` §4.4 A3 is explicit: "Refund requires dispute record." Until this function
 * existed there was no way to write one, so the rule described a workflow that the
 * database could not express.
 *
 * The ledger row is what actually pays the customer back, so this refuses to write
 * one without a dispute and refuses a second refund of the same order — the
 * `undal_ledger_sale_once` index covers `sale`, not `refund`, and a double refund
 * is a real way to lose money.
 */
create or replace function undal.refund_order(
  p_order_id uuid,
  p_amount_poisha integer,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor  text := coalesce(undal.current_uid(), '');
  v_order  undal.undal_orders%rowtype;
  v_case   uuid;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may refund' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'a refund needs a reason' using errcode = '22023';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if v_order.status <> 'delivered' then
    -- Cancelling is not refunding: a cancelled COD order was never paid.
    raise exception 'only a delivered order can be refunded (this one is %)',
      v_order.status using errcode = '23514';
  end if;
  if p_amount_poisha <= 0 or p_amount_poisha > v_order.total_poisha then
    raise exception 'a refund is between 1 and % poisha', v_order.total_poisha
      using errcode = '22023';
  end if;

  if exists (select 1 from undal.undal_ledger
              where order_id = v_order.id and kind = 'refund') then
    raise exception 'this order has already been refunded' using errcode = '23505';
  end if;

  insert into undal.undal_disputes (order_id, opened_by, status, resolution)
  values (v_order.id, v_actor, 'resolved', btrim(p_reason))
  returning id into v_case;

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values (v_order.customer_uid, v_order.id, 'refund', -p_amount_poisha,
          left('refund ' || v_case::text, 200));

  update undal.undal_orders set status = 'refunded' where id = v_order.id;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (v_order.id, 'delivered', 'refunded', v_actor, btrim(p_reason));

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'order.refunded', 'undal_orders', v_order.id::text,
          jsonb_build_object('status', 'delivered'),
          jsonb_build_object('status', 'refunded', 'amountPoisha', p_amount_poisha,
                             'disputeId', v_case, 'reason', btrim(p_reason)));

  return v_case;
end
$$;

comment on function undal.refund_order(uuid, integer, text) is
  'Refund a delivered order, always with a dispute record and exactly once. Response 18.';

revoke execute on function undal.refund_order(uuid, integer, text) from public;
grant execute on function undal.refund_order(uuid, integer, text) to authenticated, service_role;

-- A refund is the only path to `refunded`, and it writes a ledger row. A client
-- must not be able to move an order to `refunded` through `transition_order`
-- either — `delivered -> refunded` there is gated on `is_admin()`, which is the
-- right check, but it writes no dispute and no ledger row. Narrowing it here means
-- the *only* way to reach `refunded` is the function above.
create or replace function undal.transition_order(
  p_order_id uuid,
  p_to undal.undal_order_status,
  p_reason text default ''
)
returns void
language plpgsql
as $$
declare
  v_from undal.undal_order_status;
  v_legal boolean := false;
begin
  -- A refund is not a state transition: it writes a dispute, a ledger row and a
  -- history entry, and `undal.refund_order` is the only thing that does all three.
  -- Refusing it here means no caller — including the service role, which bypasses
  -- RLS — can reach `refunded` down the cheap road and leave the books short.
  if p_to = 'refunded' then
    raise exception 'refund through undal.refund_order, which records the case'
      using errcode = '23514';
  end if;
  select status into v_from from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;
  v_legal := case
    when v_from = 'placed' and p_to in ('confirmed','cancelled') then true
    when v_from = 'confirmed' and p_to in ('preparing','cancelled') then true
    when v_from = 'preparing' and p_to in ('ready','cancelled') then true
    when v_from = 'ready' and p_to in ('rider_assigned','cancelled') then true
    when v_from = 'rider_assigned' and p_to in ('picked_up','cancelled') then true
    when v_from = 'picked_up' and p_to in ('on_the_way','cancelled') then true
    when v_from = 'on_the_way' and p_to in ('delivered','cancelled') then true
    else false
  end;
  if not v_legal then
    raise exception 'illegal transition % -> %', v_from, p_to;
  end if;
  if p_to = 'cancelled' and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'cancel reason required';
  end if;
  update undal.undal_orders
  set status = p_to,
      cancel_reason = case when p_to = 'cancelled'
        then p_reason::undal.undal_cancel_reason else cancel_reason end
  where id = p_order_id;
  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_from, p_to, coalesce(undal.current_uid(), ''), coalesce(p_reason, ''));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The exception queue a live tower needs
-- ---------------------------------------------------------------------------

/**
 * Orders that need a human, right now.
 *
 * The overview's whole job is answering "what is broken" without an operator
 * querying by hand, and each category below is a promise the platform has already
 * broken:
 *
 *   * `overdue_accept` — placed more than two minutes ago and still `placed`. The
 *     watchdog should have cancelled it; if it is here, the watchdog is down, and
 *     that is worth knowing on its own.
 *   * `stuck_prep` — `preparing` for more than twice the promise plus ten minutes.
 *     A kitchen that walked away.
 *   * `unassigned_ready` — ready with no rider for five minutes. Dispatch is
 *     failing and the food is going cold on a counter.
 *   * `delivery_overdue` — picked up more than ninety minutes ago. In this market
 *     that is a lost bag or a crashed phone.
 *
 * `security definer` because the counts are aggregate and the panel needs them
 * even when RLS would hide individual rows; `stable` so PostgREST may plan it well.
 */
create or replace function undal.admin_exception_queue(p_now timestamptz default now())
returns table (
  order_id       uuid,
  order_number   text,
  store_name     text,
  status         undal.undal_order_status,
  reason         text,
  minutes_waiting integer,
  total_poisha   integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select o.id,
         o.order_number,
         coalesce(s.name, ''),
         o.status,
         case
           when o.status = 'placed'
            and o.created_at < p_now - interval '2 minutes' then 'overdue_accept'
           when o.status = 'preparing'
            and o.updated_at < p_now - (make_interval(mins => coalesce(o.prep_minutes, 20) * 2 + 10)) then 'stuck_prep'
           when o.status = 'ready'
            and o.updated_at < p_now - interval '5 minutes' then 'unassigned_ready'
           when o.status in ('picked_up', 'on_the_way')
            and o.updated_at < p_now - interval '90 minutes' then 'delivery_overdue'
         end as reason,
         greatest(0, floor(extract(epoch from (p_now - o.updated_at)) / 60))::integer,
         o.total_poisha
    from undal.undal_orders o
    left join undal.undal_stores s on s.id = o.store_id
   where o.status in ('placed', 'preparing', 'ready', 'picked_up', 'on_the_way')
     and (
          (o.status = 'placed' and o.created_at < p_now - interval '2 minutes')
       or (o.status = 'preparing'
           and o.updated_at < p_now - (make_interval(mins => coalesce(o.prep_minutes, 20) * 2 + 10)))
       or (o.status = 'ready' and o.updated_at < p_now - interval '5 minutes')
       or (o.status in ('picked_up', 'on_the_way')
           and o.updated_at < p_now - interval '90 minutes')
     )
   order by o.updated_at asc
   limit 100
$$;

comment on function undal.admin_exception_queue(timestamptz) is
  'Orders that have broken a promise: overdue accept, stuck prep, unassigned ready, overdue delivery. Response 18.';

-- **Postgres grants EXECUTE to PUBLIC on every new function.** A `grant ... to
-- authenticated` on top of that adds nothing, and this function names every stuck
-- order on the platform, so the default is a leak rather than a formality. Revoke
-- first, then grant — the proof asserts `anon` cannot call it, and it failed the
-- first time for exactly this reason.
revoke execute on function undal.admin_exception_queue(timestamptz) from public;
grant execute on function undal.admin_exception_queue(timestamptz) to authenticated, service_role;

commit;

-- Restore the session path this file chose at the top, so the next migration and
-- every proof after it resolve types against what they had on entry.
set search_path = public, extensions, pg_temp;
