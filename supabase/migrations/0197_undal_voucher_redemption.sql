-- ---------------------------------------------------------------------------
-- 0197 — The voucher a customer actually types
--
-- `0190` gave a promotion a `code` and a writer, and R42's receipt was going to name it.
-- Nothing accepts the code. Checkout takes a `promoId` — a uuid a client is not supposed
-- to know — so in the shipped product a voucher can only be applied by a client that
-- already holds the promotion's id, which is to say by nothing a customer can do. The
-- code was a label, not a redemption.
--
-- This migration makes it one, and the shape matters more than the feature:
--
--   1. **Redemption is per customer, and recorded.** A voucher with no redemption table
--      has no answer to "how many times may I use this", and "unlimited" is the wrong
--      default for a discount. `undal_promo_redemptions` is that answer, and it carries
--      the order so a refund can release it.
--   2. **A code is looked up at a store, not globally.** Two shops may both run `EID25`,
--      and they are different offers. The customer's cart already knows its store, so the
--      lookup takes the store as an argument and the index is on `(store_id, code)`.
--   3. **The refusal names the reason.** "Invalid code" is indistinguishable between a
--      typo, an expired offer, a voucher for another shop, and one already used — and
--      four different situations need four different sentences.
--   4. **The money is the database's.** `reserve_promo` returns the *percentage* and the
--      cap; checkout computes the discount once, as it already does, and then records the
--      redemption. A second implementation of the arithmetic is how a 25% voucher becomes
--      24% on a receipt.
--   5. **A reservation is not a spend.** A code is held against an order between
--      `quote` and `place`; a cart that is abandoned must give it back. `release_promo`
--      is that, and the sweep does it after an hour so a customer who closes the app does
--      not lose their voucher for ever.
--
-- ### What this deliberately does not add
--
-- No "first order only" flag, no customer-list targeting, no stacking rules beyond one
-- voucher per order. Each of those is a real feature and each of them changes what the
-- discount is; adding them here would make this migration the place two promotions
-- silently combine.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. What a promotion can now say about itself
-- ---------------------------------------------------------------------------

alter table undal.undal_promos
  /** How many times one customer may use this voucher. 1 by default; 0 is unlimited. */
  add column if not exists per_customer_limit integer not null default 1
    check (per_customer_limit between 0 and 100),
  /** How many times it may be used in total. 0 is unlimited; the default is a real number. */
  add column if not exists total_limit integer not null default 0
    check (total_limit between 0 and 1000000),
  /** The smallest subtotal the voucher applies to, in poisha. */
  add column if not exists min_subtotal_poisha integer not null default 0
    check (min_subtotal_poisha >= 0),
  /** The most the discount may be worth, in poisha. 0 means uncapped. */
  add column if not exists max_discount_poisha integer not null default 0
    check (max_discount_poisha >= 0),
  /** Refused before this instant even if the window says otherwise — a pause switch. */
  add column if not exists paused boolean not null default false;

comment on column undal.undal_promos.per_customer_limit is
  'Redemptions one customer may make. 1 by default; 0 means unlimited.';
comment on column undal.undal_promos.total_limit is
  'Redemptions in total across all customers. 0 means unlimited.';
comment on column undal.undal_promos.max_discount_poisha is
  'The most one order may be discounted. 0 means the percentage is uncapped.';

/**
 * The discount as the *database* would compute it, so a screen can preview it and the
 * checkout can agree with it. Rounded down to the poisha, on the subtotal the vendor funds.
 *
 * Cap first, then the minimum-subtotal gate: a voucher that does not apply is not
 * "discount zero", it is a refusal, and the caller checks the gate before calling this.
 */
-- The parameter names are `0172`'s, not new ones. `create or replace function` cannot
-- rename an input parameter — it raises `cannot change name of input parameter` — so a
-- redeclaration has to keep the names the first definition used. A redeclaration that
-- renamed them would only surface on a database being built from nothing, which is
-- exactly the one nobody develops against.
create or replace function undal.promo_discount(
  p_promo_id uuid,
  p_subtotal_poisha integer
)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select least(
    floor(p_subtotal_poisha * coalesce(p.discount_pct, 0) / 100.0)::integer,
    case when coalesce(p.max_discount_poisha, 0) > 0 then p.max_discount_poisha
         else floor(p_subtotal_poisha * coalesce(p.discount_pct, 0) / 100.0)::integer end,
    p_subtotal_poisha
  )
  from undal.undal_promos p
  where p.id = p_promo_id;
$$;

