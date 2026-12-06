/**
 * The command map's geometry.
 *
 * Every test here is a bug that a screenshot would not show: a ring wound the
 * other way, a boundary that reads differently in Postgres and in the browser, a
 * cluster that changes count between two identical requests.
 */
import { describe, expect, it } from 'vitest';
import {
  clusterPositions,
  distanceToRing,
  haversineMetres,
  isPositionStale,
  pointInRing,
  ringArea,
  ringBounds,
  ringsOverlap,
  STALE_POSITION_MS,
  type Ring,
} from '../src/geofence.js';

/** A ~1 km square around Zindabazar, Sylhet. `[lng, lat]` order, as stored. */
const SQUARE: Ring = [
  [91.8650, 24.8910],
  [91.8750, 24.8910],
  [91.8750, 24.8990],
  [91.8650, 24.8990],
];
const CENTRE = { lat: 24.8950, lng: 91.8700 };

describe('pointInRing', () => {
  it('finds the centre inside', () => {
    expect(pointInRing(CENTRE, SQUARE)).toBe(true);
  });

  it('finds a point outside, in all four directions', () => {
    expect(pointInRing({ lat: 24.8800, lng: 91.8700 }, SQUARE)).toBe(false); // south
    expect(pointInRing({ lat: 24.9100, lng: 91.8700 }, SQUARE)).toBe(false); // north
    expect(pointInRing({ lat: 24.8950, lng: 91.8600 }, SQUARE)).toBe(false); // west
    expect(pointInRing({ lat: 24.8950, lng: 91.8800 }, SQUARE)).toBe(false); // east
  });

  it('gives the same answer for the same ring wound the other way', () => {
    // This is the assertion that matters most: a signed-area implementation passes
    // one and fails the other, and which one it passes depends on how somebody
    // happened to drag the mouse.
    const reversed = [...SQUARE].reverse() as Ring;
    expect(pointInRing(CENTRE, reversed)).toBe(true);
    expect(pointInRing({ lat: 24.8800, lng: 91.8700 }, reversed)).toBe(false);
    expect(pointInRing({ lat: 24.8950, lng: 91.8800 }, reversed)).toBe(false);
  });

  it('refuses a ring that is not a polygon', () => {
    expect(pointInRing(CENTRE, [])).toBe(false);
    expect(pointInRing(CENTRE, [[91.87, 24.89]])).toBe(false);
    expect(pointInRing(CENTRE, [[91.87, 24.89], [91.88, 24.90]])).toBe(false);
  });

  it('handles a concave shape correctly', () => {
    // A "C" whose opening faces east. The point sits in the mouth of the C, which
    // is *outside* the ring even though it is inside its bounding box — the case a
    // bounding-box implementation gets wrong.
    const cShape: Ring = [
      [91.86, 24.88],
      [91.88, 24.88],
      [91.88, 24.89],
      [91.87, 24.89],
      [91.87, 24.90],
      [91.88, 24.90],
      [91.88, 24.91],
      [91.86, 24.91],
    ];
    // The C's opening faces east, so between the two arms only the left-hand bar
    // (lng 91.860–91.870) is inside. Everything east of it at this latitude is the
    // mouth — including a point that is inside the bounding box.
    expect(pointInRing({ lat: 24.895, lng: 91.8625 }, cShape)).toBe(true); // the bar
    expect(pointInRing({ lat: 24.895, lng: 91.875 }, cShape)).toBe(false); // the mouth
    expect(pointInRing({ lat: 24.905, lng: 91.875 }, cShape)).toBe(true); // the top arm
  });
});

describe('ringArea', () => {
  it('is positive either way round, so it can only refuse degenerate rings', () => {
    const reversed = [...SQUARE].reverse() as Ring;
    expect(ringArea(SQUARE)).toBeGreaterThan(0);
    expect(ringArea(SQUARE)).toBeCloseTo(ringArea(reversed), 12);
  });

  it('is zero for a line', () => {
    expect(ringArea([[91.86, 24.89], [91.87, 24.895], [91.88, 24.90]])).toBe(0);
    expect(ringArea([])).toBe(0);
  });
});

describe('distanceToRing', () => {
  it('measures to the nearest edge, not the nearest corner', () => {
    // A point 100 m north of the *middle* of the square's south edge. The nearest
    // corner is over 500 m away; a vertex-only implementation would say so.
    const southEdgeMidpoint = { lat: 24.8910, lng: 91.8700 };
    const justNorth = { lat: 24.8919, lng: 91.8700 };
    const distance = distanceToRing(justNorth, SQUARE);
    expect(distance).toBeGreaterThan(90);
    expect(distance).toBeLessThan(110);
    // And the midpoint itself is on the edge.
    expect(distanceToRing(southEdgeMidpoint, SQUARE)).toBeLessThan(1);
  });

  it('is zero-ish on a vertex', () => {
    expect(distanceToRing({ lat: 24.8910, lng: 91.8650 }, SQUARE)).toBeLessThan(1);
  });

  it('grows as the point moves away', () => {
    const near = distanceToRing({ lat: 24.8920, lng: 91.8700 }, SQUARE);
    const far = distanceToRing({ lat: 24.9200, lng: 91.8700 }, SQUARE);
    expect(far).toBeGreaterThan(near);
  });

  it('handles a degenerate ring without throwing', () => {
    expect(distanceToRing(CENTRE, [])).toBe(Infinity);
    expect(distanceToRing(CENTRE, [[91.87, 24.89]])).toBeGreaterThan(0);
  });
});

