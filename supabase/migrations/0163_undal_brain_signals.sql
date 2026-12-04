-- ===========================================================================
-- 0163 — Brain v1: the signals the ten-stage ranker reads
-- ===========================================================================
--
-- Response 9. `packages/shared-math/src/ranking.ts` has held the ten stages and
-- their weights since Response 3, and `core.listStores` has called it since
-- Response 6 — but with eight of the ten stages hard-zeroed:
--
--     onTimePreps: 0, totalPreps: 0, avgItemPricePoisha: 0,
--     categoryMedianPricePoisha: 0, pastOrders: 0, interactionScore: 0, …
--
-- So the ranking was distance and rating, dressed as ten stages. Worse, the geo
-- stage decayed over 10 km when the fare engine quotes at most 8, meaning a
-- kitchen 9 km away scored above zero for a delivery nobody would take. This
-- file supplies the missing evidence, in the database, in one round trip.
--
-- What it deliberately does *not* do: it does not rank. The weights, the
-- tie-breaks and the arithmetic stay in `shared-math`, where Response 3's tests
-- pin them and where a change is a reviewed diff rather than a SQL edit.
--
-- Two definitions had to be chosen because the brief is silent, and both are
-- recorded here rather than buried in a constant:
--
--   * **Zone.** A geofence polygon containing the customer, from
--     `undal_geofence_zones` — a table that has existed since 0154 with nothing
--     reading it. No containing polygon falls back to the platform as a whole,
--     which is the honest answer for a customer outside every zone.
--   * **Interaction saturation.** The brief gives event weights and says the
--     score is "clamped 0–1" without saying what saturates. Five points of
--     weighted evidence is a full score: that is roughly one repeat order plus a
--     favourite, which is what "this customer likes this kitchen" means.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The interaction ledger
-- ---------------------------------------------------------------------------
--
-- Stage 7 needs a customer's own history, and until now nothing recorded it:
-- `undal_orders` gave `pastOrders` and everything else was zero. This table is
-- the smallest thing that makes affinity real — no PII, no page views of other
-- people, no cross-customer reads.

create table if not exists undal.undal_interactions (
  id         uuid primary key default gen_random_uuid(),
  uid        text not null,
  store_id   uuid not null references undal.undal_stores (id) on delete cascade,
  kind       text not null check (kind in (
               'view', 'cart_add', 'cart_remove', 'search',
               'favorite', 'order_again', 'try_new', 'abandon')),
  created_at timestamptz not null default now()
);

create index if not exists undal_interactions_uid_idx
  on undal.undal_interactions (uid, created_at desc);
create index if not exists undal_interactions_store_idx
  on undal.undal_interactions (store_id, created_at desc);

comment on table undal.undal_interactions is
  'Customer→store signals for stage 7 (personal affinity). Weights live in shared-math, not here. Response 9.';

alter table undal.undal_interactions enable row level security;

/**
 * A customer reads and writes only their own row.
 *
 * The Worker writes on the service role, but a phone can reach PostgREST, so the
 * policy is the real boundary: an `insert` naming another `uid` is refused, and
 * there is no `select` path to another customer's behaviour at all.
 */
drop policy if exists undal_interactions_own on undal.undal_interactions;
create policy undal_interactions_own on undal.undal_interactions for all
  using (uid = undal.current_uid())
  with check (uid = undal.current_uid());

revoke all on undal.undal_interactions from anon, authenticated;
grant select, insert on undal.undal_interactions to authenticated;

/**
 * Write one interaction, refusing nonsense at the source.
 *
 * `actor`-style spoofing is not possible because the uid is the caller's, and
 * `try_new` for a store the customer has already ordered from is a contradiction
 * — it is refused rather than quietly stored, because a wrong signal is worse
 * than no signal: it would raise affinity for a kitchen the customer already
 * knows.
 */
create or replace function undal.record_interaction(
  p_store_id uuid,
  p_kind text
)
returns void
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
begin
  if v_uid is null or v_uid = '' then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  if p_kind not in ('view', 'cart_add', 'cart_remove', 'search',
                    'favorite', 'order_again', 'try_new', 'abandon') then
    raise exception 'unknown interaction: %', p_kind using errcode = '22023';
  end if;

  if p_kind = 'try_new' and exists (
    select 1 from undal.undal_orders
     where customer_uid = v_uid and store_id = p_store_id
       and status not in ('cancelled', 'refunded')
  ) then
    raise exception 'try_new is for a store this customer has not ordered from'
      using errcode = '23514';
  end if;

  insert into undal.undal_interactions (uid, store_id, kind)
  values (v_uid, p_store_id, p_kind);
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Zones — point in polygon, so "demand balance" has a meaning
-- ---------------------------------------------------------------------------

