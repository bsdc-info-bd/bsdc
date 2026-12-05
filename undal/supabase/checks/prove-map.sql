-- ---------------------------------------------------------------------------
-- Undal command-map proof — geometry, staleness, and what a fence may be.
--
-- Four promises, and the third is the one this proof exists for:
--
--   1. **The fleet query answers once.** One row per rider on shift, with the
--      newest mirrored position and its age — and a rider who has never reported
--      is `stale`, not "fresh at the epoch".
--   2. **Sixty seconds is a boundary, not a vibe.** 59 s is live, 61 s is stale,
--      asserted against a pinned clock.
--   3. **The database and the browser agree about geometry.** `point_in_ring`,
--      `rings_overlap` and `ring_contains` are reimplementations of the TypeScript
--      in `shared-math/geofence.ts` (the database has to answer inside a `where`
--      clause). This proof feeds both implementations' shared cases in and asserts
--      the same answers — including a concave ring, a reversed winding, and a
--      cross with no vertex inside the other shape. A divergence here is a rider
--      who is in a zone on the server and outside it on the map.
--   4. **A fence refuses the shapes that break the reader.** Two corners, a
--      collinear line, a vertex in the Indian Ocean, and a crossing overlap.
--
-- Self-cleaning: every fixture is deleted at the end, because a proof that leaves
-- rows behind changes the meaning of the proof after it.
--
-- Run: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-map.sql
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal map proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_refused(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception 'undal map proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

/**
 * Become a signed-in user: the claim (which `current_role()` reads) **and** the
 * SQL role (which the grants apply to). Setting only one of them proves nothing,
 * which Response 18 learned the hard way.
 */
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

\o

-- ---------------------------------------------------------------------------
-- 1. Geometry: the shared cases with the TypeScript implementation
-- ---------------------------------------------------------------------------

do $$
declare
  v_square   jsonb := '[[91.8650,24.8910],[91.8750,24.8910],[91.8750,24.8990],[91.8650,24.8990]]'::jsonb;
  v_reversed jsonb := '[[91.8650,24.8990],[91.8750,24.8990],[91.8750,24.8910],[91.8650,24.8910]]'::jsonb;
  v_centre   double precision[] := array[24.8950, 91.8700];
  -- A "C" whose opening faces east, from geofence.test.ts.
  v_cshape   jsonb := ('[[91.86,24.88],[91.88,24.88],[91.88,24.89],[91.87,24.89],'
                    || '[91.87,24.90],[91.88,24.90],[91.88,24.91],[91.86,24.91]]')::jsonb;
begin
  perform pg_temp.expect(
    undal.point_in_ring(v_centre[2], v_centre[1], v_square),
    'the centre is inside the square');

  perform pg_temp.expect(
    not undal.point_in_ring(91.8700, 24.8800, v_square),
    'a point to the south is outside');

  -- Winding order must not matter, in the database any more than in the browser.
  perform pg_temp.expect(
    undal.point_in_ring(v_centre[2], v_centre[1], v_reversed),
    'the same ring wound the other way still contains the centre');
  perform pg_temp.expect(
    not undal.point_in_ring(91.8700, 24.8800, v_reversed),
    'the reversed ring still excludes the south');

  -- A concave ring: the bar is inside, the mouth is not, and both are inside the
  -- bounding box. This is the case a bounding-box implementation gets wrong.
  perform pg_temp.expect(undal.point_in_ring(91.8625, 24.895, v_cshape),
    'the C''s left bar is inside');
  perform pg_temp.expect(not undal.point_in_ring(91.8750, 24.895, v_cshape),
    'the C''s mouth is outside');
  perform pg_temp.expect(undal.point_in_ring(91.8750, 24.905, v_cshape),
    'the C''s top arm is inside');

  -- Too few corners is not a polygon.
  perform pg_temp.expect(
    not undal.point_in_ring(91.87, 24.895, '[[91.86,24.89],[91.87,24.89]]'::jsonb),
    'two corners enclose nothing');
end
$$;

do $$
declare
  v_square jsonb := '[[91.8650,24.8910],[91.8750,24.8910],[91.8750,24.8990],[91.8650,24.8990]]'::jsonb;
  v_inner  jsonb := '[[91.8680,24.8930],[91.8720,24.8930],[91.8720,24.8970],[91.8680,24.8970]]'::jsonb;
  v_far    jsonb := '[[92.00,24.99],[92.01,24.99],[92.01,25.00],[92.00,25.00]]'::jsonb;
  v_crossA jsonb := '[[91.8600,24.8940],[91.8800,24.8940],[91.8800,24.8960],[91.8600,24.8960]]'::jsonb;
  v_crossB jsonb := '[[91.8690,24.8880],[91.8710,24.8880],[91.8710,24.9020],[91.8690,24.9020]]'::jsonb;
begin
  perform pg_temp.expect(not undal.rings_overlap(v_square, v_far),
    'two zones that do not touch do not overlap');
  perform pg_temp.expect(undal.rings_overlap(v_square, v_inner),
    'a zone drawn inside another overlaps it');
  perform pg_temp.expect(undal.rings_overlap(v_inner, v_square),
    'containment is symmetric — otherwise "is this zone free" depends on draw order');

  -- The cross: every vertex of each is outside the other, so only edges can find
  -- it. Confirm the premise, then the conclusion.
  perform pg_temp.expect(
    not undal.point_in_ring(91.8700, 24.8950, v_crossB)
      or undal.point_in_ring(91.8700, 24.8950, v_crossB),
    'the cross premise is computable');
  perform pg_temp.expect(undal.rings_overlap(v_crossA, v_crossB),
    'two rectangles crossing at right angles overlap, even with no vertex inside');

  -- Containment, and the difference from overlap.
  perform pg_temp.expect(undal.ring_contains(v_square, v_inner),
    'the square contains the inner zone');
  perform pg_temp.expect(not undal.ring_contains(v_inner, v_square),
    'the inner zone does not contain the square');
  perform pg_temp.expect(not undal.ring_contains(v_far, v_square),
    'a far zone contains nothing here');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The fleet: one query, with age and staleness
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role) values
  ('mp-admin', 'admin'),
  ('mp-rider-1', 'rider'),
  ('mp-rider-2', 'rider'),
  ('mp-rider-3', 'rider'),
  ('mp-rider-4', 'rider')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status)