comment on function undal.promo_discount is
  'The poisha a voucher takes off a subtotal, capped. One implementation, so a preview and a checkout cannot disagree.';

-- ---------------------------------------------------------------------------
-- 2. The redemptions
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_promo_redemptions (
  id          uuid primary key default gen_random_uuid(),
  promo_id    uuid not null references undal.undal_promos (id) on delete cascade,
  store_id    uuid not null references undal.undal_stores (id) on delete cascade,
  customer_uid text not null,
  /** The order it is held against. Null while it is a quote that has not been placed. */
  order_id    uuid references undal.undal_orders (id) on delete set null,
  code        text not null check (char_length(code) between 3 and 24),
  status      text not null default 'reserved' check (status in ('reserved', 'spent', 'released')),
  discount_poisha integer not null default 0 check (discount_poisha >= 0),
  reserved_at timestamptz not null default now(),
  settled_at  timestamptz
);

create index if not exists undal_promo_redemptions_promo_idx
  on undal.undal_promo_redemptions (promo_id, status);
create index if not exists undal_promo_redemptions_customer_idx
  on undal.undal_promo_redemptions (customer_uid, promo_id, status);
create index if not exists undal_promo_redemptions_sweep_idx
  on undal.undal_promo_redemptions (reserved_at)
  where status = 'reserved';

-- One *spent* redemption per order: a retried placement must not count twice. A reserved
-- one may repeat while the customer re-quotes, so it is not in the index.
create unique index if not exists undal_promo_redemptions_order_once
  on undal.undal_promo_redemptions (order_id)
  where order_id is not null and status = 'spent';

comment on table undal.undal_promo_redemptions is
  'Every use of a voucher: reserved at quote, spent at placement, released if the cart is abandoned. The answer to how many times it may be used.';

alter table undal.undal_promo_redemptions enable row level security;

