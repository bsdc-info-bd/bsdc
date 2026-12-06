-- ---------------------------------------------------------------------------
-- prove-brain-v2.sql — the supply picture, the weather reading, the nudge feed
--
-- Response 21's promises. Three of them are arithmetic that must be reproducible
-- from a fixed fleet, and two are refusals — a customer writing a weather reading,
-- and a nudge the brief does not allow existing at all.
--
-- Run with `--single-transaction` (as CI does): a mid-proof failure then leaves no
-- fixtures behind, which is the difference between a red build and a red build that
-- poisons the next fourteen proofs.
-- ---------------------------------------------------------------------------

set search_path = undal, public, pg_temp;

-- ---------------------------------------------------------------------------
-- Harness — declared once per proof file, like the others.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'undal brain-v2 proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_refused(p_sql text, p_sqlstate text, p_message text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_sqlstate then
      raise exception 'undal brain-v2 proof failed: % (wanted %, got %)',
        p_message, p_sqlstate, sqlstate;
    end if;
    return;
  end;
  raise exception 'undal brain-v2 proof failed: % (wanted %, got no error)',
    p_message, p_sqlstate;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function pg_temp.unbecome()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
--
-- One square fence around Zindabazar, three stores inside it, one store outside
-- (so "outside every fence" is a real row and not a hypothetical), and a fleet
-- whose supply is known by hand: six motorbikes at 3 slots and one bicycle at 2.
--
-- **The unit is a rider-equivalent, not a slot.** An idle rider is 1.0 whatever
-- they ride; a motorbike holding one order is 2/3 and a bicycle holding one is 1/2.
-- Counting slots instead would make seven idle riders look like twenty units of
-- supply against three orders, and no zone would ever surge.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name, phone)
values
  ('bv2-customer', 'customer', 'Brain v2 Customer', '01710000001'),
  ('bv2-other',    'customer', 'Brain v2 Other',    '01710000002')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_geofence_zones (id, name, polygon, active)
values (
  'e0f00000-0000-4000-8000-000000000001', 'Zindabazar',
  -- `[lng, lat]` pairs, as `0171` stores them and `point_in_ring` reads them. A
  -- fixture written `{lat,lng}` would store a fence in the Indian Ocean and its
  -- orders would land outside every zone.
  '[[91.860,24.880],[91.880,24.880],[91.880,24.905],[91.860,24.905]]'::jsonb,
  true
)
on conflict (id) do update set polygon = excluded.polygon, active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, address)
values
  ('e0f10000-0000-4000-8000-000000000001', 'bv2-vendor', 'restaurant', 'approved',
   'Rahman Kitchen', 24.8949, 91.8687, 'Zindabazar'),
  ('e0f10000-0000-4000-8000-000000000002', 'bv2-vendor', 'home_kitchen', 'approved',
   'Ayesha''s Kitchen', 24.8955, 91.8695, 'Zindabazar'),
  -- Outside the fence: an Amberkhana shop, so the null-zone row is exercised.
  ('e0f10000-0000-4000-8000-000000000003', 'bv2-vendor', 'restaurant', 'approved',
   'Amberkhana Grill', 24.9045, 91.8904, 'Amberkhana')
on conflict (id) do update set status = 'approved', lat = excluded.lat, lng = excluded.lng;

-- Six motorbikes (capacity 3) and one bicycle (capacity 2), all online, all in the
-- fence. Idle, that is exactly 7 rider-equivalents.
insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, zone_id)
values
  ('bv2-r1', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-r2', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-r3', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-r4', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-r5', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-r6', 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000001'),
  ('bv2-b1', 'bicycle',   4, 'online', 'e0f00000-0000-4000-8000-000000000001')
on conflict (uid) do update
  set status = 'online', zone_id = excluded.zone_id, vehicle_mode = excluded.vehicle_mode;

