import { describe, expect, it } from 'vitest';
import { buildApp, call, requests, STORE } from './vendor-harness.js';

/**
 * Throughput over HTTP — R44, `0195`.
 *
 * The assertions are about *where* a refusal happens, because that is the whole design:
 *
 *   * a paused shop is refused **at the door** — the store card says so, publicly, before a
 *     basket exists — and the pause's end is given as a Dhaka wall clock, because a customer
 *     plans around a time they can read;
 *   * a full shop is refused at the door too, even though the database would refuse the
 *     insert, because the last screen of checkout is the worst possible place to learn it;
 *   * a limit change with no reason and no pause is refused **without a round trip**, since
 *     there is nothing to change;
 *   * the sweep reports what it changed, and its own sentence for a quiet minute.
 */

const capacity = (overrides: Record<string, unknown> = {}) => ({
  state: 'open',
  liveOrders: 6,
  limit: 20,
  headroom: 14,
  pausedUntil: null,
  pauseReason: '',
  pauseMinutes: 30,
  line: '6 of 20 orders cooking.',
  ...overrides,
});

describe('GET /stores/:id/capacity', () => {
  it('lets a customer read the sign on the door without signing in', async () => {
    const app = buildApp({
      role: null,
      script: [{ method: 'POST', match: /rpc\/store_capacity_state/, body: capacity() }],
    });
    const response = await call(app, `/stores/${STORE}/capacity`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      state: string;
      canOrderNow: boolean;
      headroom: number;
      message: string;
    };
    expect(payload.state).toBe('open');
    expect(payload.canOrderNow).toBe(true);
    expect(payload.headroom).toBe(14);
    expect(payload.message).toBe('6 of 20 orders cooking.');
    expect(response.headers.get('cache-control')).toContain('max-age=30');
  });

  it('names the pause’s end in Dhaka time, not UTC', async () => {
    const app = buildApp({
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/store_capacity_state/,
          body: capacity({
            state: 'paused',
            // 15:00 UTC is 21:00 in Dhaka.
            pausedUntil: '2026-12-04T15:00:00.000Z',
            pauseReason: '24 orders cooking, 20 at a time',
            line: 'Not taking new orders right now.',
          }),
        },
      ],
    });
    const response = await call(app, `/stores/${STORE}/capacity`);
    const payload = (await response.json()) as { canOrderNow: boolean; message: string };
    expect(payload.canOrderNow).toBe(false);
    expect(payload.message).toBe('Not taking orders until 21:00.');
  });

  it('refuses a full shop at the door rather than at the last screen', async () => {
    const app = buildApp({
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/store_capacity_state/,
          body: capacity({
            state: 'full',
            liveOrders: 20,
            headroom: 0,
            line: 'Full: 20 orders cooking, 20 at a time.',
          }),
        },
      ],
    });
    const response = await call(app, `/stores/${STORE}/capacity`);
    const payload = (await response.json()) as { canOrderNow: boolean; message: string };
    expect(payload.canOrderNow).toBe(false);
    expect(payload.message).toContain('Full');
  });

  it('still lets a busy shop take an order', async () => {
    const app = buildApp({
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/store_capacity_state/,
          body: capacity({ state: 'busy', liveOrders: 17, headroom: 3 }),
        },
      ],
    });
    const response = await call(app, `/stores/${STORE}/capacity`);
    const payload = (await response.json()) as { canOrderNow: boolean };
    expect(payload.canOrderNow).toBe(true);
  });
});

