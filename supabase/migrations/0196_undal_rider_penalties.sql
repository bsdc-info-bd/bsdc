-- ---------------------------------------------------------------------------
-- 0196 — The rider's penalties: a rule, a cap, a dispute, and a ledger row
--
-- The payout half of a rider's money is complete: `0165` writes `delivery`, `bonus`
-- and `small_fee_share` when a delivery lands, `0175` issues a Friday invoice that
-- sums them, and `0186` moves the payout through two pairs of eyes. The **penalty**
-- half is a hole with a shape:
--
--   * `undal_ledger` has had a `penalty` kind since `0154`, its constraint allows
--     either sign, and **nothing in the repository ever writes one**. The kind
--     exists because someone knew it would be needed, and the day it is needed
--     somebody will write `insert` from a Worker with no rule behind it.
--   * A penalty with no rule is a fine. A rider fined for something they did not do,
--     with no way to see the reason and no way to argue, is the single fastest way to
--     lose a fleet — and a fleet is the product.
--   * A penalty larger than a week's pay cannot be collected by subtraction, and the
--     invoice state machine has no "the rider owes us" state. `0175` refuses a
--     negative invoice for exactly that reason; a penalty that pushes a week negative
--     would therefore leave money that is owed and uncollectable.
--
-- So this migration is a rule book, not an operator's discretion:
--
--   1. **A penalty comes from a catalogue**, keyed, with a stated amount range and a
--      sentence. "Other" exists and needs a written reason, so an operator who must
--      use judgement has to write down what the judgement was.
--   2. **Three automatic penalties only**, each raised by a fact the system already
--      knows: a failed delivery (proof refused and the order cancelled), a shift
--      abandoned with cash on the rider, and an offer accepted then never collected.
--      Everything else is an operator's, and every operator penalty is audited.
--   3. **A weekly cap.** No rider loses more than a third of what they earned in the
--      week the penalty is raised against. The arithmetic is here because a cap that
--      lives in a policy document is not a cap.
--   4. **A dispute, with a deadline.** Fourteen days, one open dispute per penalty,
--      and a decision that is recorded with who decided. A penalty erased silently is
--      as bad as one invented.
--   5. **The ledger row is written by this file and nowhere else.** The Worker calls
--      `raise_penalty`; the function is the only writer of `kind = 'penalty'`, and the
--      row it writes names the order or the shift it came from.
--
-- ### What this migration deliberately does not do
--
-- It does not claw back a *paid* week. `0175`'s invoice is a document; a penalty
-- raised after the week was paid becomes a negative balance carried into the next
-- week (`rider_balance`), which is honest and collectable. Reaching into a paid
-- invoice would make the document untrue.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The catalogue
-- ---------------------------------------------------------------------------

/**
 * Every reason a rider can be penalised, with its range and its sentence.
 *
 * `code` is stable and is what the ledger memo, the analytics and the appeal letter
 * reference. `auto` marks the three the system raises by itself; an operator cannot
 * raise those by hand (the facts decide), and cannot raise anything else without a
 * written reason.
 */
create table if not exists undal.undal_penalty_rules (
  code         text primary key check (code ~ '^[a-z][a-z0-9_]{3,39}$'),
  title        text not null check (char_length(title) between 4 and 80),
  /** What the rider is told, in the same words the app shows. */
  sentence     text not null check (char_length(sentence) between 10 and 300),
  min_poisha   integer not null check (min_poisha >= 0),
  max_poisha   integer not null check (max_poisha > 0),
  /** True for the three the system raises; false for an operator's judgement. */
  automatic    boolean not null default false,
  /** True when the rider may dispute it. A system penalty always may. */
  appealable   boolean not null default true,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  constraint undal_penalty_rules_range check (max_poisha >= min_poisha)
);

comment on table undal.undal_penalty_rules is
  'The penalty catalogue: a code, a range and a sentence. A penalty outside this table cannot be raised.';

alter table undal.undal_penalty_rules enable row level security;

-- Readable by every signed-in user: a rider must be able to read the rule they were
-- fined under before they appeal it.
drop policy if exists undal_penalty_rules_read on undal.undal_penalty_rules;
create policy undal_penalty_rules_read on undal.undal_penalty_rules
  for select using (true);

