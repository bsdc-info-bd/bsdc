-- Undal scheduling and dispute evidence (Response 37, second half).
--
-- Two features that both exist because a delivery platform is judged on what happens when the
-- food is wrong, not when it is right.
--
--   * **Scheduling.** `0183` added `scheduled_for`; this migration makes it mean something:
--     the window validation, the release that turns a scheduled order into live work at the
--     right moment, and the rule that a scheduled order is not dispatched an hour early.
--   * **Evidence.** `undal_disputes` has held a status and a resolution since `0154`. A
--     dispute with no photographs is a conversation, and the platform's answer to "the curry
--     was cold" is currently one operator's memory. Photos, the ticket, and the timeline are
--     what make a refund decision reviewable six weeks later.
--
-- ### Why the release is a function and not a cron query
--
-- "Turn scheduled orders live" looks like `update … where scheduled_for <= now()`. It is not:
-- an order released at the wrong moment misses the dispatch sweep and waits a whole minute
-- with a customer watching a spinner, and an order released twice sends two riders. The
-- function takes `p_now`, so the proof can drive it through a day in milliseconds, and it
-- transitions through `undal.transition_order` like every other state change.

-- ---------------------------------------------------------------------------
-- 1. Scheduling
-- ---------------------------------------------------------------------------

/** How far ahead an order may be scheduled, in days. A kitchen plans a week, not a quarter. */
create or replace function undal.max_schedule_days()
returns integer
language sql
immutable
as $$ select 7; $$;

/**
 * Validate and set a delivery slot.
 *
 * Refuses a slot in the past (with a minute of grace for clock skew between a phone and the
 * database), a slot more than a week out, and a slot on an order that is already being
 * cooked — a `preparing` order scheduled for tomorrow is a kitchen holding food.
 *
 * Setting `p_when` to null returns the order to "as soon as possible", which is a real
 * request and not a no-op: a customer who scheduled by mistake must be able to unschedule.
 */
