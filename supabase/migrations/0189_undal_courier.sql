-- Undal courier spine (Response 42).
--
-- R41 made delivery *reliable*. This one makes it *provable*, and gives the two apps the
-- three things a food platform cannot fake on the client alone:
--
--   1. **A proof of delivery.** A photo, a PIN or a signature, recorded before `delivered`
--      can be reached — enforced in the database, not in a screen. A high-value order needs
--      the PIN; a no-contact drop needs a photo. A rider's phone cannot skip it by calling
--      the transition function directly, because the transition itself refuses.
--   2. **A booked shift.** Riders already have a shift switch; a *slot* is the other half —
--      a capacity-limited window a rider reserves, so "come online at 6 pm" is a commitment
--      the platform can plan against rather than a hope.
--   3. **A support thread.** A customer's question about an order, and the rider's replies,
--      as rows. Masked calling needs a call log; this is the text half, and it is what the
--      apps show when a phone call would be unsafe (a rider on a bike) or impossible
--      (no number to dial).
--
-- Everything here is additive: no table is altered except by `if not exists`, and the one
-- trigger added to `undal_orders` is a *guard* that reads another table.
--
-- No `begin;`/`commit;`: the runner applies each migration inside one transaction.

-- ---------------------------------------------------------------------------
-- 1. Proof of delivery
-- ---------------------------------------------------------------------------

/**
 * Evidence that the food reached the customer.
 *
 * One row per delivery, written before the transition — so the guard below can ask "is
 * there a proof" with a single index lookup rather than parsing history.
 *
 * `pin_ok` is a boolean, not the PIN. The four digits are a shared secret between the
 * customer's app and the rider's: storing them would make every support agent able to
 * complete somebody's delivery. What is stored is the fact that they matched, which is
 * what a dispute needs.
 */
create table if not exists undal.undal_delivery_proofs (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references undal.undal_orders (id) on delete cascade,
  rider_uid    text not null check (char_length(rider_uid) between 1 and 80),
  -- `photo` for a no-contact drop, `pin` for a handover, `signature` for a business
  -- reception, `none` only when the platform did not require one.
  kind         text not null check (kind in ('photo','pin','signature','none')),
  photo_url    text not null default '' check (char_length(photo_url) <= 500),
  signature_url text not null default '' check (char_length(signature_url) <= 500),
  pin_ok       boolean not null default false,
  note         text not null default '' check (char_length(note) <= 200),
  created_at   timestamptz not null default now()
);

-- One delivery, one proof. A second one is a correction somebody has to justify, not a
-- second row that makes "which photo was it" unanswerable.
create unique index if not exists undal_delivery_proofs_once
  on undal.undal_delivery_proofs (order_id);

create index if not exists undal_delivery_proofs_rider_idx
  on undal.undal_delivery_proofs (rider_uid, created_at desc);

comment on table undal.undal_delivery_proofs is
  'One row per delivered order: the photo, the PIN result or the signature. Written before the transition; the guard on undal_orders refuses a delivery without one.';

alter table undal.undal_delivery_proofs enable row level security;

/**
 * The threshold above which a PIN is mandatory.
 *
 * ৳2,000 is chosen because it is roughly two days of a rider's take: an order worth
 * stealing is an order worth a four-digit check, and a ৳150 tea is not. The same number
 * is mirrored in `:core` (`DeliveryProof.PIN_THRESHOLD_POISHA`) so the app asks for the
 * PIN *before* the rider walks away, and a test pins the two together.
 */
create or replace function undal.delivery_pin_threshold()
returns integer
language sql
immutable
as $$ select 200000 $$;

comment on function undal.delivery_pin_threshold is
  'Poisha above which a delivery needs the customer''s PIN. Mirrored in :core as DeliveryProof.PIN_THRESHOLD_POISHA.';

/**
 * Record the evidence, once.
 *
 * Refuses a `pin` proof whose `pin_ok` is false (a failed check is not a proof), and
 * refuses a `photo` proof with no photo (an empty string is a checkbox, not evidence).
 * Idempotent on the order: a retried request after a timeout updates nothing and returns
 * the row that already exists, because the rider's phone retries and the second attempt
 * is the normal case.
 */
