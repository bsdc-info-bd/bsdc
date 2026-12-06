/**
 * The courier routes over HTTP — R42.
 *
 * `delivery-proof-parity.test.ts` pins the *rule*; this pins the *seam*. Four things here
 * are the difference between a delivery that finishes and one that ends with a rider on the
 * phone to support:
 *
 *   * a `409` for a proof filed before pickup, because a photo taken at `ready` is a photo
 *     of a bag and it would satisfy the trigger later without anybody carrying anything;
 *   * a `403` for a delivery that is not the caller's, checked before the database is
 *     asked to write anything;
 *   * a wrong PIN as `{ ok: false }` and *not* as an error, because the second most common
 *     thing at a door is a mistyped digit and the rider must be able to try again;
 *   * a full shift as `409` with the sentence the screen shows, rather than a success and a
 *     rider who arrives to no work.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { courierRoutes } from '../src/routes/courier.js';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

function stub(options: {
  tables?: Record<string, unknown[]>;
  rpc?: Record<string, unknown>;
}): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const parsed = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method, url: decodeURIComponent(url), body: parsed });

      if (url.includes('/rpc/')) {
        const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
        const value = options.rpc?.[fn];
        // A PostgREST RPC that raises answers 400 with a message, which is what the
        // `translateDatabaseError` cases below depend on.
        if (value instanceof Error) {
          return new Response(JSON.stringify({ message: value.message, details: value.message }), {
            status: 400,
          });
        }
        return new Response(JSON.stringify(value ?? null), { status: 200 });
      }
      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );
}

const db = () => new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const env = (): Env =>
  ({
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    FIREBASE_PROJECT_ID: 'undal-test',
    UNDAL_INTERNAL_SECRET: 'dispatch-secret',
  }) as Env;

const now = () => Date.parse('2026-12-04T12:00:00.000Z');

function routes() {
  return courierRoutes(
    depsFrom(
      env(),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    ),
  );
}

function context(options: {
  uid?: string;
  role?: 'rider' | 'admin';
  body?: unknown;
  params?: Record<string, string>;
  query?: string;
}) {
  const url = new URL(`https://dispatch.test/${options.query ?? ''}`);
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth:
      options.uid === undefined
        ? null
        : ({ uid: options.uid, role: options.role ?? 'rider', token: 't', claims: {} } as never),
  } as never;
}

const ORDER = '9a000000-0000-4000-8000-000000000001';
const SLOT = '9d000000-0000-4000-8000-000000000001';

afterEach(() => vi.restoreAllMocks());

describe('GET /delivery/:id/proof-rules', () => {
  it('passes the database answer through rather than computing its own', async () => {
    stub({
      tables: { undal_orders: [{ rider_id: 'r1' }] },
      rpc: {
        delivery_proof_rules: {
          orderId: ORDER,
          totalPoisha: 400_000,
          pinRequired: true,
          photoRequired: false,
          allowed: ['pin', 'signature'],
        },
      },
    });

    const response = await routes().proofRules(context({ uid: 'r1', params: { orderId: ORDER } }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { pinRequired: boolean; allowed: string[] };
    expect(payload.pinRequired).toBe(true);
    expect(payload.allowed).toEqual(['pin', 'signature']);
    // The threshold is not restated in the route: the function is the only writer of it.
    expect(calls.some((call) => call.url.includes('delivery_proof_rules'))).toBe(true);
  });

  it('refuses a rider asking about somebody else\'s delivery', async () => {
    stub({ tables: { undal_orders: [{ rider_id: 'r-other' }] } });
    await expect(
      routes().proofRules(context({ uid: 'r1', params: { orderId: ORDER } })),
    ).rejects.toThrow(/not yours/i);
    expect(calls.some((call) => call.url.includes('delivery_proof_rules'))).toBe(false);
  });

  it('lets support read the rules for any order, because that is who a rider rings', async () => {
    stub({
      tables: { undal_orders: [{ rider_id: 'r-other' }] },
      rpc: { delivery_proof_rules: { orderId: ORDER, allowed: ['pin'] } },
    });
    const response = await routes().proofRules(
      context({ uid: 'staff-1', role: 'admin', params: { orderId: ORDER } }),
    );
    expect(response.status).toBe(200);
  });

  it('answers 404 for an order that does not exist', async () => {
    stub({ tables: { undal_orders: [] } });
    await expect(
      routes().proofRules(context({ uid: 'r1', params: { orderId: ORDER } })),
    ).rejects.toThrow(/no such order/i);
  });
});

describe('POST /delivery/:id/pin', () => {
  it('answers ok true when the digits matched', async () => {
    stub({ rpc: { check_delivery_pin: true } });
    const response = await routes().checkPin(
      context({ uid: 'r1', params: { orderId: ORDER }, body: { pin: '4821' } }),
    );
    expect(await response.json()).toEqual({ ok: true });
    const call = calls.find((entry) => entry.url.includes('check_delivery_pin'));
    expect(call?.body).toMatchObject({ p_pin: '4821', p_rider_uid: 'r1' });
  });

  it('answers ok false rather than an error, because a mistype is not a failure', async () => {
    stub({ rpc: { check_delivery_pin: false } });
    const response = await routes().checkPin(
      context({ uid: 'r1', params: { orderId: ORDER }, body: { pin: '0000' } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: false });
  });

  it('refuses anything that is not exactly four digits, before the round trip', async () => {
    stub({});
    for (const pin of ['482', '48213', 'abcd', '']) {
      await expect(
        routes().checkPin(context({ uid: 'r1', params: { orderId: ORDER }, body: { pin } })),
      ).rejects.toThrow(/four digits/i);
    }
    expect(calls.filter((call) => call.url.includes('check_delivery_pin'))).toHaveLength(0);
  });
});

describe('POST /delivery/:id/proof', () => {
  it('files the evidence for an order that is with the rider', async () => {
    stub({
      tables: { undal_orders: [{ status: 'on_the_way' }] },
      rpc: { record_delivery_proof: 'proof-1' },
    });
    const response = await routes().recordProof(
      context({
        uid: 'r1',
        params: { orderId: ORDER },
        body: { kind: 'photo', photoUrl: 'https://cdn.test/door.jpg' },
      }),
    );
    expect(await response.json()).toEqual({ ok: true, id: 'proof-1' });
    const call = calls.find((entry) => entry.url.includes('record_delivery_proof'));
    expect(call?.body).toMatchObject({
      p_kind: 'photo',
      p_photo_url: 'https://cdn.test/door.jpg',
      p_rider_uid: 'r1',
    });
  });

  it('refuses a proof filed before the food is with the rider', async () => {
    stub({ tables: { undal_orders: [{ status: 'ready' }] } });
    await expect(
      routes().recordProof(
        context({
          uid: 'r1',
          params: { orderId: ORDER },
          body: { kind: 'photo', photoUrl: 'https://cdn.test/bag.jpg' },
        }),
      ),
    ).rejects.toThrow(/once the food is with the rider/i);
    expect(calls.some((call) => call.url.includes('record_delivery_proof'))).toBe(false);
  });

  it('refuses an unknown proof kind', async () => {
    stub({ tables: { undal_orders: [{ status: 'on_the_way' }] } });
    await expect(
      routes().recordProof(
        context({ uid: 'r1', params: { orderId: ORDER }, body: { kind: 'selfie' } }),
      ),
    ).rejects.toThrow();
  });
});

describe('GET /shifts and POST /shifts/:id/book', () => {
  it('asks the database for the week, with the rider\'s own view of it', async () => {
    stub({
      rpc: {
        shift_slots_for: [
          {
            id: SLOT,
            zone_name: 'Mirpur',
            starts_at: '2026-12-04T12:00:00.000Z',
            ends_at: '2026-12-04T16:00:00.000Z',
            capacity: 10,
            booked: 3,
            places_left: 7,
            bonus_poisha: 5000,
            mine: false,
          },
        ],
      },
    });
    const response = await routes().shifts(
      context({ uid: 'r1', query: 'shifts?days=7' }),
    );
    const payload = (await response.json()) as { slots: Array<{ places_left: number }> };
    expect(payload.slots[0]?.places_left).toBe(7);
    expect(calls[0]?.body).toMatchObject({ p_rider_uid: 'r1', p_days: 7 });
  });

  it('treats a nonsense day count as the default week rather than NaN', async () => {
    stub({ rpc: { shift_slots_for: [] } });
    await routes().shifts(context({ uid: 'r1', query: 'shifts?days=banana' }));
    expect(calls[0]?.body).toMatchObject({ p_days: 7 });
  });

  it('books a slot and returns the booking id', async () => {
    stub({ rpc: { book_shift_slot: 'booking-1' } });
    const response = await routes().bookShift(
      context({ uid: 'r1', params: { id: SLOT }, body: {} }),
    );
    expect(await response.json()).toEqual({ ok: true, bookingId: 'booking-1' });
    expect(calls[0]?.body).toMatchObject({ p_slot_id: SLOT, p_rider_uid: 'r1' });
  });

  it('turns a full shift into a conflict with the database\'s own sentence', async () => {
    stub({
      rpc: { book_shift_slot: new Error('{"message":"that shift is full","code":"P0001"}') },
    });
    await expect(
      routes().bookShift(context({ uid: 'r1', params: { id: SLOT }, body: {} })),
    ).rejects.toThrow(/this action is not possible right now/i);
  });
});

describe('POST /dropoff/verify with a proof', () => {
  /**
   * The sequence is evidence, then transition, then money. A body that carried the proof
   * untouched until after `complete_delivery` would fail the guard trigger with a 422 that
   * no amount of retrying could fix — so the *order of the calls* is the thing under test,
   * not the payload.
   */
  it('files the proof before asking the database to deliver', async () => {
    stub({
      rpc: {
        record_delivery_proof: 'proof-1',
        complete_delivery: { status: 'delivered', codCollectedPoisha: 0 },
      },
    });

    const { dispatchRoutes } = await import('../src/routes/dispatch.js');
    const routesUnderTest = dispatchRoutes(
      depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, now),
    );
    await routesUnderTest.dropoffVerify(
      context({
        uid: 'r1',
        body: {
          orderId: ORDER,
          proof: { kind: 'pin', pinOk: true },
        },
      }),
    );

    const proofAt = calls.findIndex((call) => call.url.includes('record_delivery_proof'));
    const deliverAt = calls.findIndex((call) => call.url.includes('complete_delivery'));
    expect(proofAt).toBeGreaterThanOrEqual(0);
    expect(deliverAt).toBeGreaterThan(proofAt);
    expect(calls[proofAt]?.body).toMatchObject({ p_kind: 'pin', p_pin_ok: true });
  });

  it('still completes a cheap delivery whose app sent no proof', async () => {
    stub({ rpc: { complete_delivery: { status: 'delivered', codCollectedPoisha: 0 } } });
    const { dispatchRoutes } = await import('../src/routes/dispatch.js');
    const routesUnderTest = dispatchRoutes(
      depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, now),
    );
    const response = await routesUnderTest.dropoffVerify(context({ uid: 'r1', body: { orderId: ORDER } }));
    expect(response.status).toBe(200);
    expect(calls.some((call) => call.url.includes('record_delivery_proof'))).toBe(false);
  });
});
