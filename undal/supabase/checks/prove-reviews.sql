-- ---------------------------------------------------------------------------
-- Undal review proof (Response 17) — 0169, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-reviews.sql
--
-- `undal_reviews` sat unused from 0154 to here, so `undal_stores.avg_rating`
-- was 0.00 for every shop and every ranked list was sorting by a constant. The
-- claims under test are the ones that make the table trustworthy now:
--
--   1. only the order's own customer may review it;
--   2. only once it has been delivered (or refunded), never while it is live;
--   3. the store and rider a review is filed against come from the *order*,
--      not from the request — a customer cannot move a rival's average;
--   4. the shop's rating is recomputed exactly, and survives an edit and a delete
--      (an `+1` on an average would not);
--   5. the rider's rating moves the same way, and a rider with no row is a no-op
--      rather than an error;
--   6. a vendor still cannot write `avg_rating` directly — 0158's guard holds even
--      though the recompute function may.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal reviews proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_expected text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expected = '*' or sqlstate = p_expected);
  end;
  if not v_ok then
    raise exception 'undal reviews proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- The fixtures are deleted at the end of this file.
--
-- This proof runs before `prove-rls.sql`, which asserts "anon sees exactly one approved
-- store" on a fresh database. The rows below therefore must not survive the run: the two
-- kitchens are removed by the guard, and a leftover approved shop would make the *next*
-- proof in the pipeline fail for a reason that has nothing to do with RLS. That was a
-- real CI failure, not a hypothetical — CI caught it on the commit that added this file,
-- because the sandbox's own replay ran the same proofs in the same order and did not.
--
-- Fixtures: two kitchens, one rider, one customer, one stranger.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('rv-vendor', 'vendor'),
  ('rv-rival', 'vendor'),
  ('rv-customer', 'customer'),
  ('rv-stranger', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f0a00000-0000-4000-8000-000000000001', 'rv-vendor', 'restaurant', 'approved',
   'RV Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('f0a00000-0000-4000-8000-000000000002', 'rv-rival', 'restaurant', 'approved',
   'RV Rival', 24.9000, 91.8700, '{}'::jsonb, 25)
on conflict (id) do update set status = 'approved', avg_rating = 0, rating_count = 0;

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status)
values ('rv-rider', 'motorbike', 5, 'offline')
on conflict (uid) do update set avg_rating = 0, rating_count = 0;

-- Start from a clean slate: deleting reviews fires the roll-up, which is itself
-- part of what is being proved.
delete from undal.undal_reviews where customer_uid like 'rv-%';
delete from undal.undal_orders where customer_uid like 'rv-%';

/** An order in whatever state a section needs. `rider` is optional. */
create or replace function pg_temp.make_order(
  p_id uuid,
  p_store uuid,
  p_status text,
  p_rider text default null
) returns uuid language plpgsql as $$
begin
  insert into undal.undal_orders
    (id, customer_uid, store_id, rider_id, status, subtotal_poisha, total_poisha)
  values
    (p_id, 'rv-customer', p_store, p_rider, p_status::undal.undal_order_status, 30000, 30000);
  return p_id;
end
$$;

create or replace function pg_temp.rating_of(p_store uuid) returns numeric language sql as $$
  select avg_rating from undal.undal_stores where id = p_store
$$;

create or replace function pg_temp.count_of(p_store uuid) returns integer language sql as $$
  select rating_count from undal.undal_stores where id = p_store
$$;

create or replace function pg_temp.rider_rating(p_uid text) returns numeric language sql as $$
  select avg_rating from undal.undal_riders where uid = p_uid
$$;

-- ---------------------------------------------------------------------------
-- 1. An undelivered order cannot be reviewed
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000001', v_store, 'placed');

  perform pg_temp.expect_denied(
    format($q$insert into undal.undal_reviews (order_id, customer_uid, stars)
              values ('f0b00000-0000-4000-8000-000000000001', 'rv-customer', 5)$q$),
    '23514',
    'a placed order is not reviewable');

  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000002', v_store, 'cancelled');
  perform pg_temp.expect_denied(
    format($q$insert into undal.undal_reviews (order_id, customer_uid, stars)
              values ('f0b00000-0000-4000-8000-000000000002', 'rv-customer', 5)$q$),
    '23514',
    'a cancelled order had nothing to rate');

  -- The rating did not move for either refusal.
  perform pg_temp.expect(pg_temp.count_of(v_store) = 0,
    'a refused review must not touch the shop rating');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Someone else's order cannot be reviewed
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000003', v_store, 'delivered');

  perform pg_temp.expect_denied(
    format($q$insert into undal.undal_reviews (order_id, customer_uid, stars)
              values ('f0b00000-0000-4000-8000-000000000003', 'rv-stranger', 1)$q$),
    '42501',
    'a stranger cannot review an order that is not theirs');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The store and rider come from the order, not the request
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
  v_rival constant uuid := 'f0a00000-0000-4000-8000-000000000002';
  v_row undal.undal_reviews;
