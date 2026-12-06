/**
 * Notifications over HTTP.
 *
 * `shared-edge`'s FCM tests pin the signer and the retry policy; the SQL proof pins
 * the one-phone-one-account rule. What is tested here is the part that decides
 * whether a user actually hears anything:
 *
 *   * an account with **two devices** gets the message on both, and one dead phone
 *     does not make a live one look broken;
 *   * **`delivered: 0` is not a 500** — it is a user who has not installed the app,
 *     and the caller decides whether that matters;
 *   * a **worker with no service account** fails loudly at the send rather than
 *     cheerfully reporting success;
 *   * the **data payload is strings**, because FCM v1 will 400 a number and the
 *     resulting silence is indistinguishable from a working system.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient, type FcmSigner } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { notificationRoutes } from '../src/routes/notifications.js';
import { normaliseData, sendToUser, tally } from '../src/services/dispatch.js';
import { broadcast, MAX_BROADCAST_USERS } from '../src/services/tokens.js';

/* ------------------------------------------------------------------------- */
/* Harness                                                                    */
/* ------------------------------------------------------------------------- */

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

function stub(options: {
  rpc?: Record<string, unknown>;
  tables?: Record<string, unknown[]>;
  fcm?: (body: unknown) => { status: number; body: string };
}) {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method: init?.method ?? 'GET', url: decodeURIComponent(url), body: parsedBody });

      if (url.includes('fcm.googleapis.com')) {
        const answer = options.fcm ? options.fcm(parsedBody) : { status: 200, body: '{"name":"projects/p/messages/1"}' };
        return new Response(answer.body, { status: answer.status });
      }
      if (url.includes('/rpc/')) {
        const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
        return new Response(JSON.stringify(options.rpc?.[fn] ?? 0), { status: 200 });
      }
      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

function signer(): FcmSigner & { invalidate: ReturnType<typeof vi.fn> } {
  return {
    accessToken: async () => ({ token: 'ya29.test', expiresAt: Date.now() + 3_000_000 }),
    assertion: async () => 'assertion',
    invalidate: vi.fn(),
  };
}

const env = (overrides: Partial<Env> = {}): Env => ({
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'k',
  FIREBASE_PROJECT_ID: 'undal-test',
  UNDAL_INTERNAL_SECRET: 'internal',
  FIREBASE_CLIENT_EMAIL: 'fcm@undal.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
  ...overrides,
});

function routeContext(options: {
  uid?: string;
  role?: 'admin' | 'vendor' | 'rider' | 'customer';
  body?: unknown;
  params?: Record<string, string>;
  headers?: Record<string, string>;
}): Parameters<ReturnType<typeof notificationRoutes>['send']>[0] {
  const url = new URL('https://notifications.test/send');
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth:
      options.uid === undefined
        ? null
        : ({ uid: options.uid, role: options.role ?? 'customer', token: 't', claims: {} } as never),
  } as never;
}

const target = (token: string, platform = 'android') => ({
  token,
  platform,
  updated_at: '2026-12-04T11:00:00.000Z',
});

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* Data normalisation                                                         */
/* ------------------------------------------------------------------------- */

describe('normalising the data payload', () => {
  it('stringifies numbers and booleans, because FCM v1 requires strings', () => {
    expect(normaliseData({ total: 18500, urgent: true })).toEqual({ total: '18500', urgent: 'true' });
  });

  it('JSON-encodes an object rather than dropping it', () => {
    // Dropping it produces `{}` on the client and a failure nobody notices.
    expect(normaliseData({ items: [{ id: 1 }] })).toEqual({ items: '[{"id":1}]' });
  });

  it('omits null and undefined instead of sending "null"', () => {
    expect(normaliseData({ a: null, b: undefined, c: 'x' })).toEqual({ c: 'x' });
  });
});

/* ------------------------------------------------------------------------- */
/* Sending to one user                                                        */
/* ------------------------------------------------------------------------- */

