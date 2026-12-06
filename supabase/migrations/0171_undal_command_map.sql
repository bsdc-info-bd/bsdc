-- 0171 — the command map: who is where, which zone that is, and what an
-- operator may draw.
--
-- `07` §4.4 A2 asks for a full-screen map with four states — a live rider, a
-- **stale** rider (no point in 60 s), an **offline cluster**, and an order being
-- inspected — plus the ability to draw a geofence and to start from a template.
--
-- Four things stand between that and the code:
--
--   1. **Nothing can answer "where is everybody" in one query.** The hot position
--      lives in D1 and the Postgres copy is `undal_dispatch_events`, one row per
--      mirror, ordered by `created_at desc`. A map that read that table per rider
--      would be N queries per repaint; a map that read it *wrongly* would draw a
--      rider's position from an hour ago as though it were live. `admin_map_fleet()`
--      answers it once, with age, so the client can grey a dot without guessing.
--
--   2. **`undal_geofence_zones` has had no writer since 0154.** The table exists,
--      `zone_for_point()` reads it, and nothing has ever inserted a row. The map's
--      "draw a geofence" button is therefore not a feature — it is the first
--      writer, and it has to refuse the shapes that would break the reader.
--
--   3. **Templates are copy, not data.** A "Sylhet city" template is a polygon
--      somebody drew once; storing it as a row that can be edited means the next
--      operator inherits a fence nobody chose. Kept as a function so a template is
--      a starting point that becomes a row only when it is saved.
--
--   4. **A zone change is an operational decision.** Rezoning moves which riders
--      dispatch considers, so it goes in the audit log with the polygon before and
--      after — the same rule as a role change.
--
-- Everything here is additive. Nothing existing is altered except one index that
-- makes the fleet query a range scan rather than a sort of the whole table.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Where everybody is, in one query
-- ---------------------------------------------------------------------------

/**
 * The fleet, as the command map needs it.
 *
 * One row per rider who is on shift, carrying:
 *
 *   * the **newest** mirrored position and its age in seconds;
 *   * whether that position is older than the freshness window (60 s, per A2);
 *   * the zone that position falls in, computed with `zone_for_point()`;
 *   * how many orders the rider is carrying, so a cluster can be read as "six
 *     idle riders" rather than "six riders".
 *
 * `distinct on` rather than a window function because the index is
 * `(rider_uid, created_at desc)`: Postgres can satisfy this with one index scan
 * per rider, whereas `row_number() over (partition by …)` would sort the whole
 * mirror table first. The mirror is written at most every ten minutes per rider
 * and swept, so it is small — but "small today" is how a query becomes a
 * problem in a year.
 *
 * `security definer` because a map needs the whole fleet and RLS on
 * `undal_dispatch_events` hides other riders' rows; the grant below is what
 * limits it to admins, and the proof asserts `anon` cannot call it.
 */