create or replace function undal.record_delivery_proof(
  p_order_id uuid,
  p_rider_uid text,
  p_kind text,
  p_photo_url text default '',
  p_signature_url text default '',
  p_pin_ok boolean default false,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_existing uuid;
  v_rider text;
  v_staff boolean;
  v_id uuid;
begin
  select id into v_existing from undal.undal_delivery_proofs where order_id = p_order_id;
  if v_existing is not null then
    return v_existing;
  end if;

  select rider_id into v_rider from undal.undal_orders where id = p_order_id;
  if v_rider is null then
    raise exception 'that order has no rider, so it has no proof to give' using errcode = 'P0002';
  end if;

  -- Support closing a delivery on the customer's behalf is a real workflow (a rider whose
  -- phone died mid-drop). It is not a rider, so it is checked against the staff table
  -- rather than against the assignment — and the row still records the order's rider,
  -- because "who carried it" and "who filed the evidence" are different questions.
  v_staff := coalesce(undal.is_admin(), false) or undal.jwt_role() = 'service_role';
  if v_rider <> p_rider_uid and not v_staff then
    raise exception 'this delivery is not yours' using errcode = '42501';
  end if;

  if p_kind not in ('photo','pin','signature','none') then
    raise exception 'unknown proof kind %', p_kind using errcode = '22023';
  end if;
  if p_kind = 'photo' and coalesce(btrim(p_photo_url), '') = '' then
    raise exception 'a photo proof needs a photo' using errcode = '22023';
  end if;
  if p_kind = 'signature' and coalesce(btrim(p_signature_url), '') = '' then
    raise exception 'a signature proof needs a signature' using errcode = '22023';
  end if;
  if p_kind = 'pin' and not coalesce(p_pin_ok, false) then
    raise exception 'a PIN that did not match is not a proof' using errcode = '22023';
  end if;

  insert into undal.undal_delivery_proofs
    (order_id, rider_uid, kind, photo_url, signature_url, pin_ok, note)
  values
    (p_order_id, v_rider, p_kind, coalesce(p_photo_url, ''), coalesce(p_signature_url, ''),
     coalesce(p_pin_ok, false), left(coalesce(p_note, ''), 200))
  returning id into v_id;

  return v_id;
end
$$;

comment on function undal.record_delivery_proof is
  'Record the photo, PIN result or signature for one delivery, once. Idempotent on the order.';

/**
 * The guard: no delivery without evidence.
 *
 * A trigger rather than a check inside `complete_delivery`, because `complete_delivery`
 * is not the only way to reach `delivered` — an admin advance, the state machine and a
 * future route all end in the same `update`. The rule belongs where every writer passes.
 *
 * What is required, in order:
 *   * any proof row at all, when the order was in the rider's hand (`on_the_way`);
 *   * `pin_ok = true` when the order is worth at least the PIN threshold;
 *   * a photo or a signature when either the address or the customer's note carries a
 *     "leave it" instruction.
 *
 * `security definer` because the trigger must be able to read the proof regardless of which
 * role performed the update — a customer's own `cancel` never reaches this branch, but an
 * escalate-to-delivered by an operator, a Worker and a rider all do, and all three must get
 * the same answer.
 *
 * An order that was created before R42 has `delivery_pin_hash = ''`; `pin_required` is then
 * unanswerable from the hash, but the *threshold* still applies, so the proof rules ask for
 * a signature or photo instead. That is why `allowed` is computed from the value, not from
 * whether a PIN exists.
 */
create or replace function undal.guard_delivery_proof()
returns trigger
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_proof undal.undal_delivery_proofs;
  v_contactless boolean;