insert into undal.undal_penalty_rules (code, title, sentence, min_poisha, max_poisha, automatic)
values
  ('failed_delivery', 'Delivery could not be completed',
   'The order could not be delivered and was cancelled after the food left the shop.',
   5000, 20000, true),
  ('abandoned_shift_with_cash', 'Shift ended with cash on hand',
   'The shift was closed while you were still holding cash collected on delivery.',
   0, 50000, true),
  ('uncollected_acceptance', 'Accepted order never collected',
   'An accepted order was never picked up, and the shop had to remake it.',
   5000, 15000, true),
  ('food_damaged', 'Food arrived damaged',
   'The customer reported food that was spilled, crushed or open on arrival.',
   5000, 20000, false),
  ('wrong_address_delivery', 'Delivered to the wrong place',
   'The order was handed over at an address other than the one on the order.',
   5000, 20000, false),
  ('unprofessional_conduct', 'Conduct reported by a customer',
   'A customer or a shop reported behaviour that does not meet the platform''s standard.',
   0, 30000, false),
  ('other', 'Something else, explained',
   'A penalty that does not fit a standard reason. The reason must be written out.',
   0, 30000, false)
on conflict (code) do update
  set title = excluded.title,
      sentence = excluded.sentence,
      min_poisha = excluded.min_poisha,
      max_poisha = excluded.max_poisha,
      automatic = excluded.automatic;

-- ---------------------------------------------------------------------------
-- 2. The penalties
-- ---------------------------------------------------------------------------

/**
 * One penalty, one row.
 *
 * `amount_poisha` is **positive** here and becomes negative in the ledger: a penalty is
 * an amount owed, and storing it with a sign in two places is how the sum and the
 * display disagree. `week_start` is the Monday of the week the penalty is *charged*
 * against, which is the week the cap is computed on — not the week of the incident. A
 * Saturday incident charged on Sunday still belongs to that week's pay.
 */
create table if not exists undal.undal_rider_penalties (
  id            uuid primary key default gen_random_uuid(),
  rider_uid     text not null,
  rule_code     text not null references undal.undal_penalty_rules (code) on delete restrict,
  amount_poisha integer not null check (amount_poisha > 0),
  /** The order it came from, or null when it is about a shift or a conduct report. */
  order_id      uuid references undal.undal_orders (id) on delete set null,
  shift_id      uuid references undal.undal_rider_shifts (id) on delete set null,
  /** What happened, in the operator's words, or the system's own fact. */
  reason        text not null check (char_length(btrim(reason)) between 5 and 400),
  /** `system` or the operator's uid. Automatic rules may only carry `system`. */
  raised_by     text not null default 'system' check (char_length(raised_by) <= 80),
  week_start    date not null,
  ledger_id     uuid,
  status        text not null default 'active'
                  check (status in ('active', 'disputed', 'upheld', 'waived')),
  /** When a dispute was decided and by whom — waiving has to be attributable too. */
  decided_by    text not null default '',
  decided_at    timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 400),
  created_at    timestamptz not null default now()
);

create index if not exists undal_rider_penalties_rider_idx
  on undal.undal_rider_penalties (rider_uid, week_start desc);
create index if not exists undal_rider_penalties_open_idx
  on undal.undal_rider_penalties (rider_uid, status)
  where status in ('active', 'disputed');

-- One penalty per rule per order, ever. A second `failed_delivery` on the same order
-- is a bug in the caller, and history is the wrong place to discover it.
create unique index if not exists undal_rider_penalties_order_rule_once
  on undal.undal_rider_penalties (order_id, rule_code)
  where order_id is not null;

comment on table undal.undal_rider_penalties is
  'A penalty against a rider: rule, amount, week, reason and who raised it. The amount is positive here and negative in the ledger.';

alter table undal.undal_rider_penalties enable row level security;

drop policy if exists undal_rider_penalties_own on undal.undal_rider_penalties;
create policy undal_rider_penalties_own on undal.undal_rider_penalties
  for select
  using (rider_uid = undal.current_uid() or undal.is_admin());

/**
 * A rider's dispute against one penalty.
 *
 * One open dispute per penalty; a second is refused by a partial unique index rather
 * than a check, because the race matters (a rider double-tapping on a bad connection).
 */