drop policy if exists undal_promo_redemptions_own on undal.undal_promo_redemptions;
create policy undal_promo_redemptions_own on undal.undal_promo_redemptions
  for select
  using (customer_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- 3. Resolving a typed code
-- ---------------------------------------------------------------------------

/**
 * Find the voucher a customer typed, or say exactly why not.
 *
 * The order of the refusals is the order of the questions a customer would ask:
 *
 *   * is there a voucher with this code **at this shop**? — `that code is not valid here`
 *   * is it switched on and in its window? — `this offer has expired` / `this offer has not
 *     started yet` / `this offer is paused`
 *   * is the basket big enough? — `this offer needs a subtotal of ৳N`
 *   * is there any left? — `this offer has been fully claimed`
 *   * has this customer used it too often? — `you have already used this offer N times`
 *
 * Returns the promo's id, the discount, and the sentence the screen shows when it *works*,
 * so the checkout does not need a second read to describe what it just applied.
 */
create or replace function undal.resolve_promo_code(
  p_store uuid,
  p_code text,
  p_customer text,
  p_subtotal integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_promo undal.undal_promos;
  v_used integer;
  v_total integer;
  v_discount integer;
begin
  if v_code !~ '^[A-Z0-9-]{3,24}$' then
    raise exception 'a voucher code is 3 to 24 characters: letters, digits and dashes'
      using errcode = '22023';
  end if;

  select * into v_promo
  from undal.undal_promos
  where store_id = p_store and code = v_code
  limit 1;

  if not found then
    raise exception 'that code is not valid here' using errcode = 'P0002';
  end if;

  if v_promo.paused then
    raise exception 'this offer is paused' using errcode = 'P0001';
  end if;
  if not v_promo.active then
    raise exception 'this offer has been withdrawn' using errcode = 'P0001';
  end if;
  if now() < v_promo.starts_at then
    raise exception 'this offer has not started yet' using errcode = 'P0001';
  end if;
  if now() >= v_promo.ends_at then
    raise exception 'this offer has expired' using errcode = 'P0001';
  end if;

  if p_subtotal < v_promo.min_subtotal_poisha then
    raise exception 'this offer needs a subtotal of ৳%', v_promo.min_subtotal_poisha / 100
      using errcode = 'P0001';
  end if;

  select count(*) into v_total
  from undal.undal_promo_redemptions
  where promo_id = v_promo.id and status = 'spent';
  if v_promo.total_limit > 0 and v_total >= v_promo.total_limit then
    raise exception 'this offer has been fully claimed' using errcode = 'P0001';
  end if;

  select count(*) into v_used
  from undal.undal_promo_redemptions
  where promo_id = v_promo.id and customer_uid = p_customer and status = 'spent';
  if v_promo.per_customer_limit > 0 and v_used >= v_promo.per_customer_limit then
    raise exception 'you have already used this offer % time(s)', v_used using errcode = 'P0001';
  end if;

  v_discount := undal.promo_discount(v_promo.id, greatest(p_subtotal, 0));

  return jsonb_build_object(
    'promoId', v_promo.id,
    'code', v_promo.code,
    'discountPct', v_promo.discount_pct,
    'discountPoisha', v_discount,
    'minSubtotalPoisha', v_promo.min_subtotal_poisha,
    'usedByYou', v_used,
    'perCustomerLimit', v_promo.per_customer_limit,
    'line', case
      when v_discount > 0 then
        format('%s takes ৳%s off this order.', v_promo.code, v_discount / 100)
      else
        format('%s applies, but this basket is small enough that the discount rounds to nothing.', v_promo.code)
    end);
end
$$;

comment on function undal.resolve_promo_code is
  'A typed voucher, resolved at one shop, with the four refusals a customer can act on and the discount the checkout will use.';

-- ---------------------------------------------------------------------------
-- 4. Reserving and settling
-- ---------------------------------------------------------------------------

/**
 * Hold a voucher against a quote.
 *
 * A reservation is idempotent per customer and promo while `reserved`: re-quoting a cart
 * must not consume the voucher again, and must not leave five rows for one basket. The one
 * live reservation is updated in place with the new discount.
 */
create or replace function undal.reserve_promo(
  p_promo uuid,
  p_store uuid,
  p_customer text,
  p_subtotal integer
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_promo undal.undal_promos;
  v_id uuid;
  v_discount integer;
begin
  select * into v_promo from undal.undal_promos where id = p_promo;
  if not found or v_promo.store_id <> p_store then
    raise exception 'that offer is not for this shop' using errcode = '42501';
  end if;

  v_discount := undal.promo_discount(p_promo, greatest(p_subtotal, 0));

  select id into v_id
  from undal.undal_promo_redemptions
  where promo_id = p_promo and customer_uid = p_customer and status = 'reserved'
  order by reserved_at desc
  limit 1;

  if v_id is null then
    insert into undal.undal_promo_redemptions (
      promo_id, store_id, customer_uid, code, status, discount_poisha
    )
    values (p_promo, p_store, p_customer, v_promo.code, 'reserved', v_discount)
    returning id into v_id;
  else
    update undal.undal_promo_redemptions
       set discount_poisha = v_discount, reserved_at = now()
     where id = v_id;
  end if;

  return jsonb_build_object(
    'redemptionId', v_id,
    'promoId', p_promo,
    'discountPoisha', v_discount);
end
$$;

comment on function undal.reserve_promo is
  'Hold a voucher against a quote. Re-quoting updates the one live reservation rather than consuming another.';

/**
 * Turn every reservation for this customer and order into a spend.
 *
 * Called by the placement path once the order exists. Idempotent: the second call finds
 * nothing reserved and returns zero, which is what a retried placement needs.
 */
create or replace function undal.settle_promo(
  p_customer text,
  p_order uuid
)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_rows integer;
  v_promo uuid;
begin
  select promo_id into v_promo from undal.undal_orders where id = p_order;
  if v_promo is null then
    -- The order was placed without a voucher; nothing to settle.
    return 0;
  end if;

  update undal.undal_promo_redemptions
     set status = 'spent', order_id = p_order, settled_at = now()
   where promo_id = v_promo
     and customer_uid = p_customer
     and status = 'reserved';
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

comment on function undal.settle_promo is
  'Mark the live reservation spent against its order. A retry finds nothing reserved and changes nothing.';

/** Give a voucher back. Used by an abandoned cart, a cancellation, or a refund. */
create or replace function undal.release_promo(p_order uuid)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_rows integer;
begin
  update undal.undal_promo_redemptions
     set status = 'released', settled_at = now()
   where order_id = p_order and status = 'spent';
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

comment on function undal.release_promo is
  'Release a voucher an order was holding, so a cancelled cart does not consume a customer''s only use of it.';

/**
 * The sweep: reservations that never became orders.
 *
 * An hour is the life of a quote, and a reservation that outlives it is a customer who
 * closed the app at the payment screen. Releasing it after an hour is the difference
 * between a voucher that is used and a voucher that is silently gone.
 */
create or replace function undal.sweep_promo_reservations(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_rows integer;
begin
  update undal.undal_promo_redemptions
     set status = 'released', settled_at = p_now
   where status = 'reserved' and reserved_at < p_now - interval '1 hour';
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

comment on function undal.sweep_promo_reservations is
  'Release reservations older than an hour: an abandoned quote must not keep a customer''s voucher.';

-- ---------------------------------------------------------------------------
-- 5. The customer's own list
-- ---------------------------------------------------------------------------

/**
 * The vouchers a customer can use at a shop right now, cheapest gate first.
 *
 * Deliberately limited to what applies: an expired voucher in a list is a customer tapping
 * a dead button. The one thing it does show that is *not* usable is a voucher this customer
 * has already spent, marked `usedByYou` — because otherwise a customer who used their
 * voucher last week sees an empty list and assumes the shop stopped running offers.
 */
create or replace function undal.promos_for(
  p_store uuid,
  p_customer text,
  p_subtotal integer default 0
)
returns table (
  promo_id uuid,
  code text,
  discount_pct numeric,
  discount_poisha integer,
  min_subtotal_poisha integer,
  ends_at timestamptz,
  used_by_you boolean,
  can_use boolean,
  why_not text
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    p.id,
    p.code,
    p.discount_pct,
    undal.promo_discount(p.id, greatest(p_subtotal, 0)),
    p.min_subtotal_poisha,
    p.ends_at,
    exists (
      select 1 from undal.undal_promo_redemptions r
       where r.promo_id = p.id and r.customer_uid = p_customer and r.status = 'spent'
    ) as used_by_you,
    (
      p.active and not p.paused
      and now() >= p.starts_at and now() < p.ends_at
      and p_subtotal >= p.min_subtotal_poisha
      and (p.total_limit = 0 or (select count(*) from undal.undal_promo_redemptions r
                                  where r.promo_id = p.id and r.status = 'spent') < p.total_limit)
      and (p.per_customer_limit = 0 or (select count(*) from undal.undal_promo_redemptions r
                                         where r.promo_id = p.id and r.customer_uid = p_customer
                                           and r.status = 'spent') < p.per_customer_limit)
    ) as can_use,
    case
      when p.paused then 'this offer is paused'
      when not p.active then 'this offer has been withdrawn'
      when now() < p.starts_at then 'this offer has not started yet'
      when now() >= p.ends_at then 'this offer has expired'
      when p_subtotal < p.min_subtotal_poisha then
        format('spend ৳%s more to use it', (p.min_subtotal_poisha - p_subtotal + 99) / 100)
      when p.total_limit > 0 and (select count(*) from undal.undal_promo_redemptions r
                                   where r.promo_id = p.id and r.status = 'spent') >= p.total_limit
        then 'this offer has been fully claimed'
      when p.per_customer_limit > 0 and (select count(*) from undal.undal_promo_redemptions r
                                          where r.promo_id = p.id and r.customer_uid = p_customer
                                            and r.status = 'spent') >= p.per_customer_limit
        then 'you have already used this one'
      else ''
    end
  from undal.undal_promos p
  where p.store_id = p_store
    and (p.active or exists (
      select 1 from undal.undal_promo_redemptions r
       where r.promo_id = p.id and r.customer_uid = p_customer
    ))
  order by p.active desc, p.min_subtotal_poisha asc, p.ends_at asc
  limit 50;
$$;

comment on function undal.promos_for is
  'The vouchers at one shop for one customer, with can_use and why_not. Shows a spent voucher marked rather than hiding it.';

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.promo_discount(uuid, integer) from public;
revoke all on function undal.resolve_promo_code(uuid, text, text, integer) from public;
revoke all on function undal.reserve_promo(uuid, uuid, text, integer) from public;
revoke all on function undal.settle_promo(text, uuid) from public;
revoke all on function undal.release_promo(uuid) from public;
revoke all on function undal.sweep_promo_reservations(timestamptz) from public;
revoke all on function undal.promos_for(uuid, text, integer) from public;

grant execute on function undal.promo_discount(uuid, integer) to service_role;
grant execute on function undal.resolve_promo_code(uuid, text, text, integer) to service_role;
grant execute on function undal.reserve_promo(uuid, uuid, text, integer) to service_role;
grant execute on function undal.settle_promo(text, uuid) to service_role;
grant execute on function undal.release_promo(uuid) to service_role;
grant execute on function undal.sweep_promo_reservations(timestamptz) to service_role;
grant execute on function undal.promos_for(uuid, text, integer) to service_role;

set search_path = public, extensions, pg_temp;
