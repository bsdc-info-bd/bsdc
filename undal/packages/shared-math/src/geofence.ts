/**
 * Geofence geometry — the command map's arithmetic.
 *
 * The map draws polygons, a rider's dot has to fall inside one, and a cluster of
 * idle riders has to be told apart from three riders passing each other. All of
 * that is geometry, and geometry is exactly the kind of thing that looks right on
 * a screenshot and is wrong at the edges: a ring wound the other way, a rider
 * standing precisely on a boundary, a "cluster" that is really two people on the
 * same road.
 *
 * The functions here are pure and pinned by tests, and `undal.point_in_ring()` in
 * Postgres is deliberately a *reimplementation* of the same rule rather than a
 * shared library — because the database has to answer the question in a `where`
 * clause, and a query that called out to JavaScript would be a query with a
 * network hop in it. The two are tested against the same cases, including the
 * winding-order and on-the-boundary ones, so a divergence is a test failure
 * rather than a rider who is in a zone on the server and outside it on the map.
 */

/** A point in the ring format the database stores: `[lng, lat]`. */
export type Ring = ReadonlyArray<readonly [number, number]>;

export interface Point {
  readonly lat: number;
  readonly lng: number;
}

/**
 * Is a point inside a ring?
 *
 * Ray casting, the same algorithm as `undal.point_in_ring()`. Returns false for
 * anything that is not a polygon — fewer than three vertices cannot enclose an
 * area, and a half-drawn template must not swallow the whole city.
 *
 * **Winding order does not matter.** A ray cast counts edge crossings, so a ring
 * drawn clockwise and the same ring drawn anticlockwise give the same answer. A
 * naive "signed area" test does not, and that is the bug this comment exists to
 * prevent someone reintroducing.
 *
 * A point exactly on an edge is not guaranteed either way — floating point has no
 * exact answer there — so callers that care about a boundary use `distanceToRing`
 * and a tolerance instead.
 */
export function pointInRing(point: Point, ring: Ring): boolean {
  if (ring.length < 3) return false;

  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const previous = ring[j];
    if (!current || !previous) continue;

    const xi = current[0];
    const yi = current[1];
    const xj = previous[0];
    const yj = previous[1];

    // The classic crossing test: the edge straddles the point's latitude, and the
    // point is to the left of the intersection. `nullif` guards the horizontal
    // edge, whose slope is undefined and which can never be crossed by the ray.
    const straddles = yi > point.lat !== yj > point.lat;
    if (straddles) {
      const denominator = yj - yi;
      if (denominator !== 0) {
        const crossingLng = ((xj - xi) * (point.lat - yi)) / denominator + xi;
        if (point.lng < crossingLng) inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * Signed area of a ring in square degrees.
 *
 * Only ever used to decide orientation and to refuse a degenerate polygon, never
 * shown to anybody: a square degree is not a unit of anything meaningful, and a
 * "0.0004 km²" in a UI is a number nobody can check.
 */
export function ringArea(ring: Ring): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const previous = ring[j];
    if (!current || !previous) continue;
    sum += previous[0] * current[1] - current[0] * previous[1];
  }
  return Math.abs(sum / 2);
}

/**
 * Distance from a point to the nearest edge of a ring, in metres.
 *
 * Haversine to each **segment** rather than to each vertex: a rider 50 m from the
 * middle of a 2 km edge is 50 m from the fence, and measuring to the corners
 * would say 1 km. That is the difference between "they are at the boundary" and
 * "they are nowhere near it", and the command map uses it to soften the edge of
 * a zone rather than to draw a hard line through somebody's living room.
 */
export function distanceToRing(point: Point, ring: Ring): number {
  if (ring.length === 0) return Infinity;
  if (ring.length === 1) {
    const only = ring[0];
    return only ? haversineMetres(point, { lat: only[1], lng: only[0] }) : Infinity;
  }

  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const previous = ring[j];
    if (!current || !previous) continue;
    const from = { lat: previous[1], lng: previous[0] };
    const to = { lat: current[1], lng: current[0] };
    best = Math.min(best, distanceToSegmentMetres(point, from, to));
  }
  return best;
}