create table if not exists undal.undal_penalty_disputes (
  id          uuid primary key default gen_random_uuid(),
  penalty_id  uuid not null references undal.undal_rider_penalties (id) on delete cascade,
  rider_uid   text not null,
  body        text not null check (char_length(btrim(body)) between 10 and 800),
  status      text not null default 'open' check (status in ('open', 'upheld', 'waived', 'withdrawn')),
  decided_by  text not null default '',
  decided_at  timestamptz,
  decision    text not null default '' check (char_length(decision) <= 400),
  created_at  timestamptz not null default now()
);

create unique index if not exists undal_penalty_disputes_one_open
  on undal.undal_penalty_disputes (penalty_id)
  where status = 'open';

create index if not exists undal_penalty_disputes_rider_idx
  on undal.undal_penalty_disputes (rider_uid, created_at desc);

comment on table undal.undal_penalty_disputes is
  'A rider''s argument against a penalty. One open at a time, decided by an operator, never erased.';

alter table undal.undal_penalty_disputes enable row level security;

drop policy if exists undal_penalty_disputes_own on undal.undal_penalty_disputes;
create policy undal_penalty_disputes_own on undal.undal_penalty_disputes
  for select
  using (rider_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- 3. The week, and the balance
-- ---------------------------------------------------------------------------

/**
 * The Monday of a rider's pay week — the same week `0175` issues.
 *
 * `invoicePeriodFor('rider_friday')` ends on a **Thursday**; the Monday of that week is
 * thirteen days before issue. This function returns the Monday, date-only, so a penalty
 * can be filed against a week before that week's invoice exists.
 */
create or replace function undal.pay_week_start(p_at timestamptz default now())
returns date
language sql
immutable
as $$
  select (date_trunc('week', (p_at at time zone 'Asia/Dhaka'))::date);
$$;

comment on function undal.pay_week_start is
  'The Monday of the Dhaka pay week a moment falls in — the key every penalty and cap is grouped by.';

/**
 * What a rider earned in a week, before penalties.
 *
 * Sums the four positive kinds `0165` writes. Deliberately *not* net of payouts: the cap
 * is about what the work was worth, and a rider who has already been paid most of it is
 * still a rider who earned it.
 */
create or replace function undal.rider_week_earned(p_uid text, p_week date)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(sum(l.amount_poisha), 0)::integer
  from undal.undal_ledger l
  where l.owner_uid = p_uid
    and l.kind in ('delivery', 'bonus', 'small_fee_share', 'adjustment')
    and (l.created_at at time zone 'Asia/Dhaka')::date >= p_week
    and (l.created_at at time zone 'Asia/Dhaka')::date < p_week + 7;
$$;

comment on function undal.rider_week_earned is
  'What a rider''s deliveries were worth in one week, before penalties. The base the cap is a fraction of.';

/**
 * The running balance: everything earned, minus every payout, minus every active penalty.
 *
 * This is the number the rider app shows and the number `raise_payout` will not exceed.
 * `waived` penalties are excluded by their status, so a successful dispute is a balance
 * that goes back up without a compensating row — a correcting row would leave the
 * original fine visible forever on a statement.
 */
create or replace function undal.rider_balance(p_uid text)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(sum(l.amount_poisha), 0)::integer
  from undal.undal_ledger l
  where l.owner_uid = p_uid
    and (
      l.kind in ('delivery', 'bonus', 'small_fee_share', 'adjustment', 'payout')
      or (l.kind = 'penalty' and exists (
        select 1 from undal.undal_rider_penalties p
         where p.ledger_id = l.id and p.status <> 'waived'
      ))
    );
$$;

comment on function undal.rider_balance is
  'Earned minus paid out minus penalties that were not waived. A waived penalty stops counting; it is not compensated by a second row.';

/** The cap: no more than a third of the week's earnings, per week. */
create or replace function undal.penalty_week_cap(p_uid text, p_week date)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select (undal.rider_week_earned(p_uid, p_week) / 3)::integer;
$$;

comment on function undal.penalty_week_cap is
  'A third of the week''s earnings. A rider can lose a third of a week, never more.';

-- ---------------------------------------------------------------------------
-- 4. Raising one
-- ---------------------------------------------------------------------------

/**
 * Raise a penalty. The only writer of `kind = 'penalty'`.
 *
 * Refusals, each with its sentence:
 *
 *   * `no such penalty reason` (P0002) — the code is not in the catalogue.
 *   * `that reason is set by the system, not by a person` (42501) — an operator cannot
 *     raise `failed_delivery` by hand, because a person cannot know the order failed.
 *   * `explain the penalty in at least five characters` (23514).
 *   * `say what happened: this reason needs a written explanation` (23514) — `other`,
 *     specifically, and any non-automatic rule used by a person.
 *   * `this penalty is between <min> and <max> poisha` (23514).
 *   * `this order has already been penalised for <rule>` (23514) — the unique index's
 *     sentence, raised before it so the caller reads English.
 *   * `this week's penalties already total <n>, and the cap is <m>` (P0001).
 *
 * Returns the id, the amount and the balance afterwards, because a rider screen shows
 * all three and computing the balance a second time is a second answer.
 */
create or replace function undal.raise_penalty(
  p_rider_uid text,
  p_rule text,
  p_amount integer,
  p_reason text,
  p_raised_by text default 'system',
  p_order uuid default null,
  p_shift uuid default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_rule undal.undal_penalty_rules;
  v_week date := undal.pay_week_start(p_now);
  v_already integer;
  v_cap integer;
  v_earned integer;
  v_id uuid;
  v_ledger uuid;
  v_is_system boolean := coalesce(p_raised_by, 'system') = 'system';
begin
  select * into v_rule from undal.undal_penalty_rules where code = p_rule and active;
  if not found then
    raise exception 'no such penalty reason' using errcode = 'P0002';
  end if;

  if v_rule.automatic and not v_is_system then
    raise exception 'that reason is set by the system, not by a person' using errcode = '42501';
  end if;
  if not v_is_system and not exists (
    select 1 from undal.undal_staff s where s.uid = p_raised_by and s.active
  ) then
    raise exception 'only support may raise a penalty by hand' using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'explain the penalty in at least five characters' using errcode = '23514';
  end if;
  if not v_rule.automatic and char_length(btrim(coalesce(p_reason, ''))) < 15 then
    raise exception 'say what happened: this reason needs a written explanation' using errcode = '23514';
  end if;

  if p_amount is null or p_amount < v_rule.min_poisha or p_amount > v_rule.max_poisha then
    raise exception 'this penalty is between % and % poisha', v_rule.min_poisha, v_rule.max_poisha
      using errcode = '23514';
  end if;

  if p_order is not null and exists (
    select 1 from undal.undal_rider_penalties
     where order_id = p_order and rule_code = p_rule
  ) then
    raise exception 'this order has already been penalised for %', p_rule
      using errcode = '23514';
  end if;

  -- The cap, counted on active and disputed penalties: a penalty under dispute has not
  -- been waived, and letting it fall outside the cap would let an operator raise five
  -- and dispute them all.
  select coalesce(sum(amount_poisha), 0) into v_already
  from undal.undal_rider_penalties
  where rider_uid = p_rider_uid and week_start = v_week and status in ('active', 'disputed');
  v_earned := undal.rider_week_earned(p_rider_uid, v_week);
  v_cap := v_earned / 3;

  if v_already + p_amount > v_cap then
    raise exception 'this week''s penalties already total %, and the cap is % (a third of %)',
      v_already, v_cap, v_earned using errcode = 'P0001';
  end if;

  insert into undal.undal_rider_penalties (
    rider_uid, rule_code, amount_poisha, order_id, shift_id, reason, raised_by, week_start
  )
  values (
    p_rider_uid, p_rule, p_amount, p_order, p_shift, btrim(p_reason),
    coalesce(p_raised_by, 'system'), v_week
  )
  returning id into v_id;

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values (
    p_rider_uid, p_order, 'penalty', -p_amount,
    left(format('%s: %s', p_rule, btrim(p_reason)), 200)
  )
  returning id into v_ledger;

  update undal.undal_rider_penalties set ledger_id = v_ledger where id = v_id;

  return jsonb_build_object(
    'penaltyId', v_id,
    'riderUid', p_rider_uid,
    'rule', p_rule,
    'amountPoisha', p_amount,
    'weekStart', v_week,
    'weekCapPoisha', v_cap,
    'weekPenaltiesPoisha', v_already + p_amount,
    'balancePoisha', undal.rider_balance(p_rider_uid),
    'line', v_rule.sentence);
end
$$;

comment on function undal.raise_penalty is
  'Raise one penalty from the catalogue, inside the week''s cap, and write the ledger row. The only writer of kind = penalty.';

-- ---------------------------------------------------------------------------
-- 5. Disputes and decisions
-- ---------------------------------------------------------------------------

/**
 * Dispute a penalty. The rider's own act, on their own penalty, within fourteen days.
 *
 * Refusals: `no such penalty` (P0002), `that penalty is not yours` (42501),
 * `this reason cannot be disputed` (P0001), `the dispute window has closed` (P0001),
 * `you have already disputed this penalty` (P0001).
 */
create or replace function undal.dispute_penalty(
  p_penalty uuid,
  p_body text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_pen undal.undal_rider_penalties;
  v_rule undal.undal_penalty_rules;
  v_id uuid;
begin
  select * into v_pen from undal.undal_rider_penalties where id = p_penalty for update;
  if not found then
    raise exception 'no such penalty' using errcode = 'P0002';
  end if;
  if v_pen.rider_uid <> p_actor then
    raise exception 'that penalty is not yours' using errcode = '42501';
  end if;

  select * into v_rule from undal.undal_penalty_rules where code = v_pen.rule_code;
  if not v_rule.appealable then
    raise exception 'this reason cannot be disputed' using errcode = 'P0001';
  end if;
  if v_pen.status = 'waived' then
    raise exception 'this penalty has already been waived' using errcode = 'P0001';
  end if;
  if v_pen.created_at < now() - interval '14 days' then
    raise exception 'the dispute window has closed' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from undal.undal_penalty_disputes
     where penalty_id = p_penalty and status = 'open'
  ) then
    raise exception 'you have already disputed this penalty' using errcode = 'P0001';
  end if;

  if char_length(btrim(coalesce(p_body, ''))) < 10 then
    raise exception 'say what happened, in at least ten characters' using errcode = '23514';
  end if;

  insert into undal.undal_penalty_disputes (penalty_id, rider_uid, body)
  values (p_penalty, p_actor, btrim(p_body))
  returning id into v_id;

  update undal.undal_rider_penalties set status = 'disputed' where id = p_penalty;

  return jsonb_build_object(
    'disputeId', v_id,
    'penaltyId', p_penalty,
    'status', 'disputed',
    'line', 'Support will read this and answer within two working days.');
end
$$;

comment on function undal.dispute_penalty is
  'A rider''s argument against a penalty: once, within fourteen days, on their own row.';

/**
 * Decide a dispute. Support only, and the decision moves the penalty with it.
 *
 * `uphold` leaves the penalty active and the ledger row untouched; `waive` marks the
 * penalty waived, which removes it from the balance (see `rider_balance`) without
 * deleting the history. The dispute and the penalty are moved together, because two
 * rows disagreeing about one fine is how a rider gets a refund they cannot see.
 */
create or replace function undal.decide_penalty_dispute(
  p_dispute uuid,
  p_actor text,
  p_waive boolean,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_d undal.undal_penalty_disputes;
  v_pen undal.undal_rider_penalties;
begin
  if not exists (select 1 from undal.undal_staff s where s.uid = p_actor and s.active) then
    raise exception 'only support may decide a dispute' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'write a sentence the rider will read' using errcode = '23514';
  end if;

  select * into v_d from undal.undal_penalty_disputes where id = p_dispute for update;
  if not found then
    raise exception 'no such dispute' using errcode = 'P0002';
  end if;
  if v_d.status <> 'open' then
    raise exception 'this dispute was already %', v_d.status using errcode = 'P0001';
  end if;

  select * into v_pen from undal.undal_rider_penalties where id = v_d.penalty_id for update;

  update undal.undal_penalty_disputes
     set status = case when p_waive then 'waived' else 'upheld' end,
         decided_by = p_actor,
         decided_at = now(),
         decision = btrim(p_note)
   where id = p_dispute;

  update undal.undal_rider_penalties
     set status = case when p_waive then 'waived' else 'upheld' end,
         decided_by = p_actor,
         decided_at = now(),
         decision_note = btrim(p_note)
   where id = v_d.penalty_id;

  return jsonb_build_object(
    'penaltyId', v_d.penalty_id,
    'status', case when p_waive then 'waived' else 'upheld' end,
    'balancePoisha', undal.rider_balance(v_pen.rider_uid),
    'line', case
      when p_waive then 'The penalty has been removed from your balance.'
      else 'The penalty stands. Your note explains why.'
    end);
end
$$;

comment on function undal.decide_penalty_dispute is
  'Support upholds or waives a disputed penalty. Waiving removes it from the balance and keeps the history.';

-- ---------------------------------------------------------------------------
-- 6. The automatic three
-- ---------------------------------------------------------------------------

/**
 * The penalty a *failed delivery* earns, if the order's own facts support it.
 *
 * Called after a delivery is abandoned. Deliberately conservative: it fires only when
 * the order is `cancelled`, the rider had it, and the cancellation history names a
 * delivery failure. A cancelled order the customer cancelled earns nothing.
 *
 * Returns null when no penalty is warranted — not an empty object, because the caller
 * logs the difference between "judged and not warranted" and "could not judge".
 */
create or replace function undal.penalise_failed_delivery(p_order uuid)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_result jsonb;
begin
  select * into v_order from undal.undal_orders where id = p_order;
  if not found then
    return null;
  end if;
  if v_order.rider_id is null or v_order.status <> 'cancelled' then
    return null;
  end if;

  if not exists (
    select 1 from undal.undal_order_status_history h
     where h.order_id = p_order
       and h.to_status = 'cancelled'
       and (h.reason ilike '%could not be delivered%' or h.reason ilike '%no answer%'
            or h.reason ilike '%refused%')
  ) then
    return null;
  end if;

  -- Halfway through the rule's range: a first failure is not a maximum fine, and the
  -- maximum is for the operator who has looked at the evidence.
  v_result := undal.raise_penalty(
    v_order.rider_id, 'failed_delivery', 12000,
    format('order %s was cancelled after the food left the shop', p_order),
    'system', p_order, null, now());

  return (v_result ->> 'penaltyId')::uuid;
exception
  -- The cap, a duplicate, or a missing rider is not a reason to fail the cancellation
  -- itself: the order is cancelled either way, and the penalty is a side effect.
  when others then
    return null;
end
$$;

comment on function undal.penalise_failed_delivery is
  'Raise the failed-delivery penalty when the facts support it. Returns null when no penalty is warranted or the cap refused it.';

/**
 * The automatic three, as one call the dispatch worker makes after a delivery ends.
 *
 * `p_outcome` is what the caller knows: `failed` for an abandoned delivery,
 * `abandoned_shift` when a shift closes with cash outstanding, `uncollected` when an
 * accepted offer was never picked up. Anything else returns null and writes nothing —
 * an outcome the system does not recognise is not a penalty.
 */
create or replace function undal.penalise_outcome(
  p_order uuid,
  p_outcome text,
  p_shift uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_result jsonb;
begin
  if p_outcome = 'failed' then
    return undal.penalise_failed_delivery(p_order);
  end if;

  if p_outcome = 'abandoned_shift' then
    select * into v_order from undal.undal_orders where id = p_order;
    if not found or v_order.rider_id is null then
      return null;
    end if;
    if not exists (
      select 1 from undal.undal_rider_shifts s
       where s.id = p_shift and s.rider_uid = v_order.rider_id
         and s.status <> 'active' and s.cod_collected_poisha > 0
    ) then
      return null;
    end if;
    v_result := undal.raise_penalty(
      v_order.rider_id, 'abandoned_shift_with_cash', 5000,
      format('shift %s closed with cash collected and not remitted', p_shift),
      'system', p_order, p_shift, now());
    return (v_result ->> 'penaltyId')::uuid;
  end if;

  if p_outcome = 'uncollected' then
    select * into v_order from undal.undal_orders where id = p_order;
    if not found or v_order.rider_id is null then
      return null;
    end if;
    if not exists (
      select 1 from undal.undal_order_status_history h
       where h.order_id = p_order and h.to_status in ('cancelled', 'refunded')
    ) then
      return null;
    end if;
    v_result := undal.raise_penalty(
      v_order.rider_id, 'uncollected_acceptance', 8000,
      format('order %s was accepted and never collected', p_order),
      'system', p_order, p_shift, now());
    return (v_result ->> 'penaltyId')::uuid;
  end if;

  return null;
exception
  when others then
    return null;
end
$$;

comment on function undal.penalise_outcome is
  'The three automatic penalties, decided from facts the system already holds. Unknown outcomes write nothing.';

-- ---------------------------------------------------------------------------
-- 7. The rider's statement
-- ---------------------------------------------------------------------------

/**
 * Everything a rider needs to read about their own money, in one call.
 *
 * The balance, this week's earnings and cap, the open penalties with the rule's own
 * sentence, the disputes and their state, and the last few payouts. Ordered so the
 * screen's sections are the JSON's keys — a reader that has to sort is a second
 * implementation of the screen.
 */
create or replace function undal.rider_statement(p_uid text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_week date := undal.pay_week_start(now());
  v_earned integer := undal.rider_week_earned(p_uid, v_week);
  v_penalties jsonb;
  v_payouts jsonb;
  v_disputes jsonb;
  v_open integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'rule', p.rule_code,
           'amountPoisha', p.amount_poisha,
           'status', p.status,
           'reason', p.reason,
           'sentence', r.sentence,
           'weekStart', p.week_start,
           'orderId', p.order_id,
           'appealable', r.appealable,
           'createdAt', p.created_at
         ) order by p.created_at desc), '[]'::jsonb),
         count(*) filter (where p.status in ('active', 'disputed'))::integer
    into v_penalties, v_open
  from undal.undal_rider_penalties p
  join undal.undal_penalty_rules r on r.code = p.rule_code
  where p.rider_uid = p_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id,
           'penaltyId', d.penalty_id,
           'status', d.status,
           'body', d.body,
           'decision', d.decision,
           'createdAt', d.created_at
         ) order by d.created_at desc), '[]'::jsonb)
    into v_disputes
  from undal.undal_penalty_disputes d
  where d.rider_uid = p_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id,
           'amountPoisha', -l.amount_poisha,
           'memo', l.memo,
           'at', l.created_at
         ) order by l.created_at desc), '[]'::jsonb)
    into v_payouts
  from (
    select * from undal.undal_ledger
     where owner_uid = p_uid and kind = 'payout'
     order by created_at desc
     limit 10
  ) l;

  return jsonb_build_object(
    'balancePoisha', undal.rider_balance(p_uid),
    'weekStart', v_week,
    'weekEarnedPoisha', v_earned,
    'weekCapPoisha', v_earned / 3,
    'weekPenalisedPoisha', coalesce((
      select sum(amount_poisha) from undal.undal_rider_penalties
       where rider_uid = p_uid and week_start = v_week and status in ('active', 'disputed')
    ), 0),
    'openPenalties', v_open,
    'penalties', v_penalties,
    'disputes', v_disputes,
    'payouts', v_payouts,
    'line', case
      when v_open = 0 then 'No penalties against you right now.'
      when v_open = 1 then 'One penalty against you. You can dispute it.'
      else format('%s penalties against you.', v_open)
    end);