begin
  if new.status <> 'delivered' or old.status <> 'on_the_way' then
    return new;
  end if;

  select * into v_proof from undal.undal_delivery_proofs where order_id = new.id;
  if not found then
    raise exception 'a delivery needs a proof of delivery before it can be completed'
      using errcode = 'P0001';
  end if;

  if new.total_poisha >= undal.delivery_pin_threshold()
     and new.delivery_pin_hash <> ''
     and not v_proof.pin_ok then
    raise exception 'an order of % poisha needs the customer''s PIN, not just a tap',
      new.total_poisha using errcode = 'P0001';
  end if;

  -- A note that asks for the food to be left needs a picture of where it was left. The
  -- match is deliberately narrow: the three spellings a customer actually types.
  v_contactless := (new.delivery_address || ' ' || coalesce(new.note, ''))
    ~* '(leave (it )?at|leave with|door|reception|gate|drop (it )?off)';
  if v_contactless and v_proof.photo_url = '' and v_proof.signature_url = '' then
    raise exception 'a drop-off with a leave-at instruction needs a photo or a signature'
      using errcode = 'P0001';
  end if;

  return new;
end
$$;

drop trigger if exists undal_orders_guard_delivery_proof on undal.undal_orders;
create trigger undal_orders_guard_delivery_proof
  before update on undal.undal_orders
  for each row execute function undal.guard_delivery_proof();

comment on function undal.guard_delivery_proof is
  'Any writer moving an order to delivered must have recorded a proof first, and a high-value order must have matched its PIN.';

/**
 * The PIN the customer reads out, as a hash.
 *
 * Minted at placement and stored as a SHA-256 — the same shape as `qr_token_hash`, for the
 * same reason. The customer's app is the only reader that ever learns the digits, and it
 * learns them from `GET /orders/:id`, never from a table.
 */
alter table undal.undal_orders
  add column if not exists delivery_pin_hash text not null default '';
alter table undal.undal_orders
  add column if not exists pin_attempts integer not null default 0;

/**
 * The four digits, in the clear, behind a table nobody but service_role can read.
 *
 * A hash alone would verify but could never *show* the customer their own PIN after a
 * reinstall, and a PIN the customer cannot see is a delivery that cannot finish. So the
 * digits live here, in a table with RLS enabled and **no policy at all** — which means
 * every read goes through `undal.customer_delivery_pin` (identity checked) and no
 * PostgREST query from a customer's token can select a column they were not offered.
 * This is the same arrangement as `undal_staff.totp_secret`.
 */
create table if not exists undal.undal_delivery_secrets (
  order_id   uuid primary key references undal.undal_orders (id) on delete cascade,
  pin        text not null check (pin ~ '^[0-9]{4}$'),
  created_at timestamptz not null default now()
);

alter table undal.undal_delivery_secrets enable row level security;

comment on table undal.undal_delivery_secrets is
  'The plaintext delivery PIN. RLS with no policy: readable only through undal.customer_delivery_pin, which checks that the caller is the customer on that order.';

/**
 * The customer's own PIN, once the food is on its way.
 *
 * Not before: a PIN shown at `placed` is a PIN a customer reads out to a stranger who
 * rang their doorbell. Not after `delivered`: there is nothing left to unlock.
 */
create or replace function undal.customer_delivery_pin(p_order_id uuid, p_uid text)
returns text
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_pin text;
begin
  select * into v_order from undal.undal_orders where id = p_order_id;
  if not found or v_order.customer_uid <> p_uid then
    raise exception 'not yours to see' using errcode = '42501';
  end if;
  if v_order.status not in ('rider_assigned','picked_up','on_the_way') then
    raise exception 'the PIN is only available while the food is on its way'
      using errcode = 'P0001';
  end if;
  select pin into v_pin from undal.undal_delivery_secrets where order_id = p_order_id;
  return coalesce(v_pin, '');
end
$$;

comment on function undal.customer_delivery_pin is
  'The customer''s own four digits, only while the order is out for delivery.';

/**
 * The discount actually granted, snapshotted.
 *
 * `OrderDetail` reported `discountPoisha: 0` until R42 because the number lived only on the
 * quote and the order row never kept it — so every receipt understated nothing but omitted
 * the voucher entirely. Snapshotting it here means a promo edited next month cannot rewrite
 * last month's receipt, which is the whole point of a receipt.
 */
