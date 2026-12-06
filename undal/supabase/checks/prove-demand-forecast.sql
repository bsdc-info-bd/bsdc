-- ---------------------------------------------------------------------------
-- Undal demand forecast proof (Response 36) — 0182, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-demand-forecast.sql
--
-- The claim under test: the forecast counts delivered orders only; it groups by
-- slot of the week rather than by day; it measures a rider's occupied time from
-- the history rows and falls back when there are none; a slot with too little
-- history says so instead of saying zero; and the staffing comparison puts the
-- shortfall on one row rather than leaving the screen to subtract two lists.
--
-- The failures this catches: counting cancelled orders as demand (an operator
-- staffs for food nobody ate), counting `created_at` as riding time (the kitchen's
-- prep becomes a rider shortage), and a slot with one observation reading as a
-- confident number.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal demand forecast proof failed: %', p_message;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: one store inside a zone, one outside, and orders across three weeks
-- of the same weekday so `observed_days` has something to count.
-- ---------------------------------------------------------------------------

insert into undal.undal_geofence_zones (id, name, polygon, active)
values (
  '00000000-0000-4000-8000-0000000000d1',
  'Proof Zone',
  '[{"lat":24.80,"lng":91.80},{"lat":25.00,"lng":91.80},
    {"lat":25.00,"lng":92.00},{"lat":24.80,"lng":92.00}]'::jsonb,
  true
)
on conflict (id) do nothing;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values
  ('00000000-0000-4000-8000-0000000000e1', 'vendor-d1', 'restaurant', 'approved',
   'Proof Forecast Kitchen', 24.90, 91.87),
  ('00000000-0000-4000-8000-0000000000e2', 'vendor-d2', 'restaurant', 'approved',
   'Proof Far Kitchen', 23.70, 90.40)
on conflict (id) do nothing;

-- Three Saturdays at 20:00: two delivered in-zone, one delivered out of zone, one
-- cancelled in zone. The forecast must count two.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   prep_minutes, created_at)
values
  ('00000000-0000-4000-8000-0000000000f1', 'cust-f1', '00000000-0000-4000-8000-0000000000e1',
   'delivered', 30000, 6000, 36000, 20, timestamptz '2026-11-07 20:10:00+06'),
  ('00000000-0000-4000-8000-0000000000f2', 'cust-f2', '00000000-0000-4000-8000-0000000000e1',
   'delivered', 42000, 6000, 48000, 20, timestamptz '2026-11-14 20:20:00+06'),
  ('00000000-0000-4000-8000-0000000000f3', 'cust-f3', '00000000-0000-4000-8000-0000000000e2',
   'delivered', 20000, 9000, 29000, 20, timestamptz '2026-11-14 20:30:00+06'),
  ('00000000-0000-4000-8000-0000000000f4', 'cust-f4', '00000000-0000-4000-8000-0000000000e1',
   'cancelled', 25000, 6000, 31000, 20, timestamptz '2026-11-21 20:05:00+06')
on conflict (id) do nothing;

-- One order has real history: assigned at 20:00, delivered at 20:45.
insert into undal.undal_order_status_history (order_id, to_status, created_at)
values
  ('00000000-0000-4000-8000-0000000000f1', 'rider_assigned', timestamptz '2026-11-07 20:00:00+06'),
  ('00000000-0000-4000-8000-0000000000f1', 'delivered',      timestamptz '2026-11-07 20:45:00+06')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 1. Only delivered orders are demand.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select coalesce(sum(orders), 0) from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) = 2,
  'a cancelled order must not count as demand; only delivered orders do');

select pg_temp.expect(
  (select count(*) from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) = 1,
  'the forecast must group by slot, not return a row per order');

select pg_temp.expect(
  (select observed_days from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) = 2,
  'observed_days must count distinct days, so two Saturdays are two');

select pg_temp.expect(
  (select orders_per_day from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) = 1.00,
  'two orders over two Saturdays is one order per Saturday');

-- ---------------------------------------------------------------------------
-- 2. A rider's occupied time comes from the history, not from `created_at`.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select rider_minutes_per_day from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) >= 22,
  'occupied time must use the history rows: 45 real minutes plus the fallback for the second order');

select pg_temp.expect(
  (select riders_needed from undal.demand_forecast(null, 120) where dow = 6 and hour_of_day = 20) >= 1,
  'riders needed must round up: half a rider is a rider who is not there');

-- ---------------------------------------------------------------------------
-- 3. A slot with little history says so.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  not (select enough_data from undal.demand_forecast(null, 120, 3) where dow = 6 and hour_of_day = 20),
  'two observations must not clear a threshold of three');

select pg_temp.expect(
  (select enough_data from undal.demand_forecast(null, 120, 2) where dow = 6 and hour_of_day = 20),
  'two observations must clear a threshold of two');

select pg_temp.expect(
  (select count(*) from undal.demand_forecast(null, 120) where dow = 3) = 0,
  'a slot with no history must return no row at all, so the Worker can tell "none" from "zero"');

-- ---------------------------------------------------------------------------
-- 4. The zone filter uses the same geometry dispatch does.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select coalesce(sum(orders), 0) from undal.demand_forecast(
     '00000000-0000-4000-8000-0000000000d1', 120)) = 2,
  'a zone forecast must exclude the store outside the polygon');

select pg_temp.expect(
  (select coalesce(sum(orders), 0) from undal.demand_forecast(null, 120)) = 3,
  'no zone must include every delivered order');

-- The out-of-zone store is genuinely outside, so the filter is the geometry and not luck.
select pg_temp.expect(
  undal.zone_for_point(23.70, 90.40) is null,
  'the far kitchen must not be inside the proof zone');

-- ---------------------------------------------------------------------------
-- 5. The staffing comparison puts the shortfall on one row.
-- ---------------------------------------------------------------------------

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, zone_id)
values
  ('rider-d1', 'motorbike', 6, 'online', '00000000-0000-4000-8000-0000000000d1'),
  ('rider-d2', 'motorbike', 6, 'online', '00000000-0000-4000-8000-0000000000d1')
on conflict (uid) do nothing;

insert into undal.undal_rider_shifts (rider_uid, started_at, status)
values
  ('rider-d1', timestamptz '2026-11-07 20:00:00+06', 'ended'),
  ('rider-d1', timestamptz '2026-11-14 20:00:00+06', 'ended'),
  ('rider-d2', timestamptz '2026-11-07 20:00:00+06', 'ended')
on conflict do nothing;

select pg_temp.expect(
  (select riders_on_shift from undal.demand_vs_staffing(
     '00000000-0000-4000-8000-0000000000d1', 120)
   where dow = 6 and hour_of_day = 20) > 0,
  'the staffing comparison must see the riders who were on shift in that slot');

select pg_temp.expect(
  (select shortfall from undal.demand_vs_staffing(
     '00000000-0000-4000-8000-0000000000d1', 120)
   where dow = 6 and hour_of_day = 20) >= 0,
  'a shortfall must never be negative: surplus is not a staffing event');

select pg_temp.expect(
  (select count(*) from undal.demand_vs_staffing(null, 120)) =
  (select count(*) from undal.demand_forecast(null, 120)),
  'the comparison must not add or drop slots relative to the forecast');

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal demand forecast proof: ok (0182 — delivered orders, real occupied time, honest thresholds)'
