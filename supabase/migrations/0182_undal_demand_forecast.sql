-- Undal demand forecast (Response 36) — what the next Tuesday evening needs.
--
-- `04` §2.2 prices a fare from the *current* supply and demand ratio. Surge set that way is
-- always late: the zone is short at 19:40, the multiplier appears at 19:41, and the riders it
-- was meant to attract were already deciding where to sit at 19:30. A marketplace that knows
-- Saturday 20:00 needs eleven riders can staff for it instead of paying for it.
--
-- This is deliberately **not** a forecast model. It is the honest arithmetic the platform can
-- already do: for each hour of the week, how many orders did the last four weeks bring, and
-- how long did those orders actually occupy a rider. A learned model on four weeks of one
-- city's history would be a guess dressed as mathematics; a per-slot mean with its sample
-- size attached is a number an operator can argue with, which is the point.
--
-- ### Why `dow` and `hour` and not a timestamp
--
-- A forecast row is a *slot*, not an event. `(dow, hour_of_day)` is the grain an operator
-- schedules against, it makes the aggregate a plain `group by` with no window functions, and
-- the answer for next Saturday is a row that already exists rather than a projection.
--
-- ### What it refuses to say
--
-- A slot with fewer than `p_min_days` observations comes back with `enough_data = false`.
-- One Saturday of rain is not a Saturday. The Worker greys those rows rather than showing
-- zero demand, because an operator reading "0 orders expected" for a slot the platform has
-- simply never seen would staff it with nobody.

-- ---------------------------------------------------------------------------
-- 1. The forecast
-- ---------------------------------------------------------------------------

create or replace function undal.demand_forecast(
  p_zone uuid default null,
  p_days integer default 28,
  p_min_days integer default 3
)
returns table (
  dow integer,
  hour_of_day integer,
  observed_days integer,
  orders bigint,
  orders_per_day numeric(6, 2),
  rider_minutes_per_day numeric(7, 2),
  riders_needed numeric(5, 2),
  avg_order_poisha integer,
  enough_data boolean
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with observed as (
    select
      extract(dow from o.created_at)::integer as dow,
      extract(hour from o.created_at)::integer as hour_of_day,
      date_trunc('day', o.created_at) as day,
      o.total_poisha,
      -- A rider is occupied from the moment the order is theirs to the moment it lands.
      -- Measured from the history rows when they exist; falling back to prep + a fixed 15
      -- minutes of riding, which is what `04` §2.3 assumes when there is no history at all.
      coalesce(
        (
          select extract(epoch from (max(h.created_at) - min(h.created_at))) / 60.0
          from undal.undal_order_status_history h
          where h.order_id = o.id
            and h.to_status in ('rider_assigned', 'delivered')
          having max(h.created_at) > min(h.created_at)
        ),
        coalesce(o.prep_minutes, 20) + 15
      ) as minutes,
      -- Zone matching goes through the store's coordinates and the same `zone_for_point`
      -- dispatch ranks with: `undal_stores` has no `zone_id`, and inventing one here would
      -- make the forecast disagree with the map that draws it.
      (p_zone is null or undal.zone_for_point(s.lat, s.lng) = p_zone) as in_zone
    from undal.undal_orders o
    join undal.undal_stores s on s.id = o.store_id
    where o.status = 'delivered'
      and o.created_at >= now() - make_interval(days => greatest(p_days, 1))
  )
  select
    observed.dow,
    observed.hour_of_day,
    count(distinct observed.day)::integer,
    count(*),
    round(count(*)::numeric / greatest(count(distinct observed.day), 1), 2),
    round(sum(observed.minutes)::numeric / greatest(count(distinct observed.day), 1), 2),
    -- Riders needed is *simultaneous* riders for the slot's busiest hour, so the mean
    -- rider-minutes per day for that hour is divided by 60 and rounded up: half a rider is a
    -- rider who is not there.
    ceil(
      (sum(observed.minutes)::numeric / greatest(count(distinct observed.day), 1)) / 60.0
    ),
    coalesce(round(avg(observed.total_poisha))::integer, 0),
    count(distinct observed.day) >= greatest(p_min_days, 1)
  from observed
  where observed.in_zone
  group by observed.dow, observed.hour_of_day
  order by observed.dow, observed.hour_of_day;
$$;

comment on function undal.demand_forecast is
  'Per slot-of-week demand from delivered orders: mean orders and rider-minutes per day, riders needed, and whether there is enough history to believe it.';

-- ---------------------------------------------------------------------------
-- 2. The staffed comparison
-- ---------------------------------------------------------------------------
--
-- A forecast is only useful next to what actually happened. This returns, per slot, the
-- riders who were **on shift** in the same four weeks, so A5 can say "you staffed four on
-- Saturday 20:00 and needed eleven" without a second query in the Worker and without the
-- screen adding up two lists itself.

create or replace function undal.demand_vs_staffing(
  p_zone uuid default null,
  p_days integer default 28
)
returns table (
  dow integer,
  hour_of_day integer,
  orders_per_day numeric(6, 2),
  riders_needed numeric(5, 2),
  riders_on_shift numeric(5, 2),
  shortfall numeric(5, 2),
  enough_data boolean
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with demand as (
    select * from undal.demand_forecast(p_zone, p_days)
  ),
  shifts as (
    select
      extract(dow from s.started_at)::integer as dow,
      extract(hour from s.started_at)::integer as hour_of_day,
      count(distinct s.rider_uid)::numeric
        / greatest(count(distinct date_trunc('day', s.started_at)), 1) as riders
    from undal.undal_rider_shifts s
    where s.started_at >= now() - make_interval(days => greatest(p_days, 1))
      and (p_zone is null or s.rider_uid in (
        select r.uid from undal.undal_riders r where r.zone_id = p_zone
      ))
    group by 1, 2
  )
  select
    d.dow,
    d.hour_of_day,
    d.orders_per_day,
    d.riders_needed,
    round(coalesce(sh.riders, 0), 2),
    round(greatest(d.riders_needed - coalesce(sh.riders, 0), 0), 2),
    d.enough_data
  from demand d
  left join shifts sh on sh.dow = d.dow and sh.hour_of_day = d.hour_of_day
  order by d.dow, d.hour_of_day;
$$;

comment on function undal.demand_vs_staffing is
  'The forecast next to the riders actually on shift in the same window, so a shortfall is one number on one row.';

-- The functions read other people''s orders. They answer aggregate counts only — no customer,
-- no address, no order id leaves them — but they are still not anon's.
revoke all on function undal.demand_forecast(uuid, integer, integer) from public;
revoke all on function undal.demand_vs_staffing(uuid, integer) from public;
grant execute on function undal.demand_forecast(uuid, integer, integer) to authenticated, service_role;
grant execute on function undal.demand_vs_staffing(uuid, integer) to authenticated, service_role;

set search_path = public, extensions, pg_temp;