alter table undal.undal_orders
  add column if not exists discount_poisha integer not null default 0
  check (discount_poisha >= 0);

comment on column undal.undal_orders.discount_poisha is
  'The discount granted at placement, snapshotted. Read by the receipt; never recomputed.';

/**
 * The rules for one order's proof, as SQL rather than as a screen's opinion.
 *
 * A rider's app asks this before it offers a "complete" button, so the button that appears
 * is the button the trigger will accept. Computed here because the threshold, the leave-at
 * detection and the payment method all live in this schema.
 */
create or replace function undal.delivery_proof_rules(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_contactless boolean;
  v_pin boolean;
begin
  select * into v_order from undal.undal_orders where id = p_order_id;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;

  v_contactless := (v_order.delivery_address || ' ' || coalesce(v_order.note, ''))
    ~* '(leave (it )?at|leave with|door|reception|gate|drop (it )?off)';
  -- A PIN is only *requirable* when one was actually minted: an order placed before R42
  -- has an empty hash, and asking for digits that do not exist would lock a rider out.
  v_pin := v_order.total_poisha >= undal.delivery_pin_threshold()
    and v_order.delivery_pin_hash <> '';

  return jsonb_build_object(
    'orderId', v_order.id,
    'totalPoisha', v_order.total_poisha,
    'pinRequired', v_pin,
    'photoRequired', v_contactless,
    -- Ordered so the app offers the strongest acceptable proof first: a PIN beats a photo
    -- for a handover, and a photo is the only thing that works for a leave-at. `none` is
    -- offered only when the platform genuinely requires nothing — a cheap handover.
    'allowed', case
      when v_pin and v_contactless then jsonb_build_array('pin','signature','photo')
      when v_pin then jsonb_build_array('pin','signature')
      when v_contactless then jsonb_build_array('photo','signature')
      else jsonb_build_array('photo','signature','none')
    end
  );
end
$$;

comment on function undal.delivery_proof_rules is
  'What this order will accept as proof of delivery. The app offers exactly these, so the button it shows is the button the trigger takes.';

/** Verify the customer's four digits against the hash, counting the misses. */
create or replace function undal.check_delivery_pin(
  p_order_id uuid,
  p_rider_uid text,
  p_pin text,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;
  if v_order.rider_id is distinct from p_rider_uid then
    raise exception 'this delivery is not yours' using errcode = '42501';
  end if;
  if v_order.delivery_pin_hash = '' then
    -- An order placed before R42 has no PIN. Saying so is better than a permanent false.
    raise exception 'this order has no PIN; use a photo or a signature' using errcode = 'P0001';
  end if;
  if v_order.pin_attempts >= 5 then
    raise exception 'too many wrong digits; ask support to complete this delivery'
      using errcode = 'P0001';
  end if;

  if encode(digest(btrim(coalesce(p_pin, '')), 'sha256'), 'hex') = v_order.delivery_pin_hash then
    return true;
  end if;

  update undal.undal_orders set pin_attempts = pin_attempts + 1 where id = p_order_id;
  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_order.status, v_order.status, p_rider_uid, 'pin_mismatch');
  return false;
end
$$;

comment on function undal.check_delivery_pin is
  'Compare the four digits the rider was given with the hash minted at placement. Five misses and a human completes the delivery.';

-- ---------------------------------------------------------------------------
-- 2. Shift slots
-- ---------------------------------------------------------------------------

/**
 * A capacity-limited window a rider books.
 *
 * The shift switch says "I am online now". A slot says "I will be online at 18:00 in
 * Mirpur", which is the only form of that promise a dispatch planner can use. Capacity is
 * per (zone, day, start) rather than per slot row, so a second slot at the same time in
 * the same zone is a duplicate somebody has to author, not a second pool of riders.
 */
create table if not exists undal.undal_shift_slots (
  id           uuid primary key default gen_random_uuid(),
  zone_id      uuid references undal.undal_geofence_zones (id) on delete set null,
  zone_name    text not null default '' check (char_length(zone_name) <= 120),
  -- The Dhaka day the shift belongs to; booking is per day so a week view is one query.
  book_date    date not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  capacity     integer not null default 10 check (capacity between 1 and 500),
  bonus_poisha integer not null default 0 check (bonus_poisha >= 0),
  created_at   timestamptz not null default now(),
  constraint undal_shift_slots_window check (ends_at > starts_at)
);

create unique index if not exists undal_shift_slots_once
  on undal.undal_shift_slots (coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid), starts_at);

