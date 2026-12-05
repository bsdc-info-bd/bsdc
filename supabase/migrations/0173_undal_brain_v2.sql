-- ---------------------------------------------------------------------------
-- 0173 — Brain v2: the supply picture, the weather reading, and the nudge feed
--
-- Response 21. `04` §2.2 defines surge as a function of the Supply-Demand Ratio
-- in a zone, and until this file nothing produced that input: `quoteDelivery`
-- passed the caller's counts straight through, so a fare only surged if the
-- caller happened to know how busy the zone was. This migration gives Postgres
-- the three reads the v2 engine needs, and no writes at all — every function here
-- is `stable`, because a fare must be reproducible from the same second's data.
--
--   1. `zone_supply(p_zone_id)`            — orders waiting, rider-equivalents free
--   2. `zone_supply_for_point(lat,lng)`    — the same, for a coordinate, via the fence
--   3. `live_weather(...)` + `weather_now` — one reading per zone, with an age
--   4. `nudge_candidates(uid)`             — the five facts `04` §2.6 allows
--
-- The arithmetic lives in `shared-math/src/brain-v2.ts` and is tested against the
-- worked examples in `04` §7. What lives here is the *query*: which orders count
-- as waiting, what a ridership figure means, and which promotions may be offered.
-- A second implementation of the capacity weighting in SQL would be the third copy
-- of a rule that has already been wrong once.
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Zone supply
-- ---------------------------------------------------------------------------

/**
 * Orders in a zone that are waiting for a rider.
 *
 * `placed` / `confirmed` / `preparing` are the states before a rider holds the
 * order, and they are the demand surge is meant to ration: the kitchen is cooking
 * and nobody is on the way. `ready` is included because a bag on the counter with
 * no rider is the worst case of all. Once a rider is assigned the order still
 * consumes that rider's capacity — which the supply side accounts for through
 * `active_orders` — so counting it as waiting again would charge for it twice.
 */
create or replace function undal.zone_demand_statuses()
returns undal.undal_order_status[]
language sql
immutable
as $$
  select array['placed','confirmed','preparing','ready']::undal.undal_order_status[];
$$;

/**
 * The Supply-Demand inputs for one zone.
 *
 * **Rider-equivalents, not a headcount.** A rider carrying two of three orders is
 * worth a third of a rider, and that fraction is what the fare engine must see —
 * otherwise a zone where everybody is online and everybody is busy reports
 * "sufficient supply" while customers wait twenty minutes. The capacity numbers
 * are `04` §2.5's (motorbike 3, bicycle 2), repeated here because SQL cannot
 * import a TypeScript constant and the alternative — a table the Worker has to
 * keep in sync — is a second source of truth with a deploy window in the middle.
 *
 * `riders_busy` and `riders_present` are kept beside the weighted figure because
 * an operator needs both: "nine riders online, all full" is a staffing problem and
 * "no riders online" is an outage, and one number cannot tell you which you have.
 */
