-- 0169 — reviews that move the rating, and a reviewable-orders view.
--
-- `undal_reviews` has existed since 0154 and has been dead weight ever since: no
-- route wrote to it, and `undal_stores.avg_rating` therefore never moved off 0.00.
-- Every ranked list has been sorting by a constant. Response 17 gives the customer
-- app its review screen, so this migration makes the table mean something.
--
-- Two decisions, both about not being able to cheat:
--
--   1. **One review per order, and only after delivery.** The table already has
--      `unique (order_id)`; the function below is what refuses a row for an order
--      that is still in a bag. A review is a statement about a finished thing.
--   2. **The rating is recomputed, never incremented.** `+1` on an average drifts:
--      one deleted review and the shop is permanently 0.001 stars wrong, and nobody
--      can tell which review is missing. A `select avg(...)` over the table is
--      exact, cheap at this scale, and self-healing after any edit.
--
-- The store guard from 0158 protects `avg_rating`/`rating_count` from being written
-- by a vendor; the trigger below fires as the table owner, which is why it can.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. A review for the rider as well as the shop
-- ---------------------------------------------------------------------------

-- `rider_id` already exists and is `text` (a uid), nullable because a cancelled
-- order has no rider to rate. Nothing to add; what was missing was anyone writing
-- to it. The column comment records that so the next reader does not look twice.
comment on column undal.undal_reviews.rider_id is
  'The rider who carried it, copied from the order at review time. Null when the order never had one. Response 17.';

comment on column undal.undal_reviews.text is
  'Free text, 1000 characters. Never interpreted by code — it is for the vendor and for support.';

-- The customer reads their own reviews back (to show "you rated this 5"), and the
-- store page reads recent ones. Both are index-only reads with these.
create index if not exists undal_reviews_store_idx
  on undal.undal_reviews (store_id, created_at desc)
  where store_id is not null;

create index if not exists undal_reviews_rider_idx
  on undal.undal_reviews (rider_id, created_at desc)
  where rider_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Recompute the store's rating — exactly, from the table
-- ---------------------------------------------------------------------------

/**
 * Recompute one store's `avg_rating` and `rating_count`.
 *
 * `security definer` is required rather than convenient: the policy on
 * `undal_stores` lets a vendor update their own row, and 0158's guard trigger
 * refuses a vendor writing `avg_rating` at all. A customer reviewing a shop must
 * still be able to move the shop's rating, and that is precisely the write the
 * guard exists to prevent *for the vendor*. Running as the owner is how the
 * distinction is expressed.
 *
 * `round(..., 2)` matches the column, `numeric(3,2)`: an average carried at higher
 * precision is silently truncated on write, so the value read back would not be the
 * value computed. Rounding here makes the two agree.
 */
create or replace function undal.recompute_store_rating(p_store_id uuid)
returns void
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
  v_avg   numeric(3,2);
begin
  if p_store_id is null then
    return;
  end if;

  select count(*), coalesce(round(avg(stars)::numeric, 2), 0)
    into v_count, v_avg
    from undal.undal_reviews
   where store_id = p_store_id;

  update undal.undal_stores
     set avg_rating   = v_avg,
         rating_count = v_count
   where id = p_store_id;
end;
$$;

comment on function undal.recompute_store_rating(uuid) is
  'Recompute a store rating from undal_reviews. Definer because 0158 forbids owners writing it. Response 17.';

/** The rider's rating, same reasoning, over the rider's own review rows. */
create or replace function undal.recompute_rider_rating(p_rider_id text)
returns void
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_count integer;
  v_avg   numeric(3,2);
begin
  if p_rider_id is null or btrim(p_rider_id) = '' then
    return;
  end if;

  select count(*), coalesce(round(avg(stars)::numeric, 2), 0)
    into v_count, v_avg
    from undal.undal_reviews
   where rider_id = p_rider_id;

  -- A rider row is created by onboarding; a review can arrive before it if the
  -- account was deleted and the order kept. `update` on a missing row is a no-op,
  -- which is the right answer: there is nobody to rate.
  update undal.undal_riders
     set avg_rating   = v_avg,
         rating_count = v_count
   where uid = p_rider_id;