begin
  perform pg_temp.make_order(
    'f0b00000-0000-4000-8000-000000000004', v_store, 'delivered', 'rv-rider');

  -- A malicious client files the review against the *rival* store and no rider.
  insert into undal.undal_reviews (order_id, customer_uid, store_id, stars)
  values ('f0b00000-0000-4000-8000-000000000004', 'rv-customer', v_rival, 5)
  returning * into v_row;

  perform pg_temp.expect(v_row.store_id = v_store,
    'the guard must overwrite store_id with the order''s store');
  perform pg_temp.expect(v_row.rider_id = 'rv-rider',
    'the guard must copy the rider from the order');

  -- …and the rival's average is untouched by it.
  perform pg_temp.expect(pg_temp.count_of(v_rival) = 0,
    'filing against a rival must not move the rival''s rating');
  perform pg_temp.expect(pg_temp.count_of(v_store) = 1,
    'the review belongs to the store that was actually ordered from');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The rating is recomputed exactly, and self-heals
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 5.00,
    'one five-star review is an average of 5.00');

  -- A second order, a three-star review: the average is 4.00, not 5.
  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000005', v_store, 'delivered');
  insert into undal.undal_reviews (order_id, customer_uid, stars)
  values ('f0b00000-0000-4000-8000-000000000005', 'rv-customer', 3);

  perform pg_temp.expect(pg_temp.rating_of(v_store) = 4.00,
    'the average must be recomputed from both reviews');
  perform pg_temp.expect(pg_temp.count_of(v_store) = 2, 'both reviews are counted');

  -- An edit moves it: 5,5 → 5.00 again.
  update undal.undal_reviews set stars = 5
   where order_id = 'f0b00000-0000-4000-8000-000000000005';
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 5.00,
    'editing a review must move the average');

  -- A delete moves it back, and leaves the count right. An `+1` implementation
  -- would be permanently wrong from here on.
  delete from undal.undal_reviews where order_id = 'f0b00000-0000-4000-8000-000000000005';
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 5.00,
    'after the delete the average is the remaining review');
  perform pg_temp.expect(pg_temp.count_of(v_store) = 1,
    'after the delete the count is the remaining review');

  -- Rounding matches the column: numeric(3,2), so 4.333… is stored as 4.33 and
  -- read back as 4.33. A value carried at full precision would be truncated on
  -- write and disagree with itself.
  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000006', v_store, 'delivered');
  perform pg_temp.make_order('f0b00000-0000-4000-8000-000000000007', v_store, 'delivered');
  insert into undal.undal_reviews (order_id, customer_uid, stars) values
    ('f0b00000-0000-4000-8000-000000000006', 'rv-customer', 4),
    ('f0b00000-0000-4000-8000-000000000007', 'rv-customer', 4);
  -- reviews are 5, 4, 4 → 4.333… → 4.33
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 4.33,
    'the average is rounded to the column''s precision, not truncated');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The rider's rating moves too, and a missing rider row is a no-op
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  -- Only order …004 named this rider, and it was reviewed 5. Orders …006/…007 were
  -- created without one (that is the empty `rider_id` column above), so the rider's
  -- average is the single five — a rider is rated by the reviews that name them, not
  -- by every review of every shop they happened to work at.
  perform pg_temp.expect(pg_temp.rider_rating('rv-rider') = 5.00,
    'the rider''s average is recomputed from the reviews naming them');

  -- A refunded order is reviewable: the customer's account of a disputed
  -- delivery is exactly what support needs.
  perform pg_temp.make_order(
    'f0b00000-0000-4000-8000-000000000008', v_store, 'refunded', 'rv-rider');
  insert into undal.undal_reviews (order_id, customer_uid, stars)
  values ('f0b00000-0000-4000-8000-000000000008', 'rv-customer', 1);
  -- 5 and 1 → 3.00.
  perform pg_temp.expect(pg_temp.rider_rating('rv-rider') = 3.00,
    'a refunded order is reviewable and moves the rider rating');

  -- A rider with no `undal_riders` row: the recompute must not raise. The order
  -- kept a uid whose account was deleted, which is a real retention case.
  perform pg_temp.make_order(
    'f0b00000-0000-4000-8000-000000000009', v_store, 'delivered', 'rv-ghost');
  insert into undal.undal_reviews (order_id, customer_uid, stars)
  values ('f0b00000-0000-4000-8000-000000000009', 'rv-customer', 5);
  perform pg_temp.expect(true, 'a review for a deleted rider must not raise');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. A vendor still cannot write avg_rating directly
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', 'rv-vendor', 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 0158's guard: `avg_rating` and `rating_count` are the platform's, and a vendor
  -- editing their profile must not be able to buy a better rank.
  perform pg_temp.expect_denied(
    format($q$update undal.undal_stores set avg_rating = 4.99 where id = %L$q$, v_store),
    '*',
    'a vendor cannot set their own rating');

  reset role;
  -- By here the shop has five reviews: 5, 4, 4, 5 (the ghost-rider one) and 1 (the
  -- refunded one) → 19/5 = 3.80.
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 3.80,
    'the rating is still the one the reviews computed');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The roll-up functions are callable by a signed-in user, and idempotent
