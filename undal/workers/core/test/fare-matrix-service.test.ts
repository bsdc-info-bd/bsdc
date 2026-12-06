import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  listFareMatrix,
  previewFareCell,
  resolvedFare,
  saveFareCell,
} from '../src/services/fare-matrix.js';

/**
 * The operator's side of the fare matrix — Response 36.
 *
 * `0180` owns the numbers and the refusals; this file owns the four things only the Worker
 * can get wrong:
 *
 *   1. **Coercion.** Every matrix column is `numeric`, so PostgREST answers with a string.
 *      An uncoerced read puts `"1400"` into arithmetic, and a per-km rate that is a string
 *      multiplies to `NaN` in a fare nobody queries.
 *   2. **The source.** A cell must say whether it is an override or the default, because a
 *      panel that cannot distinguish them lets an operator "edit the default" by accident.
 *   3. **The message.** The database's 23514 says nothing an operator can act on, so the
 *      Worker refuses first, with a sentence naming the field and its range.
 *   4. **The role.** A non-admin must be refused *before* the round trip.
 */

const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const ZONE = '11111111-1111-4111-8111-111111111111';

interface Stub {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({
        method: (init?.method ?? 'GET').toUpperCase(),
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === init?.method),
      );
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );

afterEach(() => vi.unstubAllGlobals());

const cell = (overrides: Record<string, unknown> = {}) => ({
  zone_id: null,
  vehicle: 'motorbike',
  base_fare_bdt: '20.00',
  poisha_per_km: '1200',
  surge_cap: '2.20',
  rain_premium_rate: '0.200',
  storm_premium_rate: '0.400',
  traffic_block_poisha: '800',
  active: true,
  updated_at: '2026-12-01T00:00:00Z',
  updated_by: 'admin-1',
  ...overrides,
});

describe('listFareMatrix', () => {
  it('coerces every numeric and names the zones', async () => {
    stub([
      { match: /undal_fare_matrix/, body: [cell(), cell({ zone_id: ZONE, poisha_per_km: '1400' })] },
      { match: /undal_geofence_zones/, body: [{ id: ZONE, name: 'Zindabazar Bridge' }] },
    ]);

    const cells = await listFareMatrix(db());
    expect(cells).toHaveLength(2);
    // Numbers, not the strings PostgREST sends: a `"1200"` reaching `quoteFare` is `NaN`.
    expect(cells[0]!.poishaPerKm).toBe(1200);
    expect(typeof cells[0]!.baseFareBdt).toBe('number');
    expect(cells[1]!.zoneName).toBe('Zindabazar Bridge');
    // The default has no zone name, because it has no zone — not an empty string.
    expect(cells[0]!.zoneName).toBeNull();
  });

  it('marks the null-zone row as the default and the zoned row as an override', async () => {
    stub([
      { match: /undal_fare_matrix/, body: [cell(), cell({ zone_id: ZONE })] },
      { match: /undal_geofence_zones/, body: [{ id: ZONE, name: 'Mirpur' }] },
    ]);

    const cells = await listFareMatrix(db());
    expect(cells[0]!.source).toBe('default');
    expect(cells[1]!.source).toBe('zone');
  });

  it('survives a zone the geofence table no longer has', async () => {
    // A zone deleted between the two reads: the cell must still appear, with no name, so an
    // operator can see the orphan rather than lose it from a list they are auditing.
    stub([
      { match: /undal_fare_matrix/, body: [cell({ zone_id: ZONE })] },
      { match: /undal_geofence_zones/, body: [] },
    ]);

    const cells = await listFareMatrix(db());
    expect(cells).toHaveLength(1);
    expect(cells[0]!.zoneName).toBeNull();
    expect(cells[0]!.source).toBe('zone');
  });

  it('falls back rather than throwing on a garbage number', async () => {
    // A column mid-migration, or a hand-edited row. A panel that cannot load is worse than
    // a panel showing the compiled default, which is what the engine would use anyway.
    stub([
      { match: /undal_fare_matrix/, body: [cell({ poisha_per_km: 'notes' })] },
      { match: /undal_geofence_zones/, body: [] },
    ]);

    const cells = await listFareMatrix(db());
    expect(cells[0]!.poishaPerKm).toBe(0);
    expect(cells[0]!.surgeCap).toBe(2.2);
  });
});