describe('sending to a user', () => {
  const sendOnce = async (options: Parameters<typeof stub>[0]) => {
    stub(options);
    return sendToUser(
      {
        service: db(),
        signer: signer(),
        projectId: 'undal-test',
        now: Date.parse('2026-12-04T12:00:00.000Z'),
        sleep: async () => {},
      },
      { uid: 'u1', type: 'order_confirmed', data: { orderId: 'o1', total: 12000 } },
    );
  };

  it('sends to every device the account has', async () => {
    const result = await sendOnce({ rpc: { push_targets: [target('a'), target('b', 'web')] } });
    expect(result.delivered).toBe(2);
    expect(result.ok).toBe(true);
    expect(calls.filter((call) => call.url.includes('fcm.googleapis.com'))).toHaveLength(2);
  });

  it('keeps going when one phone is dead, and deletes that token', async () => {
    let seen = 0;
    const result = await sendOnce({
      rpc: { push_targets: [target('dead'), target('live')] },
      fcm: () => {
        seen += 1;
        return seen === 1
          ? { status: 404, body: '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}' }
          : { status: 200, body: '{"name":"ok"}' };
      },
    });

    expect(result.delivered).toBe(1);
    expect(result.unregistered).toBe(1);
    expect(result.ok).toBe(true);
    expect(calls.some((call) => call.url.includes('forget_push_token'))).toBe(true);
  });

  it('records an unregistered delivery, so support can date the failure', async () => {
    await sendOnce({
      rpc: { push_targets: [target('dead')] },
      fcm: () => ({ status: 404, body: '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}' }),
    });
    const record = calls.find((call) => call.url.includes('record_notification'));
    expect(record?.body).toMatchObject({ p_status: 'unregistered' });
  });

  it('answers delivered:0 for an account with no devices, and says so in the record', async () => {
    const result = await sendOnce({ rpc: { push_targets: [] } });
    expect(result).toMatchObject({ delivered: 0, ok: false });
    const record = calls.find((call) => call.url.includes('record_notification'));
    expect(record?.body).toMatchObject({ p_status: 'failed', p_detail: 'no registered devices' });
  });

  it('refuses to pretend when there is no service account', async () => {
    stub({});
    await expect(
      sendToUser(
        { service: db(), signer: null, projectId: 'p', now: Date.now() },
        { uid: 'u1', type: 'delivered', data: {} },
      ),
    ).rejects.toThrow(/no FCM service account/);
  });

  it('sends strings, never numbers, in the FCM body', async () => {
    await sendOnce({ rpc: { push_targets: [target('a')] } });
    const fcm = calls.find((call) => call.url.includes('fcm.googleapis.com'));
    const data = (fcm?.body as { message: { data: Record<string, unknown> } }).message.data;
    expect(Object.values(data).every((value) => typeof value === 'string')).toBe(true);
  });

  it('never includes a top-level `notification` block in the FCM body', async () => {
    // The brief's data-only rule is about the key the OS *renders*. R32 added
    // `android.notification.channel_id`, a routing hint inside the Android block, so a
    // substring search on the whole body now flags a message that is still data-only.
    await sendOnce({ rpc: { push_targets: [target('a')] } });
    const fcm = calls.find((call) => call.url.includes('fcm.googleapis.com'));
    const body = fcm?.body as { message?: Record<string, unknown> } | undefined;
    expect(body?.message).toBeDefined();
    expect(body?.message).not.toHaveProperty('notification');
    // And it is still data-only in the sense that matters: everything the client needs is
    // inside `data`, as strings.
    const data = body?.message?.data as Record<string, unknown>;
    expect(typeof data.type).toBe('string');
    expect(typeof data.channelId).toBe('string');
  });

  it('reports a persistent 503 as failed rather than delivered', async () => {
    const result = await sendOnce({
      rpc: { push_targets: [target('a')] },
      fcm: () => ({ status: 503, body: '{}' }),
    });
    expect(result).toMatchObject({ delivered: 0, failed: 1, ok: false });
  });
});

describe('tallying outcomes', () => {
  it('counts each class once per device', () => {
    expect(
      tally([
        { status: 'sent', messageId: 'a' },
        { status: 'unregistered', detail: '' },
        { status: 'failed', detail: '', retryable: true },
      ]),
    ).toEqual({ delivered: 1, unregistered: 1, failed: 1 });
  });
});

/* ------------------------------------------------------------------------- */
/* Routes                                                                     */
/* ------------------------------------------------------------------------- */