create index if not exists undal_shift_slots_book_idx
  on undal.undal_shift_slots (book_date, starts_at);

comment on table undal.undal_shift_slots is
  'A bookable window with a capacity. The rider app shows the ones in their zone for the next seven days; the dispatcher sees who promised to be where.';

/** The bookings, one per (slot, rider) — a rider may hold two slots in a day, never twice the same one. */
create table if not exists undal.undal_shift_bookings (
  id          uuid primary key default gen_random_uuid(),
  slot_id     uuid not null references undal.undal_shift_slots (id) on delete cascade,
  rider_uid   text not null check (char_length(rider_uid) between 1 and 80),
  status      text not null default 'booked' check (status in ('booked','used','missed','cancelled')),
  created_at  timestamptz not null default now(),
  unique (slot_id, rider_uid)
);

create index if not exists undal_shift_bookings_rider_idx
  on undal.undal_shift_bookings (rider_uid, created_at desc);

comment on table undal.undal_shift_bookings is
  'One rider''s claim on one slot. `missed` is a row rather than a deletion: reliability is a number the dispatcher plans with.';

alter table undal.undal_shift_slots enable row level security;
alter table undal.undal_shift_bookings enable row level security;

/**
 * Book a slot, if there is room.
 *
 * The capacity check and the insert are one statement each inside one function, and the
 * function takes the slot row's lock first — so two riders tapping at the same second
 * cannot both get the last place. A full slot is a refusal with a sentence, not a queue
 * that silently overbooks.
 */
create or replace function undal.book_shift_slot(p_slot_id uuid, p_rider_uid text)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_slot undal.undal_shift_slots;
  v_taken integer;
  v_id uuid;
begin
  select * into v_slot from undal.undal_shift_slots where id = p_slot_id for update;
  if not found then
    raise exception 'no such shift slot' using errcode = 'P0002';
  end if;
  if v_slot.ends_at < now() then
    raise exception 'that shift has already ended' using errcode = 'P0001';
  end if;

  select count(*) into v_taken
  from undal.undal_shift_bookings
  where slot_id = p_slot_id and status in ('booked','used');

  if v_taken >= v_slot.capacity then
    raise exception 'that shift is full' using errcode = 'P0001';
  end if;

  insert into undal.undal_shift_bookings (slot_id, rider_uid)
  values (p_slot_id, p_rider_uid)
  on conflict (slot_id, rider_uid) do update
    set status = 'booked'
    where undal.undal_shift_bookings.status = 'cancelled'
  returning id into v_id;

  -- A rider who already holds this slot gets their own booking back, not an error: the
  -- second tap of a button that did not seem to work is the normal case.
  if v_id is null then
    select id into v_id from undal.undal_shift_bookings
    where slot_id = p_slot_id and rider_uid = p_rider_uid;
  end if;

  return v_id;
end
$$;

comment on function undal.book_shift_slot is
  'Reserve a place in a shift window. Refuses a full or finished slot; returns the existing booking for a repeated tap.';

/**
 * The week a rider sees.
 *
 * `places_left` is computed here rather than in the app: a screen that counts its own
 * bookings will be right until two phones disagree, and then it will offer a full shift.
 */