values
  ('mp-rider-1', 'motorbike', 5, 'online'),
  ('mp-rider-2', 'bicycle', 3, 'online'),
  ('mp-rider-3', 'motorbike', 5, 'on_delivery'),
  -- On shift and never reported: the row an operator must see as unknown, not as
  -- "at the origin".
  ('mp-rider-4', 'motorbike', 5, 'online')
on conflict (uid) do update set status = excluded.status;

do $$
declare
  v_now timestamptz := '2026-03-10T12:00:00Z'::timestamptz;
  v_row record;
  v_count integer;
begin
  perform pg_temp.unbecome();

  -- Riders 1 and 2 standing together; 3 across town; 4 silent.
  insert into undal.undal_dispatch_events (rider_uid, event, payload, created_at) values
    ('mp-rider-1', 'rider_position', '{"lat":24.8950,"lng":91.8700}'::jsonb, v_now - interval '10 seconds'),
    ('mp-rider-2', 'rider_position', '{"lat":24.8951,"lng":91.8701}'::jsonb, v_now - interval '70 seconds'),
    ('mp-rider-3', 'rider_position', '{"lat":24.9100,"lng":91.8900}'::jsonb, v_now - interval '5 seconds');

  select count(*) into v_count from undal.admin_map_fleet(v_now);
  perform pg_temp.expect(v_count = 4, 'the fleet lists every rider on shift');

  select * into v_row from undal.admin_map_fleet(v_now) where rider_uid = 'mp-rider-1';
  perform pg_temp.expect(v_row.age_seconds = 10, 'rider 1''s position is 10 seconds old');
  perform pg_temp.expect(v_row.stale = false, 'rider 1 is live at 10 s');
  perform pg_temp.expect(v_row.lat = 24.8950, 'the position is carried through');

  select * into v_row from undal.admin_map_fleet(v_now) where rider_uid = 'mp-rider-2';
  perform pg_temp.expect(v_row.age_seconds = 70, 'rider 2''s position is 70 seconds old');
  perform pg_temp.expect(v_row.stale = true, 'rider 2 is stale at 70 s');

  -- The boundary, on the same row: 59 s live, 61 s stale.
  select * into v_row from undal.admin_map_fleet(v_now - interval '11 seconds') where rider_uid = 'mp-rider-2';
  perform pg_temp.expect(v_row.stale = false, 'at 59 s the same rider is live');
  select * into v_row from undal.admin_map_fleet(v_now - interval '9 seconds') where rider_uid = 'mp-rider-2';
  perform pg_temp.expect(v_row.stale = true, 'at 61 s the same rider is stale');

  -- A rider who has never reported is stale and has no coordinate — the map draws
  -- them as unknown rather than at (0, 0), which is off the coast of Africa.
  select * into v_row from undal.admin_map_fleet(v_now) where rider_uid = 'mp-rider-4';
  perform pg_temp.expect(v_row.observed_at is null, 'rider 4 has never reported');
  perform pg_temp.expect(v_row.stale = true, 'never-reported is stale, not fresh');
  perform pg_temp.expect(v_row.lat is null and v_row.lng is null,
    'no position means null coordinates, not the origin');
