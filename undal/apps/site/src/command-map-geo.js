/**
 * Command map geometry — projection and point-in-polygon.
 *
 * This is the only arithmetic on the operator surface that has to agree with the
 * database, and it is separated from everything else for exactly that reason: it
 * is a pure function of coordinates, so a test can pin it without a DOM, and a
 * reader can check it against `shared-math/geofence.ts` and `0171` line by line.
 *
 * **Web Mercator, fitted in Mercator space.** `x` is linear in longitude; `y` is
 * linear in `ln(tan(π/4 + φ/2))`. Both the framing and the aspect fit happen in
 * that space. Fitting a 10:7 box in *degrees* and then projecting `y` through
 * Mercator stretches the horizontal by `1/cos φ`, which at Sylhet's 24.9° is 1.104
 * — a fence drawn on screen would be about 10% wider than the same fence stored
 * in Postgres, and a 120 m cluster ring would be an ellipse. The unit test
 * `keeps the viewBox aspect ratio` is the one that found this.
 *
 * **Units are the SVG viewBox, not pixels.** The overlay is `viewBox="0 0 1000
 * 700"` with `preserveAspectRatio="xMidYMid slice"`; the browser scales it. Doing
 * the projection in viewBox units means a resize or a rotation needs no
 * recomputation of any mark — and it is why `clientToGeo` in the controller has to
 * undo the *slice crop* rather than simply divide by the element's width.
 */
