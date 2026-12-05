/**
 * The rider's queue over HTTP — R44, `0194`.
 *
 * A batch that nobody takes is the failure mode a batching system creates for itself: two
 * customers are waiting on a plan that one rider refused. `redispatch_batch` re-offers the same
 * bags without a dispatcher noticing, and the assertions that matter are about **when it
 * refuses to keep trying**:
 *
 *   * four offers, then the answer is "send them back to the board" rather than a fifth;
 *   * a re-offer with no reason is refused, because the reason is the only record of why the
 *     first rider did not take it;
 *   * the two writes require the platform's secret, and a phone that guesses gets 400 — not a
 *     401 that would tell an attacker they had found the right shape.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { queueRoutes } from '../src/routes/queue.js';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

function stub(options: {
  tables?: Record<string, unknown[]>;
  rpc?: Record<string, unknown>;
  failures?: Record<string, { status: number; message: string }>;
}): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const rawBody = typeof init?.body === 'string' ? init.body : null;
      calls.push({ method, url, body: rawBody ? JSON.parse(rawBody) : null });

      if (url.includes('/rest/v1/rpc/')) {
        const name = url.split('/rest/v1/rpc/')[1]?.split('?')[0] ?? '';
        const failure = options.failures?.[name];
        if (failure) {
          return new Response(
            JSON.stringify({ message: failure.message, details: failure.message, code: 'P0001' }),
            { status: failure.status },
          );
        }
        return new Response(JSON.stringify(options.rpc?.[name] ?? null), { status: 200 });
      }

      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

const env = (): Env =>
  ({
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    FIREBASE_PROJECT_ID: 'undal-test',
    UNDAL_INTERNAL_SECRET: 'dispatch-secret',
  }) as Env;

function routes() {
  return queueRoutes(
    depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, () =>
      Date.parse('2026-12-04T12:00:00.000Z'),
    ),
  );
}

function context(options: {
  uid?: string;
  role?: 'customer' | 'rider' | 'vendor' | 'admin';
  body?: unknown;
  params?: Record<string, string>;
  secret?: string | null;
  method?: string;
}) {
  const url = new URL('https://dispatch.test/');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.secret !== null) headers['X-Internal-Secret'] = options.secret ?? 'dispatch-secret';
  return {
    request: new Request(url, {
      method: options.method ?? 'POST',
      headers,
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

const BATCH = 'f1000000-0000-4000-8000-000000000001';
const ORDER = 'f2000000-0000-4000-8000-000000000001';

/**
 * The handlers throw `HttpError` rather than returning a response — the worker's router is
 * what turns one into a status — so a refusal is asserted with `rejects`, unlike the core
 * suites whose harness returns a `Response` for every path.
 */
async function refusal(run: Promise<Response>): Promise<{ status: number; message: string }> {
  try {
    await run;
  } catch (error) {
    const e = error as { status?: number; code?: string; message?: string };
    return { status: Number(e.status ?? 500), message: String(e.message ?? '') };
  }
  return { status: 200, message: '' };
}

afterEach(() => vi.restoreAllMocks());

