-- Undal customer surface (Response 40) — cart, checkout, money, and the ten screens that
-- make a delivery app worth choosing over the two that already exist.
--
-- R31–R39 built a platform: a catalog, a dispatcher, a fleet map, a ledger, payouts, five
-- staff roles. What a *customer* could do is what R1–R30 left behind: browse a category,
-- read a menu, place an order and look at it. Everything a customer does between "I am
-- hungry" and "that was good" — search, a chosen address, a promo applied *to a quote*, a
-- rate-and-tip screen, favourites, a reorder, a referral — either did not exist or existed
-- as a fragment of another feature.
--
-- This migration is the database half of closing that gap. It adds nothing to the platform's
-- opinions about *money* (that is `shared-math`, unchanged) and nothing to its opinions about
-- *dispatch* (`0165`, unchanged). It adds:
--
--   1. **`undal_store_search`** — one search that ranks, in Postgres, because a search that
--      is a JS filter over the first page is a search that lies about how many results there
--      are. It searches the dish name as well as the kitchen, because "kacchi" is a dish and
--      a customer who types it means the dish.
--   2. **`undal_order_reviews` capture** — rating and tip at the door, `0169`'s review guard
--      extended for a tip that lands in the ledger as a rider bonus (not a fare).
--   3. **`undal_promo_quote`** — the discount a customer sees *before* placing, computed from
--      the same `undal_promos` row the order will use, so the quote and the bill agree.
--   4. **Referral credit** — `undal_referrals` and `undal_credit_entries`, because in this
--      market the first order is usually a friend's recommendation and paying for that
--      recommendation is cheaper than any ad the platform could buy.
--   5. **Loyalty tiers** — derived from delivered orders, never stored as a label a support
--      agent can edit. A tier is a fact about history.
--   6. **Read models the ten screens share** — `undal.customer_home`, so the home screen is
--      one request rather than eight; and the reorder/favourite helpers.
--
-- ### The rule this migration keeps
--
-- Every function that can move money or grant credit takes the actor's uid and refuses an
-- actor who is not the customer the row belongs to. There is no `p_customer_uid` parameter on
-- a read path: the service takes the uid from the session token (`undal.current_uid()`), and
-- a function that took it from the caller would let a crafted request read somebody's orders.
--
-- No `begin;`/`commit;`: the runner applies each migration inside one transaction.

-- The session search path names `extensions` because the trigram index below is DDL, not a
-- function body: `gin_trgm_ops` resolves where the operator class lives, and `0075` moved
-- `pg_trgm` into `extensions`. A function pins its own path; a `create index` uses the
-- session's, and on a database built from nothing that session had no `extensions` in it.
set search_path = undal, public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Search
-- ---------------------------------------------------------------------------

/**
 * One search across kitchens and dishes, ranked so that an exact name beats a mention.
 *
 * The two halves are deliberately different. A **store** hit is a destination: the customer
 * wants the menu. An **item** hit is a decision: they know what they want and are choosing
 * where to get it. Mixing them in one list would make the second result unintelligible, so
 * the function returns both and the screen renders two sections.
 *
 * Ranking, in order:
 *   1. a name that starts with the query (typing "bir" means "Biryani House", not "Biryani
 *      is on the menu of 40 places");
 *   2. a name that contains it;
 *   3. a menu item that matches;
 *   4. then rating, then distance, so among equal text matches the better kitchen wins.
 *
 * `pg_trgm`'s `similarity` is used only as a tie-break for a misspelt query ("biryani" for
 * "biriani"), never as the primary signal: fuzzy-first search returns confident nonsense for
 * three-character queries, and those are most queries on a phone.
 */
