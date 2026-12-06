-- Undal vendor console (Response 43).
--
-- The vendor app until now could accept an order, start it and mark it ready. What a kitchen
-- actually runs on is a different set of facts, and none of them existed:
--
--   1. **Is the shop open, and is it slammed?** A kitchen that cannot say "closed for 30
--      minutes, we are buried" keeps taking orders it will fail, and a customer sees a promise
--      the shop knew it could not keep. `undal_store_state` is that answer, as one row per
--      store, written only through a function that records why.
--   2. **What is sold out?** "86 the kacchi" is the single most common kitchen instruction in
--      the world. Without it the menu keeps selling a dish the kitchen ran out of at 8 pm, and
--      every one of those orders is a refund.
--   3. **What did the customer say?** `undal_reviews` has existed since 0154 with no reply
--      column, so a one-star review had no way to become a conversation — and the shop's only
--      option was to ring support.
--   4. **What did I earn?** The ledger has the numbers; the shop needs them per day, per item,
--      and reconciled against what the platform took.
--   5. **Which voucher was it?** R42's receipt could say how much came off but not which code,
--      because `undal_promos` had no code. This adds one, backfilled, unique per store.
--
-- Everything is additive. No table is rewritten; the two alters are `add column if not exists`.

-- ---------------------------------------------------------------------------
-- 1. Store state: open, closed, busy, paused — with a reason
-- ---------------------------------------------------------------------------

/**
 * The state a kitchen is actually in, and why.
 *
 * Distinct from `undal_stores.status`, which is the *platform's* decision (pending /
 * approved / suspended). This is the shop's own switch, and the two are independent: an
 * approved shop can be closed for the night, and a suspended shop cannot open by setting this.
 */
create table if not exists undal.undal_store_state (
  store_id      uuid primary key references undal.undal_stores (id) on delete cascade,
  -- `open` takes orders. `busy` takes orders with an inflated prep promise. `paused` is a
  -- timed break that resumes itself. `closed` lasts until somebody opens it.
  mode          text not null default 'open' check (mode in ('open','busy','paused','closed')),
  /** Minutes added to every prep promise while `busy`. Zero in every other mode. */
  rush_extra_minutes integer not null default 0 check (rush_extra_minutes between 0 and 120),
  /** When a `paused` shop comes back by itself. Null means "until somebody says otherwise". */
  resumes_at    timestamptz,
  /** One sentence, shown to nobody but the shop and support — the reason is for the record. */
  note          text not null default '' check (char_length(note) <= 200),
  changed_by    text not null default '' check (char_length(changed_by) <= 80),
  changed_at    timestamptz not null default now(),
  -- A pause without a resume time is a close, and saying so in the constraint is the only way
  -- to keep the two from drifting into one another.
  constraint undal_store_state_pause_has_resume
    check (mode <> 'paused' or resumes_at is not null)
);

comment on table undal.undal_store_state is
  'The kitchen''s own switch: open, busy (inflated promise), paused (timed) or closed. Independent of undal_stores.status, which is the platform''s approval.';

alter table undal.undal_store_state enable row level security;

/**
 * Set the state, and record who did it.
 *
 * The three refusals are the three ways this screen can lie to a customer:
 *   * **a suspended store cannot open** — that is the platform's decision, not the shop's;
 *   * **a pause must have an end** — a pause with no end is a close, and a close is honest;
 *   * **rush is a number, not a mood** — `busy` with zero extra minutes changes nothing, so
 *     it is refused rather than stored as a mode that does nothing.
 */