describe('saveFareCell', () => {
  const valid = {
    zoneId: null,
    vehicle: 'motorbike' as const,
    baseFareBdt: 25,
    poishaPerKm: 1400,
    surgeCap: 2.2,
  };

  it('refuses a non-admin before the round trip', async () => {
    stub([]);
    await expect(saveFareCell(db(), 'rider', valid)).rejects.toThrow(/only an admin/i);
    // The database is the authority, but a rider reaching it is a request that never had
    // to be made — and an RLS refusal would surface as a 500 rather than a 403.
    expect(requests).toHaveLength(0);
  });

  it('refuses a surge ceiling outside 1.00–3.00 with a sentence', async () => {
    stub([]);
    await expect(saveFareCell(db(), 'admin', { ...valid, surgeCap: 3.5 })).rejects.toThrow(
      /between 1\.00 \(off\) and 3\.00/,
    );
    expect(requests).toHaveLength(0);
  });

  it('accepts exactly 1.00, which switches surge off', async () => {
    // The boundary the generic "must be above zero" guard would have broken.
    stub([{ match: /rpc\/save_fare_matrix/, body: { id: 'c1', before: {}, after: {} } }]);
    await expect(saveFareCell(db(), 'admin', { ...valid, surgeCap: 1 })).resolves.toBeDefined();
  });

  it('refuses a fractional per-km rate', async () => {
    stub([]);
    await expect(saveFareCell(db(), 'admin', { ...valid, poishaPerKm: 1200.5 })).rejects.toThrow(
      /whole number of poisha/,
    );
  });

  it('refuses a zero base fare', async () => {
    stub([]);
    await expect(saveFareCell(db(), 'admin', { ...valid, baseFareBdt: 0 })).rejects.toThrow(
      /more than zero/,
    );
  });

  it('sends the whole cell, with the untouched premiums carried', async () => {
    stub([
      {
        match: /rpc\/save_fare_matrix/,
        body: { id: 'c1', before: { poisha_per_km: 1200 }, after: { poisha_per_km: 1400 } },
      },
    ]);

    const result = await saveFareCell(db(), 'admin', valid);
    expect(result.id).toBe('c1');
    expect(result.before['poisha_per_km']).toBe(1200);

    const call = requests.find((entry) => entry.url.includes('rpc/save_fare_matrix'));
    expect(call!.body).toMatchObject({
      p_zone: null,
      p_vehicle: 'motorbike',
      p_base_fare_bdt: 25,
      p_poisha_per_km: 1400,
      // Not omitted: the function's defaults apply per column, and sending them explicitly
      // means the cell an operator saved is the cell the panel showed.
      p_rain_premium_rate: 0.2,
      p_storm_premium_rate: 0.4,
      p_traffic_block_poisha: 800,
      p_active: true,
    });
  });

  it('refuses rather than claiming success when the function is missing', async () => {
    // A branch mid-migration. A silent success tells the operator their number was saved
    // when the fare engine will never read it.
    stub([{ match: /rpc\/save_fare_matrix/, body: null }]);
    await expect(saveFareCell(db(), 'admin', valid)).rejects.toThrow(/0180/);
  });
});

describe('previewFareCell', () => {
  it('asks the database for the three sample trips', async () => {
    stub([{ match: /rpc\/fare_matrix_preview/, body: { trips: [{ km: 1 }], surgeCap: 2.2 } }]);

    const preview = await previewFareCell(db(), { baseFareBdt: 25, poishaPerKm: 1400, surgeCap: 2.2 });
    expect(Array.isArray(preview['trips'])).toBe(true);
    const call = requests.find((entry) => entry.url.includes('rpc/fare_matrix_preview'));
    expect(call!.body).toEqual({ p_base_fare_bdt: 25, p_poisha_per_km: 1400, p_surge_cap: 2.2 });
  });

  it('answers a shape the panel can render when the call returns nothing', async () => {
    stub([{ match: /rpc\/fare_matrix_preview/, body: null }]);
    const preview = await previewFareCell(db(), { baseFareBdt: 20, poishaPerKm: 1200, surgeCap: 2.2 });
    expect(preview['trips']).toEqual([]);
  });
});

describe('resolvedFare', () => {
  it('reports where the numbers came from', async () => {
    stub([
      {
        match: /rpc\/fare_rules/,
        body: [{ base_fare_bdt: '30', poisha_per_km: '1500', surge_cap: '2.60', source: 'zone' }],
      },
    ]);

    const live = await resolvedFare(db(), ZONE);
    expect(live.baseFareBdt).toBe(30);
    expect(live.poishaPerKm).toBe(1500);
    expect(live.source).toBe('zone');
  });

  it('falls back to the compiled constants when the function answers nothing', async () => {
    stub([{ match: /rpc\/fare_rules/, body: [] }]);
    const live = await resolvedFare(db(), null);
    expect(live.baseFareBdt).toBe(20);
    expect(live.poishaPerKm).toBe(1200);
    expect(live.source).toBe('constant');
  });

  it('uses the bicycle rate for a bicycle', async () => {
    stub([{ match: /rpc\/fare_rules/, body: [] }]);
    const live = await resolvedFare(db(), null, 'bicycle');
    expect(live.poishaPerKm).toBe(800);
  });
});