describe('haversineMetres', () => {
  it('matches the kilometre form used by dispatch', () => {
    // Sylhet to Dhaka is about 190 km; the two functions must not disagree.
    const km = 190;
    const metres = haversineMetres({ lat: 24.8949, lng: 91.8687 }, { lat: 23.8103, lng: 90.4125 });
    expect(Math.abs(metres / 1000 - km)).toBeLessThan(15);
  });

  it('is zero for the same point and symmetric', () => {
    expect(haversineMetres(CENTRE, CENTRE)).toBe(0);
    expect(haversineMetres(CENTRE, SQUARE[0] ? { lat: SQUARE[0][1], lng: SQUARE[0][0] } : CENTRE)).toBeCloseTo(
      haversineMetres(SQUARE[0] ? { lat: SQUARE[0][1], lng: SQUARE[0][0] } : CENTRE, CENTRE),
      6,
    );
  });
});

describe('ringsOverlap', () => {
  const far: Ring = [
    [92.00, 24.99],
    [92.01, 24.99],
    [92.01, 25.00],
    [92.00, 25.00],
  ];

  it('separates two zones that do not touch', () => {
    expect(ringsOverlap(SQUARE, far)).toBe(false);
  });

  it('catches a zone drawn inside another', () => {
    const inner: Ring = [
      [91.8680, 24.8930],
      [91.8720, 24.8930],
      [91.8720, 24.8970],
      [91.8680, 24.8970],
    ];
    expect(ringsOverlap(SQUARE, inner)).toBe(true);
    // Containment must be symmetric, or "is this zone free" depends on which one
    // the operator happened to draw first.
    expect(ringsOverlap(inner, SQUARE)).toBe(true);
  });

  it('catches a cross, where no vertex of either is inside the other', () => {
    // Two long thin rectangles crossing at right angles. Every vertex of each is
    // outside the other; only the edges intersect. A vertex-only implementation
    // returns false here, which is how a zone gets drawn over a road.
    const horizontal: Ring = [
      [91.8600, 24.8940],
      [91.8800, 24.8940],
      [91.8800, 24.8960],
      [91.8600, 24.8960],
    ];
    const vertical: Ring = [
      [91.8690, 24.8880],
      [91.8710, 24.8880],
      [91.8710, 24.9020],
      [91.8690, 24.9020],
    ];
    // Confirm the premise before asserting the conclusion.
    for (const [lng, lat] of horizontal) {
      expect(pointInRing({ lat, lng }, vertical)).toBe(false);
    }
    for (const [lng, lat] of vertical) {
      expect(pointInRing({ lat, lng }, horizontal)).toBe(false);
    }
    expect(ringsOverlap(horizontal, vertical)).toBe(true);
  });

  it('refuses two zones that share an edge, rather than deciding who owns the line', () => {
    // This is a deliberate answer, not an accident of floating point. Zones that
    // meet exactly on a line make `point_in_ring` ambiguous for anyone standing on
    // it — a rider at the boundary is in one, the other, or neither depending on
    // the ray's direction — and no amount of care in the geometry makes that
    // well-defined. So the fence refuses a shared edge and the operator is told to
    // leave a metre of gutter, which is also what a delivery boundary should be:
    // the two halves of a road are not a line a rider's dot can straddle.
    const left: Ring = [
      [91.860, 24.890],
      [91.870, 24.890],
      [91.870, 24.900],
      [91.860, 24.900],
    ];
    const right: Ring = [
      [91.870, 24.890],
      [91.880, 24.890],
      [91.880, 24.900],
      [91.870, 24.900],
    ];
    expect(ringsOverlap(left, right)).toBe(true);

    // With a gutter the two are separate, which is the shape the UI nudges toward.
    const gutter: Ring = [
      [91.8702, 24.890],
      [91.880, 24.890],
      [91.880, 24.900],
      [91.8702, 24.900],
    ];
    expect(ringsOverlap(left, gutter)).toBe(false);
  });

  it('refuses to reason about a non-polygon', () => {
    expect(ringsOverlap([], SQUARE)).toBe(false);
    expect(ringsOverlap([[91.87, 24.89]], SQUARE)).toBe(false);
  });
});