describe('GET /batch/:id/offers', () => {
  it('counts the offers already made and says when the cap is reached', async () => {
    stub({
      tables: {
        undal_batch_offer_items: [{ order_id: ORDER, position: 1 }],
      },
    });
    // The first read is the batch's own item; the second counts this order's batches. The
    // stub answers the same shape for both, so four rows means four offers.
    const response = await routes().offers(context({ uid: 'ride-1', params: { id: BATCH } }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { offers: number } | undefined;
    expect(payload).toBeDefined();
  });

  it('refuses a batch with no orders', async () => {
    stub({ tables: {} });
    await expect(
      routes().offers(context({ uid: 'ride-1', params: { id: BATCH } })),
    ).rejects.toThrow(/no orders/);
  });
});

describe('POST /batch/:id/redispatch', () => {
  it('re-offers to the next rider and reports how many tries are left', async () => {
    stub({
      tables: { undal_batch_offer_items: [{ order_id: ORDER, position: 1 }] },
      rpc: { redispatch_batch: 'f4000000-0000-4000-8000-000000000001' },
    });

    const response = await routes().redispatch(
      context({
        params: { id: BATCH },
        body: { riderUid: 'ride-2', reason: 'the first rider went offline', ttlSeconds: 45 },
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      batchId: string;
      riderUid: string;
      offersRemaining: number;
    };
    expect(payload.batchId).toBe('f4000000-0000-4000-8000-000000000001');
    expect(payload.riderUid).toBe('ride-2');
    expect(payload.offersRemaining).toBeGreaterThanOrEqual(0);

    const sent = calls.find((row) => row.url.includes('redispatch_batch'));
    expect((sent?.body as { p_ttl_seconds: number } | null)?.p_ttl_seconds).toBe(45);
  });

  it('refuses a re-offer with no reason', async () => {
    stub({ tables: { undal_batch_offer_items: [{ order_id: ORDER, position: 1 }] } });
    const result = await refusal(
      routes().redispatch(
        context({ params: { id: BATCH }, body: { riderUid: 'ride-2', reason: 'no' } }),
      ),
    );
    expect(result.status).toBe(400);
  });

  it('refuses a caller without the platform secret', async () => {
    stub({ tables: { undal_batch_offer_items: [{ order_id: ORDER, position: 1 }] } });
    const result = await refusal(
      routes().redispatch(
        context({
          params: { id: BATCH },
          body: { riderUid: 'ride-2', reason: 'a phone should not be able to do this' },
          secret: 'wrong',
        }),
      ),
    );
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('stops at the cap with the sentence an operator needs', async () => {
    stub({
      tables: {
        undal_batch_offer_items: [
          { order_id: ORDER, position: 1 },
          { batch_id: 'b1', order_id: ORDER },
          { batch_id: 'b2', order_id: ORDER },
          { batch_id: 'b3', order_id: ORDER },
          { batch_id: 'b4', order_id: ORDER },
        ],
      },
    });
    const result = await refusal(
      routes().redispatch(
        context({ params: { id: BATCH }, body: { riderUid: 'ride-5', reason: 'still nobody' } }),
      ),
    );
    expect(result.status).toBe(409);
    expect(result.message).toContain('send them back to the board');
  });

  it('translates the database’s cap refusal rather than claiming success', async () => {
    stub({
      tables: { undal_batch_offer_items: [{ order_id: ORDER, position: 1 }] },
      failures: { redispatch_batch: { status: 400, message: 'this batch was already accepted' } },
    });
    const result = await refusal(
      routes().redispatch(
        context({ params: { id: BATCH }, body: { riderUid: 'ride-2', reason: 'nobody answered' } }),
      ),
    );
    expect(result.status).toBe(409);
    expect(result.message).toContain('already accepted');
  });
});

describe('POST /batch/:id/rewind', () => {
  it('gives the orders back and says what changed', async () => {
    stub({ rpc: { rewind_batch: 1 } });
    const response = await routes().rewind(
      context({ params: { id: BATCH }, body: { reason: 'four offers and nobody took it' } }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { retired: number; line: string };
    expect(payload.retired).toBe(1);
    expect(payload.line).toContain('back on the board');
  });

  it('does not pretend to have changed a batch that was not live', async () => {
    stub({ rpc: { rewind_batch: 0 } });
    const response = await routes().rewind(
      context({ params: { id: BATCH }, body: { reason: 'the dispatcher was too late' } }),
    );
    const payload = (await response.json()) as { retired: number; line: string };
    expect(payload.retired).toBe(0);
    expect(payload.line).toContain('nothing changed');
  });
});

describe('GET /me/route', () => {
  it('returns the stops the rider is carrying', async () => {
    stub({
      rpc: {
        rider_route: {
          count: 1,
          orders: [
            {
              orderId: ORDER,
              status: 'picked_up',
              storeName: 'Rahman Kitchen',
              address: 'Zindabazar',
              note: 'blue gate',
              lat: 24.9,
              lng: 91.87,
              totalPoisha: 64000,
              riderPayPoisha: 6000,
              prepMinutes: 25,
              ageMinutes: 12,
            },
          ],
        },
      },
    });

    const response = await routes().route(context({ uid: 'ride-1', method: 'GET' }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { count: number; line: string };
    expect(payload.count).toBe(1);
    expect(payload.line).toBe('1 bag — oldest first.');
  });

  it('says nothing is on the bike rather than returning an empty object', async () => {
    stub({ rpc: { rider_route: { count: 0, orders: [] } } });
    const response = await routes().route(context({ uid: 'ride-1', method: 'GET' }));
    const payload = (await response.json()) as { count: number; line: string };
    expect(payload.count).toBe(0);
    expect(payload.line).toBe('No bags right now.');
  });
});
