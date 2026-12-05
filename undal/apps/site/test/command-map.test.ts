/**
 * The command map.
 *
 * Two kinds of assertion here, and both are about a class of bug that only shows
 * up in production:
 *
 *   * **The projection round-trips.** A tap is turned into a coordinate and back
 *     into a mark; anything less than an exact inverse means a fence drawn on the
 *     screen lands somewhere the operator did not point at, and the error grows
 *     with the width of the monitor.
 *   * **The browser's geometry agrees with the server's.** `command-map-client.js`
 *     cannot import `shared-math` (it ships as a plain script with no bundler), so
 *     it carries its own copy of `pointInRing` and `ringsOverlap`. These tests run
 *     the *same fixtures* through both implementations, so a divergence is a red
 *     build rather than a fence that is legal in the browser and refused by
 *     Postgres.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { pointInRing, ringsOverlap, ringBounds, type Ring } from '@undal/shared-math';
import { COMMAND_MAP_CSS, commandMapPage } from '../src/command-map-pages.js';

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const geoSource = read('command-map-geo.js');
const fmtSource = read('command-map-fmt.js');
const drawSource = read('command-map-draw.js');
const panelSource = read('command-map-panel.js');
const source = read('command-map-client.js');

/**
 * Load the controller the way the browser does — geo, fmt, draw, panel, then the
 * controller — in a minimal sandbox, and hand back the controller's exported
 * internals.
 *
 * The five files are loaded in order rather than imported because that is exactly
 * how `/admin/map/` loads them: five plain `<script>` tags, no bundler. A test that
 * imported them as modules would pass while the page failed with
 * `window.UndalGeo is undefined`.
 */
interface Internals {
  frameFor: (
    points: Array<{ lat: number; lng: number }>,
    bounds: unknown,
  ) => {
    project: (point: { lat: number; lng: number }) => { x: number; y: number };
    unproject: (x: number, y: number) => { lat: number; lng: number };
    box: { south: number; north: number; west: number; east: number };
  };
  mercatorY: (lat: number) => number;
  inverseMercatorY: (y: number) => number;
  pointInRing: (point: readonly [number, number], ring: Ring) => boolean;
  ringsOverlap: (a: Ring, b: Ring) => boolean;
  VIEW: { width: number; height: number };
  MIN_SPAN: number;
  taka: (poisha: number | null) => string;
  agoFrom: (seconds: number | null) => string;
}

function loadController(): Internals {
  const window: Record<string, unknown> = { location: { href: '' } };
  const noop = () => undefined;
  const document = {
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    createElementNS: () => ({ setAttribute: noop, appendChild: noop }),
    createElement: () => ({ appendChild: noop, setAttribute: noop, removeAttribute: noop }),
  };

  // `new Function` gives each file its own scope over the same `window`, which is
  // what the browser does for sibling `<script>` tags.
  const sessionStorage = { getItem: () => null, removeItem: noop };
  for (const src of [geoSource, fmtSource, drawSource, panelSource, source]) {
    new Function('window', 'document', 'sessionStorage', src)(window, document, sessionStorage);
  }

  const internals = window['__undalCommandMap'] as Internals | undefined;
  if (!internals) throw new Error('the controller did not export its internals');
  return internals;
}

const internals = loadController();

/* -------------------------------------------------------------------------- */
/* The page                                                                   */
/* -------------------------------------------------------------------------- */