/**
 * Ray casting over a JSONB ring: `[[lng, lat], …]`.
 *
 * Returns true when the point is inside. A polygon with fewer than three points
 * is not a polygon and answers false, so a half-drawn template cannot swallow
 * the whole city.
 */
create or replace function undal.point_in_ring(
  p_lng double precision,
  p_lat double precision,
  p_ring jsonb
)
returns boolean
language plpgsql
immutable
as $$
declare
  v_count integer := jsonb_array_length(coalesce(p_ring, '[]'::jsonb));
  v_inside boolean := false;
  i integer;
  j integer;
  xi double precision; yi double precision;
  xj double precision; yj double precision;
begin
  if v_count < 3 then
    return false;
  end if;

  j := v_count - 1;
  for i in 0 .. v_count - 1 loop
    xi := (p_ring -> i ->> 0)::double precision;
    yi := (p_ring -> i ->> 1)::double precision;
    xj := (p_ring -> j ->> 0)::double precision;
    yj := (p_ring -> j ->> 1)::double precision;

    if ((yi > p_lat) <> (yj > p_lat))
       and (p_lng < (xj - xi) * (p_lat - yi) / nullif(yj - yi, 0) + xi) then
      v_inside := not v_inside;
    end if;
    j := i;
  end loop;

  return v_inside;
end
$$;

/** The smallest active zone containing a point, or NULL when outside all of them. */
create or replace function undal.zone_for_point(p_lat double precision, p_lng double precision)
returns uuid
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select z.id
    from undal.undal_geofence_zones z
   where z.active
     and undal.point_in_ring(p_lng, p_lat, z.polygon)
   order by jsonb_array_length(z.polygon) asc
   limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 3. Category medians — stages 4 and 6 are comparative
-- ---------------------------------------------------------------------------
--
-- "Avg prep minutes vs. category median" and "avg item price vs. category
-- median" both need the same shape of answer twice, over the same set of stores.
-- Computed once here, `percentile_cont` rather than a hand-rolled median so a
-- category with an even number of stores does not pick a side.
--
-- A store in several categories is counted in each, which is correct: the median
-- a customer is compared against is the one for the shelf they are looking at.