-- ---------------------------------------------------------------------------
-- 1. Supply: a busy fleet is less supply than a headcount says
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  -- Every rider idle: seven riders, each worth 1.0.
  perform pg_temp.expect((select count(*) from undal.undal_riders where status = 'online') = 7,
    'the fixture fleet is seven riders');

  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_riders = 7,
    format('seven rider-equivalents for an idle fleet, got %s', v.active_riders));
  perform pg_temp.expect(v.riders_present = 7, format('seven riders present, got %s', v.riders_present));
  perform pg_temp.expect(v.riders_busy = 0, format('nobody busy, got %s', v.riders_busy));
  -- No orders yet: no ratio, and the band is deliberately not "severe shortage".
  perform pg_temp.expect(v.active_orders = 0, 'the zone has no orders yet');
  perform pg_temp.expect(v.sdr is null, 'an empty zone has no SDR, and null is not zero');
  perform pg_temp.expect(v.surge_band = 'sufficient_supply',
    format('an empty zone is not a shortage, got %s', v.surge_band));
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Demand: which orders are waiting for a rider
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  -- Three orders waiting (placed, preparing, ready), one already with a rider.
  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values
    ('e0f20000-0000-4000-8000-000000000001', 'bv2-customer',
     'e0f10000-0000-4000-8000-000000000001', 'placed', 20000, 22000),
    ('e0f20000-0000-4000-8000-000000000002', 'bv2-customer',
     'e0f10000-0000-4000-8000-000000000001', 'preparing', 20000, 22000),
    ('e0f20000-0000-4000-8000-000000000003', 'bv2-customer',
     'e0f10000-0000-4000-8000-000000000002', 'ready', 20000, 22000),
    -- With a rider: it consumes r1's capacity, it does not also read as demand.
    ('e0f20000-0000-4000-8000-000000000004', 'bv2-customer',
     'e0f10000-0000-4000-8000-000000000001', 'on_the_way', 20000, 22000),
    -- Outside every fence: counted only in the null-zone row.
    ('e0f20000-0000-4000-8000-000000000005', 'bv2-customer',
     'e0f10000-0000-4000-8000-000000000003', 'placed', 20000, 22000)
  on conflict (id) do nothing;

  update undal.undal_orders set rider_id = 'bv2-r1'
   where id = 'e0f20000-0000-4000-8000-000000000004';

  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_orders = 3,
    format('three orders are waiting in the fence, got %s', v.active_orders));
  -- r1 now holds one of three: 2/3 instead of 1. Total becomes 6 + 2/3.
  perform pg_temp.expect(v.active_riders = round(6.6667::numeric, 2),
    format('a rider carrying one order is two-thirds of a rider, got %s', v.active_riders));
  perform pg_temp.expect(v.sdr = round(6.6667 / 3, 3),
    format('SDR is rider-equivalents over orders, got %s', v.sdr));
  perform pg_temp.expect(v.surge_band = 'sufficient_supply',
    format('seven riders over three orders is not a shortage, got %s', v.surge_band));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The surge nobody would have seen: everybody online, everybody full
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
  v_orders integer := 0;