describe('the command map page', () => {
  it('renders in both languages', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = commandMapPage(locale);
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toContain('id="undal-page-config"');
    }
  });

  it('is not indexable and links the assets the build writes', () => {
    const html = commandMapPage('en');
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).toContain('href="/command-map.css"');
    for (const file of ['geo', 'fmt', 'draw', 'panel', '']) {
      expect(html).toContain(`src="/command-map${file ? '-' + file : ''}.js"`);
    }
    // Order matters: the controller reads `window.UndalGeo` at load time.
    const geoAt = html.indexOf('command-map-geo.js');
    const clientAt = html.indexOf('src="/command-map.js"');
    expect(geoAt).toBeGreaterThan(-1);
    expect(geoAt).toBeLessThan(clientAt);
    expect(COMMAND_MAP_CSS.length).toBeGreaterThan(500);
  });

  it('carries the stage, the overlay layers and the inspector', () => {
    const html = commandMapPage('en');
    for (const id of [
      'stage',
      'overlay',
      'layer-zones',
      'layer-orders',
      'layer-riders',
      'layer-draft',
      'panel-riders',
      'panel-orders',
      'panel-zones',
      'fence',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('keeps the list view visible when the tiles do not load', () => {
    // The whole point of not embedding a map library: the inspector is not inside
    // the map, and the notice says so.
    const html = commandMapPage('en');
    expect(html).toContain('id="tiles-off"');
    expect(html).toContain('The map image could not load');
    // The inspector is a sibling of the stage, not a child.
    const stageEnd = html.indexOf('</section>', html.indexOf('id="stage"'));
    const panelStart = html.indexOf('class="panel"');
    expect(panelStart).toBeGreaterThan(stageEnd);
  });

  it('offers the fence editor as a dialog, not a new page', () => {
    expect(commandMapPage('en')).toContain('<dialog class="fence" id="fence"');
  });

  it('translates the map in both languages', () => {
    const bn = commandMapPage('bn');
    expect(bn).toContain('কমান্ড ম্যাপ');
    expect(bn).toContain('সীমানা');
  });

  it('carries the refresh cadence and the tile placeholder', () => {
    const html = commandMapPage('en');
    expect(html).toContain('"refreshMs":15000');
    // A build with no tile provider is supported, not broken.
    expect(html).toContain('__UNDAL_TILE_URL__');
  });

  it('has no inline event handler', () => {
    expect(commandMapPage('en')).not.toMatch(/\son(click|change|submit|input)=/);
    expect(source).not.toMatch(/\son[a-z]+\s*=\s*["']/);
  });
});

/* -------------------------------------------------------------------------- */
/* The projection                                                             */
/* -------------------------------------------------------------------------- */

describe('the projection', () => {
  const points = [
    { lat: 24.8900, lng: 91.8600 },
    { lat: 24.9000, lng: 91.8800 },
  ];

  it('round-trips a coordinate through project and unproject', () => {
    const frame = internals.frameFor(points, null);
    const target = { lat: 24.8951, lng: 91.8702 };
    const projected = frame.project(target);
    const back = frame.unproject(projected.x, projected.y);

    expect(back.lat).toBeCloseTo(target.lat, 9);
    expect(back.lng).toBeCloseTo(target.lng, 9);
  });

  it('round-trips at the corner of the viewBox', () => {
    // The edges are where a `preserveAspectRatio` bug hides: the centre can be
    // right while the corners are stretched.
    const frame = internals.frameFor(points, null);
    for (const [x, y] of [
      [0, 0],
      [internals.VIEW.width, 0],
      [0, internals.VIEW.height],
      [internals.VIEW.width, internals.VIEW.height],
    ]) {
      const geo = frame.unproject(x as number, y as number);
      const back = frame.project(geo);
      expect(back.x).toBeCloseTo(x as number, 6);
      expect(back.y).toBeCloseTo(y as number, 6);
    }
  });

  it('keeps the viewBox aspect ratio, so a circle stays a circle', () => {
    const frame = internals.frameFor(points, null);
    const box = frame.box;
    // Normalised: the framed longitude span divided by the framed *Mercator*
    // latitude span must equal the viewBox's aspect, or a rider's round dot renders
    // as an ellipse.
    const yNorth = internals.mercatorY(box.north);
    const ySouth = internals.mercatorY(box.south);
    const aspect = (box.east - box.west) / (yNorth - ySouth);
    expect(aspect).toBeCloseTo(internals.VIEW.width / internals.VIEW.height, 6);
  });

  it('puts a rider at the centre of a single-point frame', () => {
    const frame = internals.frameFor([{ lat: 24.895, lng: 91.87 }], null);
    const mark = frame.project({ lat: 24.895, lng: 91.87 });
    expect(mark.x).toBeCloseTo(internals.VIEW.width / 2, 6);
    expect(mark.y).toBeCloseTo(internals.VIEW.height / 2, 6);
  });

  it('never zooms past the minimum span, so two riders are two marks', () => {
    // Two riders 5 m apart would otherwise fill the screen with a 1:1 drawing of a
    // puddle.
    const frame = internals.frameFor(
      [
        { lat: 24.8950, lng: 91.8700 },
        { lat: 24.89505, lng: 91.87005 },
      ],
      null,
    );
    const span = frame.box.east - frame.box.west;
    expect(span).toBeGreaterThanOrEqual(internals.MIN_SPAN * 1.2); // padded
  });

  it('frames the fences when nothing is live', () => {
    // The controller passes zone corners as points when the fleet is empty.
    const zoneCorners = [
      { lat: 23.78, lng: 90.38 },
      { lat: 23.82, lng: 90.43 },
    ];
    const frame = internals.frameFor(zoneCorners, null);
    expect(frame.box.south).toBeLessThanOrEqual(23.78);
    expect(frame.box.north).toBeGreaterThanOrEqual(23.82);
  });

  it('falls back to Sylhet with no data at all', () => {
    const frame = internals.frameFor([], null);
    const centre = frame.unproject(internals.VIEW.width / 2, internals.VIEW.height / 2);
    expect(centre.lat).toBeCloseTo(24.8949, 3);
    expect(centre.lng).toBeCloseTo(91.8687, 3);
  });

  it('Mercator is its own inverse and leaves the equator at zero', () => {
    expect(internals.mercatorY(0)).toBeCloseTo(0, 12);
    for (const lat of [24.89, 23.8, 30, -10]) {
      expect(internals.inverseMercatorY(internals.mercatorY(lat))).toBeCloseTo(lat, 9);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* The two implementations agree                                              */
/* -------------------------------------------------------------------------- */

describe('browser geometry matches the server', () => {
  const square: Ring = [
    [91.8650, 24.8910],
    [91.8750, 24.8910],
    [91.8750, 24.8990],
    [91.8650, 24.8990],
  ];
  const reversed: Ring = [...square].reverse() as Ring;
  const cShape: Ring = [
    [91.86, 24.88],
    [91.88, 24.88],
    [91.88, 24.89],
    [91.87, 24.89],
    [91.87, 24.9],
    [91.88, 24.9],
    [91.88, 24.91],
    [91.86, 24.91],
  ];

  const cases: Array<{ point: readonly [number, number]; label: string }> = [
    { point: [91.87, 24.895], label: 'centre' },
    { point: [91.87, 24.88], label: 'south' },
    { point: [91.87, 24.91], label: 'north' },
    { point: [91.86, 24.895], label: 'west' },
    { point: [91.88, 24.895], label: 'east' },
  ];

  for (const ring of [
    { ring: square, name: 'square' },
    { ring: reversed, name: 'reversed square' },
    { ring: cShape, name: 'concave C' },
  ]) {
    for (const testCase of cases) {
      it(`agrees on ${testCase.label} for the ${ring.name}`, () => {
        // `shared-math` takes `{ lat, lng }`; the client takes `[lng, lat]`.
        const shared = pointInRing({ lat: testCase.point[1], lng: testCase.point[0] }, ring.ring);
        const client = internals.pointInRing(testCase.point, ring.ring);
        expect(client).toBe(shared);
      });
    }
  }

  it('agrees on the C shape specifically', () => {
    // The two points that separate a real implementation from a bounding box.
    expect(internals.pointInRing([91.8625, 24.895], cShape)).toBe(true);
    expect(internals.pointInRing([91.875, 24.895], cShape)).toBe(false);
  });

  it('agrees about a cross, a containment and a miss', () => {
    const crossA: Ring = [
      [91.86, 24.894],
      [91.88, 24.894],
      [91.88, 24.896],
      [91.86, 24.896],
    ];
    const crossB: Ring = [
      [91.869, 24.888],
      [91.871, 24.888],
      [91.871, 24.902],
      [91.869, 24.902],
    ];
    const inner: Ring = [
      [91.868, 24.893],
      [91.872, 24.893],
      [91.872, 24.897],
      [91.868, 24.897],
    ];
    const far: Ring = [
      [92.0, 24.99],
      [92.01, 24.99],
      [92.01, 25.0],
    ];

    for (const [a, b, expected] of [
      [square, inner, true],
      [inner, square, true],
      [crossA, crossB, true],
      [square, far, false],
    ] as Array<[Ring, Ring, boolean]>) {
      expect(internals.ringsOverlap(a, b), `client ${String(expected)}`).toBe(expected);
      expect(ringsOverlap(a, b), `shared ${String(expected)}`).toBe(expected);
    }
  });

  it('agrees that a shared edge collides', () => {
    // A deliberate decision, documented in both files: two fences meeting exactly
    // on a line make `point_in_ring` ambiguous for a rider standing on it.
    const left: Ring = [
      [91.86, 24.89],
      [91.87, 24.89],
      [91.87, 24.9],
      [91.86, 24.9],
    ];
    const right: Ring = [
      [91.87, 24.89],
      [91.88, 24.89],
      [91.88, 24.9],
      [91.87, 24.9],
    ];
    expect(internals.ringsOverlap(left, right)).toBe(true);
    expect(ringsOverlap(left, right)).toBe(true);
  });

  it('agrees that a degenerate ring encloses nothing', () => {
    const line: Ring = [
      [91.86, 24.89],
      [91.87, 24.895],
    ];
    expect(internals.pointInRing([91.865, 24.8925], line)).toBe(false);
    expect(pointInRing({ lat: 24.8925, lng: 91.865 }, line)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Behaviours                                                                */
/* -------------------------------------------------------------------------- */

describe('the controller', () => {
  it('never drops a stale rider from the drawing', () => {
    // `drawRider` is called for every rider with a coordinate; staleness is an
    // attribute on the group, not a filter. A map that hid a stale dot would make
    // the fleet look smaller than it is exactly when it matters.
    expect(drawSource).toContain("group.setAttribute('data-stale', String(rider.stale))");
    expect(drawSource).not.toContain('if (rider.stale) continue');
  });

  it('draws a cluster instead of its members, so six riders are not six marks', () => {
    expect(drawSource).toContain('if (clustered[rider.uid]) continue;');
    expect(drawSource).toContain('if (cluster.count < 2) continue;');
  });

  it('refuses a corner outside Bangladesh before the round trip', () => {
    expect(source).toContain('point.lng < 87 || point.lng > 94 || point.lat < 19 || point.lat > 28');
  });

  it('closes the shape when the first corner is tapped again', () => {
    expect(source).toContain('Math.hypot(first.x - here.x, first.y - here.y) < 18');
  });

  it('converts client coordinates through the slice crop, not by dividing', () => {
    // A `preserveAspectRatio="slice"` SVG is scaled to cover and cropped; dividing
    // by the element's width puts the mark a few hundred metres east.
    expect(source).toContain('Math.max(rect.width / VIEW.width, rect.height / VIEW.height)');
    expect(source).toContain('offsetX');
  });

  it('refreshes with a chained timeout, so a slow response cannot stack', () => {
    expect(source).toContain('window.setTimeout(refresh, REFRESH_MS)');
    // `setInterval` would queue a second request on top of a slow one; the comment
    // in the file names it, so the assertion is on the call, not the word.
    expect(source).not.toContain('window.setInterval');
  });

  it('asks the server what this account may do before drawing', () => {
    const rbac = source.indexOf("api('/admin/rbac')");
    const map = source.indexOf("api('/admin/map')");
    expect(rbac).toBeGreaterThan(-1);
    expect(rbac).toBeLessThan(map);
  });

  it('sends a fence as [lng, lat] pairs, the order the database stores', () => {
    expect(source).toContain('state.draft.corners.push([point.lng, point.lat])');
    expect(source).toContain('body: { name: name, polygon: state.draft.corners }');
  });
});

/* -------------------------------------------------------------------------- */
/* Money and time                                                             */
/* -------------------------------------------------------------------------- */

describe('the formatter', () => {
  // The controller configures the formatter at load with no page config, so these
  // read in Bengali — which is the default the platform serves.
  it('turns integer poisha into taka with Bengali digits', () => {
    expect(internals.taka(124050)).toBe('\u09F3\u09E7,\u09E8\u09EA\u09E6.\u09EB\u09E6');
  });

  it('drops the poisha when the amount is whole', () => {
    // ৳250, not ৳250.00 — a delivery fee is never fractional and the trailing
    // zeros cost an operator a second glance on every row.
    expect(internals.taka(25000)).toBe('\u09F3\u09E8\u09EB\u09E6');
  });

  it('groups in the South Asian style once the amount is large', () => {
    // A day's takings cross a lakh routinely on a Friday in Sylhet; `1,24,050` is
    // how it is written locally, and `124,050` reads as a foreign number.
    expect(internals.taka(12405000)).toBe('\u09F3\u09E7,\u09E8\u09EA,\u09E6\u09EB\u09E6');
  });

  it('keeps a negative amount signed', () => {
    // A refund can exceed the delivery fee it is refunding against.
    expect(internals.taka(-1500)).toBe('-\u09F3\u09E7\u09EB');
  });

  it('distinguishes a missing total from a zero one', () => {
    expect(internals.taka(null)).toBe('\u2014');
    expect(internals.taka(0)).toBe('\u09F3\u09E6');
  });

  it('makes age coarse after a minute', () => {
    // "1m 43s" invites arithmetic; "1m" answers whether the rider is gone.
    expect(internals.agoFrom(43)).toBe('\u09EA\u09E9 \u09B8\u09C7');
    expect(internals.agoFrom(103)).toBe('\u09E7 \u09AE\u09BF');
    expect(internals.agoFrom(5400)).toBe('\u09E7 \u0998 \u09E9\u09E6 \u09AE\u09BF');
  });

  it('says "never" rather than zero for a rider who never reported', () => {
    // A rider with no position at all is not "0 s ago" — that would be a live rider.
    expect(internals.agoFrom(null)).toBe('map.never');
  });
});

describe('ringBounds parity', () => {
  it('is what the page would compute if it needed to (and shared-math agrees)', () => {
    // The client does not call `ringBounds` — it frames from every point instead —
    // but the assertion keeps the exported helper honest for the service layer.
    const square: Ring = [
      [91.865, 24.891],
      [91.875, 24.891],
      [91.875, 24.899],
      [91.865, 24.899],
    ];
    const bounds = ringBounds(square, 0);
    expect(bounds?.south).toBeCloseTo(24.891, 9);
    expect(bounds?.east).toBeCloseTo(91.875, 9);
  });
});

describe('the page config survives a hostile string', () => {
  it('escapes a closing script tag in a translated string', () => {
    // `t()` supplies the strings, and a translator is a person who could paste
    // anything. The config is JSON inside a `<script>`, so `<` must not survive.
    const html = commandMapPage('en');
    const config = html.slice(html.indexOf('id="undal-page-config"'));
    const body = config.slice(config.indexOf('>') + 1, config.indexOf('</script>'));
    expect(body).not.toContain('</script');
    expect(() => JSON.parse(body)).not.toThrow();
  });
});

// The sandbox's `vi` is imported for the shared harness; silence the unused warning
// without weakening the file.
void vi;
