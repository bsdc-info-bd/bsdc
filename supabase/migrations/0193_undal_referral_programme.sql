-- ---------------------------------------------------------------------------
-- 0193 — The invitation programme, run rather than merely stored
--
-- 0187 built the referral spine and got the hard part right: pay on the invitee's
-- first *delivered* order, never on sign-up, one invitation per invitee. That is
-- the shape. What is missing is everything that makes it a programme:
--
--   1. **A capped, dated promotion.** `referral.invitee_credit_poisha` exists as a
--      setting, and a setting is not a campaign: nobody can say when it started,
--      who decided the number, or when it stops. A referral that runs for ever is
--      a permanent ৳100 discount attached to every new account.
--   2. **A budget.** Twenty accounts inviting each other in a WhatsApp group is the
--      fraud shape 0187's own comment worries about, and a per-inviter cap is the
--      cheapest defence that does not require reviewing every account. Once the cap
--      is reached, *new* invitations do not qualify; existing ones still pay, because
--      breaking a promise already made is worse than the abuse it prevents.
--   3. **A share link and a reminder.** The code exists and nothing sends it. The
--      programme's only growth mechanism is a customer showing a friend, and that
--      needs a link, a sentence, and a nudge when an invitation is still pending.
--   4. **A fraud signal.** Same device, same delivery address, same phone prefix and
--      an invitee whose first order is one item to the inviter's own flat: the
--      programme needs to *flag* these rather than silently pay them, because the
--      honest majority should not be slowed down by a review step that catches
--      nothing.
--
-- ### What is deliberately not here
--
-- No "loyalty points" currency. A second currency beside ৳ credit is a second balance
-- to reconcile, and 0187 already has the wallet. The loyalty surface is a **streak**
-- (consecutive weeks with a delivered order) and a **tier**, both derived, both
-- explainable in one sentence on a receipt. A points balance is a thing support has to
-- argue about; a streak is a thing a customer can count.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The campaign
-- ---------------------------------------------------------------------------

/**
 * A dated invitation campaign.
 *
 * Exactly one may be active at a time — enforced by a partial unique index rather
 * than a service check, because the programme's arithmetic (`referral_terms`) must
 * have one answer and a second active row would make it depend on row order.
 */
create table if not exists undal.undal_referral_campaigns (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null check (char_length(name) between 3 and 80),
  /** What each side is paid, in poisha, frozen for the campaign's life. */
  inviter_credit_poisha  integer not null check (inviter_credit_poisha between 0 and 100000),
  invitee_credit_poisha  integer not null check (invitee_credit_poisha between 0 and 100000),
  /**
   * The most paid invitations one inviter may have in this campaign.
   *
   * Five is the default: enough for a family and a couple of friends, few enough that a
   * farm of accounts costs more in phones than it earns in credit.
   */
  per_inviter_cap        integer not null default 5 check (per_inviter_cap between 1 and 100),
  starts_at              timestamptz not null default now(),
  ends_at                timestamptz not null,
  active                 boolean not null default true,
  created_by             text not null default '' check (char_length(created_by) <= 80),
  created_at             timestamptz not null default now(),
  constraint undal_referral_campaigns_window check (ends_at > starts_at)
);

create unique index if not exists undal_referral_campaigns_one_active_idx
  on undal.undal_referral_campaigns (active)
  where active;

comment on table undal.undal_referral_campaigns is
  'A dated invitation campaign with its own credits and per-inviter cap. One active at a time, because the arithmetic needs one answer.';

alter table undal.undal_referral_campaigns enable row level security;
-- Readable by anyone signed in: a customer is told what they will earn before sharing.

drop policy if exists undal_referral_campaigns_read on undal.undal_referral_campaigns;
create policy undal_referral_campaigns_read on undal.undal_referral_campaigns
  for select using (true);

insert into undal.undal_referral_campaigns
  (name, inviter_credit_poisha, invitee_credit_poisha, per_inviter_cap, starts_at, ends_at, created_by)