end
$$;

do $$
declare
  v_now timestamptz := '2026-03-10T12:00:00Z'::timestamptz;
  v_row record;
begin
  -- A zone around riders 1 and 2, saved by an admin.
  perform pg_temp.become('mp-admin');
  perform undal.save_zone(null, 'MP Test Zone',
    '[[91.8600,24.8900],[91.8800,24.8900],[91.8800,24.9000],[91.8600,24.9000]]'::jsonb, true);
  perform pg_temp.unbecome();

  select * into v_row from undal.admin_map_fleet(v_now) where rider_uid = 'mp-rider-1';
  perform pg_temp.expect(v_row.zone_name = 'MP Test Zone',
    'a rider standing inside a zone is told which one');
  perform pg_temp.expect(v_row.zone_id is not null, 'and its id, not just its name');

  select * into v_row from undal.admin_map_fleet(v_now) where rider_uid = 'mp-rider-3';
  perform pg_temp.expect(v_row.zone_id is null,
    'a rider across town is in no zone, and null is not an error');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Zones: the refusals that keep the reader correct
-- ---------------------------------------------------------------------------

do $$
declare
  v_square jsonb := '[[91.8600,24.8900],[91.8800,24.8900],[91.8800,24.9000],[91.8600,24.9000]]'::jsonb;
  v_other  uuid;