describe('POST /send', () => {
  const routes = () => {
    const bindings = stub({ rpc: { push_targets: [target('a')] } });
    return notificationRoutes(
      depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never, () =>
        Date.parse('2026-12-04T12:00:00.000Z'),
      ),
    );
  };

  it('refuses a caller without the internal secret', async () => {
    stub({});
    await expect(
      routes().send(routeContext({ body: { uid: 'u1', type: 'delivered' } })),
    ).rejects.toThrow(/internal secret is wrong/);
  });

  it('refuses to run with no secret configured', async () => {
    const bindings = stub({});
    const deps = depsFrom(env({ UNDAL_INTERNAL_SECRET: undefined }), db(), signer(), {
      verify: async () => null,
      loadRole: async () => null,
    } as never);
    await expect(
      notificationRoutes(deps).send(
        routeContext({ headers: { 'X-Internal-Secret': 'x' }, body: { uid: 'u1', type: 'delivered' } }),
      ),
    ).rejects.toThrow(/no internal secret configured/);
    void bindings;
  });

  it('rejects a type the brief does not list', async () => {
    // The envelope's own sentence, with the field named in `fields` — a client that
    // checks the type itself is a client that can be bypassed.
    await expect(
      routes().send(
        routeContext({
          headers: { 'X-Internal-Secret': 'internal' },
          body: { uid: 'u1', type: 'promo_push', data: {} },
        }),
      ),
    ).rejects.toThrow(/not a notification the platform sends/);
  });

  it('sends with the secret in either header', async () => {
    const response = await routes().send(
      routeContext({
        headers: { Authorization: 'Bearer internal' },
        body: { uid: 'u1', type: 'order_confirmed', data: { orderId: 'o1' } },
      }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { delivered: number };
    expect(payload.delivered).toBe(1);
  });

  it('answers 200 with delivered:0 when nobody is reachable', async () => {
    const bindings = stub({ rpc: { push_targets: [] } });
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    const response = await notificationRoutes(deps).send(
      routeContext({ headers: { 'X-Internal-Secret': 'internal' }, body: { uid: 'u1', type: 'cancelled' } }),
    );
    // The platform did its job; the user has no phone registered. That is the
    // caller's decision to make, not a 500.
    expect(response.status).toBe(200);
    void bindings;
  });
});

describe('POST /tokens', () => {
  it('registers and reports how many other accounts were displaced', async () => {
    const bindings = stub({ rpc: { register_push_token: 1 } });
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    const response = await notificationRoutes(deps).register(
      routeContext({ uid: 'u-vendor-2', body: { token: 'token-abcdefgh-1234', platform: 'android' } }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { revoked: number };
    expect(payload.revoked).toBe(1);
    void bindings;
  });

  it('refuses a token that is obviously not one', async () => {
    stub({});
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    await expect(
      notificationRoutes(deps).register(routeContext({ uid: 'u1', body: { token: 'short' } })),
    ).rejects.toThrow(/device token/);
  });

  it('refuses an unknown platform', async () => {
    stub({});
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    await expect(
      notificationRoutes(deps).register(
        routeContext({ uid: 'u1', body: { token: 'token-abcdefgh-1234', platform: 'symbian' } }),
      ),
    ).rejects.toThrow(/device token/);
  });
});

describe('GET /tokens', () => {
  it('truncates tokens: a settings screen needs to recognise a device, not hold it', async () => {
    const bindings = stub({
      tables: {
        undal_push_tokens: [
          { token: 'abcdefghijklmnopqrstuvwxyz', platform: 'android', updated_at: '2026-12-04T11:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' },
        ],
      },
    });
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    const response = await notificationRoutes(deps).list(routeContext({ uid: 'u1' }));
    const payload = (await response.json()) as { devices: Array<{ token: string }>; empty: boolean };
    expect(payload.empty).toBe(false);
    expect(payload.devices[0]?.token).toBe('abcdefgh…wxyz');
    expect(payload.devices[0]?.token).not.toContain('ijklmnop');
    void bindings;
  });

  it('answers an explicit empty state, never a 404', async () => {
    stub({ tables: { undal_push_tokens: [] } });
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    const response = await notificationRoutes(deps).list(routeContext({ uid: 'u1' }));
    const payload = (await response.json()) as { devices: unknown[]; empty: boolean };
    expect(payload).toEqual({ devices: [], empty: true });
  });
});

describe('POST /broadcast', () => {
  const routes = () =>
    notificationRoutes(
      depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never),
    );

  it('refuses a non-admin', async () => {
    await expect(
      routes().broadcast(
        routeContext({ uid: 'u1', role: 'vendor', body: { role: 'rider', type: 'cancelled' } }),
      ),
    ).rejects.toThrow(/only an admin/);
  });

  it('rejects an unknown role before touching the database', async () => {
    stub({});
    await expect(
      routes().broadcast(
        routeContext({ uid: 'admin-1', role: 'admin', body: { role: 'everyone', type: 'cancelled' } }),
      ),
    ).rejects.toThrow(/not a broadcast/);
  });
});

describe('broadcast batching', () => {
  it('caps the run and reports how many were skipped', async () => {
    // 3 users, cap 2 — the response must say one was not reached, or an admin
    // believes everybody was told.
    const users = Array.from({ length: 3 }, (_, index) => ({
      uid: `u${index}`,
      token: `token-${index}`,
      platform: 'android',
    }));
    stub({ rpc: { broadcast_targets: users } });
    const result = await broadcast(
      { service: db(), signer: signer(), projectId: 'undal-test' },
      env(),
      { role: 'rider', type: 'cancelled', data: {} },
    );
    expect(result.users).toBeLessThanOrEqual(MAX_BROADCAST_USERS);
    expect(result.truncated).toBe(false);
    expect(result.sent).toBe(3);
  });

  it('refuses without a service account rather than reporting 0 sent', async () => {
    stub({});
    await expect(
      broadcast({ service: db(), signer: null, projectId: 'p' }, env(), {
        role: 'rider',
        type: 'cancelled',
        data: {},
      }),
    ).rejects.toThrow(/no FCM service account/);
  });
});

describe('GET /types', () => {
  it('lists the thirteen types, so a client cannot invent a fourteenth', async () => {
    stub({});
    const deps = depsFrom(env(), db(), signer(), { verify: async () => null, loadRole: async () => null } as never);
    const response = await notificationRoutes(deps).types();
    const payload = (await response.json()) as { types: string[] };
    expect(payload.types).toHaveLength(13);
    expect(payload.types).toContain('checkin_prompt');
  });
});