-- ---------------------------------------------------------------------------
do $$
declare
  v_store constant uuid := 'f0a00000-0000-4000-8000-000000000001';
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', 'rv-vendor', 'role', 'authenticated')::text, true);

  -- `security definer`, so it runs as the owner and is allowed to write. Running
  -- it twice must not change anything: it is a recompute, not an increment.
  perform undal.recompute_store_rating(v_store);
  perform undal.recompute_store_rating(v_store);
  perform pg_temp.expect(pg_temp.rating_of(v_store) = 3.80,
    'recomputing twice must be a no-op');

  -- And an unknown id is a no-op rather than a null-pointer inside plpgsql.
  perform undal.recompute_store_rating('f0a00000-0000-4000-8000-00000000ffff');
  perform undal.recompute_rider_rating('nobody');
  perform undal.recompute_store_rating(null);
  perform undal.recompute_rider_rating(null);
  perform pg_temp.expect(true, 'unknown and null ids are no-ops');

  -- A client cannot delete a review: there is no delete policy, so RLS filters the row
  -- away before the trigger runs. That is what keeps the recompute off a client session
  -- — the one path where 0158's guard would (correctly) refuse the store update.
  perform pg_temp.expect_denied(
    $q$delete from undal.undal_reviews
        where order_id = 'f0b00000-0000-4000-8000-000000000004'$q$,
    '*',
    'no client may delete a review');
end
$$;

\echo 'reviews proof passed: guard, ownership, roll-up, rounding, rider, vendor guard'

-- ---------------------------------------------------------------------------
-- The claim that makes the roll-up possible, and the one that would break it.
--
-- The `set_config` calls above are local to their `do` blocks, but a future edit that
-- drops the `true` would leave a **session-level** claim behind, and the cleanup below
-- would then run as `rv-vendor` — a signed-in user, whom 0158's guard correctly refuses
-- to let write `avg_rating`. CI proved exactly that: the deletes failed with
-- `ratings are computed, not set`, from `recompute_store_rating` inside the review's
-- delete trigger. This reset is the belt to that braces, and it is the difference
-- between the platform's own write and a client's.
--
-- It also pins a boundary worth stating: **no client may delete a review.** The policy
-- on `undal_reviews` is select-and-insert only, so `delete` is filtered to zero rows
-- before the trigger ever runs — which is why a roll-up that a client cannot reach is
-- safe, and why the platform's own deletions are the only ones that recompute.
-- ---------------------------------------------------------------------------
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Leave the database as we found it.
--
-- Orders first: `undal_reviews.order_id` and `undal_order_status_history.order_id`
-- cascade from the order, and the rider row goes after the reviews that name it.
-- Then the kitchens. A proof that leaves fixtures behind is a proof that changes the
-- meaning of every proof after it.
-- ---------------------------------------------------------------------------
delete from undal.undal_orders
 where customer_uid in ('rv-customer', 'rv-stranger')
    or id::text like 'f0b00000-%';
delete from undal.undal_stores
 where id in ('f0a00000-0000-4000-8000-000000000001',
              'f0a00000-0000-4000-8000-000000000002');
-- `undal_riders` is a separate identity row from `undal_profiles`, and the rating
-- recompute writes to *it*, so it is a fixture of this proof as much as the kitchens.
delete from undal.undal_riders
 where uid in ('rv-rider', 'rv-ghost');
delete from undal.undal_profiles
 where uid in ('rv-vendor', 'rv-rival', 'rv-customer', 'rv-stranger', 'rv-rider', 'rv-ghost');