/** Haversine in metres — matches `undal.km_between` and `haversineKm` in `dispatch.ts`. */
export function haversineMetres(a: Point, b: Point): number {
  const toRad = (value: number): number => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * Distance from a point to a great-circle segment, in metres.
 *
 * Projects onto the segment in a local equirectangular frame — accurate to well
 * under a metre at the distances a delivery zone spans (a few km), and far
 * cheaper than the vector form. A zone that spans a degree of latitude would need
 * the exact form; a zone that spans a degree of latitude is not a delivery zone.
 */
function distanceToSegmentMetres(point: Point, from: Point, to: Point): number {
  // Metres per degree, at this latitude. Longitude shrinks by cos(lat); latitude
  // does not, which is the whole reason a naive planar projection puts a zone's
  // corners in the wrong place.
  const metresPerDegree = 111_320;
  const latScale = metresPerDegree;
  const lngScale = metresPerDegree * Math.cos((point.lat * Math.PI) / 180);

  const px = point.lng * lngScale;
  const py = point.lat * latScale;
  const ax = from.lng * lngScale;
  const ay = from.lat * latScale;
  const bx = to.lng * lngScale;
  const by = to.lat * latScale;

  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;

  // A degenerate segment is a point.
  if (lengthSquared === 0) return Math.hypot(px - ax, py - ay);

  // Clamp to [0, 1]: outside that range the nearest point on the *line* is beyond
  // the segment, and the answer must be the endpoint.
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Do two rings overlap? Used to refuse a zone drawn on top of another.
 *
 * Two tests, because neither alone is right: a vertex of one inside the other
 * catches containment and most overlaps, and an edge crossing catches the
 * "X" case where no vertex of either is inside the other. Two convex rectangles
 * arranged as a cross are the case that a vertex-only test misses, and it is
 * exactly the shape someone draws by accident when splitting a road.
 */
export function ringsOverlap(a: Ring, b: Ring): boolean {
  if (a.length < 3 || b.length < 3) return false;

  for (const [lng, lat] of a) {
    if (pointInRing({ lat, lng }, b)) return true;
  }
  for (const [lng, lat] of b) {
    if (pointInRing({ lat, lng }, a)) return true;
  }

  for (let i = 0; i < a.length; i += 1) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    if (!a1 || !a2) continue;
    for (let j = 0; j < b.length; j += 1) {
      const b1 = b[j];
      const b2 = b[(j + 1) % b.length];
      if (!b1 || !b2) continue;
      if (segmentsCross(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function orientation(
  p: readonly [number, number],
  q: readonly [number, number],
  r: readonly [number, number],
): number {
  const value = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
  if (Math.abs(value) < 1e-12) return 0;
  return value > 0 ? 1 : 2;
}

/** Do two planar segments cross? Collinear touching is deliberately not a crossing. */
function segmentsCross(
  p1: readonly [number, number],
  q1: readonly [number, number],
  p2: readonly [number, number],
  q2: readonly [number, number],
): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);
  return o1 !== o2 && o3 !== o4;
}

/**
 * The bounding box of a ring, with a small margin.
 *
 * The map's initial viewport needs to show a zone without five pixels of it
 * clipped, so the box is padded by `marginDegrees` (about 50 m at this latitude
 * by default).
 */
export function ringBounds(
  ring: Ring,
  marginDegrees = 0.0005,
): { south: number; west: number; north: number; east: number } | null {
  if (ring.length === 0) return null;
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const [lng, lat] of ring) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
  }
  return {
    south: south - marginDegrees,
    west: west - marginDegrees,
    north: north + marginDegrees,
    east: east + marginDegrees,
  };
}

/* ------------------------------------------------------------------------- */
/* Clusters                                                                   */
/* ------------------------------------------------------------------------- */

export interface ClusterInput {
  readonly uid: string;
  readonly lat: number;
  readonly lng: number;
  /** True when the position is older than the freshness window. */
  readonly stale: boolean;
  /** Orders this rider is currently carrying. */
  readonly activeOrders?: number;
}

export interface Cluster<C extends ClusterInput = ClusterInput> {
  /** Stable label for the map: the first member's uid, so it does not jitter. */
  readonly id: string;
  readonly lat: number;
  readonly lng: number;
  readonly members: readonly C[];
  /** True when every member is stale — an offline cluster, per `07` §4.4 A2. */
  readonly stale: boolean;
  /** Members with at least one order in the bag. */
  readonly busy: number;
}

/**
 * Group riders who are standing together.
 *
 * Single-linkage clustering on a metre threshold: two riders within `radiusM` of
 * *each other* are together, transitively. Naive centroid clustering (assign to
 * the first cluster whose centre is close) splits a line of three riders into two
 * clusters depending on iteration order, which makes a cluster count that changes
 * between two identical requests — and a map whose numbers move without anything
 * moving is a map an operator stops believing.
 *
 * The centroid is the **mean of members**, not the first rider's position, so a
 * cluster of four does not sit on top of one of them.
 */
export function clusterPositions<C extends ClusterInput>(
  riders: readonly C[],
  radiusM = 120,
): Cluster<C>[] {
  const remaining = riders.slice();
  const clusters: Cluster<C>[] = [];

  while (remaining.length > 0) {
    const seed = remaining.shift();
    if (!seed) break;

    const members: C[] = [seed];
    // Grow the cluster until nothing new joins it. `while` rather than one pass,
    // because single linkage is transitive: A–B and B–C must land in one cluster
    // even when A and C are far apart.
    let grew = true;
    while (grew) {
      grew = false;
      for (let index = remaining.length - 1; index >= 0; index -= 1) {
        const candidate = remaining[index];
        if (!candidate) continue;
        const joins = members.some(
          (member) => haversineMetres(member, candidate) <= radiusM,
        );
        if (joins) {
          members.push(candidate);
          remaining.splice(index, 1);
          grew = true;
        }
      }
    }

    const lat = members.reduce((sum, member) => sum + member.lat, 0) / members.length;
    const lng = members.reduce((sum, member) => sum + member.lng, 0) / members.length;

    clusters.push({
      id: members[0]?.uid ?? seed.uid,
      lat,
      lng,
      members,
      stale: members.every((member) => member.stale),
      busy: members.filter((member) => (member.activeOrders ?? 0) > 0).length,
    });
  }

  // Biggest cluster first: it is the one the operator is looking for.
  return clusters.sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id));
}

/**
 * Is a position stale?
 *
 * `07` §4.4 A2 asks specifically for "stale rider (no point in 60 s)". Sixty
 * seconds is chosen against the writer, not against taste: the rider app posts on
 * a 100 m delta with a heartbeat, so a rider sitting still still reports
 * `isStale()` in `shared-math/dispatch` says 20 s (the write cadence), and this
 * says 60 s (the draw cadence) — the map is allowed to be more forgiving than the
 * dispatcher, because a dot that flickers grey every twenty seconds is noise.
 */
export const STALE_POSITION_MS = 60_000;

export function isPositionStale(observedAt: Date | string, now: Date): boolean {
  const observed = observedAt instanceof Date ? observedAt : new Date(observedAt);
  if (Number.isNaN(observed.getTime())) return true;
  return now.getTime() - observed.getTime() > STALE_POSITION_MS;
}