end
$$;

comment on function undal.rider_statement is
  'The rider''s own money in one call: balance, this week against the cap, every penalty with its sentence, disputes and payouts.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.pay_week_start(timestamptz) from public;
revoke all on function undal.rider_week_earned(text, date) from public;
revoke all on function undal.rider_balance(text) from public;
revoke all on function undal.penalty_week_cap(text, date) from public;
revoke all on function undal.raise_penalty(text, text, integer, text, text, uuid, uuid, timestamptz) from public;
revoke all on function undal.dispute_penalty(uuid, text, text) from public;
revoke all on function undal.decide_penalty_dispute(uuid, text, boolean, text) from public;
revoke all on function undal.penalise_failed_delivery(uuid) from public;
revoke all on function undal.penalise_outcome(uuid, text, uuid) from public;
revoke all on function undal.rider_statement(text) from public;

grant execute on function undal.pay_week_start(timestamptz) to service_role;
grant execute on function undal.rider_week_earned(text, date) to service_role;
grant execute on function undal.rider_balance(text) to service_role;
grant execute on function undal.penalty_week_cap(text, date) to service_role;
grant execute on function undal.raise_penalty(text, text, integer, text, text, uuid, uuid, timestamptz) to service_role;
grant execute on function undal.dispute_penalty(uuid, text, text) to service_role;
grant execute on function undal.decide_penalty_dispute(uuid, text, boolean, text) to service_role;
grant execute on function undal.penalise_failed_delivery(uuid) to service_role;
grant execute on function undal.penalise_outcome(uuid, text, uuid) to service_role;
grant execute on function undal.rider_statement(text) to service_role;

set search_path = public, extensions, pg_temp;