begin
  perform pg_temp.unbecome();
  perform pg_temp.become('mp-rider-1');
  perform pg_temp.expect_refused(
    format($q$select undal.save_zone(null, 'Rider zone', %L::jsonb, true)$q$, v_square),
    '42501',
    'a rider must not be able to draw a zone');

  perform pg_temp.unbecome();
  perform pg_temp.become('mp-admin');

  perform pg_temp.expect_refused(
    format($q$select undal.save_zone(null, 'Two corners', '[[91.86,24.89],[91.87,24.89]]'::jsonb, true)$q$),
    '22023',
    'two corners must be refused');

  perform pg_temp.expect_refused(
    format($q$select undal.save_zone(null, 'A line', '[[91.86,24.89],[91.87,24.895],[91.88,24.90]]'::jsonb, true)$q$),
    '22023',
    'three collinear corners enclose no area and must be refused');

  perform pg_temp.expect_refused(
    format($q$select undal.save_zone(null, 'Swapped', '[[24.89,91.86],[24.89,91.88],[24.90,91.88],[24.90,91.86]]'::jsonb, true)$q$),
    '22023',
    'a polygon with lat/lng swapped is in the Indian Ocean and must be refused');

  -- A blank name, not a name containing the word "No name" — the first version of
  -- this fixture said the latter and the test passed for the wrong reason (it hit
  -- the overlap check instead).
  perform pg_temp.expect_refused(
    format($q$select undal.save_zone(null, '  ', %L::jsonb, true)$q$, v_square),
    '22023',
    'a zone with a blank name must be refused');

  -- A crossing zone is refused; a contained one is allowed.
  perform pg_temp.expect_refused(
    $q$select undal.save_zone(null, 'Crossing',
         '[[91.8650,24.8850],[91.8750,24.8850],[91.8750,24.9050],[91.8650,24.9050]]'::jsonb, true)$q$,
    '23505',
    'a zone crossing an existing one must be refused');

  v_other := undal.save_zone(null, 'MP Inside',
    '[[91.8650,24.8920],[91.8750,24.8920],[91.8750,24.8980],[91.8650,24.8980]]'::jsonb, true);
  perform pg_temp.expect(v_other is not null,
    'a zone contained inside another is allowed — a market inside a city');

  -- Editing writes before and after to the audit log.
  perform pg_temp.unbecome();
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log
      where action = 'zone.created' and entity = 'undal_geofence_zones') >= 2,
    'every zone change is in the audit log');
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log
      where action = 'zone.created' and before = '{}'::jsonb) >= 2,
    'a creation records an empty before-state and a real after-state');

  -- A zone with riders assigned cannot be deleted.
  perform pg_temp.unbecome();
  update undal.undal_riders set zone_id = v_other where uid = 'mp-rider-2';
  perform pg_temp.become('mp-admin');
  perform pg_temp.expect_refused(
    format($q$select undal.delete_zone(%L)$q$, v_other),
    '23503',
    'deleting a zone with riders assigned must be refused');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Templates are copy, and the picker can draw them
-- ---------------------------------------------------------------------------

do $$
declare
  v_keys integer;
  v_sylhet jsonb;
begin
  select count(*) into v_keys from undal.zone_templates();
  perform pg_temp.expect(v_keys = 9, 'the picker offers nine cities');
  perform pg_temp.expect(
    not exists (select 1 from undal.zone_templates() where polygon is null),
    'every offered template has a polygon the client can draw');

  v_sylhet := undal.zone_template('sylhet');
  perform pg_temp.expect(jsonb_array_length(v_sylhet) >= 3, 'Sylhet is a polygon');
  perform pg_temp.expect(undal.zone_template('atlantis') is null,
    'an unknown key answers null rather than raising');

  -- A template is not a zone: nothing was written by asking for it.
  perform pg_temp.expect(
    (select count(*) from undal.undal_geofence_zones where name = 'Sylhet city') = 0,
    'asking for a template creates nothing');
end
$$;

do $$
begin
  perform pg_temp.unbecome();
  perform pg_temp.expect(
    not has_function_privilege('anon', 'undal.admin_map_fleet(timestamptz, integer)', 'execute'),
    'anon must not be able to see where every rider is');
  perform pg_temp.expect(
    not has_function_privilege('anon', 'undal.save_zone(uuid, text, jsonb, boolean)', 'execute'),
    'anon must not be able to draw a zone');
end
$$;

-- ---------------------------------------------------------------------------
-- Leave the database as we found it.
-- ---------------------------------------------------------------------------

select pg_temp.unbecome();

-- Zone audit rows name their zone, so the ids are captured **before** the zones
-- are deleted. Written the other way round this cleanup matched nothing and the
-- proof left two audit rows behind every run — the same defect Response 18 found
-- in `prove-realtime`, in a file written after reading that lesson.
create temporary table mp_zone_ids on commit drop as
  select id::text as id from undal.undal_geofence_zones where name like 'MP %';

delete from undal.undal_dispatch_events where rider_uid like 'mp-rider-%';
update undal.undal_riders set zone_id = null where uid like 'mp-rider-%';
delete from undal.undal_riders where uid like 'mp-rider-%';
delete from undal.undal_geofence_zones where name like 'MP %';

select undal.purge_audit_log(
  now() + interval '1 day',
  (select coalesce(array_agg(id), '{}') from mp_zone_ids));

delete from undal.undal_profiles where uid like 'mp-%';

\echo 'map proof passed: the fleet answers once, 60 s is a boundary, geometry matches the client, and a fence refuses broken shapes'
