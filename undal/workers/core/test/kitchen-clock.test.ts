import { describe, expect, it } from 'vitest';
import { buildApp, call, requests, STORE } from './vendor-harness.js';

/**
 * The kitchen's clock and the rider note over HTTP — R44, `0194`.
 *
 * Three assertions carry the weight:
 *
 *   * a bump with a one-word reason is refused **here**, with the sentence the kitchen will
 *     read, rather than by a transaction that has already locked the order;
 *   * a bump that moves the promise by ten minutes or more comes back with
 *     `customerNotified: true`, because the screen must be able to say "we told them";
 *   * the note is refused once the bag is moving — `editable` is the server's answer, so the
 *     field is read-only before the customer types into it and loses the text.
 */

const ORDER = 'e1000000-0000-4000-8000-000000000001';

const lateRow = (overrides: Record<string, unknown> = {}) => ({
  order_id: ORDER,
  status: 'preparing',
  prep_minutes: 30,
  minutes_elapsed: 47,
  minutes_late: 17,
  bumps: 1,
  ...overrides,
});

describe('GET /vendor/stores/:id/clock', () => {
  it('sorts the board worst-first and states the breach plainly', async () => {
    const app = buildApp({
      script: [
        {
          method: 'GET',
          match: /store_late_orders/,
          body: [
            lateRow({ order_id: 'e1000000-0000-4000-8000-00000000000a', minutes_late: 4 }),
            lateRow({ order_id: ORDER, minutes_late: 17 }),
            lateRow({ order_id: 'e1000000-0000-4000-8000-00000000000b', minutes_late: -6 }),
          ],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/clock`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      late: number;
      orders: Array<{ orderId: string; minutesLate: number }>;
      line: string;
      limits: { maxBumps: number };
    };
    expect(payload.late).toBe(2);
    expect(payload.orders[0]!.minutesLate).toBe(17);
    expect(payload.orders[2]!.minutesLate).toBe(-6);
    expect(payload.line).toContain('2 orders are past the promised time');
    expect(payload.limits.maxBumps).toBe(3);
  });

  it('does not invent a problem on a clean board', async () => {
    const app = buildApp({ script: [{ method: 'GET', match: /store_late_orders/, body: [] }] });
    const response = await call(app, `/vendor/stores/${STORE}/clock`);
    const payload = (await response.json()) as { late: number; line: string };
    expect(payload.late).toBe(0);
    expect(payload.line).toBe('Nothing is cooking right now.');
  });

  it('is refused to a customer before the store is even read', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, `/vendor/stores/${STORE}/clock`);
    expect(response.status).toBe(403);
    expect(requests).toHaveLength(0);
  });
});

describe('PATCH /vendor/orders/:id/prep', () => {
  it('moves the promise and reports that the customer was told', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/bump_prep_time/,
          body: {
            fromMinutes: 30,
            minutes: 45,
            deltaMinutes: 15,
            customerNotified: true,
            changesToday: 2,
            line: 'The kitchen needs 15 more minutes — 45 in total.',
          },
        },
      ],
    });

    const response = await call(app, `/vendor/orders/${ORDER}/prep`, {
      method: 'PATCH',
      body: { minutes: 45, reason: 'the mutton needs longer' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      deltaMinutes: number;
      customerNotified: boolean;
      line: string;
    };
    expect(payload.deltaMinutes).toBe(15);
    expect(payload.customerNotified).toBe(true);
    expect(payload.line).toContain('45 in total');

    const sent = requests.find((row) => row.url.includes('bump_prep_time'));
    expect((sent?.body as { p_minutes: number } | null)?.p_minutes).toBe(45);
    expect((sent?.body as { p_actor_uid: string } | null)?.p_actor_uid).toBe('vend-1');
  });

  it('refuses a reason that explains nothing, without calling the database', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, `/vendor/orders/${ORDER}/prep`, {
      method: 'PATCH',
      body: { minutes: 45, reason: 'busy' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('five characters');
    expect(requests).toHaveLength(0);
  });

  it('refuses a time outside the window the database accepts', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, `/vendor/orders/${ORDER}/prep`, {
      method: 'PATCH',
      body: { minutes: 500, reason: 'the whole street is flooded' },
    });
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('turns a database refusal into the sentence it raised', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/bump_prep_time/,
          status: 400,
          body: { message: 'you have already changed this order\u2019s time 3 times' },
        },
      ],
    });

    const response = await call(app, `/vendor/orders/${ORDER}/prep`, {
      method: 'PATCH',
      body: { minutes: 50, reason: 'still waiting on the rice' },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('3 times');
  });

  it('is refused to a rider, who does not know how long the mutton takes', async () => {
    const app = buildApp({ uid: 'ride-1', role: 'rider', script: [] });
    const response = await call(app, `/vendor/orders/${ORDER}/prep`, {
      method: 'PATCH',
      body: { minutes: 45, reason: 'the customer is not answering' },
    });
    expect(response.status).toBe(403);
  });
});

describe('the rider note', () => {
  it('reads back what the rider will see, and says it is editable', async () => {
    const app = buildApp({
      script: [
        {
          method: 'GET',
          match: /undal_orders/,
          body: [{ rider_note: 'blue gate, 3rd floor', status: 'preparing' }],
        },
      ],
    });

    const response = await call(app, `/orders/${ORDER}/rider-note`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { note: string; editable: boolean; line: string };
    expect(payload.note).toBe('blue gate, 3rd floor');
    expect(payload.editable).toBe(true);
    expect(payload.line).toContain('The rider sees this');
  });

  it('is no longer editable once the bag is moving', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_orders/, body: [{ rider_note: 'gate', status: 'picked_up' }] }],
    });
    const response = await call(app, `/orders/${ORDER}/rider-note`);
    const payload = (await response.json()) as { editable: boolean; line: string };
    expect(payload.editable).toBe(false);
    expect(payload.line).toContain('can no longer be changed');
  });

  it('writes the note for the customer', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/set_rider_note/,
          body: { note: 'call on arrival', length: 16 },
        },
      ],
    });

    const response = await call(app, `/orders/${ORDER}/rider-note`, {
      method: 'PUT',
      body: { note: 'call on arrival' },
    });
    expect(response.status).toBe(200);
    const sent = requests.find((row) => row.url.includes('set_rider_note'));
    expect((sent?.body as { p_actor_uid: string } | null)?.p_actor_uid).toBe('cust-1');
  });

  it('refuses a note over 240 characters before the round trip', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, `/orders/${ORDER}/rider-note`, {
      method: 'PUT',
      body: { note: 'x'.repeat(241) },
    });
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });
});