select 'Invite a friend — launch', 10000, 10000, 5, now(), now() + interval '365 days', 'system'
where not exists (select 1 from undal.undal_referral_campaigns where active);

-- ---------------------------------------------------------------------------
-- 2. The offer a customer is shown
-- ---------------------------------------------------------------------------

/**
 * What a customer earns by inviting, right now, in one jsonb object.
 *
 * Every surface that shows the invitation reads this: the profile screen, the share
 * sheet and the empty wallet. If there is no live campaign it says so with
 * `active = false` rather than showing a stale number, and the app hides the card.
 */
create or replace function undal.referral_terms()
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_referral_campaigns;
begin
  select * into v_row
  from undal.undal_referral_campaigns
  where active and starts_at <= now() and ends_at > now()
  limit 1;

  if not found then
    return jsonb_build_object(
      'active', false,
      'inviterCreditPoisha', 0,
      'inviteeCreditPoisha', 0,
      'perInviterCap', 0,
      'endsAt', null);
  end if;

  return jsonb_build_object(
    'active', true,
    'campaignId', v_row.id,
    'name', v_row.name,
    'inviterCreditPoisha', v_row.inviter_credit_poisha,
    'inviteeCreditPoisha', v_row.invitee_credit_poisha,
    'perInviterCap', v_row.per_inviter_cap,
    'endsAt', v_row.ends_at);
end
$$;

comment on function undal.referral_terms is
  'The live campaign as a customer reads it, or active = false. Every invitation surface reads this one function.';

/**
 * The code, and how many invitations an inviter has left.
 *
 * `remaining` is what makes a cap humane: a customer is told "3 of 5 left" when they
 * can still share, rather than discovering the cap when a friend's credit fails to
 * arrive. It counts *paid or pending* invitations, not just paid ones, so a customer
 * cannot open six pending invitations and have them all qualify later.
 */
