/**
 * The fleet super-map's server half — Response 38.
 *
 * `prove-fleet-map.sql` pins the SQL. What is tested here is what the page is handed, and the
 * three places that is decided:
 *
 *   * **the page and the pager must agree.** Anomalies are ordered `page` → `warn` → `info`,
 *     then by how long the thing has been wrong. A map that sorts differently from the alert
 *     table teaches an operator to ignore both.
 *   * **a fence with nothing waiting has no ratio.** `null`, never `Infinity` — an infinite
 *     ratio would paint the calmest fence on the map during a total outage.
 *   * **a reassignment's refusal is the product.** "The rider already has the food" is a
 *     phone call, not a retry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { fleetAnomalies, fleetZoneSupply, reassignOrder } from '../src/services/command-map.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const ORDER = '9a000000-0000-4000-8000-000000000001';

function stub(options: { rpc?: Record<string, unknown> }) {
  const calls: Array<{ fn: string; body: unknown }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
    calls.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const anomaly = (overrides: Record<string, unknown> = {}) => ({
  kind: 'rider_stationary',
  severity: 'warn',
  entity_id: 'r1',
  entity_label: 'Karim',
  lat: '24.9',
  lng: '91.87',
  minutes: '25',
  detail: 'Karim has been still for 25 min with 1 order(s)',
  ...overrides,
});

describe('the exceptions the map rings', () => {
  it('puts a page above a warning above an info, whatever order the database returned', async () => {
    stub({
      rpc: {
        fleet_anomalies: [
          anomaly({ severity: 'info', minutes: '99', entity_id: 'i1' }),
          anomaly({ severity: 'warn', minutes: '25', entity_id: 'w1' }),
          anomaly({ severity: 'page', minutes: '45', entity_id: 'p1' }),
        ],
      },
    });
    const rows = await fleetAnomalies(db());
    expect(rows.map((row) => row.entityId)).toEqual(['p1', 'w1', 'i1']);
  });

  it('breaks a tie on severity by how long it has been wrong', async () => {
    stub({
      rpc: {
        fleet_anomalies: [
          anomaly({ severity: 'warn', minutes: '20', entity_id: 'young' }),
          anomaly({ severity: 'warn', minutes: '90', entity_id: 'old' }),
        ],
      },
    });
    const rows = await fleetAnomalies(db());
    expect(rows.map((row) => row.entityId)).toEqual(['old', 'young']);
  });

  it('coerces the numerics postgrest returns as strings', async () => {
    stub({ rpc: { fleet_anomalies: [anomaly()] } });
    const [row] = await fleetAnomalies(db());
    expect(row!.minutes).toBe(25);
    expect(row!.lat).toBe(24.9);
  });

  it('falls back to the id when a rider has no display name', async () => {
    stub({ rpc: { fleet_anomalies: [anomaly({ entity_label: null })] } });
    const [row] = await fleetAnomalies(db());
    expect(row!.entityLabel).toBe('r1');
  });

  it('passes a tightened threshold through, and nothing when it is not given', async () => {
    const calls = stub({ rpc: { fleet_anomalies: [] } });
    await fleetAnomalies(db(), { stationaryMinutes: 30 });
    expect(calls[0]!.body).toMatchObject({ p_stationary_minutes: 30 });
    expect(calls[0]!.body).not.toHaveProperty('p_late_minutes');
  });

  it('returns an empty list, not undefined, on a quiet board', async () => {
    stub({ rpc: { fleet_anomalies: [] } });
    expect(await fleetAnomalies(db())).toEqual([]);
  });
});

describe('per-fence supply', () => {
  const zone = (overrides: Record<string, unknown> = {}) => ({
    zone_id: 'z1',
    zone_name: 'Zindabazar',
    riders_online: '4',
    riders_busy: '1',
    riders_idle: '3',
    orders_waiting: '6',
    orders_live: '9',
    supply_demand_ratio: '0.500',
    surge_band: 'moderate_demand',
    health: 'short',
    ...overrides,
  });

  it('keeps a null ratio null rather than turning it into zero', async () => {
    stub({ rpc: { fleet_zone_supply: [zone({ orders_waiting: '0', supply_demand_ratio: null })] } });
    const [row] = await fleetZoneSupply(db());
    expect(row!.ratio).toBeNull();
    // `Infinity` here would paint the calmest fence on the map during a total outage.
    expect(Number.isFinite(row!.ratio ?? 0)).toBe(true);
  });

  it('coerces every count, and the ratio, which is a numeric string', async () => {
    stub({ rpc: { fleet_zone_supply: [zone()] } });
    const [row] = await fleetZoneSupply(db());
    expect(row).toMatchObject({ ridersOnline: 4, ridersBusy: 1, ridersIdle: 3, ordersWaiting: 6 });
    expect(row!.ratio).toBe(0.5);
  });

  it('passes the clock, so the proof can drive a day in milliseconds', async () => {
    const calls = stub({ rpc: { fleet_zone_supply: [] } });
    await fleetZoneSupply(db(), new Date('2026-12-04T12:00:00.000Z'));
    expect(calls[0]!.body).toMatchObject({ p_now: '2026-12-04T12:00:00.000Z' });
  });
});

describe('reassigning an order', () => {
  it('insists on a reason that is a sentence', async () => {
    stub({ rpc: { reassign_order: [] } });
    await expect(
      reassignOrder(db(), { orderId: ORDER, toRider: 'r2', actorUid: 'admin', reason: 'short' }),
    ).rejects.toThrow(/at least ten characters/);
  });

  it('reports both riders, so the audit answer and the screen agree', async () => {
    stub({ rpc: { reassign_order: [{ from_rider: 'r1', to_rider: 'r2', order_status: 'rider_assigned' }] } });
    const result = await reassignOrder(db(), {
      orderId: ORDER,
      toRider: 'r2',
      actorUid: 'admin',
      reason: 'the rider has been still for forty-five minutes',
    });
    expect(result).toMatchObject({ fromRider: 'r1', toRider: 'r2', orderStatus: 'rider_assigned' });
    expect(result.notice).toMatch(/moved from r1 to r2/);
  });

  it('says "assigned to" when the order had no rider at all', async () => {
    stub({ rpc: { reassign_order: [{ from_rider: null, to_rider: 'r2', order_status: 'rider_assigned' }] } });
    const result = await reassignOrder(db(), {
      orderId: ORDER,
      toRider: 'r2',
      actorUid: 'admin',
      reason: 'nobody had picked it up yet',
    });
    expect(result.notice).toBe('assigned to r2');
  });

  it('never claims a move the database did not record', async () => {
    stub({ rpc: { reassign_order: [] } });
    await expect(
      reassignOrder(db(), {
        orderId: ORDER,
        toRider: 'r2',
        actorUid: 'admin',
        reason: 'the rider has been still for forty-five minutes',
      }),
    ).rejects.toThrow(/not recorded/);
  });

  it('trims the reason before it reaches the audit row', async () => {
    const calls = stub({ rpc: { reassign_order: [{ from_rider: 'r1', to_rider: 'r2', order_status: 'x' }] } });
    await reassignOrder(db(), {
      orderId: ORDER,
      toRider: 'r2',
      actorUid: 'admin',
      reason: '   the rider has been still for forty-five minutes   ',
    });
    expect(calls[0]!.body).toMatchObject({ p_reason: 'the rider has been still for forty-five minutes' });
  });
});