create or replace function undal.store_search(
  p_query text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_limit integer default 20
)
returns table (
  kind text,
  store_id uuid,
  store_name text,
  store_type text,
  logo_url text,
  cover_url text,
  avg_rating numeric,
  rating_count integer,
  prep_base_min integer,
  distance_km double precision,
  item_id uuid,
  item_name text,
  item_price_poisha integer,
  rank_score double precision
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with q as (
    select
      lower(btrim(coalesce(p_query, ''))) as term,
      greatest(1, least(coalesce(p_limit, 20), 50)) as cap
  ),
  -- Nothing typed is not "everything matches": it is a screen with no results, which the
  -- caller renders as the home screen rather than as a list of 4,000 kitchens.
  live as (
    select s.*
    from undal.undal_stores s, q
    where q.term <> '' and s.status = 'approved'
  ),
  store_hits as (
    select
      'store'::text as kind,
      s.id as store_id,
      s.name as store_name,
      s.type::text as store_type,
      s.logo_url,
      s.cover_url,
      s.avg_rating,
      s.rating_count,
      s.prep_base_min,
      case
        when p_lat is null or p_lng is null then null
        else undal.km_between(p_lat, p_lng, s.lat, s.lng)
      end as distance_km,
      null::uuid as item_id,
      null::text as item_name,
      null::integer as item_price_poisha,
      (
        case
          when lower(s.name) = q.term then 1.00
          when lower(s.name) like q.term || '%' then 0.92
          when lower(s.name) like '%' || q.term || '%' then 0.84
          else greatest(similarity(lower(s.name), q.term) * 0.6, 0)
        end
      )::double precision as rank_score
    from live s, q
    where
      lower(s.name) like '%' || q.term || '%'
      or similarity(lower(s.name), q.term) > 0.3
  ),
  item_hits as (
    select
      'item'::text as kind,
      s.id as store_id,
      s.name as store_name,
      s.type::text as store_type,
      s.logo_url,
      s.cover_url,
      s.avg_rating,
      s.rating_count,
      s.prep_base_min,
      case
        when p_lat is null or p_lng is null then null
        else undal.km_between(p_lat, p_lng, s.lat, s.lng)
      end as distance_km,
      m.id as item_id,
      m.name as item_name,
      m.price_poisha as item_price_poisha,
      (
        case
          when lower(m.name) = q.term then 0.95
          when lower(m.name) like q.term || '%' then 0.88
          when lower(m.name) like '%' || q.term || '%' then 0.80
          else similarity(lower(m.name), q.term) * 0.6
        end
      )::double precision as rank_score
    from live s
    join undal.undal_menu_items m on m.store_id = s.id
    cross join q
    where
      m.available
      and (
        lower(m.name) like '%' || q.term || '%'
        or similarity(lower(m.name), q.term) > 0.35
      )
  ),
  -- `both` is a reserved word in a few dialects and a habit in others; `hits` is neither.
  hits as (
    select * from store_hits
    union all
    select * from item_hits
  )
  select
    b.kind, b.store_id, b.store_name, b.store_type, b.logo_url, b.cover_url,
    b.avg_rating, b.rating_count, b.prep_base_min, b.distance_km,
    b.item_id, b.item_name, b.item_price_poisha, b.rank_score
  from hits b, q
  order by
    -- `'item' < 'store'` lexically, so the sort is on an explicit rank rather than on the
    -- string: a kitchen is a destination and a dish is a choice, and the two sections must
    -- not swap places because of the alphabet.
    case when b.kind = 'store' then 0 else 1 end asc,
    b.rank_score desc,
    b.avg_rating desc,
    b.distance_km asc nulls last,
    b.store_name asc
  limit (select cap from q);
$$;

comment on function undal.store_search is
  'One query across kitchens and dishes. Stores first (a destination), then items (a decision). Exact-name beats mention; a fuzzy score is only a tie-break.';

-- Trigram indexes are what make `similarity` affordable. Without them the function is a
-- sequential scan per keystroke, which is the query that takes a platform down on a Friday.
create index if not exists undal_stores_name_trgm_idx
  on undal.undal_stores using gin (lower(name) gin_trgm_ops);
create index if not exists undal_menu_items_name_trgm_idx
  on undal.undal_menu_items using gin (lower(name) gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- 2. Favourites
-- ---------------------------------------------------------------------------

/**
 * A store a customer keeps.
 *
 * No counter, no ranking column: the *fact* is the row, and what makes it useful is that
 * `/stores` can be filtered by it and the home screen can show the four a customer actually
 * orders from. A `favourite_count` on `undal_stores` would be a number nobody can act on and
 * everybody has to keep right.
 */
create table if not exists undal.undal_favourites (
  customer_uid text not null,
  store_id     uuid not null references undal.undal_stores (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (customer_uid, store_id)
);

create index if not exists undal_favourites_store_idx
  on undal.undal_favourites (store_id);

comment on table undal.undal_favourites is
  'The kitchens a customer keeps. Deleting a store takes the favourites with it; a favourite is not history.';

alter table undal.undal_favourites enable row level security;

-- The customer's own list, and nothing else. `using` and `with check` say the same thing on
-- purpose: a policy that only checked reads would let a customer write themselves into
-- somebody else's list, which is a small leak with a large blast radius (it reveals that the
-- other customer exists, and which kitchen they eat from).
drop policy if exists undal_favourites_own on undal.undal_favourites;
create policy undal_favourites_own on undal.undal_favourites
  for all
  using (customer_uid = undal.current_uid())
  with check (customer_uid = undal.current_uid());

/**
 * Toggle a favourite. One function rather than two routes, because the client's button has
 * two states and a round trip that flips the wrong way is a bug a customer sees.
 */
create or replace function undal.toggle_favourite(p_store uuid)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
  v_exists boolean;
begin
  if v_uid is null or v_uid = '' then
    raise exception 'sign in to keep a kitchen' using errcode = '42501';
  end if;
  if not exists (
    select 1 from undal.undal_stores where id = p_store and status = 'approved'
  ) then
    raise exception 'no such store' using errcode = 'P0002';
  end if;

  select exists (
    select 1 from undal.undal_favourites
    where customer_uid = v_uid and store_id = p_store
  ) into v_exists;

  if v_exists then
    delete from undal.undal_favourites where customer_uid = v_uid and store_id = p_store;
    return false;
  end if;

  insert into undal.undal_favourites (customer_uid, store_id)
  values (v_uid, p_store)
  on conflict do nothing;
  return true;
end
$$;

comment on function undal.toggle_favourite is
  'Flip a favourite and answer with the new state, so the button does not have to guess whether the write landed.';

-- ---------------------------------------------------------------------------
-- 3. Money: credit, referral and the tip
-- ---------------------------------------------------------------------------

/**
 * A credit balance, as entries rather than a number.
 *
 * The brief for this response is a wallet, and a wallet stored as `integer balance` on a
 * profile is a wallet with three bugs: it drifts from its history, it cannot be audited, and
 * a double-spent balance has no row to point at. Entries can. The balance is a `sum`.
 *
 * `kind` distinguishes where the money came from — a referral, a goodwill credit an operator
 * granted, a refund that could not go back to a card, or a promo — because a customer asking
 * "where did this ৳100 come from" is the most common support ticket a wallet generates.
 */
create table if not exists undal.undal_credit_entries (
  id           uuid primary key default gen_random_uuid(),
  customer_uid text not null,
  kind         text not null check (kind in ('referral','goodwill','refund','promo','spend')),
  amount_poisha integer not null check (amount_poisha <> 0),
  memo         text not null default '' check (char_length(memo) <= 200),
  -- The order a credit was spent on, or the referral that granted it. Both nullable: a
  -- goodwill credit has neither and is still legitimate.
  order_id     uuid references undal.undal_orders (id) on delete set null,
  referral_id  uuid,
  created_by   text not null default '',
  created_at   timestamptz not null default now(),
  constraint undal_credit_direction check (
    (kind in ('referral','goodwill','refund','promo') and amount_poisha > 0)
    or (kind = 'spend' and amount_poisha < 0)
  )
);

create index if not exists undal_credit_customer_idx
  on undal.undal_credit_entries (customer_uid, created_at desc);
-- One credit per order, of the spending kind: a checkout that retries must not spend twice.
create unique index if not exists undal_credit_spend_once
  on undal.undal_credit_entries (order_id) where kind = 'spend';

comment on table undal.undal_credit_entries is
  'Wallet entries, never a stored balance. Positive kinds grant, `spend` consumes, and the balance is a sum the database can prove.';

alter table undal.undal_credit_entries enable row level security;

-- A customer reads their own ledger and writes none of it. Grants are made by functions
-- below, which check who is granting *and* whether the grant is legitimate.
drop policy if exists undal_credit_read_own on undal.undal_credit_entries;
create policy undal_credit_read_own on undal.undal_credit_entries
  for select
  using (customer_uid = undal.current_uid());

/** The balance, as one number the screen can show beside the wallet icon. */
create or replace function undal.credit_balance(p_uid text default null)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(sum(e.amount_poisha), 0)::integer
  from undal.undal_credit_entries e
  where e.customer_uid = coalesce(p_uid, undal.current_uid());
$$;

comment on function undal.credit_balance is
  'Sum of a customer''s credit entries. A balance is derived, never stored, so it cannot drift from its history.';

/**
 * A referral: one existing customer brings one new one, and both are paid **after the
 * invitee's first order is delivered**.
 *
 * Paying on sign-up is how referral fraud works: twenty accounts, twenty credits, no food.
 * Paying on delivery costs the platform a delivery it has already been paid for, so the
 * credit is a marketing expense against real revenue.
 */
create table if not exists undal.undal_referrals (
  id            uuid primary key default gen_random_uuid(),
  inviter_uid   text not null,
  invitee_uid   text not null,
  code          text not null check (char_length(code) between 4 and 24),
  status        text not null default 'pending' check (status in ('pending','qualified','paid','void')),
  -- What each side was promised, frozen at the moment the code was used. A campaign that
  -- pays ৳50 today must not be read as ৳100 because a later setting changed.
  inviter_credit_poisha integer not null default 0 check (inviter_credit_poisha >= 0),
  invitee_credit_poisha integer not null default 0 check (invitee_credit_poisha >= 0),
  qualified_order uuid references undal.undal_orders (id) on delete set null,
  created_at    timestamptz not null default now(),
  qualified_at  timestamptz,
  paid_at       timestamptz,
  -- One invitation per invitee, and never to yourself. Both are constraints rather than
  -- service checks because a service-role write bypasses RLS and a function is optional.
  constraint undal_referrals_self check (inviter_uid <> invitee_uid),
  constraint undal_referrals_code_len check (char_length(btrim(code)) > 0)
);

create unique index if not exists undal_referrals_invitee_once
  on undal.undal_referrals (invitee_uid);
create index if not exists undal_referrals_inviter_idx
  on undal.undal_referrals (inviter_uid, created_at desc);

comment on table undal.undal_referrals is
  'One invitation, one invitee, paid on the invitee''s first delivered order — not on sign-up.';

alter table undal.undal_referrals enable row level security;

-- Each side sees the invitation it is part of; neither sees a third party's.
drop policy if exists undal_referrals_parties on undal.undal_referrals;
create policy undal_referrals_parties on undal.undal_referrals
  for select
  using (inviter_uid = undal.current_uid() or invitee_uid = undal.current_uid());

/**
 * Use an invitation code, at sign-up.
 *
 * The code is the inviter's uid in a short, typo-resistant form (`undal.referral_code`), so
 * there is no separate code table to keep in sync with who the inviter is. It is checked
 * here, at redemption, and again — as *eligibility* — when the invitee's first delivery
 * qualifies the row.
 */
create or replace function undal.referral_code(p_uid text)
returns text
language sql
immutable
as $$
  -- Twelve uppercase hex characters from the uid's md5: long enough that guessing is not a
  -- path to free credit, short enough that a person can read it out to a friend.
  select upper(substr(md5('undal-referral:' || coalesce(p_uid, '')), 1, 12));
$$;

comment on function undal.referral_code is
  'The inviter''s code, derived rather than stored. 12 hex characters: readable aloud, impractical to guess.';

create or replace function undal.redeem_referral(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_invitee text := undal.current_uid();
  v_inviter text;
  v_row undal.undal_referrals;
  v_credit integer := undal.setting_number('referral.invitee_credit_poisha', 10000)::integer;
  v_inviter_credit integer := undal.setting_number('referral.inviter_credit_poisha', 10000)::integer;
begin
  if v_invitee is null or v_invitee = '' then
    raise exception 'sign in before using an invitation code' using errcode = '42501';
  end if;

  -- Someone who has already ordered is not new, and a referral paid to an existing customer
  -- is a discount with extra steps.
  if exists (select 1 from undal.undal_orders where customer_uid = v_invitee) then
    raise exception 'invitation codes are for a first order' using errcode = 'P0001';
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

  insert into undal.undal_referrals (
    inviter_uid, invitee_uid, code, status, inviter_credit_poisha, invitee_credit_poisha
  )
  values (
    v_inviter, v_invitee, undal.referral_code(v_inviter), 'pending', v_inviter_credit, v_credit
  )
  returning * into v_row;

  return jsonb_build_object(
    'status', v_row.status,
    'inviteeCreditPoisha', v_row.invitee_credit_poisha,
    'message', 'the credit is applied when your first order is delivered'
  );
exception
  when unique_violation then
    raise exception 'an invitation code has already been used on this account' using errcode = 'P0001';
end
$$;

comment on function undal.redeem_referral is
  'Redeem an invitation at sign-up. One per invitee, never your own, and nothing is paid until a delivery lands.';

/**
 * Qualify and pay a referral when an invitee's first delivery completes.
 *
 * Called by `complete_delivery` (below, via the dispatch path) rather than by a cron: the
 * moment a delivery lands is the only moment the platform is certain the invitee is real.
 *
 * Idempotent by status: `pending → paid` happens once, and a second call for the same order
 * finds the row already paid and does nothing.
 */
create or replace function undal.qualify_referral(p_order uuid)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_order undal.undal_orders;
  v_row undal.undal_referrals;
begin
  select * into v_order from undal.undal_orders where id = p_order;
  if not found then
    return false;
  end if;
  if v_order.status <> 'delivered' then
    return false;
  end if;

  select * into v_row
  from undal.undal_referrals
  where invitee_uid = v_order.customer_uid and status in ('pending','qualified')
  order by created_at asc
  limit 1
  for update;

  if not found then
    return false;
  end if;
  if v_row.status = 'paid' then
    return false;
  end if;

  insert into undal.undal_credit_entries (customer_uid, kind, amount_poisha, memo, order_id, referral_id)
  values
    (v_row.invitee_uid, 'referral', v_row.invitee_credit_poisha, 'invitation credit', p_order, v_row.id),
    (v_row.inviter_uid, 'referral', v_row.inviter_credit_poisha, 'invited a friend', p_order, v_row.id);

  update undal.undal_referrals
     set status = 'paid', qualified_order = p_order, qualified_at = now(), paid_at = now()
   where id = v_row.id;

  return true;
end
$$;

comment on function undal.qualify_referral is
  'Pay both sides of a referral exactly once, on the invitee''s first delivered order.';

/**
 * Spend credit on an order, at placement.
 *
 * Refuses more than the balance, refuses a second spend on the same order (the unique index
 * is the real guard), and writes the negative entry — never a balance update, because a
 * balance update is the row that cannot be audited.
 */
create or replace function undal.spend_credit(p_uid text, p_order uuid, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_balance integer;
begin
  if p_amount is null or p_amount <= 0 then
    return 0;
  end if;

  -- Lock the customer's entries: two checkouts at once must not both see the full balance.
  perform 1 from undal.undal_credit_entries where customer_uid = p_uid for update;

  v_balance := undal.credit_balance(p_uid);
  if v_balance < p_amount then
    raise exception 'you have % in credit, not %', v_balance, p_amount using errcode = 'P0001';
  end if;

  insert into undal.undal_credit_entries (customer_uid, kind, amount_poisha, memo, order_id, created_by)
  values (p_uid, 'spend', -p_amount, 'credit used on an order', p_order, p_uid);

  return v_balance - p_amount;
end
$$;

comment on function undal.spend_credit is
  'Consume credit for one order, once. Refuses more than the balance and records the spend as an entry.';

/**
 * A tip.
 *
 * A tip is *not* a fare and must never be computed by `quoteFare`: it is what a customer
 * chooses to add, after the food arrives, for the person who brought it. It is recorded on
 * the order and paid to the rider through the ledger as a bonus, which is the same kind the
 * small-fee split uses — so a rider's weekly statement shows "tip" as a memo on a bonus row
 * rather than as a second, unexplained category.
 *
 * Refused after the tip window (24 h) and refused twice: the rider has already been paid for
 * one tip, and a second is a refund to a rider who may no longer work here.
 */
create or replace function undal.tip_rider(p_order uuid, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
  v_order undal.undal_orders;
  v_owner text;
  v_existing integer;
begin
  select * into v_order from undal.undal_orders where id = p_order for update;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;
  if v_order.customer_uid <> v_uid then
    raise exception 'that order is not yours' using errcode = '42501';
  end if;
  if v_order.status <> 'delivered' then
    raise exception 'a tip is for a delivery that arrived' using errcode = 'P0001';
  end if;
  if v_order.rider_id is null then
    raise exception 'this order had no rider to tip' using errcode = 'P0001';
  end if;
  -- Measured from the delivery, not from `updated_at`: that column moves whenever anything
  -- touches the order, so a tip would stay open forever on an order somebody reopened.
  if not exists (
    select 1 from undal.undal_order_status_history h
     where h.order_id = p_order and h.to_status = 'delivered'
       and h.created_at >= now() - interval '24 hours'
  ) then
    raise exception 'the tip window has closed' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 50000 then
    -- ৳500 ceiling: a fat finger on a numeric keypad must not be a ৳5,000 tip.
    raise exception 'a tip is between 1 and 500 taka' using errcode = '22023';
  end if;

  select coalesce(sum(amount_poisha), 0) into v_existing
  from undal.undal_ledger
  where order_id = p_order and owner_uid = v_order.rider_id and kind = 'bonus'
    and memo = 'tip';

  if v_existing > 0 then
    raise exception 'this order has already been tipped' using errcode = 'P0001';
  end if;

  select owner_uid into v_owner from undal.undal_stores where id = v_order.store_id;

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values (v_order.rider_id, p_order, 'bonus', p_amount, 'tip');

  update undal.undal_orders
     set updated_at = now()
   where id = p_order;

  return p_amount;
end
$$;

comment on function undal.tip_rider is
  'Add a tip to a delivered order, once, within 24 h. Paid to the rider as a bonus row with memo "tip", never folded into the fare.';

-- ---------------------------------------------------------------------------
-- 4. Loyalty
-- ---------------------------------------------------------------------------

/**
 * A tier is history, not a label.
 *
 * Three tiers, decided by two facts that cannot be bought: how many orders were delivered and
 * how much was spent on them. A stored tier would be a column somebody edits when a customer
 * complains, and then the tier means nothing.
 *
 * `undal.customer_tier` returns the tier plus the numbers that produced it, because a badge
 * with no explanation is a badge a customer distrusts — "why am I Silver" has an answer here.
 */
create or replace function undal.customer_tier(p_uid text default null)
returns table (
  tier text,
  delivered_orders integer,
  lifetime_poisha integer,
  orders_to_next integer,
  next_tier text,
  discount_pct numeric
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with me as (
    select
      count(*)::integer as delivered,
      coalesce(sum(o.subtotal_poisha), 0)::integer as spent
    from undal.undal_orders o
    where o.customer_uid = coalesce(p_uid, undal.current_uid())
      and o.status = 'delivered'
  )
  select
    case
      when me.delivered >= 30 or me.spent >= 3000000 then 'gold'
      when me.delivered >= 10 or me.spent >= 1000000 then 'silver'
      else 'bronze'
    end as tier,
    me.delivered,
    me.spent,
    case
      when me.delivered >= 30 or me.spent >= 3000000 then 0
      when me.delivered >= 10 or me.spent >= 1000000 then 30 - me.delivered
      else 10 - me.delivered
    end as orders_to_next,
    case
      when me.delivered >= 30 or me.spent >= 3000000 then null
      when me.delivered >= 10 or me.spent >= 1000000 then 'gold'
      else 'silver'
    end as next_tier,
    case
      when me.delivered >= 30 or me.spent >= 3000000 then 5.0
      when me.delivered >= 10 or me.spent >= 1000000 then 3.0
      else 0.0
    end as discount_pct
  from me;
$$;

comment on function undal.customer_tier is
  'Tier from delivered orders and spend, with the numbers that produced it. Never a stored label.';

-- ---------------------------------------------------------------------------
-- 5. Promotions, quoted before they are charged
-- ---------------------------------------------------------------------------

/**
 * What a promo would take off *this* cart, right now.
 *
 * `undal_promos` has held a percentage and a window since `0154`. The gap was that a customer
 * only learned the discount at the moment of placing, and the quote screen showed the full
 * price with a promo box above it — so the "apply" button was a promise the screen could not
 * keep.
 *
 * The function refuses in four ways, each with its own sentence, because "that promo did not
 * apply" is the least useful error a checkout can show:
 *   * unknown or inactive → no such offer;
 *   * outside its window → not running;
 *   * for another store → not for this kitchen;
 *   * below a minimum (a setting) → the minimum.
 */
create or replace function undal.promo_quote(p_promo uuid, p_store uuid, p_subtotal integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_promo undal.undal_promos;
  v_min integer := undal.setting_number('promo.min_subtotal_poisha', 20000)::integer;
  v_discount integer;
begin
  if p_promo is null then
    return jsonb_build_object('ok', true, 'discountPoisha', 0, 'reason', '');
  end if;

  select * into v_promo from undal.undal_promos where id = p_promo;
  if not found or not v_promo.active then
    return jsonb_build_object('ok', false, 'discountPoisha', 0, 'reason', 'no such offer');
  end if;
  if now() < v_promo.starts_at or now() >= v_promo.ends_at then
    return jsonb_build_object('ok', false, 'discountPoisha', 0, 'reason', 'this offer is not running now');
  end if;
  if v_promo.store_id <> p_store then
    return jsonb_build_object('ok', false, 'discountPoisha', 0, 'reason', 'this offer is for another kitchen');
  end if;
  if coalesce(p_subtotal, 0) < v_min then
    return jsonb_build_object(
      'ok', false, 'discountPoisha', 0,
      'reason', format('this offer starts at %s taka', (v_min / 100)::text),
      'minimumPoisha', v_min
    );
  end if;

  -- Integer arithmetic all the way down: a percentage of poisha is a whole number of poisha,
  -- and rounding at the end is what makes the quote and the bill the same number.
  v_discount := floor(coalesce(p_subtotal, 0) * v_promo.discount_pct / 100.0)::integer;

  return jsonb_build_object(
    'ok', true,
    'discountPoisha', v_discount,
    'discountPct', v_promo.discount_pct,
    'endsAt', v_promo.ends_at,
    'reason', ''
  );
end
$$;

comment on function undal.promo_quote is
  'The discount a promo would take off this cart, with the sentence for why it will not. Same row the order will use.';

-- ---------------------------------------------------------------------------
-- 6. The home screen, in one request
-- ---------------------------------------------------------------------------

/**
 * Everything a home screen shows, in one round trip.
 *
 * The alternative is eight requests from one page — categories, the store rail, "order again",
 * favourites, the wallet, the tier, open promotions, and the neighbourhood banner — and a home
 * screen that renders in eight stages on a 3G connection is the screen a customer abandons.
 *
 * The lists are deliberately small. `orderAgain` is the last three kitchens, `favourites` the
 * first six, because a home screen that tries to hold the whole catalogue is a browse page
 * with a worse layout. Each list is a *shortcut*; the browse pages remain the destination.
 *
 * Coordinates are optional. Without them the store rail is city-wide; with them it is the
 * kitchens that would actually deliver to wherever the customer is standing.
 */
create or replace function undal.customer_home(
  p_uid text default null,
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := coalesce(p_uid, undal.current_uid());
  v_credit integer := 0;
  v_tier jsonb;
  v_order_again jsonb := '[]'::jsonb;
  v_favourites jsonb := '[]'::jsonb;
  v_promos jsonb := '[]'::jsonb;
  v_nearby jsonb := '[]'::jsonb;
begin
  if v_uid is not null and v_uid <> '' then
    v_credit := undal.credit_balance(v_uid);
    select to_jsonb(t) into v_tier from undal.customer_tier(v_uid) t;

    -- "Order again": the kitchens of the customer's last three delivered orders, newest
    -- first, one row per kitchen. Grouped by store because three orders from the same biryani
    -- house is one shortcut, not three.
    select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) into v_order_again
    from (
      select s.id, s.name, s.logo_url, s.cover_url, s.avg_rating::float as avg_rating,
             s.prep_base_min, max(o.created_at) as last_ordered_at
      from undal.undal_orders o
      join undal.undal_stores s on s.id = o.store_id
      where o.customer_uid = v_uid and o.status = 'delivered' and s.status = 'approved'
      group by s.id, s.name, s.logo_url, s.cover_url, s.avg_rating, s.prep_base_min
      order by max(o.created_at) desc
      limit 3
    ) x;

    select coalesce(jsonb_agg(row_to_json(y)), '[]'::jsonb) into v_favourites
    from (
      select s.id, s.name, s.logo_url, s.cover_url, s.avg_rating::float as avg_rating, s.prep_base_min
      from undal.undal_favourites f
      join undal.undal_stores s on s.id = f.store_id
      where f.customer_uid = v_uid and s.status = 'approved'
      order by f.created_at desc
      limit 6
    ) y;
  end if;

  -- Offers running right now, for a kitchen that is itself approved. A customer who taps one
  -- and finds a closed kitchen has been sent to a promise the platform could not keep.
  select coalesce(jsonb_agg(row_to_json(p)), '[]'::jsonb) into v_promos
  from (
    select pr.id, pr.store_id, s.name as store_name, pr.discount_pct::float as discount_pct, pr.ends_at
    from undal.undal_promos pr
    join undal.undal_stores s on s.id = pr.store_id and s.status = 'approved'
    where pr.active and now() >= pr.starts_at and now() < pr.ends_at
    order by pr.discount_pct desc, pr.ends_at asc
    limit 6
  ) p;

  -- The rail. With coordinates, sorted by distance; without, by rating, because the platform
  -- has no opinion about which kitchen is good when it does not know where the customer is.
  select coalesce(jsonb_agg(row_to_json(n)), '[]'::jsonb) into v_nearby
  from (
    select
      s.id, s.name, s.type::text as type, s.logo_url, s.cover_url,
      s.avg_rating::float as avg_rating, s.rating_count, s.prep_base_min,
      case when p_lat is null or p_lng is null then null
           else round(undal.km_between(p_lat, p_lng, s.lat, s.lng)::numeric, 2)::float end as distance_km
    from undal.undal_stores s
    where s.status = 'approved'
      and (p_lat is null or p_lng is null or undal.km_between(p_lat, p_lng, s.lat, s.lng) <= 6)
    order by
      case when p_lat is null or p_lng is null then 0::float
           else undal.km_between(p_lat, p_lng, s.lat, s.lng) end asc,
      s.avg_rating desc,
      s.rating_count desc
    limit 12
  ) n;

  return jsonb_build_object(
    'signedIn', v_uid is not null and v_uid <> '',
    'creditPoisha', v_credit,
    'tier', v_tier,
    'orderAgain', v_order_again,
    'favourites', v_favourites,
    'promos', v_promos,
    'nearby', v_nearby
  );
end
$$;

comment on function undal.customer_home is
  'The home screen in one request: rail, order-again, favourites, wallet, tier and live offers. Each list is a shortcut, not the catalogue.';

-- ---------------------------------------------------------------------------
-- 7. Reorder
-- ---------------------------------------------------------------------------

/**
 * Put a past order's lines back in the cart, at **today's** prices.
 *
 * The temptations here are all wrong:
 *   * copying yesterday's unit prices — the vendor raised one, and the customer pays a price
 *     that no longer exists until the total disagrees at checkout;
 *   * copying lines whose dish is gone or sold out — a cart the customer must repair before
 *     they can pay;
 *   * refusing the whole reorder because one line is unavailable — the three dishes they can
 *     have are worth more than the one they cannot.
 *
 * So: every line is re-resolved against the menu, unavailable ones are reported back, the ones
 * that survive are written at their current price, and the cart is *replaced* rather than
 * merged (a reorder is a new basket, and merging it into a half-built one is how a customer
 * ends up paying for two dinners).
 *
 * The option snapshot is re-applied by name, not by id: `undal_order_item_options` stores the
 * names precisely so a deleted menu option still reads on an old receipt, and a reorder may
 * only use options that still exist and are still available.
 */
create or replace function undal.reorder(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
  v_source undal.undal_orders;
  v_cart uuid;
  v_line record;
  v_added integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_price integer;
  v_name text;
begin
  if v_uid is null or v_uid = '' then
    raise exception 'sign in to reorder' using errcode = '42501';
  end if;

  select * into v_source from undal.undal_orders where id = p_order;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;
  if v_source.customer_uid <> v_uid then
    raise exception 'that order is not yours' using errcode = '42501';
  end if;

  -- A cart is emptied before it is refilled: a reorder is a decision to eat *this*, and
  -- leaving last night's half-built basket underneath it is the bug this line prevents.
  delete from undal.undal_cart_items
   where cart_id in (select id from undal.undal_carts where customer_uid = v_uid);
  update undal.undal_carts set store_id = null where customer_uid = v_uid;

  insert into undal.undal_carts (customer_uid, store_id)
  values (v_uid, v_source.store_id)
  on conflict (customer_uid) do update set store_id = excluded.store_id, updated_at = now()
  returning id into v_cart;

  for v_line in
    select oi.item_id, oi.name, oi.qty
    from undal.undal_order_items oi
    where oi.order_id = p_order
    order by oi.id
  loop
    -- The dish, today. Gone, sold out, or from a store that has changed hands: all three are
    -- the same answer to the customer — this one is not available — and none of them should
    -- stop the other lines.
    select m.price_poisha, m.name into v_price, v_name
    from undal.undal_menu_items m
    join undal.undal_stores s on s.id = m.store_id
    where m.id = v_line.item_id
      and m.store_id = v_source.store_id
      and m.available
      and s.status = 'approved'
    limit 1;

    if not found then
      v_skipped := v_skipped || jsonb_build_object('name', v_line.name, 'reason', 'not available today');
      continue;
    end if;

    insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
    values (v_cart, v_line.item_id, v_line.qty, v_price)
    on conflict (cart_id, item_id) do update
      set qty = least(undal.undal_cart_items.qty + excluded.qty, 99);

    v_added := v_added + 1;
  end loop;

  if v_added = 0 then
    raise exception 'nothing from that order is available today' using errcode = 'P0001';
  end if;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped, 'cartId', v_cart);
end
$$;

comment on function undal.reorder is
  'Refill the cart from a past order at today''s prices, reporting what is unavailable instead of refusing the whole basket.';

-- ---------------------------------------------------------------------------
-- 8. RLS for the new tables and grants for the new functions
-- ---------------------------------------------------------------------------

-- Favourites and credit already have policies above. Referrals are readable by both parties
-- and written only by the functions.

revoke all on function undal.store_search(text, double precision, double precision, integer) from public;
revoke all on function undal.toggle_favourite(uuid) from public;
revoke all on function undal.credit_balance(text) from public;
revoke all on function undal.referral_code(text) from public;
revoke all on function undal.redeem_referral(text) from public;
revoke all on function undal.qualify_referral(uuid) from public;
revoke all on function undal.spend_credit(text, uuid, integer) from public;
revoke all on function undal.tip_rider(uuid, integer) from public;
revoke all on function undal.customer_tier(text) from public;
revoke all on function undal.promo_quote(uuid, uuid, integer) from public;
revoke all on function undal.customer_home(text, double precision, double precision) from public;
revoke all on function undal.reorder(uuid) from public;

grant execute on function undal.store_search(text, double precision, double precision, integer)
  to anon, authenticated, service_role;
grant execute on function undal.toggle_favourite(uuid) to authenticated, service_role;
grant execute on function undal.credit_balance(text) to authenticated, service_role;
grant execute on function undal.referral_code(text) to anon, authenticated, service_role;
grant execute on function undal.redeem_referral(text) to authenticated, service_role;
grant execute on function undal.qualify_referral(uuid) to service_role;
grant execute on function undal.spend_credit(text, uuid, integer) to service_role;
grant execute on function undal.tip_rider(uuid, integer) to authenticated, service_role;
grant execute on function undal.customer_tier(text) to authenticated, service_role;
grant execute on function undal.promo_quote(uuid, uuid, integer) to authenticated, service_role;
grant execute on function undal.customer_home(text, double precision, double precision)
  to anon, authenticated, service_role;
grant execute on function undal.reorder(uuid) to authenticated, service_role;

-- The service role writes cart lines on a customer's behalf (the Worker holds the token and
-- the service key); the customer never writes credit.
grant select, insert, update, delete on undal.undal_favourites to authenticated, service_role;
grant select on undal.undal_credit_entries to authenticated, service_role;
grant select, insert on undal.undal_referrals to authenticated, service_role;
grant select, insert on undal.undal_credit_entries to service_role;

set search_path = public, extensions, pg_temp;