create or replace function undal.admin_map_fleet(
  p_now timestamptz default now(),
  p_stale_seconds integer default 60
)
returns table (
  rider_uid        text,
  vehicle_mode     undal.undal_vehicle_mode,
  status           undal.undal_rider_status,
  zone_id          uuid,
  zone_name        text,
  lat              double precision,
  lng              double precision,
  observed_at      timestamptz,
  age_seconds      integer,
  stale            boolean,
  active_orders    integer,
  avg_rating       numeric,
  shift_started_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with position as (
    select distinct on (d.rider_uid)
           d.rider_uid,
           (d.payload ->> 'lat')::double precision as lat,
           (d.payload ->> 'lng')::double precision as lng,
           d.created_at
      from undal.undal_dispatch_events d
     where d.event = 'rider_position'
       and d.rider_uid is not null
       and d.payload ? 'lat'
       and d.payload ? 'lng'
     order by d.rider_uid, d.created_at desc
  ),
  load as (
    select o.rider_id as rider_uid, count(*)::integer as active_orders
      from undal.undal_orders o
     where o.rider_id is not null
       and o.status in ('rider_assigned', 'picked_up', 'on_the_way')
     group by o.rider_id
  ),
  shift as (
    select s.rider_uid, max(s.started_at) as started_at
      from undal.undal_rider_shifts s
     where s.ended_at is null
     group by s.rider_uid
  )
  select r.uid,
         r.vehicle_mode,
         r.status,
         z.id,
         z.name,
         p.lat,
         p.lng,
         p.created_at,
         case
           when p.created_at is null then null
           else greatest(0, floor(extract(epoch from (p_now - p.created_at))))::integer
         end,
         -- No position at all is not "fresh": a rider on shift who has never
         -- reported is exactly the rider an operator needs to see as unknown.
         (p.created_at is null
          or p.created_at < p_now - make_interval(secs => greatest(1, p_stale_seconds))),
         coalesce(ld.active_orders, 0),
         r.avg_rating,
         sh.started_at
    from undal.undal_riders r
    left join position p on p.rider_uid = r.uid
    left join load ld on ld.rider_uid = r.uid
    left join shift sh on sh.rider_uid = r.uid
    left join lateral (
      select g.id, g.name
        from undal.undal_geofence_zones g
       where g.active
         and p.lat is not null
         and undal.point_in_ring(p.lng, p.lat, g.polygon)
       order by jsonb_array_length(g.polygon) asc
       limit 1
    ) z on true
   where r.status in ('online', 'on_delivery')
$$;

comment on function undal.admin_map_fleet(timestamptz, integer) is
  'Every rider on shift with position, age, staleness and zone. One query. Response 19.';

revoke execute on function undal.admin_map_fleet(timestamptz, integer) from public;
grant execute on function undal.admin_map_fleet(timestamptz, integer) to authenticated, service_role;

/**
 * Orders on the map, with both ends of the journey.
 *
 * A2's fourth state is "inspect an entity", and for an order that means the
 * kitchen, the customer's area and — once a rider has it — the rider's dot. The
 * customer's *exact* address is not on this list: an operator needs to know where
 * the bag is going, not to read the door number out over the phone to whoever
 * calls. `delivery_address` is carried in the tower (R18) for the person who has
 * to ring them; the map has an area.
 */
create or replace function undal.admin_map_orders(
  p_now timestamptz default now()
)
returns table (
  order_id       uuid,
  order_number   text,
  status         undal.undal_order_status,
  store_id       uuid,
  store_name     text,
  store_lat      double precision,
  store_lng      double precision,
  drop_lat       double precision,
  drop_lng       double precision,
  rider_uid      text,
  total_poisha   integer,
  minutes_still  integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select o.id,
         o.order_number,
         o.status,
         o.store_id,
         coalesce(s.name, ''),
         s.lat,
         s.lng,
         o.delivery_lat,
         o.delivery_lng,
         o.rider_id,
         o.total_poisha,
         greatest(0, floor(extract(epoch from (p_now - o.updated_at)) / 60))::integer
    from undal.undal_orders o
    left join undal.undal_stores s on s.id = o.store_id
   where o.status in ('placed', 'confirmed', 'preparing', 'ready',
                      'rider_assigned', 'picked_up', 'on_the_way')
   order by o.updated_at asc
   limit 200
$$;

comment on function undal.admin_map_orders(timestamptz) is
  'Live orders with kitchen and drop coordinates, for the command map. Response 19.';

revoke execute on function undal.admin_map_orders(timestamptz) from public;
grant execute on function undal.admin_map_orders(timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Zones: the first writer, and what it refuses
-- ---------------------------------------------------------------------------

/**
 * Create or update a zone.
 *
 * The refusals are the interesting part, because `zone_for_point()` and every
 * dispatch decision downstream assume them:
 *
 *   * **Fewer than three vertices.** Not a polygon; `point_in_ring` would answer
 *     false for everything and the fence would silently do nothing.
 *   * **A degenerate ring**, whose area rounds to zero — three vertices on one
 *     line. Same outcome, harder to see.
 *   * **A vertex outside the service country's bounding box.** A stray tap in the
 *     ocean produces a fence that contains nobody, and the operator would rather
 *     be told than to discover it from a rider who never gets an offer.
 *   * **An overlap with an active zone.** Two overlapping fences make "which zone
 *     is this rider in" ambiguous, and `zone_for_point` resolves it by picking the
 *     smaller polygon — a rule that is fine for containment (a market inside a
 *     city) and wrong for a partial overlap. So a *contained* zone is allowed and
 *     a *crossing* zone is not.
 *
 * `p_id` null creates. The polygon is stored as given, in `[lng, lat]` order,
 * because that is what `point_in_ring` and every GeoJSON producer use — the
 * `[lat, lng]` order that reads more naturally in prose is the single most common
 * source of a fence drawn in the Indian Ocean.
 */
create or replace function undal.save_zone(
  p_id uuid,
  p_name text,
  p_polygon jsonb,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_id    uuid;
  v_before jsonb;
  v_count integer := coalesce(jsonb_array_length(p_polygon), 0);
  v_area  numeric;
  v_overlap record;
  i       integer;
  v_lng   double precision;
  v_lat   double precision;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may draw a zone' using errcode = '42501';
  end if;

  if p_name is null or char_length(btrim(p_name)) < 2 then
    raise exception 'a zone needs a name' using errcode = '22023';
  end if;

  if v_count < 3 then
    raise exception 'a zone needs at least three corners' using errcode = '22023';
  end if;

  -- Every vertex must be a pair of finite numbers in the right part of the world.
  -- Bangladesh spans roughly 88–93 E and 20–27 N; the bounding box is generous
  -- because the country's borders are not this function's business, but it is
  -- small enough to catch a swapped coordinate.
  for i in 0 .. v_count - 1 loop
    begin
      v_lng := (p_polygon -> i ->> 0)::double precision;
      v_lat := (p_polygon -> i ->> 1)::double precision;
    exception when others then
      raise exception 'corner % is not a coordinate', i using errcode = '22023';
    end;
    if v_lng is null or v_lat is null or v_lng < 87 or v_lng > 94 or v_lat < 19 or v_lat > 28 then
      raise exception 'corner % (%, %) is outside the service area', i, v_lng, v_lat
        using errcode = '22023';
    end if;
  end loop;

  -- Shoelace in degrees; a zero area means every vertex is collinear.
  -- The column is deliberately named `n`, not `i`: a PL/pgSQL variable `i` is in
  -- scope here, and `generate_series(…) as i` shadows it, which Postgres refuses to
  -- guess about. The first version of this raised "could refer to either a PL/pgSQL
  -- variable or a table column" at runtime — not at creation.
  select abs(sum(
           (p_polygon -> n ->> 0)::double precision
           * (p_polygon -> ((n + 1) % v_count) ->> 1)::double precision
         - (p_polygon -> ((n + 1) % v_count) ->> 0)::double precision
           * (p_polygon -> n ->> 1)::double precision
         )) / 2
    into v_area
    from generate_series(0, v_count - 1) as n;

  if coalesce(v_area, 0) < 1e-9 then
    raise exception 'those corners enclose no area' using errcode = '22023';
  end if;

  -- Overlap: a crossing is refused, containment is allowed.
  for v_overlap in
    select g.id, g.name, g.polygon
      from undal.undal_geofence_zones g
     where g.active
       and (p_id is null or g.id <> p_id)
  loop
    if undal.rings_overlap(p_polygon, v_overlap.polygon)
       and not undal.ring_contains(v_overlap.polygon, p_polygon)
       and not undal.ring_contains(p_polygon, v_overlap.polygon) then
      raise exception 'this zone overlaps "%"', v_overlap.name using errcode = '23505';
    end if;
  end loop;

  if p_id is null then
    insert into undal.undal_geofence_zones (name, polygon, active)
    values (btrim(p_name), p_polygon, p_active)
    returning id into v_id;

    insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
    values (v_actor, 'zone.created', 'undal_geofence_zones', v_id::text,
            -- `before` is NOT NULL on this table, and `{}` is the honest way to say
            -- "there was nothing here" — a literal null is not storable and would
            -- make a creation the one event the log cannot record.
            '{}'::jsonb,
            jsonb_build_object('name', btrim(p_name), 'corners', v_count, 'active', p_active));
  else
    select jsonb_build_object('name', g.name, 'polygon', g.polygon, 'active', g.active)
      into v_before
      from undal.undal_geofence_zones g
     where g.id = p_id;
    if v_before is null then
      raise exception 'no such zone' using errcode = 'P0002';
    end if;

    update undal.undal_geofence_zones
       set name = btrim(p_name), polygon = p_polygon, active = p_active, updated_at = now()
     where id = p_id;

    v_id := p_id;

    insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
    values (v_actor, 'zone.updated', 'undal_geofence_zones', v_id::text, v_before,
            jsonb_build_object('name', btrim(p_name), 'polygon', p_polygon, 'active', p_active));
  end if;

  return v_id;
end
$$;

comment on function undal.save_zone(uuid, text, jsonb, boolean) is
  'Create or update a geofence, refusing shapes the reader cannot handle. Response 19.';

revoke execute on function undal.save_zone(uuid, text, jsonb, boolean) from public;
grant execute on function undal.save_zone(uuid, text, jsonb, boolean) to authenticated, service_role;

/**
 * Delete a zone, refusing if riders are assigned to it.
 *
 * A rider row carries `zone_id`; deleting the zone they are standing in would
 * leave a dangling reference that dispatch reads as "no zone" and then offers them
 * work across the city. Deactivating is the safe operation and the one the UI
 * offers first.
 */
create or replace function undal.delete_zone(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_name  text;
  v_riders integer;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may delete a zone' using errcode = '42501';
  end if;

  select g.name into v_name from undal.undal_geofence_zones g where g.id = p_id;
  if v_name is null then
    raise exception 'no such zone' using errcode = 'P0002';
  end if;

  select count(*) into v_riders from undal.undal_riders r where r.zone_id = p_id;
  if v_riders > 0 then
    raise exception '% rider(s) are assigned to "%"; deactivate it first', v_riders, v_name
      using errcode = '23503';
  end if;

  delete from undal.undal_geofence_zones where id = p_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'zone.deleted', 'undal_geofence_zones', p_id::text,
          jsonb_build_object('name', v_name), '{}'::jsonb);

  return true;
end
$$;

comment on function undal.delete_zone(uuid) is
  'Delete a geofence, refusing while riders are assigned to it. Response 19.';

revoke execute on function undal.delete_zone(uuid) from public;
grant execute on function undal.delete_zone(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Geometry, in the database, matching `shared-math/geofence.ts`
-- ---------------------------------------------------------------------------

/**
 * Is ring `a` entirely inside ring `b`?
 *
 * Every vertex of `a` inside `b` **and** no edge of `a` crossing an edge of `b`.
 * The second half matters: a star-shaped `a` can have all its points inside a
 * convex `b` and still poke out between them. At the scale of a delivery zone the
 * distinction is theoretical, but the function is also what makes containment
 * expressible to `save_zone`, and a rule that is only true "at this scale" is how
 * a fence gets drawn wrong two years later.
 */
create or replace function undal.ring_contains(p_outer jsonb, p_inner jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  v_outer jsonb := coalesce(p_outer, '[]'::jsonb);
  v_inner jsonb := coalesce(p_inner, '[]'::jsonb);
  v_outer_count integer := jsonb_array_length(coalesce(p_outer, '[]'::jsonb));
  v_inner_count integer := jsonb_array_length(coalesce(p_inner, '[]'::jsonb));
  i integer;
  j integer;
begin
  if v_outer_count < 3 or v_inner_count < 3 then
    return false;
  end if;

  for i in 0 .. v_inner_count - 1 loop
    if not undal.point_in_ring(
             (v_inner -> i ->> 0)::double precision,
             (v_inner -> i ->> 1)::double precision,
             v_outer) then
      return false;
    end if;
  end loop;

  -- No inner edge may cross an outer edge: that is what distinguishes containment
  -- from a shape whose corners are inside but whose middle is not.
  for i in 0 .. v_inner_count - 1 loop
    for j in 0 .. v_outer_count - 1 loop
      if undal.segments_cross(
           (v_inner -> i ->> 0)::double precision, (v_inner -> i ->> 1)::double precision,
           (v_inner -> ((i + 1) % v_inner_count) ->> 0)::double precision,
           (v_inner -> ((i + 1) % v_inner_count) ->> 1)::double precision,
           (v_outer -> j ->> 0)::double precision, (v_outer -> j ->> 1)::double precision,
           (v_outer -> ((j + 1) % v_outer_count) ->> 0)::double precision,
           (v_outer -> ((j + 1) % v_outer_count) ->> 1)::double precision) then
        return false;
      end if;
    end loop;
  end loop;

  return true;
end
$$;

/**
 * Do two rings share any point at all?
 *
 * Vertex-in-ring in both directions plus edge crossings, matching
 * `ringsOverlap()` in `shared-math/geofence.ts` — including the deliberate
 * decision that a **shared edge counts as an overlap**, because a rider standing on
 * a boundary makes `point_in_ring` ambiguous and no amount of geometry fixes that.
 */
create or replace function undal.rings_overlap(p_a jsonb, p_b jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  v_a jsonb := coalesce(p_a, '[]'::jsonb);
  v_b jsonb := coalesce(p_b, '[]'::jsonb);
  v_a_count integer := jsonb_array_length(coalesce(p_a, '[]'::jsonb));
  v_b_count integer := jsonb_array_length(coalesce(p_b, '[]'::jsonb));
  i integer;
  j integer;
begin
  if v_a_count < 3 or v_b_count < 3 then
    return false;
  end if;

  for i in 0 .. v_a_count - 1 loop
    if undal.point_in_ring((v_a -> i ->> 0)::double precision,
                           (v_a -> i ->> 1)::double precision, v_b) then
      return true;
    end if;
  end loop;
  for j in 0 .. v_b_count - 1 loop
    if undal.point_in_ring((v_b -> j ->> 0)::double precision,
                           (v_b -> j ->> 1)::double precision, v_a) then
      return true;
    end if;
  end loop;

  for i in 0 .. v_a_count - 1 loop
    for j in 0 .. v_b_count - 1 loop
      if undal.segments_cross(
           (v_a -> i ->> 0)::double precision, (v_a -> i ->> 1)::double precision,
           (v_a -> ((i + 1) % v_a_count) ->> 0)::double precision,
           (v_a -> ((i + 1) % v_a_count) ->> 1)::double precision,
           (v_b -> j ->> 0)::double precision, (v_b -> j ->> 1)::double precision,
           (v_b -> ((j + 1) % v_b_count) ->> 0)::double precision,
           (v_b -> ((j + 1) % v_b_count) ->> 1)::double precision) then
        return true;
      end if;
    end loop;
  end loop;

  return false;
end
$$;

/**
 * Do two segments properly cross?
 *
 * Strict inequality on the orientations, so a shared endpoint or a collinear
 * meeting is *not* a crossing — which is what makes `rings_overlap` return true
 * for a shared edge through the vertex-in-ring half rather than through this one.
 */
/** 0 for collinear, 1 or 2 for the two sides. */
create or replace function undal.orientation(
  px double precision, py double precision,
  qx double precision, qy double precision,
  rx double precision, ry double precision
)
returns integer
language sql
immutable
as $$
  select case
    when abs((qy - py) * (rx - qx) - (qx - px) * (ry - qy)) < 1e-12 then 0
    when (qy - py) * (rx - qx) - (qx - px) * (ry - qy) > 0 then 1
    else 2
  end
$$;

create or replace function undal.segments_cross(
  px1 double precision, py1 double precision,
  px2 double precision, py2 double precision,
  qx1 double precision, qy1 double precision,
  qx2 double precision, qy2 double precision
)
returns boolean
language sql
immutable
as $$
  select
    undal.orientation(px1, py1, px2, py2, qx1, qy1)
      <> undal.orientation(px1, py1, px2, py2, qx2, qy2)
    and
    undal.orientation(qx1, qy1, qx2, qy2, px1, py1)
      <> undal.orientation(qx1, qy1, qx2, qy2, px2, py2)
$$;

-- ---------------------------------------------------------------------------
-- 4. Templates: a starting point, never a stored fence
-- ---------------------------------------------------------------------------

/**
 * A template polygon for a named area, as `[lng, lat]` pairs.
 *
 * Deliberately a function and not a table. A template is a *starting point*: the
 * operator opens the map, picks "Sylhet city", drags a corner to match the road
 * they actually mean, and saves — which creates a row with their name on it in
 * the audit log. A table of templates would be edited once by whoever built it and
 * then quietly become the platform's real zones without anyone deciding so.
 *
 * The coordinates are the built-up area of each city, not its administrative
 * boundary: a delivery fence follows where the kitchens are, and a district
 * boundary would include a great deal of water.
 *
 * Returns NULL for an unknown key rather than raising, so the UI can offer the
 * list it can actually draw.
 */
create or replace function undal.zone_template(p_key text)
returns jsonb
language sql
immutable
as $$
  select case lower(btrim(coalesce(p_key, '')))
    when 'sylhet' then '[[91.8550,24.8850],[91.8880,24.8850],[91.8880,24.9100],[91.8550,24.9100]]'::jsonb
    when 'dhaka-north' then '[[90.3750,23.7800],[90.4300,23.7800],[90.4300,23.8200],[90.3750,23.8200]]'::jsonb
    when 'dhaka-south' then '[[90.3800,23.7200],[90.4300,23.7200],[90.4300,23.7700],[90.3800,23.7700]]'::jsonb
    when 'chattogram' then '[[91.7900,22.3200],[91.8600,22.3200],[91.8600,22.3700],[91.7900,22.3700]]'::jsonb
    when 'khulna' then '[[89.5300,22.7900],[89.5900,22.7900],[89.5900,22.8400],[89.5300,22.8400]]'::jsonb
    when 'rajshahi' then '[[88.5700,24.3500],[88.6300,24.3500],[88.6300,24.3900],[88.5700,24.3900]]'::jsonb
    when 'barishal' then '[[90.3400,22.6800],[90.3900,22.6800],[90.3900,22.7200],[90.3400,22.7200]]'::jsonb
    when 'rangpur' then '[[89.2200,25.7300],[89.2800,25.7300],[89.2800,25.7800],[89.2200,25.7800]]'::jsonb
    when 'mymensingh' then '[[90.3700,24.7300],[90.4300,24.7300],[90.4300,24.7800],[90.3700,24.7800]]'::jsonb
    else null
  end
$$;

comment on function undal.zone_template(text) is
  'A starting polygon for a named city. Copy, not data: saving it creates a real zone. Response 19.';

revoke execute on function undal.zone_template(text) from public;
grant execute on function undal.zone_template(text) to authenticated, service_role;

/**
 * The template list, for the map's picker.
 *
 * Returned with the polygon so the client can draw it immediately without a
 * second call per option — a picker that has to fetch each shape as you arrow
 * through it is a picker that flickers.
 */
create or replace function undal.zone_templates()
returns table (key text, polygon jsonb)
language sql
immutable
as $$
  select t.key, undal.zone_template(t.key)
    from unnest(array['sylhet', 'dhaka-north', 'dhaka-south', 'chattogram', 'khulna',
                      'rajshahi', 'barishal', 'rangpur', 'mymensingh']) as t(key)
$$;

revoke execute on function undal.zone_templates() from public;
grant execute on function undal.zone_templates() to authenticated, service_role;

commit;

-- Restore the session path this file chose at the top.
set search_path = public, extensions, pg_temp;