(function () {
  'use strict';

  /* The viewBox the overlay and the projection share. 10:7, an ordinary laptop's
     map pane minus its chrome. */
  var VIEW = { width: 1000, height: 700 };

  /* The smallest span the map will frame, in degrees. ~1.3 km across, so two
     riders standing together are still two marks rather than a 1:1 drawing of a
     puddle. Chosen against the 120 m cluster radius: at this span a cluster ring is
     about 90 viewBox units, comfortably larger than a single rider mark. */
  var MIN_SPAN = 0.012;

  /* Padding, as a fraction of the span on each side, so a mark on the edge of the
     data is not clipped in half by the viewBox. */
  var PADDING = 0.12;

  /* Sylhet — the city the platform was built for, used when there is nothing at
     all to frame. An empty map of the right city beats an empty map of nowhere. */
  var DEFAULT_CENTRE = { lat: 24.8949, lng: 91.8687 };

  function mercatorY(lat) {
    var clamped = Math.max(-85, Math.min(85, lat));
    var rad = (clamped * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + rad / 2));
  }

  function inverseMercatorY(y) {
    return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
  }

  /**
   * Build a frame for one render.
   *
   * `points` is `[{lat, lng}, …]` — everything that will be drawn. The frame grows
   * to hold them all plus `bounds` if given, never shrinks below `MIN_SPAN`, keeps
   * the viewBox aspect, and pads. Returns `project`, `unproject` and the geographic
   * `box`, the last of which is what a tile request is computed from.
   */
  function frameFor(points, bounds) {
    var xs = [];
    var ys = [];
    var i;
    for (i = 0; i < points.length; i += 1) {
      xs.push(points[i].lng);
      ys.push(mercatorY(points[i].lat));
    }
    if (bounds) {
      xs.push(bounds.west, bounds.east);
      ys.push(mercatorY(bounds.south), mercatorY(bounds.north));
    }
    if (!xs.length) {
      xs = [DEFAULT_CENTRE.lng];
      ys = [mercatorY(DEFAULT_CENTRE.lat)];
    }

    var minX = Math.min.apply(null, xs);
    var maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys);
    var maxY = Math.max.apply(null, ys);

    var centreX = (minX + maxX) / 2;
    var centreY = (minY + maxY) / 2;

    // The minimum span, converted into Mercator units at the centre latitude: the
    // floor on zoom, applied in both axes after the aspect fit below.
    var floorY = mercatorY(DEFAULT_CENTRE.lat + MIN_SPAN / 2) - mercatorY(DEFAULT_CENTRE.lat - MIN_SPAN / 2);

    var spanX = Math.max(maxX - minX, MIN_SPAN);
    var spanY = Math.max(maxY - minY, floorY);

    // Aspect **in Mercator units**. This is the line that makes a circle round and
    // keeps a fence on screen the same size as the fence in Postgres.
    var aspect = VIEW.width / VIEW.height;
    if (spanX / spanY < aspect) spanX = spanY * aspect;
    else spanY = spanX / aspect;

    spanX *= 1 + PADDING * 2;
    spanY *= 1 + PADDING * 2;

    var west = centreX - spanX / 2;
    var east = centreX + spanX / 2;
    var yNorth = centreY + spanY / 2;
    var ySouth = centreY - spanY / 2;

    function project(point) {
      return {
        x: ((point.lng - west) / (east - west)) * VIEW.width,
        y: ((yNorth - mercatorY(point.lat)) / (yNorth - ySouth)) * VIEW.height,
      };
    }

    function unproject(x, y) {
      return {
        lng: west + (x / VIEW.width) * (east - west),
        lat: inverseMercatorY(yNorth - (y / VIEW.height) * (yNorth - ySouth)),
      };
    }

    return {
      project: project,
      unproject: unproject,
      box: {
        south: inverseMercatorY(ySouth),
        north: inverseMercatorY(yNorth),
        west: west,
        east: east,
      },
    };
  }

  /* ------------------------------ containment ------------------------------ */

  /**
   * Ray casting, on `[lng, lat]` pairs.
   *
   * The ring order is `[lng, lat]` to match the JSON the database stores and the
   * `PolygonInput` zod schema accepts; `shared-math` takes `{lat, lng}`. Getting
   * these two the wrong way round puts every fence in the Southern Ocean, which is
   * why the test runs the same fixtures through both implementations.
   *
   * A point exactly on an edge is *not* defined either way by this algorithm. That
   * is deliberate and it is why a shared edge counts as an overlap in
   * `ringsOverlap`: a rider standing on the line between two fences would otherwise
   * be in zero zones or two, depending on floating-point noise in a stored
   * coordinate.
   */
  function pointInRing(point, ring) {
    if (!ring || ring.length < 3) return false;
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      var xi = ring[i][0];
      var yi = ring[i][1];
      var xj = ring[j][0];
      var yj = ring[j][1];
      if (yi > point[1] !== yj > point[1] && yj - yi !== 0) {
        if (point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  }

  /**
   * Overlap, as `undal.rings_overlap` defines it: a vertex inside, or an edge
   * crossing, or a shared edge. Containment counts — a small fence inside a big one
   * is a collision under the same rule that lets one zone be *contained* by another
   * for tagging purposes (the smallest containing polygon wins), because a rider at
   * the boundary of both would otherwise be ambiguous.
   */
  function ringsOverlap(a, b) {
    if (!a || !b || a.length < 3 || b.length < 3) return false;
    var i;
    var j;
    for (i = 0; i < a.length; i += 1) if (pointInRing(a[i], b)) return true;
    for (j = 0; j < b.length; j += 1) if (pointInRing(b[j], a)) return true;
    for (i = 0; i < a.length; i += 1) {
      for (j = 0; j < b.length; j += 1) {
        if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
      }
    }
    return false;
  }

  /**
   * Sign of the cross product of `q-p` and `r-q`. Zero is collinear, with an
   * epsilon that matches `undal.orientation` (1e-12) so a vertex placed a
   * millionth of a degree off a line behaves the same in the browser as on the
   * server.
   */
  function orientation(p, q, r) {
    var value = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
    if (Math.abs(value) < 1e-12) return 0;
    return value > 0 ? 1 : 2;
  }

  /** Strict crossing: the two segments' endpoints are on opposite sides. */
  function segmentsCross(p1, q1, p2, q2) {
    return (
      orientation(p1, q1, p2) !== orientation(p1, q1, q2) &&
      orientation(p2, q2, p1) !== orientation(p2, q2, q1)
    );
  }

  /** Every corner, as points the frame can be grown from. */
  function cornersOf(polygon) {
    var out = [];
    for (var i = 0; i < polygon.length; i += 1) {
      out.push({ lat: polygon[i][1], lng: polygon[i][0] });
    }
    return out;
  }

  window.UndalGeo = {
    VIEW: VIEW,
    MIN_SPAN: MIN_SPAN,
    DEFAULT_CENTRE: DEFAULT_CENTRE,
    mercatorY: mercatorY,
    inverseMercatorY: inverseMercatorY,
    frameFor: frameFor,
    pointInRing: pointInRing,
    ringsOverlap: ringsOverlap,
    cornersOf: cornersOf,
  };
})();
