/**
 * The other two deadlines that ride the realtime tick.
 *
 * Response 10 shipped one clock; Response 11 gave it two more pieces of work —
 * `expire_unaccepted_orders()` (Response 8's 2-minute vendor accept window) and
 * dispatch's 60 s offer sweep. They live in their own file because they are a
 * different concern from presence, and because a 700-line test file is a test file
 * nobody reads.
 *
 * The rule they share with everything else on this tick: a failure here is
 * *counted*, never fatal. An unreachable dispatch means an offer lives a minute
 * longer than it should; it is not a reason to skip the cancels this Worker can do
 * by itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { runTimedSweeps } from '../src/services/watchdog.js';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

function stub(options: {
  rpc?: Record<string, unknown>;
  binding?: (url: string) => Response;
}) {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      if (url.includes('/rpc/')) {
        const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
        return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    }),
  );

  const binding = {
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push({ method: 'POST', url, body: null });
      return options.binding ? options.binding(url) : new Response('{"ok":true}', { status: 200 });
    }),
  };
  return { binding };
}

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* The other two deadlines, on the same clock                                 */
/* ------------------------------------------------------------------------- */

describe('the timed sweeps', () => {
  it('cancels orders whose vendor never accepted, and counts them', async () => {
    stub({ rpc: { expire_unaccepted_orders: [{ id: 'o1' }, { id: 'o2' }] } });
    const result = await runTimedSweeps({ service: db(), tracking: undefined, notifications: undefined }, Date.now());
    expect(result.unacceptedCancelled).toBe(2);
    expect(result.failures).toBe(0);
  });

  it('asks dispatch to expire offers, and reports what needs re-dispatch', async () => {
    stub({ rpc: { expire_unaccepted_orders: [] } });
    const { binding } = stub({
      rpc: { expire_unaccepted_orders: [] },
      binding: () =>
        new Response(JSON.stringify({ expired: 1, needsRedispatch: ['o3'] }), { status: 200 }),
    });

    const result = await runTimedSweeps(
      { service: db(), tracking: binding, notifications: binding, dispatch: binding, dispatchSecret: 's' },
      Date.now(),
    );

    expect(result.offersExpired).toBe(1);
    expect(result.needsRedispatch).toEqual(['o3']);
    const call = calls.find((entry) => entry.url.includes('/offers/sweep'));
    expect(call).toBeTruthy();
  });

  it('counts a dispatch failure without failing the tick', async () => {
    stub({ rpc: { expire_unaccepted_orders: [] } });
    const { binding } = stub({
      rpc: { expire_unaccepted_orders: [] },
      binding: () => new Response('{"error":"down"}', { status: 503 }),
    });

    const result = await runTimedSweeps(
      { service: db(), tracking: binding, notifications: binding, dispatch: binding, dispatchSecret: 's' },
      Date.now(),
    );
    expect(result.failures).toBe(1);
    expect(result.offersExpired).toBe(0);
  });

  it('survives a database without expire_unaccepted_orders — an older schema costs a deadline, not the tick', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"message":"no such function"}', { status: 404 })),
    );
    const result = await runTimedSweeps({ service: db(), tracking: undefined, notifications: undefined }, Date.now());
    expect(result.unacceptedCancelled).toBe(0);
    expect(result.failures).toBe(1);
  });

  it('does nothing dispatch-side when no binding is bound', async () => {
    stub({ rpc: { expire_unaccepted_orders: [] } });
    const result = await runTimedSweeps({ service: db(), tracking: undefined, notifications: undefined }, Date.now());
    expect(result.offersExpired).toBe(0);
    expect(result.failures).toBe(0);
  });
});