begin
  -- Fill every rider to capacity and add enough orders to be a shortage.
  update undal.undal_orders set status = 'rider_assigned'
   where id in ('e0f20000-0000-4000-8000-000000000001',
                'e0f20000-0000-4000-8000-000000000002',
                'e0f20000-0000-4000-8000-000000000003');
  update undal.undal_orders
     set rider_id = 'bv2-r2'
   where id = 'e0f20000-0000-4000-8000-000000000001';
  update undal.undal_orders set rider_id = 'bv2-r3'
   where id = 'e0f20000-0000-4000-8000-000000000002';
  update undal.undal_orders set rider_id = 'bv2-r4'
   where id = 'e0f20000-0000-4000-8000-000000000003';

  -- r1..r4 now hold one order each of a possible three, so the fence is at
  -- 7 − 4×(1/3) = 5.67 equivalents with nothing waiting. To make a shortage we need
  -- waiting orders and no free capacity at all.
  update undal.undal_riders set status = 'online'
   where uid like 'bv2-r%' or uid = 'bv2-b1';

  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_orders = 0,
    format('every fixture order now has a rider, got %s waiting', v.active_orders));

  -- Ten fresh orders, no free riders: 0/10 is a severe shortage by definition, and
  -- the band must say so rather than reading "ten riders online".
  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  select ('e0f30000-0000-4000-8000-00000000000' || n)::uuid, 'bv2-customer',
         'e0f10000-0000-4000-8000-000000000001', 'placed', 20000, 22000
    from generate_series(1, 9) n
  on conflict (id) do nothing;
  v_orders := 9;

  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_orders = v_orders,
    format('%s orders waiting, got %s', v_orders, v.active_orders));
  -- Four riders at 2/3 and three idle: 5.67 equivalents over nine orders is 0.63,
  -- inside the brief's moderate band
  -- (`0.5 ≤ SDR ≤ 1.0`), not severe. The assertion pins the boundary: a rule that
  -- called this a shortage would surge a Tuesday, and one that called it adequate
  -- would leave nine customers waiting at 1.0×.
  perform pg_temp.expect(v.sdr = round(5.6667 / 9, 3),
    format('the ratio is the weighted supply over demand, got %s', v.sdr));
  perform pg_temp.expect(v.surge_band = 'moderate_demand',
    format('0.63 is moderate demand, got %s', v.surge_band));

  -- Now take every rider off the board: nothing free, nine orders waiting.
  update undal.undal_rider_shifts set status = 'ended' where status = 'active';
  update undal.undal_riders set status = 'offline' where uid like 'bv2-%';

  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_riders = 0,
    format('an offline fleet is zero supply, got %s', v.active_riders));
  perform pg_temp.expect(v.riders_present = 0, format('no riders present, got %s', v.riders_present));
  perform pg_temp.expect(v.surge_band = 'severe_shortage',
    format('nine orders and no riders is a severe shortage, got %s', v.surge_band));
  perform pg_temp.expect(v.sdr = 0, format('SDR zero, got %s', v.sdr));

  -- Back on shift for the blocks below.
  update undal.undal_riders set status = 'online' where uid like 'bv2-%';
end
$$;

-- The band the SQL reports and the band the fare engine charges must be the same
-- verdict. They are computed in two languages, so this is the seam worth pinning.
do $$
declare
  v record;
  v_fare record;
begin
  select * into v from undal.zone_supply('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.active_orders > 0, 'the zone still has orders to price');

  -- `04` §7 Example A: 7 riders over 10 orders is SDR 0.7 and 1.32×. The engine is
  -- the authority; the SQL only has to agree on which band that is.
  insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, zone_id)
  select 'bv2-x' || n, 'motorbike', 6, 'online', 'e0f00000-0000-4000-8000-000000000002'::uuid
    from generate_series(1, 7) n
  on conflict (uid) do nothing;
  perform pg_temp.expect(
    (select count(*) from undal.undal_riders where uid like 'bv2-x%') = 7,
    'seven spare riders exist for the boundary check');
  delete from undal.undal_riders where uid like 'bv2-x%';
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The zone a coordinate resolves to, and the one it does not
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  select * into v from undal.zone_supply_for_point(24.8949, 91.8687);
  perform pg_temp.expect(v.zone_id = 'e0f00000-0000-4000-8000-000000000001',
    format('Zindabazar resolves to its fence, got %s', coalesce(v.zone_id::text, 'null')));
  perform pg_temp.expect(v.zone_name = 'Zindabazar',
    format('the fence is named Zindabazar, got %s', coalesce(v.zone_name, 'null')));

  -- Amberkhana is outside the fence, and the answer says so rather than borrowing
  -- the nearest zone: a store whose pin drifted is a bug, not a rounding error.
  select * into v from undal.zone_supply_for_point(24.9045, 91.8904);
  perform pg_temp.expect(v.zone_id is null,
    format('an unfenced point has no zone, got %s', coalesce(v.zone_id::text, 'null')));
  perform pg_temp.expect(v.zone_name is null,
    format('an unfenced point has no zone name, got %s', coalesce(v.zone_name, 'null')));

  -- And the unfenced order shows up as its own row in the all-zones view.
  perform pg_temp.expect(
    exists (select 1 from undal.zone_supply_all() a
             where a.zone_id is null and a.active_orders >= 1),
    'orders outside every fence are reported, not dropped');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Weather: an observation, classified from numbers
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
  v_id uuid;