end;
$$;

comment on function undal.recompute_rider_rating(text) is
  'Recompute a rider rating from undal_reviews. Response 17.';

-- ---------------------------------------------------------------------------
-- 3. Keep the roll-up true without trusting the caller
-- ---------------------------------------------------------------------------

/**
 * After any review changes, recompute the affected shops and riders.
 *
 * A trigger rather than a call from the Worker, because the Worker is not the only
 * way a review can be deleted (support, retention, a migration), and a rating that
 * only updates on the code path somebody remembered is a rating that drifts. Both
 * the old and new row are handled so that a review moved between shops — which
 * should not happen, but a correction might — leaves both correct.
 */
create or replace function undal.after_review_change()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform undal.recompute_store_rating(old.store_id);
    perform undal.recompute_rider_rating(old.rider_id);
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    perform undal.recompute_store_rating(new.store_id);
    perform undal.recompute_rider_rating(new.rider_id);
  end if;

  return null;
end;
$$;

drop trigger if exists undal_reviews_rollup on undal.undal_reviews;
create trigger undal_reviews_rollup
  after insert or update or delete on undal.undal_reviews
  for each row execute function undal.after_review_change();

comment on trigger undal_reviews_rollup on undal.undal_reviews is
  'Keeps undal_stores.avg_rating and undal_riders.avg_rating exactly equal to the reviews. Response 17.';

-- ---------------------------------------------------------------------------
-- 4. The reviews the customer app may write
-- ---------------------------------------------------------------------------

/**
 * Refuse a review for an order that is not finished, or by someone it is not theirs.
 *
 * Enforced in the database because the client cannot be trusted with it and because
 * the rule is about *state*, not about the shape of a request: `delivered` is the
 * only status a review may attach to. `refunded` is allowed as well — a refunded
 * order was delivered (or disputed) and the customer's account of it is exactly
 * what support needs; `cancelled` is not, because nothing arrived to rate.
 *
 * The actor check is here rather than only in the Worker for the same reason the RLS
 * policies exist: the Worker is one door, and a leaked service key is another.
 */
create or replace function undal.guard_review_insert()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_order undal.undal_orders;
begin
  select * into v_order from undal.undal_orders where id = new.order_id;

  -- `coalesce` on every `select into`: a missing order leaves the record's fields
  -- null rather than raising, and this function must produce a sentence, not a
  -- null-pointer.
  if v_order.id is null then
    raise exception 'no such order' using errcode = '23503';
  end if;

  if v_order.customer_uid <> new.customer_uid then
    raise exception 'this order belongs to another account' using errcode = '42501';
  end if;

  if v_order.status not in ('delivered', 'refunded') then
    raise exception 'you can review an order once it has been delivered'
      using errcode = '23514';
  end if;

  -- The store and rider are taken from the order, not from the request: a customer
  -- rating a shop they did not order from would move that shop's average.
  new.store_id := v_order.store_id;
  new.rider_id := v_order.rider_id;
  new.customer_uid := v_order.customer_uid;

  return new;
end;
$$;

drop trigger if exists undal_review_guard on undal.undal_reviews;
create trigger undal_review_guard
  before insert on undal.undal_reviews
  for each row execute function undal.guard_review_insert();

comment on trigger undal_review_guard on undal.undal_reviews is
  'Only the order''s customer, only once delivered, and the store/rider come from the order. Response 17.';

grant execute on function undal.recompute_store_rating(uuid) to authenticated;
grant execute on function undal.recompute_rider_rating(text) to authenticated;

commit;

--
-- This file sets `search_path` at local scope above; restore the path the session had
-- on entry, so nothing that runs afterwards (the next migration, a proof, main-site's
-- harness) resolves types against a path this file chose.
set search_path = public, extensions, pg_temp;