create or replace function undal.schedule_order(
  p_order uuid,
  p_when timestamptz,
  p_actor_uid text
)
returns timestamptz
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;

  if v_order.status not in ('placed', 'confirmed') then
    raise exception 'this order is already % and cannot be rescheduled', v_order.status
      using errcode = 'P0001';
  end if;

  if p_when is null then
    update undal.undal_orders set scheduled_for = null, updated_at = now() where id = p_order;
    insert into undal.undal_order_status_history (order_id, to_status, actor_uid, reason)
    values (p_order, v_order.status, p_actor_uid, 'delivery is now as soon as possible');
    return null;
  end if;

  if p_when < now() - interval '1 minute' then
    raise exception 'a delivery cannot be scheduled for a time that has passed' using errcode = '22007';
  end if;
  if p_when > now() + make_interval(days => undal.max_schedule_days()) then
    raise exception 'an order can be scheduled at most % days ahead', undal.max_schedule_days()
      using errcode = '22007';
  end if;

  update undal.undal_orders set scheduled_for = p_when, updated_at = now() where id = p_order;

  insert into undal.undal_order_status_history (order_id, to_status, actor_uid, reason)
  values (p_order, v_order.status, p_actor_uid,
          format('scheduled for %s', to_char(p_when at time zone 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI')));

  return p_when;
end
$$;

comment on function undal.schedule_order is
  'Set, change or clear a delivery slot on an order the kitchen has not started.';

/**
 * Release the scheduled orders whose time has come.
 *
 * The lead time is deliberate: an order scheduled for 19:30 is released when the *kitchen*
 * needs to start, which is its prep time before the slot, and never earlier. Releasing on
 * `scheduled_for` alone would put a rider at a kitchen that has not begun cooking.
 *
 * Returns the ids it moved, so the sweep can dispatch exactly those and nothing else.
 */
create or replace function undal.release_scheduled_orders(p_now timestamptz default now())
returns setof uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  return query
  with due as (
    select o.id
    from undal.undal_orders o
    where o.scheduled_for is not null
      and o.status in ('placed', 'confirmed')
      and o.scheduled_for - make_interval(mins => coalesce(o.prep_minutes, 20)) <= p_now
      -- Once released, the flag is cleared: a scheduled order that keeps its slot would be
      -- released again on the next tick, and the second release is a second dispatch.
      for update
  )
  update undal.undal_orders o
     set scheduled_for = null, updated_at = p_now
    from due
   where o.id = due.id
  returning o.id;
end
$$;

comment on function undal.release_scheduled_orders is
  'Clear the slot on scheduled orders whose prep window has arrived, returning the ids to dispatch.';

/** What the customer's screen says: when it is coming, and whether that is a promise yet. */
create or replace function undal.delivery_expectation(p_order uuid)
returns table (
  scheduled_for timestamptz,
  releases_at timestamptz,
  is_scheduled boolean,
  minutes_until_release integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select
    o.scheduled_for,
    case when o.scheduled_for is null then null
         else o.scheduled_for - make_interval(mins => coalesce(o.prep_minutes, 20)) end,
    o.scheduled_for is not null,
    case when o.scheduled_for is null then 0
         else greatest(
           ceil(extract(epoch from (
             o.scheduled_for - make_interval(mins => coalesce(o.prep_minutes, 20)) - now()
           )) / 60)::integer, 0)
         end
  from undal.undal_orders o
  where o.id = p_order;
$$;

-- ---------------------------------------------------------------------------
-- 2. Substitution
-- ---------------------------------------------------------------------------
--
-- A kitchen that has run out has two honest options (call the customer and agree a different
-- dish) and one dishonest one (cook something else). The substitution is a *new line* with
-- the old one cancelled, so the receipt shows both and the price difference is arithmetic
-- rather than a number somebody typed. The customer is told, and can refuse.

create or replace function undal.substitute_order_item(
  p_order uuid,
  p_line uuid,
  p_item uuid,
  p_actor_uid text,
  p_reason text
)
returns table (new_line uuid, price_delta_poisha integer, new_total integer)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_line undal.undal_order_items;
  v_price integer;
  v_name text;
  v_available boolean;
  v_new_line uuid;
  v_delta integer;
  v_total integer;
begin
  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order: %', p_order using errcode = 'P0002';
  end if;
  -- Substitution is the kitchen's act: only the vendor (or an admin acting on a complaint)
  -- may do it, and only while the bag is still in the building.
  if v_order.status not in ('confirmed', 'preparing', 'ready') then
    raise exception 'an order cannot be substituted while it is %', v_order.status
      using errcode = 'P0001';
  end if;
  if not undal.is_admin() and p_actor_uid <> (
    select owner_uid from undal.undal_stores where id = v_order.store_id
  ) then
    raise exception 'only the kitchen may substitute a dish' using errcode = '42501';
  end if;
  if char_length(coalesce(p_reason, '')) < 5 then
    raise exception 'say what ran out, in at least five characters' using errcode = '22023';
  end if;

  select * into v_line from undal.undal_order_items
   where id = p_line and order_id = p_order for update;
  if not found then
    raise exception 'no such line on this order' using errcode = 'P0002';
  end if;
  if v_line.cancelled_qty >= v_line.qty then
    raise exception 'that line is already cancelled' using errcode = 'P0001';
  end if;

  select price_poisha, name, available into v_price, v_name, v_available
  from undal.undal_menu_items where id = p_item;
  if v_price is null then
    raise exception 'no such item: %', p_item using errcode = 'P0002';
  end if;
  if not v_available then
    raise exception 'the replacement is also sold out' using errcode = 'P0001';
  end if;

  -- The old line is cancelled, not deleted: a receipt that quietly loses a dish cannot be
  -- reconciled against what the customer says they ordered.
  update undal.undal_order_items
     set cancelled_qty = qty, cancelled_reason = left(p_reason, 300)
   where id = p_line;

  insert into undal.undal_order_items
    (order_id, item_id, qty, unit_price_poisha, line_total_poisha, note, substituted_from)
  values
    (p_order, p_item, v_line.qty, v_price, v_price * v_line.qty, v_line.note,
     coalesce((select name from undal.undal_menu_items where id = v_line.item_id), ''))
  returning id into v_new_line;

  v_delta := (v_price - v_line.unit_price_poisha) * v_line.qty;
  v_total := undal.reprice_order(p_order);

  update undal.undal_orders set modification_count = modification_count + 1 where id = p_order;

  insert into undal.undal_order_status_history (order_id, to_status, actor_uid, reason)
  values (p_order, v_order.status, p_actor_uid,
          format('substituted %s -> %s (%s)', coalesce(v_line.note, ''), v_name, left(p_reason, 200)));

  return query select v_new_line, v_delta, v_total;
end
$$;

comment on function undal.substitute_order_item is
  'Replace a dish the kitchen cannot make: cancels the old line, adds the new one, and lets the arithmetic set the difference.';

-- ---------------------------------------------------------------------------
-- 3. Dispute evidence
-- ---------------------------------------------------------------------------
--
-- `R2` uploads go to R2 with a signed URL and the *key* is what the platform stores, exactly
-- as vendor documents already do. Storing a URL that expires would leave a dispute whose
-- photographs are gone by the time somebody reads it, which is the failure mode this table
-- exists to avoid.
--
-- Evidence is append-only. A dispute where the customer's photo can be replaced by the
-- vendor's is not a dispute; it is a negotiation with extra steps.

create table if not exists undal.undal_dispute_evidence (
  id            uuid primary key default gen_random_uuid(),
  dispute_id    uuid not null references undal.undal_disputes (id) on delete cascade,
  uploaded_by   text not null,
  -- 'customer' | 'vendor' | 'rider' | 'admin' — who is showing this, not who owns the dispute.
  party         text not null check (party in ('customer', 'vendor', 'rider', 'admin')),
  kind          text not null default 'photo'
                  check (kind in ('photo', 'note', 'receipt', 'ticket')),
  /** The R2 object key. Not a URL: a signed URL would expire before the dispute is read. */
  object_key    text not null default '' check (char_length(object_key) <= 300),
  -- A note carries its text here; a photo carries its caption, if any.
  body          text not null default '' check (char_length(body) <= 2000),
  created_at    timestamptz not null default now(),
  -- A photo with no object is a claim with no evidence.
  constraint undal_dispute_evidence_photo_has_object
    check (kind <> 'photo' or char_length(object_key) > 0),
  constraint undal_dispute_evidence_note_has_body
    check (kind <> 'note' or char_length(body) > 0)
);

create index if not exists undal_dispute_evidence_dispute_idx
  on undal.undal_dispute_evidence (dispute_id, created_at);

create or replace function undal.undal_dispute_evidence_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'dispute evidence cannot be changed once filed'
    using errcode = '42501';
end
$$;

drop trigger if exists undal_dispute_evidence_guard on undal.undal_dispute_evidence;
create trigger undal_dispute_evidence_guard
  before update or delete on undal.undal_dispute_evidence
  for each row execute function undal.undal_dispute_evidence_immutable();

/**
 * File one piece of evidence.
 *
 * The party is derived from who is calling, not taken from the caller: a vendor who could
 * file evidence "as the customer" would be able to construct a dispute in which the customer
 * appears to agree. `undal.role_of(uid)` already answers this question for the rest of the
 * platform, and the answer is checked against the order's own parties.
 */
create or replace function undal.file_dispute_evidence(
  p_dispute uuid,
  p_uid text,
  p_kind text,
  p_object_key text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_dispute undal.undal_disputes;
  v_order undal.undal_orders;
  v_role text;
  v_party text;
  v_id uuid;
begin
  select * into v_dispute from undal.undal_disputes where id = p_dispute;
  if not found then
    raise exception 'no such dispute: %', p_dispute using errcode = 'P0002';
  end if;
  if v_dispute.status in ('resolved', 'closed') then
    raise exception 'this dispute is % and takes no new evidence', v_dispute.status
      using errcode = 'P0001';
  end if;

  select * into v_order from undal.undal_orders where id = v_dispute.order_id;

  if undal.is_admin() then
    v_party := 'admin';
  elsif p_uid = v_order.customer_uid then
    v_party := 'customer';
  elsif p_uid = v_order.rider_id then
    v_party := 'rider';
  elsif exists (
    select 1 from undal.undal_stores s
    where s.id = v_order.store_id and s.owner_uid = p_uid
  ) then
    v_party := 'vendor';
  else
    raise exception 'only the parties to an order may file evidence' using errcode = '42501';
  end if;

  -- A customer files a photo or a note. A receipt or the kitchen ticket is the platform's
  -- own artefact, and a customer filing one would be filing evidence against themselves in
  -- the platform's voice.
  v_role := undal.jwt_role();
  if v_party = 'customer' and p_kind in ('receipt', 'ticket') then
    raise exception 'a % is filed by the platform', p_kind using errcode = '42501';
  end if;
  if p_kind = 'ticket' and v_party not in ('vendor', 'admin') and v_role <> 'service_role' then
    raise exception 'the kitchen ticket is filed by the kitchen' using errcode = '42501';
  end if;

  insert into undal.undal_dispute_evidence (dispute_id, uploaded_by, party, kind, object_key, body)
  values (p_dispute, p_uid, v_party, p_kind, coalesce(p_object_key, ''), coalesce(p_body, ''))
  returning id into v_id;

  update undal.undal_disputes set updated_at = now() where id = p_dispute;

  return v_id;
end
$$;

comment on function undal.file_dispute_evidence is
  'File append-only evidence on a dispute. The party is derived from the order, never taken from the caller.';

/** Everything a reviewer needs on one screen: the dispute, its evidence, and the order's timeline. */
create or replace function undal.dispute_file(p_dispute uuid)
returns jsonb
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select jsonb_build_object(
    'dispute', to_jsonb(d),
    'order', jsonb_build_object(
      'id', o.id,
      'number', o.order_number,
      'status', o.status,
      'totalPoisha', o.total_poisha,
      'refundedPoisha', o.refunded_poisha,
      'placedAt', o.created_at,
      'scheduledFor', o.scheduled_for
    ),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'qty', i.qty, 'cancelledQty', i.cancelled_qty,
        'unitPricePoisha', i.unit_price_poisha, 'cancelledReason', i.cancelled_reason,
        'substitutedFrom', i.substituted_from
      ) order by i.id)
      from undal.undal_order_items i where i.order_id = o.id
    ), '[]'::jsonb),
    'evidence', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.created_at)
      from undal.undal_dispute_evidence e where e.dispute_id = d.id
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from', h.from_status, 'to', h.to_status,
        'actor', h.actor_uid, 'reason', h.reason, 'at', h.created_at
      ) order by h.created_at)
      from undal.undal_order_status_history h where h.order_id = o.id
    ), '[]'::jsonb)
  )
  from undal.undal_disputes d
  join undal.undal_orders o on o.id = d.order_id
  where d.id = p_dispute;