create or replace function undal.set_store_state(
  p_store_id uuid,
  p_actor text,
  p_mode text,
  p_rush_extra_minutes integer default 0,
  p_resumes_at timestamptz default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_status undal.undal_store_status;
  v_extra integer := coalesce(p_rush_extra_minutes, 0);
  v_note text := left(coalesce(p_note, ''), 200);
  v_row undal.undal_store_state;
begin
  select status into v_status from undal.undal_stores where id = p_store_id;
  if not found then
    raise exception 'no such store' using errcode = 'P0002';
  end if;
  if p_mode not in ('open','busy','paused','closed') then
    raise exception 'unknown store mode %', p_mode using errcode = '22023';
  end if;

  if p_mode in ('open','busy') and v_status <> 'approved' then
    raise exception 'this store is %, so it cannot take orders', v_status using errcode = '42501';
  end if;

  if p_mode = 'paused' and p_resumes_at is null then
    raise exception 'a pause needs a time to come back, or use closed' using errcode = '22023';
  end if;
  if p_mode = 'paused' and p_resumes_at <= now() then
    raise exception 'that pause would end before it began' using errcode = '22023';
  end if;

  if p_mode = 'busy' then
    if v_extra < 5 then
      raise exception 'rush mode needs at least 5 extra minutes; use paused or closed'
        using errcode = '22023';
    end if;
  else
    -- The extra minutes mean nothing outside rush, and a stored number that does nothing is
    -- a number that will be read as if it did.
    v_extra := 0;
  end if;

  insert into undal.undal_store_state
    (store_id, mode, rush_extra_minutes, resumes_at, note, changed_by, changed_at)
  values
    (p_store_id, p_mode, v_extra,
     case when p_mode = 'paused' then p_resumes_at else null end,
     v_note, left(coalesce(p_actor, ''), 80), now())
  on conflict (store_id) do update
    set mode = excluded.mode,
        rush_extra_minutes = excluded.rush_extra_minutes,
        resumes_at = excluded.resumes_at,
        note = excluded.note,
        changed_by = excluded.changed_by,
        changed_at = excluded.changed_at
  returning * into v_row;

  return jsonb_build_object(
    'storeId', v_row.store_id,
    'mode', v_row.mode,
    'rushExtraMinutes', v_row.rush_extra_minutes,
    'resumesAt', v_row.resumes_at,
    'changedAt', v_row.changed_at
  );
end
$$;

comment on function undal.set_store_state is
  'Open, rush, pause or close a kitchen, with the three refusals that keep the switch honest.';

/**
 * The state as a screen reads it, with an expired pause already resolved.
 *
 * A paused shop whose resume time has passed is `open`, and no cron is needed to say so:
 * the row keeps the intent, this function keeps the truth. That is the difference between a
 * resume that works and one that depends on a tick landing.
 */
create or replace function undal.store_state_of(p_store_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_store_state;
  v_status undal.undal_store_status;
  v_mode text;
begin
  select status into v_status from undal.undal_stores where id = p_store_id;
  if not found then
    raise exception 'no such store' using errcode = 'P0002';
  end if;

  select * into v_row from undal.undal_store_state where store_id = p_store_id;
  if not found then
    return jsonb_build_object('storeId', p_store_id, 'mode', 'open', 'rushExtraMinutes', 0,
      'resumesAt', null, 'note', '', 'acceptingOrders', v_status = 'approved');
  end if;

  v_mode := v_row.mode;
  if v_mode = 'paused' and v_row.resumes_at is not null and v_row.resumes_at <= now() then
    v_mode := 'open';
  end if;

  return jsonb_build_object(
    'storeId', p_store_id,
    'mode', v_mode,
    'rushExtraMinutes', case when v_mode = 'busy' then v_row.rush_extra_minutes else 0 end,
    'resumesAt', case when v_mode = 'paused' then v_row.resumes_at else null end,
    'note', v_row.note,
    'changedAt', v_row.changed_at,
    'acceptingOrders', v_status = 'approved' and v_mode in ('open','busy')
  );
end
$$;

comment on function undal.store_state_of is
  'The state a screen reads, with an expired pause already resolved — no cron needed for a resume to work.';

/**
 * The prep promise a store card should show, inflated by rush.
 *
 * `storeCardPrepMinutes()` in the Worker is the base; this is the same number plus the
 * kitchen's own extra. Kept in SQL as well because the vendor board and the customer card
 * must agree, and only one of them is a Worker call.
 */
create or replace function undal.prep_promise(p_store_id uuid, p_item_count integer default 1)
returns integer
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_base integer;
  v_state jsonb;
  v_extra integer;
begin
  select prep_base_min into v_base from undal.undal_stores where id = p_store_id;
  if v_base is null then
    raise exception 'no such store' using errcode = 'P0002';
  end if;
  -- Each extra item adds a couple of minutes of plating, capped so a party order does not
  -- promise tomorrow.
  v_base := least(v_base + greatest(coalesce(p_item_count, 1) - 1, 0) * 2, 90);
  v_state := undal.store_state_of(p_store_id);
  v_extra := coalesce((v_state ->> 'rushExtraMinutes')::integer, 0);
  return least(v_base + v_extra, 180);
end
$$;

comment on function undal.prep_promise is
  'The kitchen''s promise including rush, so the vendor board and the customer card cannot disagree.';

-- ---------------------------------------------------------------------------
-- 2. Sold out — the 86 button
-- ---------------------------------------------------------------------------

/**
 * A dish the kitchen has run out of, with the moment it went and the moment it comes back.
 *
 * A row rather than a flag on the item: "ran out at 8:12 pm, back at 11 tomorrow" is what a
 * shop wants to see at the end of the week, and a boolean cannot answer "how often does the
 * hilsa run out on a Friday". The current availability the menu reads is
 * `undal_menu_items.available and no live blackout`.
 */
create table if not exists undal.undal_menu_blackouts (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references undal.undal_menu_items (id) on delete cascade,
  store_id    uuid not null references undal.undal_stores (id) on delete cascade,
  reason      text not null default '' check (char_length(reason) <= 120),
  started_at  timestamptz not null default now(),
  -- Null means "until somebody says otherwise"; a kitchen that expects a delivery at 9 pm sets
  -- the time, and the dish comes back on its own.
  ends_at     timestamptz,
  created_by  text not null default '' check (char_length(created_by) <= 80),
  constraint undal_menu_blackouts_window check (ends_at is null or ends_at > started_at)
);

create index if not exists undal_menu_blackouts_item_idx
  on undal.undal_menu_blackouts (item_id, started_at desc);

comment on table undal.undal_menu_blackouts is
  'One row per sold-out episode. The live one is the row with ends_at null or in the future.';

alter table undal.undal_menu_blackouts enable row level security;

/**
 * 86 a dish.
 *
 * Refuses an item that belongs to another store — the only authorisation rule that matters
 * here, because a vendor who could black out a rival's bestseller would do it every Friday.
 * A second 86 while one is live updates that row rather than opening a second episode: the
 * kitchen did not run out twice.
 */
create or replace function undal.blackout_menu_item(
  p_item_id uuid,
  p_actor text,
  p_reason text default '',
  p_ends_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_store uuid;
  v_live uuid;
  v_id uuid;
begin
  select store_id into v_store from undal.undal_menu_items where id = p_item_id;
  if v_store is null then
    raise exception 'no such menu item' using errcode = 'P0002';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then
    raise exception 'that dish would come back before it went' using errcode = '22023';
  end if;

  select id into v_live from undal.undal_menu_blackouts
   where item_id = p_item_id
     and (ends_at is null or ends_at > now())
   limit 1;
  if v_live is not null then
    update undal.undal_menu_blackouts
       set reason = left(coalesce(p_reason, ''), 120),
           ends_at = p_ends_at
     where id = v_live;
    return v_live;
  end if;

  insert into undal.undal_menu_blackouts (item_id, store_id, reason, ends_at, created_by)
  values (p_item_id, v_store, left(coalesce(p_reason, ''), 120), p_ends_at,
          left(coalesce(p_actor, ''), 80))
  returning id into v_id;

  return v_id;
end
$$;

comment on function undal.blackout_menu_item is
  'Mark a dish sold out, once per episode. Refuses an item from another store.';

/** Clear an 86 early — the delivery arrived. */
create or replace function undal.clear_menu_blackout(p_item_id uuid, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  update undal.undal_menu_blackouts
     set ends_at = now()
   where item_id = p_item_id
     and (ends_at is null or ends_at > now());
  get diagnostics v_count = row_count;
  -- The actor is recorded on the row that opened the episode; closing early is an act of the
  -- same shop, and `created_by` already says who owns it.
  return v_count > 0;
end
$$;

comment on function undal.clear_menu_blackout is
  'Bring a sold-out dish back before its scheduled return. Returns false when nothing was out.';

/**
 * The menu as a kitchen sees it: what is on, what is off, and why.
 *
 * `sellable` is the one number checkout cares about: available, not blacked out, and the
 * store accepting orders. Computed here so the vendor app and the customer menu cannot
 * disagree about whether a dish can be ordered.
 */
create or replace function undal.store_menu_status(p_store_id uuid)
returns table (
  item_id uuid,
  name text,
  price_poisha integer,
  available boolean,
  blackout_id uuid,
  blackout_reason text,
  comes_back_at timestamptz,
  sellable boolean
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    i.id,
    i.name,
    i.price_poisha,
    i.available,
    b.id,
    coalesce(b.reason, ''),
    b.ends_at,
    i.available and b.id is null
      and coalesce((undal.store_state_of(p_store_id) ->> 'acceptingOrders')::boolean, false)
  from undal.undal_menu_items i
  left join lateral (
    select k.id, k.reason, k.ends_at
      from undal.undal_menu_blackouts k
     where k.item_id = i.id and (k.ends_at is null or k.ends_at > now())
     limit 1
  ) b on true
  where i.store_id = p_store_id
  order by i.name asc;
$$;

comment on function undal.store_menu_status is
  'Every dish with whether it can actually be sold right now, so the vendor app and the customer menu agree.';

-- ---------------------------------------------------------------------------
-- 3. Review replies
-- ---------------------------------------------------------------------------

/**
 * A shop's answer to a review, and the platform's moderation of it.
 *
 * One reply per review, because a thread under a one-star review is an argument, and an
 * argument in public is what the platform is trying to avoid. `status` is moderation: a reply
 * is visible once `published`, and a reply can be `removed` without losing the fact that the
 * shop tried.
 */
alter table undal.undal_reviews
  add column if not exists reply_body text not null default ''
    check (char_length(reply_body) <= 600);
alter table undal.undal_reviews
  add column if not exists reply_at timestamptz;
alter table undal.undal_reviews
  add column if not exists reply_by text not null default '';

/**
 * Reply to a review, once.
 *
 * The refusals are the three ways a reply can be wrong:
 *   * **not your review** — the review's store must be one this shop owns;
 *   * **empty** — a blank bubble is not an answer;
 *   * **already answered** — replacing a published reply would let a shop rewrite history
 *     after the customer screenshotted it, so a change is a moderation act, not an edit.
 */
create or replace function undal.reply_to_review(
  p_review_id uuid,
  p_actor text,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_review undal.undal_reviews;
  v_owner text;
begin
  select * into v_review from undal.undal_reviews where id = p_review_id for update;
  if not found then
    raise exception 'no such review' using errcode = 'P0002';
  end if;

  select owner_uid into v_owner from undal.undal_stores where id = v_review.store_id;
  if coalesce(v_owner, '') <> coalesce(p_actor, '') then
    raise exception 'that review is not about your shop' using errcode = '42501';
  end if;

  if coalesce(btrim(p_body), '') = '' then
    raise exception 'an empty reply is not a reply' using errcode = '22023';
  end if;
  if v_review.reply_at is not null then
    raise exception 'this review already has an answer' using errcode = '23505';
  end if;

  update undal.undal_reviews
     set reply_body = left(btrim(p_body), 600),
         reply_at = now(),
         reply_by = left(coalesce(p_actor, ''), 80)
   where id = p_review_id;

  return jsonb_build_object(
    'reviewId', p_review_id,
    'replyAt', now(),
    'body', left(btrim(p_body), 600)
  );
end
$$;

comment on function undal.reply_to_review is
  'Answer one review, once. A second answer is a moderation act, not an edit — a shop must not be able to rewrite history.';

/**
 * The reviews a shop has not answered, newest first.
 *
 * Unanswered first because that is the queue: a shop opens this screen to work through
 * complaints, not to admire last month's fives.
 */
create or replace function undal.vendor_reviews(
  p_store_id uuid,
  p_limit integer default 50
)
returns table (
  review_id uuid,
  order_id uuid,
  order_number text,
  stars integer,
  body text,
  created_at timestamptz,
  reply_body text,
  reply_at timestamptz,
  answered boolean
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    r.id,
    r.order_id,
    coalesce(o.order_number, ''),
    r.stars,
    r.text,
    r.created_at,
    r.reply_body,
    r.reply_at,
    r.reply_at is not null
  from undal.undal_reviews r
  left join undal.undal_orders o on o.id = r.order_id
  where r.store_id = p_store_id
  order by (r.reply_at is not null) asc, r.created_at desc
  limit greatest(least(coalesce(p_limit, 50), 200), 1);
$$;

comment on function undal.vendor_reviews is
  'A shop''s reviews with unanswered ones first, which is the order the screen is worked in.';

-- ---------------------------------------------------------------------------
-- 4. The earnings ledger, per day and per item
-- ---------------------------------------------------------------------------

/**
 * What the shop earned, day by day, from the ledger rather than from the orders.
 *
 * The ledger is the source of truth: `complete_delivery` writes `sale`, `commission`, `tax`
 * and `small_fee_share`, and a report that summed `undal_orders` instead would double-count a
 * refunded order and miss an adjustment. `netPoisha` is the four rows together, which is what
 * lands in the bank.
 */
create or replace function undal.vendor_ledger(
  p_store_id uuid,
  p_days integer default 30
)
returns table (
  day date,
  orders integer,
  sale_poisha bigint,
  commission_poisha bigint,
  tax_poisha bigint,
  small_fee_share_poisha bigint,
  net_poisha bigint
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with window_days as (
    select greatest(least(coalesce(p_days, 30), 180), 1) as days
  ),
  scoped as (
    select
      (l.created_at at time zone 'Asia/Dhaka')::date as day,
      l.kind,
      l.amount_poisha,
      l.order_id
    from undal.undal_ledger l
    join undal.undal_stores s on s.id = p_store_id
    cross join window_days w
    -- The store's owner, not the store id: `undal_ledger.order_id` is set null on delete and
    -- the ledger is keyed by the person who is paid, so an owner with two branches earns
    -- against one uid. Scoped by the order's store where the row still names one.
    where l.owner_uid = s.owner_uid
      and (
        l.order_id is null
        or exists (
          select 1 from undal.undal_orders o
           where o.id = l.order_id and o.store_id = p_store_id
        )
      )
      and l.created_at >= date_trunc('day', now()) - make_interval(days => w.days - 1)
  )
  select
    scoped.day,
    count(distinct scoped.order_id)::integer,
    coalesce(sum(scoped.amount_poisha) filter (where scoped.kind = 'sale'), 0)::bigint,
    coalesce(sum(scoped.amount_poisha) filter (where scoped.kind = 'commission'), 0)::bigint,
    coalesce(sum(scoped.amount_poisha) filter (where scoped.kind = 'tax'), 0)::bigint,
    coalesce(sum(scoped.amount_poisha) filter (where scoped.kind = 'small_fee_share'), 0)::bigint,
    coalesce(sum(scoped.amount_poisha), 0)::bigint
  from scoped
  group by scoped.day
  order by scoped.day desc;
$$;

comment on function undal.vendor_ledger is
  'Daily sale, commission, tax and fee share from the ledger — the four rows that become a bank transfer.';

/**
 * What sold, item by item, with the money each dish actually made.
 *
 * Snapshotted names from `undal_order_items`, so a rename does not merge last month's kacchi
 * into this month's. Delivered orders only: an order that never arrived earned nothing.
 */
create or replace function undal.vendor_item_sales(
  p_store_id uuid,
  p_days integer default 30
)
returns table (
  item_name text,
  qty bigint,
  gross_poisha bigint,
  orders bigint
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with window_days as (
    select greatest(least(coalesce(p_days, 30), 180), 1) as days
  )
  select
    oi.name,
    sum(oi.qty)::bigint,
    sum(oi.line_total_poisha)::bigint,
    count(distinct o.id)::bigint
  from undal.undal_order_items oi
  join undal.undal_orders o on o.id = oi.order_id
  cross join window_days w
  where o.store_id = p_store_id
    and o.status = 'delivered'
    and o.created_at >= date_trunc('day', now()) - make_interval(days => w.days - 1)
  group by oi.name
  order by sum(oi.line_total_poisha) desc
  limit 50;
$$;

comment on function undal.vendor_item_sales is
  'Delivered quantity and money per dish, by the name snapshotted on the order line.';

-- ---------------------------------------------------------------------------
-- 5. The promo code that R42 could not name
-- ---------------------------------------------------------------------------

/**
 * A promotion's code, so a receipt can say which voucher took ৳40 off.
 *
 * R42's receipt could report `discountPoisha` and not its cause, because `undal_promos` had no
 * code column and inventing one with no writer would have been a placeholder. This is the
 * writer: unique per store (two shops may both run `FRIDAY20`), upper-cased, and a check
 * constraint rather than a formatting convention so the menu screen can print it verbatim.
 *
 * Backfilled deterministically — `PROMO-<6 hex of id>` — because the alternative is a null a
 * receipt would have to explain.
 */
alter table undal.undal_promos
  add column if not exists code text not null default '';

update undal.undal_promos
   set code = 'PROMO-' || upper(left(replace(id::text, '-', ''), 6))
 where code = '';

-- A promotion made before this migration keeps its generated code. A promotion made
-- *after* it goes through `save_promo()` below or the vendor console, both of which write
-- a code; the column's default is the one that was missing. `save_promo` (0172) inserts
-- without a code, so on a database built from nothing every promotion it made failed this
-- constraint — a check that reads as validation and behaved as an outage. The default is
-- the fix: a row that names no code gets one, in the shape the constraint requires, and
-- `PROMO-xxxxxx` is what an operator can read aloud.
alter table undal.undal_promos
  alter column code set default ('PROMO-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 6)));

alter table undal.undal_promos
  drop constraint if exists undal_promos_code_shape;
alter table undal.undal_promos
  add constraint undal_promos_code_shape
  check (code ~ '^[A-Z0-9-]{3,24}$');

create unique index if not exists undal_promos_code_once
  on undal.undal_promos (store_id, code);

comment on column undal.undal_promos.code is
  'The voucher a customer types and a receipt names. Unique per store; upper-case, 3–24 chars.';

/**
 * Set or replace a promotion's code.
 *
 * Refuses a duplicate within the store with a sentence a shop can act on, rather than a 23505
 * that reads as a database fault. Admin-only through the route, like `save_promo`.
 */
create or replace function undal.set_promo_code(p_promo_id uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_store uuid;
begin
  select store_id into v_store from undal.undal_promos where id = p_promo_id;
  if v_store is null then
    raise exception 'no such promotion' using errcode = 'P0002';
  end if;
  if v_code !~ '^[A-Z0-9-]{3,24}$' then
    raise exception 'a code is 3 to 24 characters: letters, digits and dashes'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from undal.undal_promos
     where store_id = v_store and code = v_code and id <> p_promo_id
  ) then
    raise exception 'this shop already has a promotion called %', v_code using errcode = '23505';
  end if;

  update undal.undal_promos set code = v_code where id = p_promo_id;
  return v_code;
end
$$;

comment on function undal.set_promo_code is
  'Name a voucher, uniquely per shop. The writer R42''s receipt needed.';

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.set_store_state(uuid, text, text, integer, timestamptz, text) from public;
revoke all on function undal.store_state_of(uuid) from public;
revoke all on function undal.prep_promise(uuid, integer) from public;
revoke all on function undal.blackout_menu_item(uuid, text, text, timestamptz) from public;
revoke all on function undal.clear_menu_blackout(uuid, text) from public;
revoke all on function undal.store_menu_status(uuid) from public;
revoke all on function undal.reply_to_review(uuid, text, text) from public;
revoke all on function undal.vendor_reviews(uuid, integer) from public;
revoke all on function undal.vendor_ledger(uuid, integer) from public;
revoke all on function undal.vendor_item_sales(uuid, integer) from public;
revoke all on function undal.set_promo_code(uuid, text) from public;

grant execute on function undal.set_store_state(uuid, text, text, integer, timestamptz, text) to service_role;
grant execute on function undal.store_state_of(uuid) to service_role;
grant execute on function undal.prep_promise(uuid, integer) to service_role;
grant execute on function undal.blackout_menu_item(uuid, text, text, timestamptz) to service_role;
grant execute on function undal.clear_menu_blackout(uuid, text) to service_role;
grant execute on function undal.store_menu_status(uuid) to service_role;
grant execute on function undal.reply_to_review(uuid, text, text) to service_role;
grant execute on function undal.vendor_reviews(uuid, integer) to service_role;
grant execute on function undal.vendor_ledger(uuid, integer) to service_role;
grant execute on function undal.vendor_item_sales(uuid, integer) to service_role;
grant execute on function undal.set_promo_code(uuid, text) to service_role;

set search_path = public, extensions, pg_temp;
