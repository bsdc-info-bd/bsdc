/**
 * The command map's service layer.
 *
 * Three things are tested, and the third is why the file exists:
 *
 *   1. **The fleet read is one call.** A map that loops per rider is a map that
 *      takes eleven seconds to open during the dinner rush.
 *   2. **A rider with no position is not drawn at the origin.** `(0, 0)` is off
 *      the coast of West Africa; that is where a null coordinate lands if it is
 *      coerced to a number.
 *   3. **A polygon is refused with a sentence an operator can act on.** The
 *      database also refuses it — this is about which refusal the person sees.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  deleteZone,
  getCommandMap,
  listTemplates,
  overlapNames,
  saveZone,
  validatePolygon,
} from '../src/services/command-map.js';

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[] = [];

function stub(routes: Array<{ match: RegExp; body: unknown; status?: number }>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url: decodeURIComponent(url),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const route = routes.find((entry) => entry.match.test(url));
      if (!route) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(route.body), {
        status: route.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

const NOW = new Date('2026-03-10T12:00:00.000Z');

const rider = (overrides: Record<string, unknown> = {}) => ({
  rider_uid: 'r1',
  vehicle_mode: 'motorbike',
  status: 'online',
  zone_id: null,
  zone_name: null,
  lat: 24.895,
  lng: 91.87,
  observed_at: '2026-03-10T11:59:50.000Z',
  age_seconds: 10,
  stale: false,
  active_orders: 0,
  avg_rating: '4.50',
  shift_started_at: '2026-03-10T09:00:00.000Z',
  ...overrides,
});

const order = (overrides: Record<string, unknown> = {}) => ({
  order_id: 'o1',
  order_number: 'UND-2026-000001',
  status: 'on_the_way',
  store_id: 's1',
  store_name: 'Sylhet Biryani House',
  store_lat: 24.8949,
  store_lng: 91.8687,
  drop_lat: 24.896,
  drop_lng: 91.872,
  rider_uid: 'r1',
  total_poisha: '25000',
  minutes_still: '4',
  ...overrides,
});

describe('getCommandMap', () => {
  it('refuses a non-admin without querying anything', async () => {
    stub([]);
    await expect(getCommandMap(db(), 'vendor', NOW)).rejects.toThrow(/admin/i);
    await expect(getCommandMap(db(), null, NOW)).rejects.toThrow(/admin/i);
    expect(calls).toHaveLength(0);
  });

  it('reads the fleet and the orders with one call each', async () => {
    stub([
      { match: /admin_map_fleet/, body: [rider()] },
      { match: /admin_map_orders/, body: [order()] },
      { match: /undal_geofence_zones/, body: [] },
    ]);
    await getCommandMap(db(), 'admin', NOW);

    const fleetCalls = calls.filter((call) => call.url.includes('admin_map_fleet'));
    const orderCalls = calls.filter((call) => call.url.includes('admin_map_orders'));
    expect(fleetCalls).toHaveLength(1);
    expect(orderCalls).toHaveLength(1);

    // The clock is the server's, pinned end to end.
    expect(fleetCalls[0]?.body).toEqual({
      p_now: '2026-03-10T12:00:00.000Z',
      p_stale_seconds: 60,
    });
    expect(orderCalls[0]?.body).toEqual({ p_now: '2026-03-10T12:00:00.000Z' });
  });

  it('never places a rider who has not reported at the origin', async () => {
    stub([
      {
        match: /admin_map_fleet/,
        body: [
          rider({ rider_uid: 'silent', lat: null, lng: null, observed_at: null, age_seconds: null, stale: true }),
        ],
      },
      { match: /admin_map_orders/, body: [] },
      { match: /undal_geofence_zones/, body: [] },
    ]);

    const map = await getCommandMap(db(), 'admin', NOW);
    const silent = map.riders[0];
    expect(silent?.lat).toBeNull();
    expect(silent?.lng).toBeNull();
    expect(silent?.stale).toBe(true);
    // And they are not clustered: there is nowhere to put them.
    expect(map.clusters).toHaveLength(0);
    // The map falls back to the city it serves rather than (0, 0).
    expect(map.center).toEqual({ lat: 24.8949, lng: 91.8687 });
  });

  it('groups riders standing together and keeps the rest apart', async () => {
    stub([
      {
        match: /admin_map_fleet/,
        body: [
          rider({ rider_uid: 'a', lat: 24.895, lng: 91.87 }),
          rider({ rider_uid: 'b', lat: 24.8951, lng: 91.8701 }),
          rider({ rider_uid: 'c', lat: 24.91, lng: 91.89 }),
        ],
      },
      { match: /admin_map_orders/, body: [] },
      { match: /undal_geofence_zones/, body: [] },
    ]);

    const map = await getCommandMap(db(), 'admin', NOW);
    expect(map.clusters).toHaveLength(2);
    expect(map.clusters[0]?.uids.sort()).toEqual(['a', 'b']);
    expect(map.clusters[0]?.count).toBe(2);
  });

  it('marks a cluster of stale riders as an offline cluster', async () => {
    stub([
      {
        match: /admin_map_fleet/,
        body: [
          rider({ rider_uid: 'a', stale: true, lat: 24.895, lng: 91.87 }),
          rider({ rider_uid: 'b', stale: true, lat: 24.8951, lng: 91.8701 }),
        ],
      },
      { match: /admin_map_orders/, body: [] },
      { match: /undal_geofence_zones/, body: [] },
    ]);

    const map = await getCommandMap(db(), 'admin', NOW);
    expect(map.clusters[0]?.stale).toBe(true);
  });

  it('counts riders and orders inside each fence', async () => {
    stub([
      {
        match: /admin_map_fleet/,
        body: [
          rider({ rider_uid: 'a', zone_id: 'z1', zone_name: 'Sylhet', lat: 24.895, lng: 91.87 }),
          rider({ rider_uid: 'b', zone_id: null, lat: 24.95, lng: 91.95 }),
        ],
      },
      {
        match: /admin_map_orders/,
        body: [
          order({ order_id: 'in', drop_lat: 24.895, drop_lng: 91.87 }),
          order({ order_id: 'out', drop_lat: 24.95, drop_lng: 91.95 }),
        ],
      },
      {
        match: /undal_geofence_zones/,
        body: [
          {
            id: 'z1',
            name: 'Sylhet',
            polygon: [
              [91.86, 24.89],
              [91.88, 24.89],
              [91.88, 24.90],
              [91.86, 24.90],
            ],
            active: true,
          },
        ],
      },
    ]);

    const map = await getCommandMap(db(), 'admin', NOW);
    expect(map.zoneLoad['z1']).toEqual({ riders: 1, orders: 1 });
    expect(map.zones[0]?.ridersInside).toBe(1);
    expect(map.zones[0]?.ordersInside).toBe(1);
    expect(map.zones[0]?.corners).toBe(4);
    // `toBeCloseTo` rather than `toEqual`: a bounding box is the result of adding
    // 0.0005 to 24.9, and binary floating point gives 24.900499999999997. Asserting
    // the exact double would be asserting the hardware.
    const bounds = map.zones[0]?.bounds;
    expect(bounds?.south).toBeCloseTo(24.8895, 9);
    expect(bounds?.north).toBeCloseTo(24.9005, 9);
    expect(bounds?.west).toBeCloseTo(91.8595, 9);
    expect(bounds?.east).toBeCloseTo(91.8805, 9);
  });

  it('survives a polygon stored as something other than a ring', async () => {
    // A row written by hand, or by a future migration, must not crash the map for
    // every operator. It becomes an empty fence and the list still loads.
    stub([
      { match: /admin_map_fleet/, body: [] },
      { match: /admin_map_orders/, body: [] },
      {
        match: /undal_geofence_zones/,
        body: [{ id: 'z1', name: 'Broken', polygon: { not: 'a ring' }, active: true }],
      },
    ]);

    const map = await getCommandMap(db(), 'admin', NOW);
    expect(map.zones[0]?.corners).toBe(0);
    expect(map.zones[0]?.bounds).toBeNull();
  });

  it('keeps the money as a number even when PostgREST sends a string', async () => {
    stub([
      { match: /admin_map_fleet/, body: [rider()] },
      { match: /admin_map_orders/, body: [order({ total_poisha: '25000', minutes_still: '4' })] },
      { match: /undal_geofence_zones/, body: [] },
    ]);
    const map = await getCommandMap(db(), 'admin', NOW);
    expect(map.orders[0]?.totalPoisha).toBe(25000);
    expect(map.orders[0]?.minutesStill).toBe(4);
    expect(map.riders[0]?.avgRating).toBe(4.5);
  });
});

describe('validatePolygon', () => {
  it('accepts a real fence', () => {
    expect(() =>
      validatePolygon([
        [91.86, 24.89],
        [91.88, 24.89],
        [91.88, 24.9],
      ]),
    ).not.toThrow();
  });

  it('refuses fewer than three corners', () => {
    expect(() =>
      validatePolygon([
        [91.86, 24.89],
        [91.88, 24.89],
      ]),
    ).toThrow(/three corners/i);
  });

  it('refuses swapped coordinates and names the convention', () => {
    // [24.89, 91.86] is a real place — off the coast of Somalia. The message has to
    // say "longitude first", because the operator's fix is to swap two numbers.
    expect(() =>
      validatePolygon([
        [24.89, 91.86],
        [24.89, 91.88],
        [24.9, 91.88],
      ]),
    ).toThrow(/longitude, latitude/i);
  });

  it('refuses a NaN from a half-finished drag', () => {
    expect(() =>
      validatePolygon([
        [91.86, 24.89],
        [Number.NaN, 24.89],
        [91.88, 24.9],
      ]),
    ).toThrow(/not a coordinate/i);
  });
});

describe('saveZone', () => {
  const polygon: Array<[number, number]> = [
    [91.86, 24.89],
    [91.88, 24.89],
    [91.88, 24.9],
  ];

  it('refuses a non-admin', async () => {
    stub([]);
    await expect(
      saveZone(db(), { actorRole: 'vendor', id: null, name: 'Nope', polygon }),
    ).rejects.toThrow(/admin/i);
    expect(calls).toHaveLength(0);
  });

  it('creates through the function and returns the id', async () => {
    stub([{ match: /save_zone/, body: 'z0a00000-0000-4000-8000-000000000001' }]);
    const result = await saveZone(db(), {
      actorRole: 'admin',
      id: null,
      name: '  Sylhet city  ',
      polygon,
    });
    expect(result.id).toBe('z0a00000-0000-4000-8000-000000000001');
    // The name is trimmed before it reaches the database.
    expect(result.name).toBe('Sylhet city');
    expect(result.corners).toBe(3);

    const rpc = calls.find((call) => call.url.includes('save_zone'));
    expect(rpc?.body).toMatchObject({ p_name: 'Sylhet city', p_active: true });
    // The polygon travels as JSON text — PostgREST would otherwise send it as an
    // object and `jsonb` accepts either, so the two shapes would drift.
    expect(typeof (rpc?.body as { p_polygon: unknown }).p_polygon).toBe('string');
  });

  it('refuses a blank name before the round trip', async () => {
    stub([]);
    await expect(
      saveZone(db(), { actorRole: 'admin', id: null, name: '   ', polygon }),
    ).rejects.toThrow(/name/i);
    expect(calls).toHaveLength(0);
  });
});

describe('deleteZone', () => {
  it('reports a missing zone as a 404, not as a silent success', async () => {
    // A `boolean`-returning function reaches PostgREST as JSON `false`.
    stub([{ match: /delete_zone/, body: false }]);
    await expect(deleteZone(db(), 'admin', 'nope')).rejects.toThrow(/no such zone/i);
  });

  it('confirms a deletion', async () => {
    stub([{ match: /delete_zone/, body: true }]);
    await expect(deleteZone(db(), 'admin', 'z1')).resolves.toEqual({ deleted: true });
  });
});

describe('listTemplates', () => {
  it('labels every template and hands back a drawable polygon', async () => {
    stub([
      {
        match: /zone_templates/,
        body: [
          { key: 'sylhet', polygon: [[91.855, 24.885], [91.888, 24.885], [91.888, 24.91]] },
          { key: 'made-up', polygon: [[91.0, 24.0], [91.1, 24.0], [91.1, 24.1]] },
        ],
      },
    ]);

    const templates = await listTemplates(db());
    expect(templates[0]?.label).toBe('Sylhet city');
    expect(templates[0]?.polygon).toHaveLength(3);
    // An unknown key is labelled with itself rather than rendering "undefined".
    expect(templates[1]?.label).toBe('made-up');
  });
});

describe('overlapNames', () => {
  const square: Array<[number, number]> = [
    [91.86, 24.89],
    [91.88, 24.89],
    [91.88, 24.9],
    [91.86, 24.9],
  ];

  it('names the zone a draft would collide with', () => {
    const zones = [{ id: 'z1', name: 'Sylhet', polygon: square as never }];
    const crossing: Array<[number, number]> = [
      [91.865, 24.885],
      [91.875, 24.885],
      [91.875, 24.905],
      [91.865, 24.905],
    ];
    expect(overlapNames(crossing, zones, null)).toEqual(['Sylhet']);
  });

  it('does not flag the zone being edited', () => {
    const zones = [{ id: 'z1', name: 'Sylhet', polygon: square as never }];
    expect(overlapNames(square, zones, 'z1')).toEqual([]);
  });

  it('is silent when there is nothing near', () => {
    const zones = [{ id: 'z1', name: 'Sylhet', polygon: square as never }];
    const far: Array<[number, number]> = [
      [92.0, 24.99],
      [92.01, 24.99],
      [92.01, 25.0],
    ];
    expect(overlapNames(far, zones, null)).toEqual([]);
  });
});