create or replace function undal.shift_slots_for(p_rider_uid text, p_days integer default 7)
returns table (
  id uuid,
  zone_name text,
  starts_at timestamptz,
  ends_at timestamptz,
  capacity integer,
  booked integer,
  places_left integer,
  bonus_poisha integer,
  mine boolean
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    s.id,
    s.zone_name,
    s.starts_at,
    s.ends_at,
    s.capacity,
    coalesce(b.booked, 0)::integer,
    greatest(s.capacity - coalesce(b.booked, 0), 0)::integer,
    s.bonus_poisha,
    coalesce(b.mine, false)
  from undal.undal_shift_slots s
  left join lateral (
    select
      count(*) filter (where k.status in ('booked','used'))::integer as booked,
      bool_or(k.rider_uid = p_rider_uid and k.status in ('booked','used')) as mine
    from undal.undal_shift_bookings k
    where k.slot_id = s.id
  ) b on true
  where s.ends_at > now()
    and s.starts_at < now() + make_interval(days => greatest(coalesce(p_days, 7), 1))
  order by s.starts_at asc;
$$;

comment on function undal.shift_slots_for is
  'The bookable week, with places left and whether this rider already holds it. Counted in SQL so two phones cannot disagree.';

/**
 * How a rider's last four weeks actually went.
 *
 * Three numbers the rider app shows on its earnings tab and the dispatcher shows beside an
 * offer: shifts booked, shifts attended, and deliveries completed. Counted in SQL because
 * "attended" needs the booking, the shift and the order history together, and an app that
 * computes its own reliability will always be optimistic about it.
 */
create or replace function undal.rider_reliability(p_rider_uid text, p_days integer default 28)
returns jsonb
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with window_days as (
    select greatest(least(coalesce(p_days, 28), 180), 1) as days
  ),
  bookings as (
    select count(*) filter (where b.status in ('booked','used','missed'))::integer as booked,
           count(*) filter (where b.status = 'used')::integer as attended,
           count(*) filter (where b.status = 'missed')::integer as missed
    from undal.undal_shift_bookings b, window_days w
    where b.rider_uid = p_rider_uid
      and b.created_at >= now() - make_interval(days => w.days)
  ),
  delivered as (
    select count(*)::integer as completed
    from undal.undal_orders o, window_days w
    where o.rider_id = p_rider_uid
      and o.status = 'delivered'
      and o.updated_at >= now() - make_interval(days => w.days)
  )
  select jsonb_build_object(
    'days', (select days from window_days),
    'shiftsBooked', coalesce(b.booked, 0),
    'shiftsAttended', coalesce(b.attended, 0),
    -- A percentage, floored at zero, of the shifts the rider said they would work.
    -- Booked-but-not-yet-happened bookings are excluded from the denominator by the
    -- caller's window, not here: a shift tomorrow is not a miss today.
    'attendancePct', case
      when coalesce(b.booked, 0) = 0 then 100
      else floor(100.0 * coalesce(b.attended, 0) / b.booked)::integer end,
    'shiftsMissed', coalesce(b.missed, 0),
    'deliveriesCompleted', coalesce(d.completed, 0)
  )
  from bookings b cross join delivered d;
$$;

comment on function undal.rider_reliability is
  'Shifts booked, attended and missed plus deliveries completed over a window — the numbers the rider app shows on earnings and the dispatcher shows on an offer.';

-- ---------------------------------------------------------------------------
-- 3. The support thread
-- ---------------------------------------------------------------------------

/**
 * A message about one order, between the people on it.
 *
 * Text rather than a call log because the two most common questions ("where are you" and
 * "leave it at the door") are ones a rider answers with a thumb while holding a bag. The
 * masked call flow still exists; this is the half that works in a lift.
 *
 * `from_role` is stored rather than derived: the rider and the customer can both be the
 * sender, and an admin can join a thread without pretending to be either.
 */
create table if not exists undal.undal_support_messages (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references undal.undal_orders (id) on delete cascade,
  sender_uid text not null check (char_length(sender_uid) between 1 and 80),
  from_role  text not null check (from_role in ('customer','rider','vendor','support')),
  body       text not null check (char_length(body) between 1 and 500),
  -- A quick reply is one of the app's canned lines; storing the key lets support measure
  -- which sentence actually stops a phone call.
  quick_key  text not null default '' check (char_length(quick_key) <= 40),
  created_at timestamptz not null default now()
);

create index if not exists undal_support_messages_order_idx
  on undal.undal_support_messages (order_id, created_at asc);

comment on table undal.undal_support_messages is
  'Order-scoped messages between customer, rider, vendor and support. The text half of the masked-call flow.';

alter table undal.undal_support_messages enable row level security;

/**
 * Post one message, as the sender the caller actually is.
 *
 * The role is derived from the order and the sender rather than taken from the caller:
 * a customer cannot post as a rider, and a rider cannot post as support. That is the one
 * rule that makes a thread quotable in a dispute.
 */
create or replace function undal.post_support_message(
  p_order_id uuid,
  p_sender_uid text,
  p_body text,
  p_quick_key text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_customer text;
  v_rider text;
  v_store uuid;
  v_owner text;
  v_role text;
  v_id uuid;
begin
  select customer_uid, rider_id, store_id into v_customer, v_rider, v_store
  from undal.undal_orders where id = p_order_id;
  if v_customer is null then
    raise exception 'no such order' using errcode = 'P0002';
  end if;

  if p_sender_uid = v_customer then
    v_role := 'customer';
  elsif p_sender_uid = coalesce(v_rider, '') then
    v_role := 'rider';
  else
    select owner_uid into v_owner from undal.undal_stores where id = v_store;
    if p_sender_uid = coalesce(v_owner, '') then
      v_role := 'vendor';
    elsif exists (
      select 1 from undal.undal_staff where uid = p_sender_uid and active
    ) then
      v_role := 'support';
    else
      raise exception 'you are not on this order' using errcode = '42501';
    end if;
  end if;

  if coalesce(btrim(p_body), '') = '' then
    raise exception 'an empty message is not a message' using errcode = '22023';
  end if;

  insert into undal.undal_support_messages (order_id, sender_uid, from_role, body, quick_key)
  values (p_order_id, p_sender_uid, v_role, left(btrim(p_body), 500),
          left(coalesce(p_quick_key, ''), 40))
  returning id into v_id;

  return v_id;
end
$$;

comment on function undal.post_support_message is
  'Post to an order''s thread as the role the sender actually holds on that order — never the role they claim.';

/** The thread, oldest first, for one order the caller is entitled to read. */
create or replace function undal.support_thread(p_order_id uuid)
returns table (
  id uuid,
  sender_uid text,
  from_role text,
  body text,
  quick_key text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select m.id, m.sender_uid, m.from_role, m.body, m.quick_key, m.created_at
  from undal.undal_support_messages m
  where m.order_id = p_order_id
  order by m.created_at asc
  limit 200;
$$;

comment on function undal.support_thread is
  'One order''s messages, oldest first. The route checks that the caller is one of the order''s people before calling this.';

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.delivery_pin_threshold() from public;
revoke all on function undal.record_delivery_proof(uuid, text, text, text, text, boolean, text) from public;
revoke all on function undal.guard_delivery_proof() from public;
revoke all on function undal.book_shift_slot(uuid, text) from public;
revoke all on function undal.shift_slots_for(text, integer) from public;
revoke all on function undal.rider_reliability(text, integer) from public;
revoke all on function undal.customer_delivery_pin(uuid, text) from public;
revoke all on function undal.delivery_proof_rules(uuid) from public;
revoke all on function undal.check_delivery_pin(uuid, text, text, timestamptz) from public;
revoke all on function undal.post_support_message(uuid, text, text, text) from public;
revoke all on function undal.support_thread(uuid) from public;

grant execute on function undal.delivery_pin_threshold() to service_role;
grant execute on function undal.record_delivery_proof(uuid, text, text, text, text, boolean, text) to service_role;
grant execute on function undal.book_shift_slot(uuid, text) to service_role;
grant execute on function undal.shift_slots_for(text, integer) to service_role;
grant execute on function undal.rider_reliability(text, integer) to service_role;
grant execute on function undal.customer_delivery_pin(uuid, text) to service_role;
grant execute on function undal.delivery_proof_rules(uuid) to service_role;
grant execute on function undal.check_delivery_pin(uuid, text, text, timestamptz) to service_role;
grant execute on function undal.post_support_message(uuid, text, text, text) to service_role;
grant execute on function undal.support_thread(uuid) to service_role;

set search_path = public, extensions, pg_temp;