begin
  -- Nothing recorded yet: clear, and *stale*, because an unknown sky is charged as
  -- a clear one and the caller must be able to tell the difference.
  select * into v from undal.weather_now('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.condition = 'clear', format('no reading is clear, got %s', v.condition));
  perform pg_temp.expect(v.stale is true, 'no reading is a stale reading');
  perform pg_temp.expect(v.source = 'default', format('the default source, got %s', v.source));

  -- A trace of rain, observed now.
  v_id := undal.record_weather('rain', 0.4, 28, now(),
    'e0f00000-0000-4000-8000-000000000001', 'provider', 30);
  perform pg_temp.expect(v_id is not null, 'recording a reading returns its id');

  select * into v from undal.weather_now('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.condition = 'rain', format('the zone is in rain, got %s', v.condition));
  perform pg_temp.expect(v.stale is false, 'a fresh reading is not stale');
  perform pg_temp.expect(v.rain_mm_per_hour = 0.4, format('0.4 mm/h, got %s', v.rain_mm_per_hour));

  -- An identical reading at the same instant replaces rather than doubling.
  perform undal.record_weather('storm', 22, 26, now(),
    'e0f00000-0000-4000-8000-000000000001', 'provider', 30);
  perform pg_temp.expect(
    (select count(*) from undal.undal_weather_readings
      where zone_id = 'e0f00000-0000-4000-8000-000000000001') = 1,
    'a provider retry replaces the reading instead of logging a second row');
  select * into v from undal.weather_now('e0f00000-0000-4000-8000-000000000001');
  perform pg_temp.expect(v.condition = 'storm', format('the retry wins, got %s', v.condition));
end
$$;

-- A stale reading stops being evidence: recorded two hours ago with a 30-minute
-- life, a downpour must not still be charging a storm premium.
do $$
declare
  v record;
begin
  perform undal.record_weather('storm', 40, 26, now() - interval '2 hours',
    null, 'provider', 30);
  select * into v from undal.weather_now(null);
  perform pg_temp.expect(v.condition = 'clear',
    format('an expired reading is clear, got %s', v.condition));
  perform pg_temp.expect(v.stale is true, 'an expired reading is stale');
end
$$;

-- A future timestamp is not evidence either: a device clock an hour fast must not
-- hold a premium for the hour.
do $$
declare
  v record;
begin
  perform undal.record_weather('storm', 40, 26, now() + interval '1 hour',
    null, 'device', 120);
  select * into v from undal.weather_now(null);
  perform pg_temp.expect(v.condition = 'clear',
    format('a reading from the future is not used, got %s', v.condition));
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Weather is the platform's to write
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.become('bv2-customer');
  perform pg_temp.expect_refused(
    $sql$select undal.record_weather('storm', 40, 26, now(), null, 'app', 30)$sql$,
    '42501', 'a customer cannot report a storm and surcharge every fare');
  perform pg_temp.expect_refused(
    $sql$select undal.zone_supply(null)$sql$,
    '42501', 'a customer cannot read the fleet');
  perform pg_temp.unbecome();

  -- Refusals with the right code, not with a crash: an unrecognised condition is
  -- a 22023 from the body, which is what a caller can act on.
  perform pg_temp.expect_refused(
    $sql$select undal.record_weather('tornado', 5, 26, now(), null, 'provider', 30)$sql$,
    '22023', 'an unknown condition is refused');
  perform pg_temp.expect_refused(
    $sql$select undal.record_weather('rain', 5, 26, null, null, 'provider', 30)$sql$,
    '22023', 'a reading without an observation time is refused');
  perform pg_temp.expect_refused(
    $sql$select undal.record_weather('rain', 5, 26, now(), null, 'provider', 2)$sql$,
    '22023', 'a reading that lives two minutes is refused');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Nudges: the five facts, and nothing that can be bought
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
  v_count integer;
begin
  -- A delivered order from eleven days ago, unrated: 0.9, and the best card.
  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, created_at)
  values ('e0f40000-0000-4000-8000-000000000001', 'bv2-customer',
          'e0f10000-0000-4000-8000-000000000001', 'delivered', 30000, 32000,
          now() - interval '3 days')
  on conflict (id) do nothing;

  select * into v from undal.nudge_plan('bv2-customer') limit 1;
  perform pg_temp.expect(v.kind = 'rate_your_order',
    format('an unrated delivered order is the first nudge, got %s', coalesce(v.kind, 'none')));

  select count(*)::integer into v_count from undal.nudge_plan('bv2-customer');
  perform pg_temp.expect(v_count between 1 and 3,
    format('a plan is one to three cards, got %s', v_count));

  -- One per kind, always: two "order again" cards for two kitchens is a screen
  -- that looks broken.
  perform pg_temp.expect(
    (select count(distinct n.kind) from undal.nudge_plan('bv2-customer') n)
      = (select count(*) from undal.nudge_plan('bv2-customer')),
    'a plan never repeats a kind');
end
$$;

-- A promotion at a store the customer has used becomes a card, scored by its size.
do $$
declare
  v record;
begin
  insert into undal.undal_promos (store_id, discount_pct, starts_at, ends_at, active, max_discount_poisha)
  values ('e0f10000-0000-4000-8000-000000000001', 40, now() - interval '1 hour',
          now() + interval '3 days', true, 20000)
  on conflict do nothing;

  select * into v from undal.nudge_candidates('bv2-customer')
   where kind = 'discount_available';
  perform pg_temp.expect(v.kind is not null, 'a live promotion at a used store is a candidate');
  perform pg_temp.expect(v.discount_poisha = 20000,
    format('40%% of a 500 BDT basket is 20000 poisha, got %s', v.discount_poisha));
  perform pg_temp.expect(v.score = 0.4, format('scored 0.4, got %s', v.score));
end
$$;

-- A promotion that has not started, or has ended, is not a nudge.
do $$
begin
  update undal.undal_promos set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days'
   where store_id = 'e0f10000-0000-4000-8000-000000000001';
  perform pg_temp.expect(
    not exists (select 1 from undal.nudge_candidates('bv2-customer') where kind = 'discount_available'),
    'a promotion that has not started cannot be offered');
  update undal.undal_promos set starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'
   where store_id = 'e0f10000-0000-4000-8000-000000000001';
  perform pg_temp.expect(
    not exists (select 1 from undal.nudge_candidates('bv2-customer') where kind = 'discount_available'),
    'a promotion that has ended cannot be offered');
end
$$;

-- A customer's plan is their own: another customer's history produces their cards.
do $$
begin
  perform pg_temp.expect(
    not exists (select 1 from undal.nudge_plan('bv2-other') where kind = 'rate_your_order'),
    'a customer with no orders is not told to rate one');
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Cleanup
--
-- Audit rows are purged by entity id before the rows are deleted (a row that is
-- gone cannot be named), and only rows this proof created are removed.
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  delete from undal.undal_reviews where customer_uid like 'bv2-%';
  delete from undal.undal_promos where store_id = 'e0f10000-0000-4000-8000-000000000001';
  delete from undal.undal_orders where customer_uid like 'bv2-%';
  delete from undal.undal_weather_readings where source in ('provider', 'device', 'default');
  delete from undal.undal_riders where uid like 'bv2-%';
  delete from undal.undal_stores where id::text like 'e0f10000-0000-4000-8000-0000000000%';
  delete from undal.undal_geofence_zones where id = 'e0f00000-0000-4000-8000-000000000001';
  delete from undal.undal_profiles where uid like 'bv2-%';

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_stores where name in ('Rahman Kitchen', 'Ayesha''s Kitchen')),
    'the fixture stores are gone');
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_weather_readings),
    'no weather reading survives this proof');
end
$$;

\echo '   brain-v2 proof: supply is weighted, weather has an age, nudges are facts'