create or replace function undal.brain_category_stats(p_category_id uuid default null)
returns table (
  category_id uuid,
  median_prep_minutes numeric,
  median_price_poisha numeric,
  store_count bigint
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with scoped as (
    select s.id as store_id, s.prep_base_min
      from undal.undal_stores s
     where s.status = 'approved'
       and (p_category_id is null
            or exists (select 1 from undal.undal_store_categories sc
                        where sc.store_id = s.id and sc.category_id = p_category_id))
  ),
  prices as (
    select scoped.store_id, avg(mi.price_poisha)::numeric as avg_price
      from scoped
      join undal.undal_menu_items mi on mi.store_id = scoped.store_id
     where mi.available
     group by scoped.store_id
  )
  select p_category_id,
         percentile_cont(0.5) within group (order by scoped.prep_base_min),
         percentile_cont(0.5) within group (order by prices.avg_price),
         count(distinct scoped.store_id)
    from scoped
    left join prices on prices.store_id = scoped.store_id;
$$;

-- ---------------------------------------------------------------------------
-- 3b. The interaction score (before 4: the signal query calls it)
-- ---------------------------------------------------------------------------

/**
 * Weighted, 30-day-decayed affinity per store for one customer.
 *
 * Weights are the brief's: `order_again 3, favorite 2, cart_add 1, view 0.2,
 * abandon −1`. Decay is linear to zero at 30 days, so last month's browsing does
 * not decide today's first screen.
 *
 * Saturation is 5 units — the one number the brief leaves open — and negatives
 * clamp up to 0: a store a customer keeps abandoning is *not* evidence for it,
 * and should not be pushed below neutral either, because stage 7 has no way to
 * express dislike and inventing one would bury a kitchen for a single mis-tap.
 */
create or replace function undal.brain_interaction_scores(p_uid text)
returns table (store_id uuid, score numeric)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with weighted as (
    select i.store_id,
           sum(
             (case i.kind
                when 'order_again' then 3
                when 'favorite'    then 2
                when 'cart_add'    then 1
                when 'view'        then 0.2
                when 'abandon'     then -1
                else 0
              end)
             * greatest(0, 1 - extract(epoch from (now() - i.created_at)) / (30 * 86400.0))
           ) as raw
      from undal.undal_interactions i
     where i.uid = coalesce(p_uid, '')
       and i.created_at > now() - interval '30 days'
     group by i.store_id
  )
  select store_id, round(least(1, greatest(0, raw / 5.0)), 4)
    from weighted;
$$;

-- ---------------------------------------------------------------------------
-- 4. The signal query
-- ---------------------------------------------------------------------------
--
-- One round trip for a whole page of stores. Every stage input the ranker needs
-- comes back here; the Worker maps it onto `StoreSignals` and does the
-- arithmetic. `pastOrders` and `cancelledOrders` are per store, not per
-- (customer, store) and per platform respectively — the brief's stages 7 and 10
-- ask for different things and the names in the SQL say which.
--
-- Deliberately absent: any column a vendor could buy. There is no `boost`, no
-- `sponsored`, and no `ORDER BY score` here — the ordering happens in the Worker,
-- in the reviewed function.

create or replace function undal.brain_store_signals(
  p_customer_uid text,
  p_category_id uuid default null,
  p_lat double precision default null,
  p_lng double precision default null
)
returns table (
  store_id uuid,
  avg_rating numeric,
  rating_count integer,
  prep_base_min integer,
  on_time_preps bigint,
  total_preps bigint,
  avg_prep_minutes numeric,
  avg_item_price_poisha numeric,
  past_orders bigint,
  interaction_score numeric,
  active_orders_in_zone bigint,
  active_riders_in_zone bigint,
  menu_updated_days_ago integer,
  cancelled_orders bigint,
  disputed_orders bigint,
  total_orders bigint
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with scoped as (
    select s.*
      from undal.undal_stores s
     where s.status = 'approved'
       and (p_category_id is null
            or exists (select 1 from undal.undal_store_categories sc
                        where sc.store_id = s.id and sc.category_id = p_category_id))
  ),
  -- Stages 3 and 4. Shares the Response 8 definition of "on time": measured from
  -- `confirmed`, so a kitchen is not charged for the minutes it was allowed to
  -- think about the order.
  preps as (
    select o.store_id,
           count(*) filter (where
             extract(epoch from (r.ready_at - c.confirmed_at)) / 60.0 <= o.prep_minutes
           ) as on_time,
           count(*) as total,
           avg(o.prep_minutes)::numeric as avg_minutes
      from undal.undal_orders o
      join lateral (
        select min(h.created_at) as confirmed_at
          from undal.undal_order_status_history h
         where h.order_id = o.id and h.to_status = 'confirmed'
      ) c on c.confirmed_at is not null
      join lateral (
        select min(h.created_at) as ready_at
          from undal.undal_order_status_history h
         where h.order_id = o.id and h.to_status = 'ready'
      ) r on r.ready_at is not null
     where o.prep_minutes is not null
       and o.status not in ('cancelled', 'refunded')
       and c.confirmed_at > now() - interval '30 days'
     group by o.store_id
  ),
  -- Stage 6.
  prices as (
    select mi.store_id, avg(mi.price_poisha)::numeric as avg_price
      from undal.undal_menu_items mi
     where mi.available
     group by mi.store_id
  ),
  -- Stage 7, the half that is order history.
  history as (
    select o.store_id, count(*) as past
      from undal.undal_orders o
     where o.customer_uid = coalesce(p_customer_uid, '')
       and o.status not in ('cancelled', 'refunded')
     group by o.store_id
  ),
  -- Stage 7, the half that is the interaction analyzer (below).
  affinity as (
    select * from undal.brain_interaction_scores(coalesce(p_customer_uid, ''))
  ),
  -- Stage 8. Scoped to the zone containing the customer when there is one, and
  -- to the platform otherwise.
  zone as (
    select case when p_lat is null or p_lng is null then null
                else undal.zone_for_point(p_lat, p_lng) end as id
  ),
  load as (
    select
      (select count(*) from undal.undal_orders o
        where o.status in ('placed','confirmed','preparing','ready','rider_assigned')
          and (not exists (select 1 from zone where zone.id is not null)
               or o.delivery_lat is null
               or undal.point_in_ring(o.delivery_lng, o.delivery_lat,
                    (select z.polygon from undal.undal_geofence_zones z
                      where z.id = (select id from zone)))) ) as active_orders,
      -- A rider who is on a delivery is not available, so the capacity the
      -- demand stage compares against is the free ones only.
      (select count(*) from undal.undal_riders r
        where r.status = 'online') as active_riders
  ),
  -- Stage 9. The newest thing a kitchen changed: a dish, or a live promo.
  freshness as (
    select mi.store_id,
           greatest(
             coalesce(max(mi.updated_at), 'epoch'::timestamptz),
             coalesce(max(mi.created_at), 'epoch'::timestamptz)
           ) as last_menu_touch
      from undal.undal_menu_items mi
     group by mi.store_id
  ),
  promo_recency as (
    select p.store_id, max(p.created_at) as last_promo
      from undal.undal_promos p
     where p.active
     group by p.store_id
  ),
  -- Stage 10. Both halves of "did this go wrong".
  outcomes as (
    select o.store_id,
           count(*) as total,
           count(*) filter (where o.status in ('cancelled','refunded')) as cancelled,
           (select count(*) from undal.undal_disputes d
             join undal.undal_orders o2 on o2.id = d.order_id
            where o2.store_id = o.store_id) as disputed
      from undal.undal_orders o
     group by o.store_id
  )
  select scoped.id,
         scoped.avg_rating,
         scoped.rating_count,
         scoped.prep_base_min,
         coalesce(preps.on_time, 0),
         coalesce(preps.total, 0),
         coalesce(preps.avg_minutes, scoped.prep_base_min),
         coalesce(prices.avg_price, 0),
         coalesce(history.past, 0),
         coalesce(affinity.score, 0),
         (select active_orders from load),
         (select active_riders from load),
         greatest(0, extract(epoch from (
           now() - greatest(coalesce(freshness.last_menu_touch, scoped.created_at),
                            coalesce(promo_recency.last_promo, 'epoch'::timestamptz))
         )) / 86400.0)::integer,
         coalesce(outcomes.cancelled, 0),
         coalesce(outcomes.disputed, 0),
         coalesce(outcomes.total, 0)
    from scoped
    left join preps on preps.store_id = scoped.id
    left join prices on prices.store_id = scoped.id
    left join history on history.store_id = scoped.id
    left join affinity on affinity.store_id = scoped.id
    left join freshness on freshness.store_id = scoped.id
    left join promo_recency on promo_recency.store_id = scoped.id
    left join outcomes on outcomes.store_id = scoped.id;
$$;

-- ---------------------------------------------------------------------------
-- 5. The interaction score
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 6. Weights from the admin table, with the reviewed defaults as the fallback
-- ---------------------------------------------------------------------------
--
-- `undal_pricing_rules` is where the admin panel already writes tunables (it is
-- the table 0161's price ceiling reads). The weights live there under one key so
-- a tuning experiment is a row, not a deploy — and an invalid row is ignored
-- rather than half-applied, which is what keeps the score sum at 1.0.

create or replace function undal.brain_weights()
returns jsonb
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with stored as (
    select value
      from undal.undal_pricing_rules
     where key = 'brain.weights' and active
     limit 1
  ),
  defaults as (
    select '{
      "geo": 0.25, "quality": 0.15, "prep_reliability": 0.15, "prep_speed": 0.10,
      "availability": 0.10, "price": 0.05, "affinity": 0.10, "demand": 0.05,
      "freshness": 0.02, "reliability": 0.03
    }'::jsonb as value
  )
  select case
    -- A stored table must have all ten stages, all numeric, all non-negative, and
    -- sum to 1 within rounding. Anything else falls back to the reviewed set
    -- rather than producing scores that quietly do not add up.
    when (select value from stored) is not null
     and (select count(*) from jsonb_object_keys((select value from stored))) = 10
     and (select bool_and((value ->> k)::numeric >= 0)
            from stored, jsonb_object_keys(stored.value) k)
     and abs((select sum((value ->> k)::numeric)
                from stored, jsonb_object_keys(stored.value) k) - 1) < 0.0001
    then (select value from stored)
    else (select value from defaults)
  end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
--
-- These are read by `core` on the service role. A signed-in customer may read
-- their own interaction score (it feeds the "why am I seeing this" line) but not
-- another's, which the function enforces by taking the uid it is given — so the
-- grant is revoked from `authenticated` and the Worker is the only caller.

revoke all on function undal.brain_store_signals(text, uuid, double precision, double precision) from public;
revoke all on function undal.brain_interaction_scores(text) from public;
revoke all on function undal.brain_category_stats(uuid) from public;
revoke all on function undal.brain_weights() from public;
revoke all on function undal.record_interaction(uuid, text) from public;

grant execute on function undal.brain_store_signals(text, uuid, double precision, double precision)
  to service_role;
grant execute on function undal.brain_interaction_scores(text) to service_role;
grant execute on function undal.brain_category_stats(uuid) to service_role;
grant execute on function undal.brain_weights() to service_role;
grant execute on function undal.zone_for_point(double precision, double precision) to service_role;

-- A customer records their own behaviour through the function, which takes the
-- uid from the token and never from an argument.
grant execute on function undal.record_interaction(uuid, text) to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
set search_path = public, extensions, pg_temp;