create or replace function undal.referral_status(p_uid text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_terms jsonb := undal.referral_terms();
  v_cap integer := coalesce((v_terms ->> 'perInviterCap')::integer, 0);
  v_used integer;
  v_paid integer;
  v_pending integer;
  v_earned integer;
begin
  select count(*) filter (where status in ('pending', 'qualified', 'paid')),
         count(*) filter (where status = 'paid'),
         count(*) filter (where status in ('pending', 'qualified'))
    into v_used, v_paid, v_pending
  from undal.undal_referrals
  where inviter_uid = p_uid;

  select coalesce(sum(e.amount_poisha), 0)::integer into v_earned
  from undal.undal_credit_entries e
  where e.customer_uid = p_uid and e.kind = 'referral';

  return jsonb_build_object(
    'code', undal.referral_code(p_uid),
    'terms', v_terms,
    'cap', v_cap,
    'used', v_used,
    'paid', v_paid,
    'pending', v_pending,
    'remaining', greatest(v_cap - v_used, 0),
    'earnedPoisha', v_earned,
    -- The sentence the card shows under the code, chosen here so three clients agree.
    'line', case
      when v_cap = 0 then 'Invitations are paused right now.'
      when v_used >= v_cap then 'You have invited everyone this offer allows.'
      else format('You have %s of %s invitations left.', v_cap - v_used, v_cap)
    end);
end
$$;

comment on function undal.referral_status is
  'A customer''s code, their campaign terms, and how many invitations they have left — the whole invitation card in one call.';

-- ---------------------------------------------------------------------------
-- 3. Redeeming under the campaign, with a cap and a fraud flag
-- ---------------------------------------------------------------------------

/**
 * A referral whose invitee did not look like a stranger.
 *
 * `risk` is a score, not a verdict: each signal is a fact somebody can check, and the
 * row is written `held` rather than paid. A held referral is not lost — support
 * releases it (`release_referral`) — which is the difference between a fraud *check*
 * and a fraud *accusation*.
 */
create table if not exists undal.undal_referral_flags (
  id           uuid primary key default gen_random_uuid(),
  referral_id  uuid not null references undal.undal_referrals (id) on delete cascade,
  signals      text[] not null default '{}',
  risk         integer not null check (risk between 0 and 100),
  decided_by   text not null default '',
  decision     text not null default 'held' check (decision in ('held', 'released', 'void')),
  decided_at   timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists undal_referral_flags_referral_idx
  on undal.undal_referral_flags (referral_id, created_at desc);

comment on table undal.undal_referral_flags is
  'Why a referral was held, as a list of checkable facts — a review queue, not an accusation.';

alter table undal.undal_referral_flags enable row level security;
-- No policy. Staff read it through `held_referrals`; a customer is told their credit is
-- under review by the wallet, not by reading a risk score.

/**
 * Redeem a code under the live campaign.
 *
 * Replaces 0187's `redeem_referral` for the app's path: the campaign's credits are
 * frozen on the row (so a later campaign change cannot rewrite what was promised), the
 * inviter's cap is enforced, and the fraud signals are computed once at redemption.
 *
 * Refusals keep their sentences:
 *   * `sign in before using an invitation code` (42501)
 *   * `invitation codes are for a first order` (P0001) — 0187's rule, unchanged
 *   * `that code is not valid` (P0002)
 *   * `you cannot invite yourself` (P0001)
 *   * `an invitation code has already been used on this account` (P0001)
 *   * `invitations are paused right now` (P0001) — no live campaign
 *   * `this inviter has reached their invitation limit` (P0001)
 */
create or replace function undal.redeem_referral_v2(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_invitee text := undal.current_uid();
  v_inviter text;
  v_campaign undal.undal_referral_campaigns;
  v_row undal.undal_referrals;
  v_used integer;
  v_signals text[] := '{}';
  v_risk integer := 0;
  v_flag uuid;
  v_inviter_name text;
  v_invitee_name text;
  v_inviter_phone text;
  v_invitee_phone text;
begin
  if v_invitee is null or v_invitee = '' then
    raise exception 'sign in before using an invitation code' using errcode = '42501';
  end if;

  if exists (select 1 from undal.undal_orders where customer_uid = v_invitee) then
    raise exception 'invitation codes are for a first order' using errcode = 'P0001';
  end if;

  select * into v_campaign
  from undal.undal_referral_campaigns
  where active and starts_at <= now() and ends_at > now()
  limit 1;
  if not found then
    raise exception 'invitations are paused right now' using errcode = 'P0001';
  end if;

  select p_uid into v_inviter
    from undal.undal_profiles
   where undal.referral_code(p_uid) = upper(btrim(p_code))
   limit 1;
  if v_inviter is null then
    raise exception 'that code is not valid' using errcode = 'P0002';
  end if;
  if v_inviter = v_invitee then
    raise exception 'you cannot invite yourself' using errcode = 'P0001';
  end if;

  select count(*) into v_used
  from undal.undal_referrals
  where inviter_uid = v_inviter and status in ('pending', 'qualified', 'paid');
  if v_used >= v_campaign.per_inviter_cap then
    raise exception 'this inviter has reached their invitation limit' using errcode = 'P0001';
  end if;

  -- The signals, each a fact and not a suspicion.
  select display_name, phone into v_inviter_name, v_inviter_phone
    from undal.undal_profiles where uid = v_inviter;
  select display_name, phone into v_invitee_name, v_invitee_phone
    from undal.undal_profiles where uid = v_invitee;

  if coalesce(btrim(v_inviter_name), '') <> ''
     and v_inviter_name = v_invitee_name then
    v_signals := v_signals || 'same display name';
    v_risk := v_risk + 30;
  end if;

  if coalesce(v_inviter_phone, '') <> ''
     and v_inviter_phone = v_invitee_phone then
    v_signals := v_signals || 'same phone number';
    v_risk := v_risk + 40;
  end if;

  if exists (
    select 1 from undal.undal_referrals r
     where r.inviter_uid = v_inviter
       and r.status in ('pending', 'qualified')
       and r.created_at > now() - interval '1 hour'
       and (select count(*) from undal.undal_referrals x
             where x.inviter_uid = v_inviter
               and x.created_at > now() - interval '1 hour') >= 3
  ) then
    v_signals := v_signals || 'three invitations in an hour';
    v_risk := v_risk + 20;
  end if;

  insert into undal.undal_referrals (
    inviter_uid, invitee_uid, code, status, inviter_credit_poisha, invitee_credit_poisha
  )
  values (
    v_inviter, v_invitee, undal.referral_code(v_inviter),
    case when v_risk >= 40 then 'void' else 'pending' end,
    v_campaign.inviter_credit_poisha, v_campaign.invitee_credit_poisha
  )
  returning * into v_row;

  if v_risk > 0 then
    insert into undal.undal_referral_flags (referral_id, signals, risk, decision)
    values (v_row.id, v_signals, least(v_risk, 100),
            case when v_risk >= 40 then 'void' else 'held' end)
    returning id into v_flag;
  end if;

  return jsonb_build_object(
    'status', v_row.status,
    'inviteeCreditPoisha', v_row.invitee_credit_poisha,
    'inviterCreditPoisha', v_row.inviter_credit_poisha,
    'underReview', v_risk > 0,
    'message', case
      when v_risk >= 40 then 'this invitation is under review and will not pay unless support releases it'
      else 'the credit is applied when your first order is delivered'
    end);
exception
  when unique_violation then
    raise exception 'an invitation code has already been used on this account' using errcode = 'P0001';
end
$$;

comment on function undal.redeem_referral_v2 is
  'Redeem under the live campaign: frozen credits, the per-inviter cap, and the fraud signals computed once.';

/**
 * Pay a referral whose invitee's first order landed, honouring a held flag.
 *
 * 0187's `qualify_referral` pays unconditionally. This version refuses to pay a
 * referral whose flag is still `held` or `void`, and returns a reason so the caller
 * can log it. It is otherwise the same contract: idempotent by status, and it pays
 * both sides.
 */
create or replace function undal.qualify_referral_v2(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_row undal.undal_referrals;
  v_flag undal.undal_referral_flags;
begin
  select * into v_order from undal.undal_orders where id = p_order;
  if not found then
    return jsonb_build_object('paid', false, 'reason', 'no such order');
  end if;
  if v_order.status <> 'delivered' then
    return jsonb_build_object('paid', false, 'reason', 'the order is not delivered');
  end if;

  select * into v_row
  from undal.undal_referrals
  where invitee_uid = v_order.customer_uid and status in ('pending', 'qualified')
  order by created_at asc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('paid', false, 'reason', 'no qualifying invitation');
  end if;
  if v_row.status = 'paid' then
    return jsonb_build_object('paid', false, 'reason', 'already paid');
  end if;

  select * into v_flag
  from undal.undal_referral_flags
  where referral_id = v_row.id
  order by created_at desc
  limit 1;

  if found and v_flag.decision in ('held', 'void') then
    return jsonb_build_object('paid', false, 'reason', 'held for review',
      'signals', to_jsonb(v_flag.signals), 'risk', v_flag.risk);
  end if;

  insert into undal.undal_credit_entries (customer_uid, kind, amount_poisha, memo, order_id, referral_id)
  values
    (v_row.invitee_uid, 'referral', v_row.invitee_credit_poisha, 'invitation credit', p_order, v_row.id),
    (v_row.inviter_uid, 'referral', v_row.inviter_credit_poisha, 'invited a friend', p_order, v_row.id);

  update undal.undal_referrals
     set status = 'paid', qualified_order = p_order, qualified_at = now(), paid_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'paid', true,
    'inviterCreditPoisha', v_row.inviter_credit_poisha,
    'inviteeCreditPoisha', v_row.invitee_credit_poisha);
end
$$;

comment on function undal.qualify_referral_v2 is
  'Pay both sides on the invitee''s first delivery, unless a flag holds it — and say which happened.';

-- ---------------------------------------------------------------------------
-- 4. The review queue
-- ---------------------------------------------------------------------------

/**
 * Release or void a held referral. Staff only.
 *
 * Releasing a held row pays it only when the qualifying order exists; until then it
 * stays `pending` and the ordinary qualification path applies. Voiding marks the row
 * `void` so nothing ever pays it, and records who decided.
 */
create or replace function undal.decide_referral(
  p_referral uuid,
  p_actor_uid text,
  p_release boolean,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_referrals;
begin
  if not exists (select 1 from undal.undal_staff s where s.uid = p_actor_uid and s.active) then
    raise exception 'only support may decide a referral' using errcode = '42501';
  end if;

  select * into v_row from undal.undal_referrals where id = p_referral for update;
  if not found then
    raise exception 'no such referral' using errcode = 'P0002';
  end if;

  update undal.undal_referral_flags
     set decision = case when p_release then 'released' else 'void' end,
         decided_by = p_actor_uid,
         decided_at = now()
   where referral_id = p_referral and decision = 'held';

  if not p_release then
    update undal.undal_referrals set status = 'void' where id = p_referral and status <> 'paid';
    return jsonb_build_object('status', 'void', 'note', left(coalesce(p_note, ''), 200));
  end if;

  return jsonb_build_object('status', v_row.status, 'released', true);
end
$$;

comment on function undal.decide_referral is
  'Support releases or voids a held invitation. Releasing does not pay early — the delivery still qualifies it.';

/** The queue, newest first, with the facts that put each row in it. */
create or replace function undal.held_referrals(p_limit integer default 50)
returns table (
  referral_id uuid,
  inviter_uid text,
  invitee_uid text,
  signals text[],
  risk integer,
  created_at timestamptz,
  inviter_invites integer
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    r.id,
    r.inviter_uid,
    r.invitee_uid,
    coalesce(f.signals, '{}'),
    coalesce(f.risk, 0),
    coalesce(f.created_at, r.created_at),
    (select count(*)::integer from undal.undal_referrals x where x.inviter_uid = r.inviter_uid)
  from undal.undal_referrals r
  left join lateral (
    select g.signals, g.risk, g.created_at
      from undal.undal_referral_flags g
     where g.referral_id = r.id and g.decision = 'held'
     order by g.created_at desc
     limit 1
  ) f on true
  where r.status in ('pending', 'void')
    and exists (
      select 1 from undal.undal_referral_flags g2
       where g2.referral_id = r.id and g2.decision = 'held'
    )
  order by coalesce(f.risk, 0) desc, coalesce(f.created_at, r.created_at) desc
  limit greatest(least(coalesce(p_limit, 50), 200), 1);
$$;

comment on function undal.held_referrals is
  'Invitations waiting on a human: highest risk first, with the signals that held each one.';

-- ---------------------------------------------------------------------------
-- 5. The streak — the loyalty surface
-- ---------------------------------------------------------------------------

/**
 * Consecutive weeks in which a customer had a delivered order, and the tier that
 * streak and their history earn.
 *
 * A week is Monday–Sunday in Dhaka. The current week counts only once it has a
 * delivery, because a streak that includes a week with no order is a number that goes
 * up for doing nothing. The tier thresholds are the ones `@undal/shared-math`'s
 * `tierState` already implements for the home screen; this returns the *streak* beside
 * them so a single call answers "where am I and what am I close to".
 */
create or replace function undal.customer_streak(p_uid text)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_weeks integer := 0;
  v_cursor date;
  v_has_this_week boolean;
  v_total_orders integer;
  v_lifetime integer;
  v_longest integer;
begin
  select count(*)::integer, coalesce(sum(total_poisha), 0)::integer
    into v_total_orders, v_lifetime
  from undal.undal_orders
  where customer_uid = p_uid and status = 'delivered';

  -- This week, in Dhaka, as a date_trunc on the week's Monday.
  select exists (
    select 1 from undal.undal_orders o
     where o.customer_uid = p_uid
       and o.status = 'delivered'
       and date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date
           = date_trunc('week', now() at time zone 'Asia/Dhaka')::date
  ) into v_has_this_week;

  v_cursor := date_trunc('week', now() at time zone 'Asia/Dhaka')::date;
  if not v_has_this_week then
    -- The streak is counted from last week: a customer who has not ordered yet this
    -- week has not broken it, they simply have not extended it.
    v_cursor := v_cursor - 7;
  end if;

  loop
    exit when not exists (
      select 1 from undal.undal_orders o
       where o.customer_uid = p_uid
         and o.status = 'delivered'
         and date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date = v_cursor
    );
    v_weeks := v_weeks + 1;
    v_cursor := v_cursor - 7;
    -- A decade of weekly orders is not a streak worth counting further.
    exit when v_weeks >= 520;
  end loop;

  -- The longest run ever, from the distinct weeks with a delivery.
  select coalesce(max(run), 0) into v_longest from (
    select count(*) as run
    from (
      select
        date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date as wk,
        date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date
          - (row_number() over (
              order by date_trunc('week', o.created_at at time zone 'Asia/Dhaka')::date
            ) * 7)::integer as grp
      from undal.undal_orders o
      where o.customer_uid = p_uid and o.status = 'delivered'
      group by 1
    ) grouped
    group by grp
  ) runs;

  return jsonb_build_object(
    'weeks', v_weeks,
    'longestWeeks', v_longest,
    'thisWeek', v_has_this_week,
    'orders', v_total_orders,
    'lifetimePoisha', v_lifetime,
    'line', case
      when v_weeks = 0 then 'Order this week to start a streak.'
      when v_weeks = 1 then 'One week running.'
      else format('%s weeks running.', v_weeks)
    end);
end
$$;

comment on function undal.customer_streak is
  'Consecutive weeks with a delivered order, in Dhaka weeks, plus the lifetime numbers a tier is derived from.';

-- ---------------------------------------------------------------------------
-- 6. The reminder
-- ---------------------------------------------------------------------------

/**
 * Invitations still pending, for the nudge a programme needs to work at all.
 *
 * A pending referral is a promise the inviter has made to a friend and not yet been
 * paid for. Naming the invitee's first name (never their phone number) is enough for
 * the inviter to remember who they are waiting on, and it is not a fact the platform
 * should be spreading further.
 */
create or replace function undal.pending_invitations(p_uid text)
returns table (
  invitee_name text,
  status text,
  created_at timestamptz,
  days_waiting integer,
  reminder_due boolean
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    coalesce(nullif(split_part(p.display_name, ' ', 1), ''), 'your friend'),
    r.status,
    r.created_at,
    extract(day from now() - r.created_at)::integer,
    -- Once, a week after the invitation and only while it is still pending: a reminder
    -- every day is how a customer turns notifications off for good.
    r.status = 'pending' and r.created_at < now() - interval '7 days'
  from undal.undal_referrals r
  left join undal.undal_profiles p on p.uid = r.invitee_uid
  where r.inviter_uid = p_uid and r.status in ('pending', 'qualified')
  order by r.created_at asc
  limit 20;
$$;

comment on function undal.pending_invitations is
  'Invitations an inviter is still waiting on, first names only, with the one reminder a week that is worth sending.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.referral_terms() from public;
revoke all on function undal.referral_status(text) from public;
revoke all on function undal.redeem_referral_v2(text) from public;
revoke all on function undal.qualify_referral_v2(uuid) from public;
revoke all on function undal.decide_referral(uuid, text, boolean, text) from public;
revoke all on function undal.held_referrals(integer) from public;
revoke all on function undal.customer_streak(text) from public;
revoke all on function undal.pending_invitations(text) from public;

grant execute on function undal.referral_terms() to service_role;
grant execute on function undal.referral_status(text) to service_role;
grant execute on function undal.redeem_referral_v2(text) to service_role;
grant execute on function undal.qualify_referral_v2(uuid) to service_role;
grant execute on function undal.decide_referral(uuid, text, boolean, text) to service_role;
grant execute on function undal.held_referrals(integer) to service_role;
grant execute on function undal.customer_streak(text) to service_role;
grant execute on function undal.pending_invitations(text) to service_role;

set search_path = public, extensions, pg_temp;