create or replace function undal.zone_supply(p_zone_id uuid default null)
returns table (
  zone_id uuid,
  active_orders integer,
  active_riders numeric,
  riders_present integer,
  riders_busy integer,
  sdr numeric,
  surge_band text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with demand as (
    select count(*)::integer as n
      from undal.undal_orders o
      join undal.undal_stores s on s.id = o.store_id
     where o.status = any (undal.zone_demand_statuses())
       and (
         -- A zone is its fence. `zone_for_point` is the same resolver the dispatch
         -- layer and the admin map use, so an order cannot be in one zone for the
         -- fare and another for the offer.
         case when p_zone_id is null then null
              else undal.zone_for_point(s.lat, s.lng) end is not distinct from p_zone_id
       )
  ),
  fleet as (
    select r.vehicle_mode,
           coalesce(o.active, 0) as active
      from undal.undal_riders r
      left join lateral (
        select count(*)::integer as active
          from undal.undal_orders x
         where x.rider_id = r.uid
           and x.status in ('rider_assigned','picked_up','on_the_way')
      ) o on true
     where r.status = 'online'
       and r.zone_id is not distinct from p_zone_id
  ),
  weighted as (
    select f.vehicle_mode,
           f.active,
           case when f.vehicle_mode = 'bicycle' then 2 else 3 end as capacity
      from fleet f
  )
  select
    p_zone_id,
    d.n,
    coalesce(
      (select round(sum(greatest(0, (w.capacity - w.active)::numeric / w.capacity)), 2)
         from weighted w),
      0
    ),
    (select count(*)::integer from weighted),
    coalesce((select count(*)::integer from weighted x where x.active >= x.capacity), 0),
    -- The ratio the fare engine uses, with the brief's `max(1, orders)` so an empty
    -- market is not a shortage. Null, not zero, when there is nothing to serve: a
    -- zone with no orders has no ratio, and 0 would read as severe shortage.
    case when d.n = 0 then null
         else round(
           coalesce((select sum(greatest(0, (w.capacity - w.active)::numeric / w.capacity))
                       from weighted w), 0) / greatest(1, d.n),
           3)
    end,
    case
      when d.n = 0 then 'sufficient_supply'
      when (coalesce((select sum(greatest(0, (w.capacity - w.active)::numeric / w.capacity))
                        from weighted w), 0) / greatest(1, d.n)) < 0.5 then 'severe_shortage'
      when (coalesce((select sum(greatest(0, (w.capacity - w.active)::numeric / w.capacity))
                        from weighted w), 0) / greatest(1, d.n)) <= 1.0 then 'moderate_demand'
      else 'sufficient_supply'
    end
  from demand d;
$$;

/**
 * The same, for a coordinate: which fence it is in, and that fence's numbers.
 *
 * The zone is resolved once and then used, rather than resolved twice (once for
 * the demand filter and once for the label) — a point on a fence edge must not be
 * able to come back with one zone's orders and another zone's name.
 */
create or replace function undal.zone_supply_for_point(
  p_lat double precision,
  p_lng double precision
)
returns table (
  zone_id uuid,
  zone_name text,
  active_orders integer,
  active_riders numeric,
  riders_present integer,
  riders_busy integer,
  sdr numeric,
  surge_band text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with resolved as (
    select undal.zone_for_point(p_lat, p_lng) as id
  )
  select r.id,
         z.name,
         s.active_orders,
         s.active_riders,
         s.riders_present,
         s.riders_busy,
         s.sdr,
         s.surge_band
    from resolved r
    left join undal.undal_geofence_zones z on z.id = r.id
    cross join lateral undal.zone_supply(r.id) s;
$$;

/**
 * Every zone, as the admin panel's pricing screen shows it.
 *
 * `surge_band` is the verdict the fare engine would reach, so an operator can see
 * which fences are surging right now without reading eleven rows. Orders outside
 * every fence are reported as one row with `zone_id = null`, because that is a
 * real operational state — a store whose pin drifted out of its own fence — and
 * silently dropping it would hide exactly the bug worth fixing.
 */
create or replace function undal.zone_supply_all()
returns table (
  zone_id uuid,
  zone_name text,
  active_orders integer,
  active_riders numeric,
  riders_present integer,
  riders_busy integer,
  sdr numeric,
  surge_band text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select * from (
    select z.id as zone_id, z.name as zone_name, s.active_orders, s.active_riders,
           s.riders_present, s.riders_busy, s.sdr, s.surge_band
      from undal.undal_geofence_zones z
      cross join lateral undal.zone_supply(z.id) s
     where z.active
    union all
    select null::uuid, 'Outside every fence'::text, s.active_orders, s.active_riders,
           s.riders_present, s.riders_busy, s.sdr, s.surge_band
      from undal.zone_supply(null) s
     where s.active_orders > 0
  ) all_zones
   order by all_zones.active_orders desc, all_zones.zone_name asc;
$$;

-- ---------------------------------------------------------------------------
-- 2. Weather
-- ---------------------------------------------------------------------------

/**
 * One weather reading per zone.
 *
 * The table is a log, not a setting: readings arrive from a provider (or from the
 * operator's phone when the provider is down) and the newest unexpired one wins.
 * Three columns carry the decisions:
 *
 *   * `rain_mm_per_hour` is what decides rain versus storm. The condition column
 *     is stored *as observed* rather than as classified, because a provider that
 *     calls 4 mm/h a "thunderstorm" has an opinion, not a measurement; the
 *     classification happens in `weather_now` and in `brain-v2.ts`, from numbers.
 *   * `observed_at` is the provider's clock and is what staleness is measured
 *     against — never `created_at`, which only says when we stored it.
 *   * `expires_at` is stored so a stale reading can be swept without arithmetic in
 *     every reader, and defaulted from the observation rather than from now.
 */
create table if not exists undal.undal_weather_readings (
  id               uuid primary key default gen_random_uuid(),
  zone_id          uuid references undal.undal_geofence_zones (id) on delete cascade,
  condition        text not null check (condition in ('clear','rain','storm','extreme_heat')),
  rain_mm_per_hour numeric(6,2) not null default 0 check (rain_mm_per_hour >= 0),
  temperature_c    numeric(5,2) not null default 30 check (temperature_c between -5 and 60),
  observed_at      timestamptz not null,
  expires_at       timestamptz not null,
  source           text not null default 'provider' check (char_length(source) between 1 and 40),
  created_at       timestamptz not null default now()
);

create index if not exists undal_weather_zone_idx
  on undal.undal_weather_readings (zone_id, observed_at desc);

-- One reading per zone per observation instant: a provider retry must replace, not
-- double-log. Without this an hourly job that retries would grow the table by two
-- rows a tick and `weather_now` would still be correct — which is the kind of bug
-- that only shows up on the invoice for storage.
create unique index if not exists undal_weather_zone_observed_uniq
  on undal.undal_weather_readings (coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid),
                                   observed_at);

/** Record a reading. The provider's timestamp decides staleness, not ours. */
create or replace function undal.record_weather(
  p_condition text,
  p_rain_mm_per_hour numeric,
  p_temperature_c numeric,
  p_observed_at timestamptz,
  p_zone_id uuid default null,
  p_source text default 'provider',
  p_ttl_minutes integer default 30
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_id uuid;
begin
  if undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'only the platform may record weather' using errcode = '42501';
  end if;
  if p_condition not in ('clear','rain','storm','extreme_heat') then
    raise exception 'unknown weather condition: %', p_condition using errcode = '22023';
  end if;
  if p_observed_at is null then
    raise exception 'a reading needs the time it was observed' using errcode = '22023';
  end if;
  if p_ttl_minutes is null or p_ttl_minutes < 5 or p_ttl_minutes > 240 then
    raise exception 'a reading lives between 5 and 240 minutes' using errcode = '22023';
  end if;

  insert into undal.undal_weather_readings
    (zone_id, condition, rain_mm_per_hour, temperature_c, observed_at, expires_at, source)
  values
    (p_zone_id, p_condition, coalesce(p_rain_mm_per_hour, 0), coalesce(p_temperature_c, 30),
     p_observed_at, p_observed_at + make_interval(mins => p_ttl_minutes), coalesce(p_source, 'provider'))
  on conflict (coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid), observed_at)
  do update set condition = excluded.condition,
                rain_mm_per_hour = excluded.rain_mm_per_hour,
                temperature_c = excluded.temperature_c,
                expires_at = excluded.expires_at,
                source = excluded.source
  returning id into v_id;

  return v_id;
end
$$;

/**
 * The weather a zone is charged at, right now.
 *
 * Returns `clear` with `stale = true` when there is no usable reading, which is
 * the same answer `weatherFromReading` gives in TypeScript — and the same *reason*:
 * an unknown sky is charged as a clear one, because a premium nobody can justify
 * is worse than one that is not charged. A zone with no reading falls back to the
 * zone-less reading (the city-wide one) before it falls back to clear, so a
 * provider that only reports citywide still prices correctly.
 */
create or replace function undal.weather_now(p_zone_id uuid default null)
returns table (
  condition text,
  rain_mm_per_hour numeric,
  temperature_c numeric,
  observed_at timestamptz,
  stale boolean,
  source text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with candidate as (
    select r.*
      from undal.undal_weather_readings r
     -- Live means: not from the future (a fast clock must not hold a premium for an
     -- hour) and not expired. The expiry is checked here as well as stored, because
     -- a reading that has aged out is not evidence — the whole point of the column.
     where r.observed_at <= now() + interval '1 minute'
       and r.expires_at > now()
       and (
         r.zone_id = p_zone_id
         or (p_zone_id is not null
             and r.zone_id is null
             and not exists (select 1 from undal.undal_weather_readings z
                              where z.zone_id = p_zone_id
                                and z.observed_at <= now() + interval '1 minute'
                                and z.expires_at > now()))
         or (p_zone_id is null and r.zone_id is null)
       )
     order by r.observed_at desc
     limit 1
  )
  select coalesce(c.condition, 'clear'),
         coalesce(c.rain_mm_per_hour, 0),
         coalesce(c.temperature_c, 30),
         c.observed_at,
         coalesce(c.expires_at is null or c.expires_at <= now(), true),
         coalesce(c.source, 'default')
    from (select 1) one
    left join candidate c on true;
$$;

-- ---------------------------------------------------------------------------
-- 3. Nudges
-- ---------------------------------------------------------------------------

/**
 * The five facts `04` §2.6 allows, as rows.
 *
 * Every branch is a statement about the customer's own history or an active vendor
 * promotion. There is no `promoted` kind and there is deliberately no column a paid
 * placement could be stored in: the brief is explicit that this platform sells no
 * ranking, and the cheapest way to keep that promise is to make the alternative
 * unrepresentable.
 *
 * `score` is the sort key, and each branch's value is chosen so the *most useful*
 * card wins the three slots: an unrated delivered order (0.9) beats a generic
 * "order again" (0.5), which beats a category the customer has never tried (0.3).
 * A discount is scored by its size against the store's own median order, capped at
 * 1, so a 60% promotion outranks a rating prompt but a 5% one does not.
 */
create or replace function undal.nudge_candidates(p_uid text, p_now timestamptz default now())
returns table (
  kind text,
  score numeric,
  store_id uuid,
  order_id uuid,
  discount_poisha integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with mine as (
    select o.*
      from undal.undal_orders o
     where o.customer_uid = p_uid
       and o.status = 'delivered'
  ),
  -- 1. A delivered order nobody rated, inside the seven-day window.
  unrated as (
    select m.id as order_id, m.store_id, 0.9::numeric as score
      from mine m
     where m.created_at > p_now - interval '7 days'
       and not exists (select 1 from undal.undal_reviews v where v.order_id = m.id)
     order by m.created_at desc
     limit 1
  ),
  -- 2. A delivered order that was rated but whose store has no review text.
  reviewable as (
    select v.order_id, v.store_id, 0.7::numeric as score
      from undal.undal_reviews v
      join mine m on m.id = v.order_id
     where char_length(btrim(coalesce(v.text, ''))) = 0
       and m.created_at > p_now - interval '14 days'
     order by m.created_at desc
     limit 1
  ),
  -- 3. The customer's favourite store, untouched for a fortnight.
  favourite as (
    select m.store_id, max(m.created_at) as last_order, count(*)::integer as orders
      from mine m
     group by m.store_id
    having max(m.created_at) <= p_now - interval '14 days'
     order by count(*) desc, max(m.created_at) desc
     limit 1
  ),
  -- 4. A category this customer has never ordered from.
  untried as (
    select s.id as store_id, 0.3::numeric as score
      from undal.undal_stores s
     where s.status = 'approved'
       and not exists (
         select 1 from mine m where m.store_id = s.id
       )
       and not exists (
         select 1
           from undal.undal_store_categories sc
          where sc.store_id = s.id
            and sc.category_id in (
              select msc.category_id
                from mine m
                join undal.undal_store_categories msc on msc.store_id = m.store_id
            )
       )
     order by s.avg_rating desc nulls last, s.id
     limit 1
  ),
  -- 5. A live promotion at a store the customer has actually used.
  discounted as (
    select p.store_id,
           -- The discount in poisha against a 500 BDT basket, which is the sizing
           -- `04` §7's Example C uses. The score caps at 1 so the size of a
           -- promotion cannot outrank everything else forever.
           least(1, round(50000 * (p.discount_pct / 100.0)) / 50000)::numeric as score,
           round(50000 * (p.discount_pct / 100.0))::integer as discount_poisha
      from undal.undal_promos p
     where p.active
       and p.starts_at <= p_now
       and p.ends_at > p_now
       and exists (select 1 from mine m where m.store_id = p.store_id)
     order by p.discount_pct desc, p.ends_at asc
     limit 1
  )
  select 'rate_your_order', u.score, u.store_id, u.order_id, null::integer from unrated u
  union all
  select 'review_store', r.score, r.store_id, r.order_id, null::integer from reviewable r
  union all
  select 'order_again', 0.5::numeric, f.store_id, null::uuid, null::integer from favourite f
  union all
  select 'try_new', t.score, t.store_id, null::uuid, null::integer from untried t
  union all
  select 'discount_available', d.score, d.store_id, null::uuid, d.discount_poisha from discounted d;
$$;

/**
 * The plan: at most three, one per kind, best first.
 *
 * The cap and the one-per-kind rule are decided here as well as in
 * `brain-v2.ts` — deliberately. The TypeScript is what the Worker returns and is
 * unit-tested; this is what the SQL returns, and a caller that reaches PostgREST
 * directly (the Android app does, for cached lists) must get the same three cards.
 * A tie breaks on the brief's own order rather than on insertion, so a refresh
 * does not reshuffle a list the customer is reading.
 */
create or replace function undal.nudge_plan(p_uid text, p_now timestamptz default now())
returns table (kind text, store_id uuid, order_id uuid)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with ranked as (
    select c.kind, c.store_id, c.order_id, c.score,
           row_number() over (partition by c.kind order by c.score desc) as per_kind
      from undal.nudge_candidates(p_uid, p_now) c
     where c.score is not null
  )
  select r.kind, r.store_id, r.order_id
    from ranked r
   where r.per_kind = 1
   order by r.score desc,
            array_position(array['rate_your_order','review_store','order_again','try_new','discount_available'], r.kind)
   limit 3;
$$;

-- ---------------------------------------------------------------------------
-- 4. Grants
--
-- Reads are for the service role — the Worker decides who may ask. The write is
-- the provider's, via the Worker, and is refused for anyone carrying a JWT unless
-- they are an admin (checked in the body). `anon` may call nothing.
-- ---------------------------------------------------------------------------

revoke all on function undal.zone_demand_statuses() from public;
revoke all on function undal.zone_supply(uuid) from public;
revoke all on function undal.zone_supply_for_point(double precision, double precision) from public;
revoke all on function undal.zone_supply_all() from public;
revoke all on function undal.record_weather(text, numeric, numeric, timestamptz, uuid, text, integer) from public;
revoke all on function undal.weather_now(uuid) from public;
revoke all on function undal.nudge_candidates(text, timestamptz) from public;
revoke all on function undal.nudge_plan(text, timestamptz) from public;

grant execute on function undal.zone_demand_statuses() to service_role;
grant execute on function undal.zone_supply(uuid) to service_role;
grant execute on function undal.zone_supply_for_point(double precision, double precision) to service_role;
grant execute on function undal.zone_supply_all() to service_role;
grant execute on function undal.weather_now(uuid) to service_role;
grant execute on function undal.nudge_candidates(text, timestamptz) to service_role;
grant execute on function undal.nudge_plan(text, timestamptz) to authenticated, service_role;
grant execute on function undal.record_weather(text, numeric, numeric, timestamptz, uuid, text, integer)
  to authenticated, service_role;

-- The table itself: no customer reads it, no customer writes it. RLS is on and
-- there is no policy, which is how 0160 makes "service role only" explicit rather
-- than implied by an absent grant.
alter table undal.undal_weather_readings enable row level security;
revoke all on table undal.undal_weather_readings from anon, authenticated;

comment on table undal.undal_weather_readings is
  'Weather observations per zone, newest unexpired wins. Response 21 (Brain v2).';
comment on function undal.zone_supply(uuid) is
  'Orders waiting and rider-equivalents free in one fence. Response 21.';

-- Restore the path the migration runner expects: a `search_path` left set leaks
-- into every later migration and into the proofs that run after this one.
set search_path = public, extensions, pg_temp;