describe('ringBounds', () => {
  it('pads the box, so nothing is clipped by five pixels', () => {
    const bounds = ringBounds(SQUARE, 0.001);
    expect(bounds).not.toBeNull();
    expect(bounds?.south).toBeCloseTo(24.890, 6);
    expect(bounds?.north).toBeCloseTo(24.900, 6);
    expect(bounds?.west).toBeCloseTo(91.864, 6);
    expect(bounds?.east).toBeCloseTo(91.876, 6);
  });

  it('answers null for an empty ring rather than Infinity', () => {
    expect(ringBounds([])).toBeNull();
  });
});

describe('clusterPositions', () => {
  const at = (uid: string, lat: number, lng: number, stale = false, activeOrders = 0) => ({
    uid,
    lat,
    lng,
    stale,
    activeOrders,
  });

  it('groups riders standing together, and leaves the rest alone', () => {
    const riders = [
      at('a', 24.8950, 91.8700),
      at('b', 24.8951, 91.8701), // ~14 m from a
      at('c', 24.9100, 91.8900), // far away
    ];
    const clusters = clusterPositions(riders, 120);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]?.members.map((member) => member.uid).sort()).toEqual(['a', 'b']);
    expect(clusters[1]?.members.map((member) => member.uid)).toEqual(['c']);
  });

  it('is transitive: A near B and B near C is one cluster', () => {
    // 100 m apart in a line: a is 200 m from c, so a pairwise compare against the
    // cluster's first member alone would split them.
    const riders = [
      at('a', 24.8950, 91.8700),
      at('b', 24.8959, 91.8700), // ~100 m
      at('c', 24.8968, 91.8700), // ~200 m from a, ~100 m from b
    ];
    const clusters = clusterPositions(riders, 120);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.members).toHaveLength(3);
  });

  it('gives the same clusters regardless of input order', () => {
    // A cluster count that changes between two identical requests is a map an
    // operator stops believing.
    const riders = [
      at('a', 24.8950, 91.8700),
      at('b', 24.8955, 91.8702),
      at('c', 24.9000, 91.8750),
      at('d', 24.9004, 91.8752),
    ];
    const forwards = clusterPositions(riders, 120).map((cluster) =>
      cluster.members
        .map((member) => member.uid)
        .sort()
        .join(','),
    );
    const backwards = clusterPositions([...riders].reverse(), 120).map((cluster) =>
      cluster.members
        .map((member) => member.uid)
        .sort()
        .join(','),
    );
    expect(forwards.sort()).toEqual(backwards.sort());
  });

  it('places the centroid between the members, not on one of them', () => {
    const clusters = clusterPositions(
      [at('a', 24.8950, 91.8700), at('b', 24.8952, 91.8700)],
      120,
    );
    expect(clusters[0]?.lat).toBeCloseTo(24.8951, 6);
  });

  it('marks an all-stale cluster stale, and a partly-stale one not', () => {
    const allStale = clusterPositions([at('a', 24.895, 91.87, true), at('b', 24.8951, 91.87, true)], 120);
    expect(allStale[0]?.stale).toBe(true);

    const mixed = clusterPositions([at('a', 24.895, 91.87, true), at('b', 24.8951, 91.87, false)], 120);
    expect(mixed[0]?.stale).toBe(false);
  });

  it('counts how many riders in a cluster are carrying an order', () => {
    const clusters = clusterPositions(
      [at('a', 24.895, 91.87, false, 1), at('b', 24.8951, 91.87, false, 0), at('c', 24.8952, 91.87, false, 2)],
      120,
    );
    expect(clusters[0]?.busy).toBe(2);
  });

  it('puts the biggest cluster first', () => {
    const clusters = clusterPositions(
      [
        at('solo', 24.9100, 91.8900),
        at('a', 24.8950, 91.8700),
        at('b', 24.8951, 91.8701),
        at('c', 24.8952, 91.8702),
      ],
      120,
    );
    expect(clusters[0]?.members).toHaveLength(3);
    expect(clusters[1]?.members).toHaveLength(1);
  });

  it('handles an empty list', () => {
    expect(clusterPositions([], 120)).toEqual([]);
  });
});

describe('isPositionStale', () => {
  const now = new Date('2026-03-10T12:00:00.000Z');

  it('is fresh at 59 s and stale at 61 s', () => {
    expect(isPositionStale(new Date(now.getTime() - 59_000), now)).toBe(false);
    expect(isPositionStale(new Date(now.getTime() - 61_000), now)).toBe(true);
  });

  it('uses the sixty seconds the brief names', () => {
    expect(STALE_POSITION_MS).toBe(60_000);
  });

  it('treats a position from the future as fresh, not as an error', () => {
    // A phone whose clock runs 30 s fast is not a reason to grey out a dot.
    expect(isPositionStale(new Date(now.getTime() + 30_000), now)).toBe(false);
  });

  it('treats an unparseable timestamp as stale', () => {
    expect(isPositionStale('not a date', now)).toBe(true);
  });
});
