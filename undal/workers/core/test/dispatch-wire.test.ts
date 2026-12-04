import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { assignOrder } from '../src/services/dispatch.js';

/**
 * Kitchen → dispatch, the wire Response 7 left dangling.
 *
 * The tests that matter are the *failures*: dispatch is a dependency the vendor's
 * action must not die on, and the difference between "nobody is free" (normal, quiet
 * afternoon) and "the platform is down" (outage, sweep will recover) has to survive
 * all the way to the response body — a kitchen that sees a red banner because there
 * are no riders will ring support, and it will be right to.
 */

const ORDER = '11111111-1111-4111-8111-111111111111';
// Deliberately not credential-shaped: the gitleaks scan covers the whole history, and
// a plausible-looking sentinel in a test file is indistinguishable from a leaked key.
const SECRET = 'test-only-not-a-secret';

const baseEnv: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  UNDAL_INTERNAL_SECRET: SECRET,
};

/** A binding that records what it was sent and answers with `status`/`body`. */
function binding(status = 201, body: unknown = { riderId: 'rider-1', assignmentId: 'asg-1' }) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetcher = {
    fetch: vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  };
  return { fetcher, calls };
}

function deps(overrides: Partial<Env> = {}, dispatcher = binding().fetcher) {
  const env: Env = { ...baseEnv, DISPATCH: dispatcher, ...overrides };
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service', schema: 'undal' },
  );
  // `depsFrom` wants the auth options, not a client. A stub that never runs is right
  // here: this file tests the service-role path, where no token is verified.
  return depsFrom(env, service, {
    verify: async () => {
      throw new Error('no token in this test');
    },
    loadRole: async () => 'vendor',
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('offering an order to a rider', () => {
  it('presents the shared secret and the order, and reports the rider', async () => {
    const { fetcher, calls } = binding(201, { riderId: 'rider-7', assignmentId: 'asg-9' });
    const outcome = await assignOrder(deps({}, fetcher), { orderId: ORDER });

    expect(outcome).toEqual({ dispatched: true, riderId: 'rider-7', assignmentId: 'asg-9' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/assign');

    const headers = new Headers(calls[0]?.init?.headers);
    // One name for the secret across every Worker: a rotation cannot half-work.
    expect(headers.get('X-Internal-Secret')).toBe(SECRET);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ orderId: ORDER });
  });

  it('treats "no rider is online" as an outcome, not a failure', async () => {
    // 409 is dispatch saying it looked and found nobody. A quiet Tuesday in Sylhet is
    // not an outage, and the sweep will try again in a minute.
    const outcome = await assignOrder(deps({}, binding(409, { error: 'no_candidates' }).fetcher), {
      orderId: ORDER,
    });
    expect(outcome).toEqual({ dispatched: false, reason: 'no_rider' });
  });

  it('survives a dispatch outage without throwing', async () => {
    const broken = {
      fetch: vi.fn(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    };
    const outcome = await assignOrder(deps({}, broken), { orderId: ORDER });
    // The kitchen's transition is already committed; a 500 here would make a cook tap
    // again, and the second tap would be a no-op.
    expect(outcome).toEqual({ dispatched: false, reason: 'unavailable' });
  });

  it('refuses to run with no secret rather than calling with an empty one', async () => {
    const { fetcher, calls } = binding();
    const outcome = await assignOrder(deps({ UNDAL_INTERNAL_SECRET: undefined }, fetcher), {
      orderId: ORDER,
    });

    expect(outcome).toEqual({ dispatched: false, reason: 'no_secret' });
    // Sending `X-Internal-Secret: undefined` would be a 403 on every order forever,
    // and an empty header would be worse.
    expect(calls).toHaveLength(0);
  });

  it('reports an unbound worker instead of failing', async () => {
    const envDeps = deps({ DISPATCH: undefined }, binding().fetcher);
    expect(await assignOrder(envDeps, { orderId: ORDER })).toEqual({
      dispatched: false,
      reason: 'unavailable',
    });
  });

  it('does not claim a rider was offered a bag it cannot name', async () => {
    // A 2xx with a body we cannot read is "unavailable": the sweep is the safety net,
    // and telling a rider "you were offered this" when they were not is worse.
    const outcome = await assignOrder(deps({}, binding(201, { ok: true }).fetcher), {
      orderId: ORDER,
    });
    expect(outcome).toEqual({ dispatched: false, reason: 'unavailable' });
  });

  it('treats a 5xx as unavailable, never as success', async () => {
    const outcome = await assignOrder(deps({}, binding(503, { error: 'unavailable' }).fetcher), {
      orderId: ORDER,
    });
    expect(outcome).toEqual({ dispatched: false, reason: 'unavailable' });
  });

  it('passes a 422 refusal through as "no rider"', async () => {
    // 422 is the database's "every candidate was excluded" — the same meaning as 409
    // from the kitchen's point of view.
    const outcome = await assignOrder(deps({}, binding(422, { error: 'excluded' }).fetcher), {
      orderId: ORDER,
    });
    expect(outcome).toEqual({ dispatched: false, reason: 'no_rider' });
  });
});