describe('GET /vendor/stores/:id/throughput', () => {
  it('returns the forward risk list and the pause history', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/store_throughput/,
          body: {
            capacity: capacity({ state: 'busy', liveOrders: 17, headroom: 3 }),
            atRisk: [
              {
                order_id: 'a1000000-0000-4000-8000-000000000001',
                status: 'preparing',
                prep_minutes: 30,
                minutes_elapsed: 24,
                minutes_left: 6,
              },
            ],
            atRiskCount: 1,
            late: 0,
            recent: [
              {
                kind: 'auto_pause',
                live_orders: 21,
                limit_orders: 20,
                reason: 'over the live-order limit',
                created_at: '2026-12-04T13:00:00.000Z',
              },
            ],
            line: '1 orders will break their promise in ten minutes.',
          },
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/throughput`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      atRisk: Array<{ minutesLeft: number }>;
      atRiskCount: number;
      recent: Array<{ kind: string }>;
      line: string;
    };
    expect(payload.atRiskCount).toBe(1);
    expect(payload.atRisk[0]!.minutesLeft).toBe(6);
    expect(payload.recent[0]!.kind).toBe('auto_pause');
    expect(payload.line).toContain('ten minutes');
  });

  it('is refused to a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, `/vendor/stores/${STORE}/throughput`);
    expect(response.status).toBe(403);
    expect(requests).toHaveLength(0);
  });
});

describe('PUT /vendor/stores/:id/capacity', () => {
  it('raises the limit and says what changed', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/set_store_capacity/,
          body: capacity({ limit: 25, headroom: 19, line: '6 of 25 orders cooking.' }),
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/capacity`, {
      method: 'PUT',
      body: { liveLimit: 25 },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      changed: string[];
      capacity: { limit: number };
      line: string;
    };
    expect(payload.changed).toEqual(['limit']);
    expect(payload.capacity.limit).toBe(25);

    const sent = requests.find((row) => row.url.includes('set_store_capacity'));
    expect((sent?.body as { p_live_limit: number } | null)?.p_live_limit).toBe(25);
  });

  it('pauses with a reason and reports the window', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/set_store_capacity/,
          body: capacity({ state: 'paused', pauseMinutes: 45 }),
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/capacity`, {
      method: 'PUT',
      body: { pause: true, pauseMinutes: 45, reason: 'the gas line is being replaced' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { changed: string[]; line: string };
    expect(payload.changed).toEqual(['paused']);
    expect(payload.line).toBe('Not taking new orders for 45 minutes.');
  });

  it('refuses a pause with no reason, before the round trip', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, `/vendor/stores/${STORE}/capacity`, {
      method: 'PUT',
      body: { pause: true, reason: 'x' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('why the shop is pausing');
    expect(requests).toHaveLength(0);
  });

  it('refuses a call that changes nothing', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, `/vendor/stores/${STORE}/capacity`, {
      method: 'PUT',
      body: { reason: 'nothing at all' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('send a limit, a pause or a resume');
    expect(requests).toHaveLength(0);
  });

  it('refuses a limit outside the window', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, `/vendor/stores/${STORE}/capacity`, {
      method: 'PUT',
      body: { liveLimit: 500 },
    });
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });
});

describe('POST /capacity/sweep', () => {
  it('reports which shops changed, not just that it ran', async () => {
    const app = buildApp({
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/sweep_store_capacity/,
          body: [
            { store_id: STORE, action: 'paused' },
            { store_id: 'b2000000-0000-4000-8000-000000000002', action: 'resumed' },
          ],
        },
      ],
    });

    const response = await call(app, '/capacity/sweep', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      paused: number;
      resumed: number;
      changes: Array<{ storeId: string; action: string }>;
      line: string;
    };
    expect(payload.paused).toBe(1);
    expect(payload.resumed).toBe(1);
    expect(payload.changes).toHaveLength(2);
    expect(payload.line).toBe('1 paused, 1 resumed.');
  });

  it('says so plainly when every shop is fine', async () => {
    const app = buildApp({
      role: null,
      script: [{ method: 'POST', match: /rpc\/sweep_store_capacity/, body: [] }],
    });
    const response = await call(app, '/capacity/sweep', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
    });
    const payload = (await response.json()) as { paused: number; line: string };
    expect(payload.paused).toBe(0);
    expect(payload.line).toBe('Every shop is within its limit.');
  });

  it('refuses a caller with the wrong secret', async () => {
    const app = buildApp({ role: null, script: [] });
    const response = await call(app, '/capacity/sweep', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'not-the-secret' },
    });
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });
});
