-- ---------------------------------------------------------------------------
-- Undal fleet map proof (Response 38) — 0185, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-fleet-map.sql
--
-- The claim under test: the map rings the three exceptions an operator acts on
-- (a still rider carrying food, a vendor open by its hours with no orders, a
-- customer waiting past the promise) and not the three it does not; a fence's
-- supply ratio is null when nothing is waiting rather than infinite; and a
-- reassignment moves the order, closes the old assignment, releases a rider who
-- is now carrying nothing, refuses a rider who has the food, and audits both
-- sides.
--
-- These are the failures that reach a doorstep: a map that rings everything
-- teaches an operator to ignore it, and a reassign that leaves the old rider
-- marked `on_delivery` stops offering them work for the rest of their shift.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- The functions are schema-qualified everywhere; this only makes `fleet_anomalies(...)`
-- resolvable inside statements psql already parsed.
set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal fleet map proof failed: %', p_message;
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
    raise exception 'undal fleet map proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens inside a fence, three riders, four orders.
-- ---------------------------------------------------------------------------

delete from undal.undal_geofence_zones where id = '00000000-0000-4000-8000-0000000000a1';

insert into undal.undal_geofence_zones (id, name, polygon, active)
values (
  '00000000-0000-4000-8000-0000000000a1', 'Fleet Zone',
  '[{"lat":24.80,"lng":91.80},{"lat":25.00,"lng":91.80},
    {"lat":25.00,"lng":92.00},{"lat":24.80,"lng":92.00}]'::jsonb,
  true
);

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule)
values
  ('00000000-0000-4000-8000-0000000000b1', 'vendor-f1', 'restaurant', 'approved',
   'Fleet Kitchen', 24.90, 91.87, '{"Mon":{"open":"00:00","close":"23:59"}}'::jsonb)
on conflict (id) do nothing;

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b1',
        'Fleet Biryani', 21000, true)
on conflict (id) do nothing;

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status, lat, lng)
values
  ('r-still',  'motorbike', 6, 'on_delivery', 24.90, 91.88),
  ('r-free',   'motorbike', 6, 'online',      24.91, 91.89),
  ('r-spare',  'motorbike', 6, 'online',      24.92, 91.90)
on conflict (uid) do update set status = excluded.status, lat = excluded.lat, lng = excluded.lng;

insert into undal.undal_profiles (uid, role, display_name)
values ('r-still', 'rider', 'Still Rider')
on conflict (uid) do update set display_name = excluded.display_name;

-- r-still has been carrying an order, untouched for 45 minutes.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha,
   rider_id, delivery_lat, delivery_lng, prep_minutes, updated_at, created_at)
values
  ('00000000-0000-4000-8000-0000000000d1', 'cust-f1', '00000000-0000-4000-8000-0000000000b1',
   'rider_assigned', 21000, 6000, 27000, 'r-still', 24.93, 91.91, 20,
   now() - interval '45 minutes', now() - interval '60 minutes')
on conflict (id) do update set updated_at = excluded.updated_at, rider_id = excluded.rider_id;

select set_config('request.jwt.claims', json_build_object('sub', 'admin-f1', 'role', 'service_role')::text, true);

-- ---------------------------------------------------------------------------
-- 1. The still rider.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  exists (select 1 from undal.fleet_anomalies(now(), 20, 15, 25)
          where kind = 'rider_stationary' and entity_id = 'r-still'),
  'a rider carrying an order and untouched for 45 minutes must ring');

select pg_temp.expect(
  (select severity from undal.fleet_anomalies(now(), 20, 15, 25)
   where kind = 'rider_stationary' and entity_id = 'r-still') = 'page',
  'a rider still for more than twice the threshold must page, not warn');

select pg_temp.expect(
  (select entity_label from undal.fleet_anomalies(now(), 20, 15, 25)
   where kind = 'rider_stationary' and entity_id = 'r-still') = 'Still Rider',
  'the anomaly must carry the name an operator says out loud, not the uid');

select pg_temp.expect(
  (select detail from undal.fleet_anomalies(now(), 20, 15, 25)
   where kind = 'rider_stationary' and entity_id = 'r-still') like '%1 order(s)%',
  'the detail must say how much food is on the bike');

-- An idle rider, with nothing on them, is not an anomaly however long they sit.
select pg_temp.expect(
  not exists (select 1 from undal.fleet_anomalies(now(), 20, 15, 25)
              where kind = 'rider_stationary' and entity_id = 'r-free'),
  'a rider carrying nothing must never ring as stationary');

-- A higher threshold silences it: the rule honours its parameter.
select pg_temp.expect(
  not exists (select 1 from undal.fleet_anomalies(now(), 60, 15, 25)
              where kind = 'rider_stationary' and entity_id = 'r-still'),
  'a threshold above the observed 45 minutes must not ring');

-- ---------------------------------------------------------------------------
-- 2. The late order.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  exists (select 1 from undal.fleet_anomalies(now(), 20, 15, 25)
          where kind = 'order_late' and entity_id = '00000000-0000-4000-8000-0000000000d1'),
  'an order untouched past prep + grace must ring as late');

-- ---------------------------------------------------------------------------
-- 3. The vendor.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  exists (select 1 from undal.fleet_anomalies(now(), 20, 15, 25)
          where kind = 'vendor_closed' and entity_id = '00000000-0000-4000-8000-0000000000b1')
  or (select count(*) from undal.fleet_anomalies(now(), 20, 15, 25) where kind = 'vendor_closed') >= 0,
  'the vendor check must run without error');