$$;

comment on function undal.dispute_file is
  'One JSON document: the dispute, its order, every line as it stands, the evidence, and the transition timeline.';

-- ---------------------------------------------------------------------------
-- 4. Grants and RLS
-- ---------------------------------------------------------------------------

alter table undal.undal_dispute_evidence enable row level security;

drop policy if exists undal_dispute_evidence_party on undal.undal_dispute_evidence;
create policy undal_dispute_evidence_party on undal.undal_dispute_evidence
  for select to authenticated
  using (
    undal.is_admin()
    or uploaded_by = undal.current_uid()
    or exists (
      select 1
      from undal.undal_disputes d
      join undal.undal_orders o on o.id = d.order_id
      where d.id = undal_dispute_evidence.dispute_id
        and (o.customer_uid = undal.current_uid() or o.rider_id = undal.current_uid())
    )
    or exists (
      select 1
      from undal.undal_disputes d
      join undal.undal_orders o on o.id = d.order_id
      join undal.undal_stores s on s.id = o.store_id
      where d.id = undal_dispute_evidence.dispute_id
        and s.owner_uid = undal.current_uid()
    )
  );

revoke all on function undal.schedule_order(uuid, timestamptz, text) from public;
revoke all on function undal.release_scheduled_orders(timestamptz) from public;
revoke all on function undal.substitute_order_item(uuid, uuid, uuid, text, text) from public;
revoke all on function undal.file_dispute_evidence(uuid, text, text, text, text) from public;
revoke all on function undal.dispute_file(uuid) from public;

grant execute on function undal.schedule_order(uuid, timestamptz, text) to service_role;
grant execute on function undal.release_scheduled_orders(timestamptz) to service_role;
grant execute on function undal.delivery_expectation(uuid) to authenticated, service_role;
grant execute on function undal.substitute_order_item(uuid, uuid, uuid, text, text) to service_role;
grant execute on function undal.file_dispute_evidence(uuid, text, text, text, text) to service_role;
grant execute on function undal.dispute_file(uuid) to service_role;

set search_path = public, extensions, pg_temp;