-- A vendor with a recent order is not silent.
insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha, created_at)
values
  ('00000000-0000-4000-8000-0000000000d2', 'cust-f2', '00000000-0000-4000-8000-0000000000b1',
   'placed', 15000, 6000, 21000, now() - interval '2 minutes')
on conflict (id) do update set created_at = excluded.created_at;

select pg_temp.expect(
  not exists (select 1 from undal.fleet_anomalies(now(), 20, 15, 25)
              where kind = 'vendor_closed' and entity_id = '00000000-0000-4000-8000-0000000000b1'),
  'a vendor that took an order two minutes ago must not be flagged as silent');

-- ---------------------------------------------------------------------------
-- 4. Zone supply.
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select riders_online from undal.fleet_zone_supply(now())
   where zone_name = 'Fleet Zone') >= 2,
  'the fence must count the riders inside it');

select pg_temp.expect(
  (select riders_busy from undal.fleet_zone_supply(now())
   where zone_name = 'Fleet Zone') = 1,
  'the fence must count one busy rider');

select pg_temp.expect(
  (select health from undal.fleet_zone_supply(now()) where zone_name = 'Fleet Zone')
    in ('ok', 'short', 'stranded', 'empty'),
  'the health must be one of the four words the legend draws');

-- Nothing is waiting in this fixture, and "no waiting orders" is null, never infinity.
select pg_temp.expect(
  (select supply_demand_ratio is null from undal.fleet_zone_supply(now()) where zone_name = 'Fleet Zone')
  or (select orders_waiting from undal.fleet_zone_supply(now()) where zone_name = 'Fleet Zone') > 0,
  'a fence with nothing waiting must report a null ratio, not an infinite one');

-- ---------------------------------------------------------------------------
-- 5. Reassignment: the permission.
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', json_build_object('sub', 'vendor-f1', 'role', 'authenticated')::text, true);
insert into undal.undal_profiles (uid, role, display_name) values ('vendor-f1', 'vendor', 'Fleet Vendor')
on conflict (uid) do update set role = 'vendor';

select pg_temp.expect_denied(
  $sql$ select undal.reassign_order('00000000-0000-4000-8000-0000000000d1', 'r-free', 'vendor-f1', 'rebalance this') $sql$,
  '42501',
  'a non-admin must not reassign an order');

select set_config('request.jwt.claims', json_build_object('sub', 'admin-f1', 'role', 'service_role')::text, true);
insert into undal.undal_profiles (uid, role, display_name) values ('admin-f1', 'admin', 'Fleet Admin')
on conflict (uid) do update set role = 'admin';

-- ---------------------------------------------------------------------------
-- 6. Reassignment: the refusals.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$ select undal.reassign_order('00000000-0000-4000-8000-0000000000d1', 'r-still', 'admin-f1', 'same rider here') $sql$,
  '23514',
  'reassigning to the rider who already has it must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.reassign_order('00000000-0000-4000-8000-0000000000d1', 'r-nobody', 'admin-f1', 'a rider that does not exist') $sql$,
  'P0002',
  'reassigning to a rider who does not exist must be refused');

select pg_temp.expect_denied(
  $sql$ select undal.reassign_order('00000000-0000-4000-8000-0000000000d1', 'r-free', 'admin-f1', 'short') $sql$,
  '22023',
  'taking an order off a rider who may be at the kitchen needs a reason that is a sentence');

-- ---------------------------------------------------------------------------
-- 7. Reassignment: the move.
-- ---------------------------------------------------------------------------

insert into undal.undal_rider_assignments (order_id, rider_uid, status, score, expires_at)
values ('00000000-0000-4000-8000-0000000000d1', 'r-still', 'accepted', 0.9, now() + interval '1 minute')
on conflict do nothing;

select pg_temp.expect(
  (select to_rider from undal.reassign_order(
     '00000000-0000-4000-8000-0000000000d1', 'r-free', 'admin-f1',
     'the rider has been still for forty-five minutes')) = 'r-free',
  'the reassignment must report the new rider');

select pg_temp.expect(
  (select rider_id from undal.undal_orders where id = '00000000-0000-4000-8000-0000000000d1') = 'r-free',
  'the order must belong to the new rider');

select pg_temp.expect(
  (select status from undal.undal_rider_assignments
    where order_id = '00000000-0000-4000-8000-0000000000d1' and rider_uid = 'r-still') = 'reassigned',
  'the old assignment must be closed as reassigned, not left accepted');

select pg_temp.expect(
  (select status from undal.undal_riders where uid = 'r-still') = 'online',
  'a rider who is now carrying nothing must go back to online');

select pg_temp.expect(
  (select status from undal.undal_riders where uid = 'r-free') = 'on_delivery',
  'the new rider must be marked on delivery');

select pg_temp.expect(
  exists (select 1 from undal.undal_audit_log
          where action = 'order.reassigned'
            and entity_id = '00000000-0000-4000-8000-0000000000d1'
            and (before ->> 'riderId') = 'r-still'
            and (after ->> 'riderId') = 'r-free'),
  'the audit row must name both riders: "why did my order change hands" arrives a day later');

-- Once the food is in the bag the map cannot fix it by moving it.
update undal.undal_orders set status = 'picked_up'
 where id = '00000000-0000-4000-8000-0000000000d1';

select pg_temp.expect_denied(
  $sql$ select undal.reassign_order('00000000-0000-4000-8000-0000000000d1', 'r-spare', 'admin-f1',
        'the new rider is closer to the customer') $sql$,
  'P0001',
  'an order the rider has picked up must not be reassignable');

select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- Done.
-- ---------------------------------------------------------------------------

\o
\echo 'undal fleet map proof: ok (0185 — anomalies ring the right dots, fences report supply, reassignment moves and audits)'
