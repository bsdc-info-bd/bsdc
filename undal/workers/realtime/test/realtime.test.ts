/**
 * Realtime: presence and the watchdog, over HTTP.
 *
 * `shared-math` already pins the arithmetic (Response 3) and `prove-realtime.sql`
 * pins the database's half. What is tested here is the seam: that a Worker
 * handling one request at 12:00:01.999 and a cron handling a batch at 12:00:02.000
 * cannot disagree about who is present and which order is dead.
 *
 * The clock is injected everywhere. That is not a testing convenience — a
 * presence system whose deadline can only be exercised by waiting two real
 * minutes is a presence system whose deadline is never exercised.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { DISCONNECT_AFTER_MS, OFFLINE_AFTER_MS, VENDOR_UNREACHABLE_MS } from '@undal/shared-math';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { realtimeRoutes, resolveTickNow } from '../src/routes/presence.js';
import {
  checkIn,
  goOffline,
  mayReadPresence,
  presenceAt,
  readPresence,
  recordHeartbeat,
  type PresenceRow,
} from '../src/services/presence.js';
import { crossCheck, runTick, type WatchdogDecision } from '../src/services/watchdog.js';

/* ------------------------------------------------------------------------- */
/* Harness                                                                    */
/* ------------------------------------------------------------------------- */

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

/**
 * A stub that behaves like PostgREST for the four things this Worker does:
 * select one row, insert, patch, and call a function.
 *
 * `rpc` bodies are dispatched by name so a test can say "the sweep reports this"
 * without pretending to be a SQL engine.
 */
function stub(options: {
  presence?: PresenceRow | null;
  selectAfter?: PresenceRow[];
  rpc?: Record<string, unknown>;
  binding?: (url: string, body: unknown) => Response | Promise<Response>;
}) {
  calls.length = 0;
  let presence = options.presence ?? null;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method, url: decodeURIComponent(url), body: parsedBody });

      if (url.includes('/rpc/')) {
        const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
        const body = options.rpc?.[fn] ?? [];
        return new Response(JSON.stringify(body), { status: 200 });
      }

      if (method === 'GET') {
        const row = presence ? [presence] : [];
        return new Response(JSON.stringify(options.selectAfter ?? row), { status: 200 });
      }
      if (method === 'POST') {
        const inserted = parsedBody as PresenceRow;
        presence = { ...inserted, prompted_at: null, disconnected_at: null };
        return new Response(JSON.stringify([presence]), { status: 201 });
      }
      if (method === 'PATCH') {
        presence = { ...(presence as PresenceRow), ...(parsedBody as Partial<PresenceRow>) };
        return new Response(JSON.stringify([presence]), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    }),
  );

  // Service bindings are not `fetch` — they are objects with `.fetch`.
  const binding = {
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method: init?.method ?? 'GET', url, body });
      return options.binding ? options.binding(url, body) : new Response('{"ok":true}', { status: 200 });
    }),
  };

  return { binding };
}

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const env = (overrides: Partial<Env> = {}): Env => ({
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'k',
  FIREBASE_PROJECT_ID: 'undal-test',
  CRON_SECRET: 'cron-secret',
  ...overrides,
});

const auth = (uid: string, role: 'vendor' | 'rider' | 'admin' | 'customer') => ({
  uid,
  role,
  token: 'token',
  claims: {},
});

const presenceRow = (overrides: Partial<PresenceRow> = {}): PresenceRow => ({
  uid: 'u-vendor',
  state: 'online',
  last_heartbeat_at: new Date(0).toISOString(),
  device_id: 'dev-a',
  prompted_at: null,
  disconnected_at: null,
  ...overrides,
});

/** The route's `RouteContext`, with only the fields a handler touches. */
function routeContext(
  options: {
    uid?: string;
    role?: 'vendor' | 'rider' | 'admin' | 'customer';
    body?: unknown;
    params?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
): Parameters<ReturnType<typeof realtimeRoutes>['heartbeat']>[0] {
  const url = new URL('https://realtime.test/presence/heartbeat');
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth: options.uid === undefined ? null : (auth(options.uid, options.role ?? 'vendor') as never),
  } as never;
}

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* The 2-second detector                                                      */
/* ------------------------------------------------------------------------- */

describe('the presence detector', () => {
  it('derives online inside the 2-second window, disconnected after it', () => {
    const base = Date.parse('2026-12-04T12:00:00.000Z');
    const row = presenceRow({ state: 'online', last_heartbeat_at: new Date(base).toISOString() });

    expect(presenceAt(row, base + DISCONNECT_AFTER_MS - 1).state).toBe('online');
    expect(presenceAt(row, base + DISCONNECT_AFTER_MS).state).toBe('disconnected');
    expect(presenceAt(row, base + OFFLINE_AFTER_MS).state).toBe('offline');
  });

  it('treats an account that never checked in as offline, not as an error', () => {
    const view = presenceAt(null, Date.parse('2026-12-04T12:00:00.000Z'));
    expect(view.state).toBe('offline');
    expect(view.lastHeartbeatAt).toBe('2026-12-04T12:00:00.000Z');
  });

  it('does not resurrect an explicit offline while packets are still arriving', () => {
    // The rider tapped Offline; the phone's radio is still warm and sends a stale
    // packet. `advancePresence` must not read that as a return to service.
    const base = Date.parse('2026-12-04T12:00:00.000Z');
    const row = presenceRow({ state: 'offline', last_heartbeat_at: new Date(base).toISOString() });
    expect(presenceAt(row, base + 1_000).state).toBe('offline');
  });

  it('tells the client the grace window and the cadence it expects', () => {
    const view = presenceAt(presenceRow(), Date.now());
    expect(view.graceMs).toBe(DISCONNECT_AFTER_MS);
    expect(view.heartbeatIntervalMs).toBe(1000);
  });
});

/* ------------------------------------------------------------------------- */
/* The heartbeat                                                              */
/* ------------------------------------------------------------------------- */

describe('a heartbeat', () => {
  it('creates the row on the first beat and answers with the server clock', async () => {
    stub({ presence: null });
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    const result = await recordHeartbeat(db(), 'u-vendor', 'dev-a', now);

    expect(result.state).toBe('online');
    expect(result.serverTime).toBe('2026-12-04T12:00:00.000Z');
    expect(result.recovered).toBe(false);

    const insert = calls.find((call) => call.method === 'POST');
    expect(insert?.body).toMatchObject({ uid: 'u-vendor', state: 'online', device_id: 'dev-a' });
  });

  it('clears the prompt state, so the next disconnect earns its own check-in', async () => {
    stub({
      presence: presenceRow({
        state: 'disconnected',
        prompted_at: '2026-12-04T11:59:00.000Z',
        disconnected_at: '2026-12-04T11:59:00.000Z',
      }),
    });
    const result = await recordHeartbeat(db(), 'u-vendor', 'dev-a', Date.parse('2026-12-04T12:00:00.000Z'));

    expect(result.recovered).toBe(true);
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toMatchObject({ state: 'online', prompted_at: null, disconnected_at: null });
    expect(patch?.body).toMatchObject({ last_heartbeat_at: '2026-12-04T12:00:00.000Z' });
  });

  it('uses the server clock, never the client’s', async () => {
    // The whole point of `deps.now()`: a handset with a clock two hours fast must
    // not be able to make its own silence look like presence.
    stub({ presence: presenceRow() });
    await recordHeartbeat(db(), 'u-vendor', 'dev-a', Date.parse('2026-12-04T12:00:00.000Z'));
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toMatchObject({ last_heartbeat_at: '2026-12-04T12:00:00.000Z' });
  });

  it('records which device beat, so a second phone does not look online', async () => {
    stub({ presence: presenceRow({ device_id: 'dev-a' }) });
    await recordHeartbeat(db(), 'u-vendor', 'dev-b', Date.now());
    expect(calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({ device_id: 'dev-b' });
  });
});

describe('the check-in', () => {
  it('counts as a recovery only when a prompt was actually raised', async () => {
    stub({
      presence: presenceRow({ state: 'disconnected', prompted_at: '2026-12-04T11:59:00.000Z' }),
    });
    const answered = await checkIn(db(), 'u-vendor', 'dev-a', Date.now());
    expect(answered.recovered).toBe(true);
  });

  it('still moves the account online when no prompt was pending', async () => {
    stub({ presence: presenceRow({ state: 'disconnected', prompted_at: null }) });
    const result = await checkIn(db(), 'u-vendor', 'dev-a', Date.now());
    expect(result.state).toBe('online');
  });
});

/* ------------------------------------------------------------------------- */
/* Going offline, and the purge                                               */
/* ------------------------------------------------------------------------- */

describe('an explicit offline', () => {
  it('purges the D1 location row before answering', async () => {
    stub({ presence: presenceRow({ state: 'online' }) });
    const purge = vi.fn(async () => true);

    const result = await goOffline(db(), 'u-rider', 'end of shift', Date.now(), purge);

    expect(result).toEqual({ state: 'offline', purged: true, reason: 'end of shift' });
    expect(purge).toHaveBeenCalledTimes(1);
    expect(calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({ state: 'offline' });
  });

  it('still reports offline when the purge failed — the truth, not a comforting lie', async () => {
    stub({ presence: presenceRow({ state: 'online' }) });
    const result = await goOffline(db(), 'u-rider', '', Date.now(), async () => false);
    expect(result.state).toBe('offline');
    expect(result.purged).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* Who may look                                                               */
/* ------------------------------------------------------------------------- */

describe('presence visibility', () => {
  it('always lets an account read itself, and an admin read anyone', () => {
    expect(mayReadPresence('rider', true)).toBe(true);
    expect(mayReadPresence('admin', false)).toBe(true);
  });

  it('lets the two parties of an order see each other', () => {
    expect(mayReadPresence('vendor', false)).toBe(true);
    expect(mayReadPresence('rider', false)).toBe(true);
  });

  it('does not let a customer read presence directly', () => {
    // A customer's screen asks "where is my rider", which `tracking` answers.
    // Presence is about whether a phone is reachable, which is not their business.
    expect(mayReadPresence('rider', false)).toBe(true);
    expect(mayReadPresence('customer' as never, false)).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* The tick                                                                   */
/* ------------------------------------------------------------------------- */

const tickRpc = (overrides: Record<string, unknown> = {}) => ({
  apply_presence_sweep: [],
  vendor_watchdog: [],
  run_vendor_watchdog: [],
  ...overrides,
});

const sweepRow = (overrides: Record<string, unknown> = {}) => ({
  uid: 'u-vendor',
  previous_state: 'online',
  next_state: 'disconnected',
  purge_location: false,
  prompt_checkin: true,
  ...overrides,
});

describe('one watchdog tick', () => {
  it('reports only the changes the sweep made', async () => {
    stub({
      rpc: tickRpc({
        apply_presence_sweep: [
          sweepRow({ uid: 'u1' }),
          sweepRow({ uid: 'u2', next_state: 'offline', purge_location: true, prompt_checkin: false }),
        ],
      }),
    });
    const { binding } = stub({
      rpc: tickRpc({
        apply_presence_sweep: [
          sweepRow({ uid: 'u1' }),
          sweepRow({ uid: 'u2', next_state: 'offline', purge_location: true, prompt_checkin: false }),
        ],
      }),
    });

    const result = await runTick(
      { service: db(), tracking: binding, notifications: binding },
      Date.parse('2026-12-04T12:00:00.000Z'),
    );

    expect(result.disconnected).toEqual(['u1']);
    expect(result.offline).toEqual(['u2']);
    expect(result.prompted).toEqual(['u1']);
    expect(result.counts.presenceChanges).toBe(2);
    expect(result.counts.purgeFailures).toBe(0);
    expect(result.counts.promptFailures).toBe(0);
  });

  it('purges through the tracking binding and prompts through notifications', async () => {
    stub({
      rpc: tickRpc({
        apply_presence_sweep: [
          sweepRow({ uid: 'u-rider', next_state: 'offline', purge_location: true, prompt_checkin: false }),
        ],
      }),
    });
    const { binding } = stub({
      rpc: tickRpc({
        apply_presence_sweep: [
          sweepRow({ uid: 'u-rider', next_state: 'offline', purge_location: true, prompt_checkin: false }),
        ],
      }),
    });

    const result = await runTick(
      { service: db(), tracking: binding, notifications: binding },
      Date.now(),
    );

    expect(result.offline).toEqual(['u-rider']);
    const purge = calls.find((call) => call.url.includes('/tracking/offline'));
    expect(purge?.body).toMatchObject({ riderUid: 'u-rider' });
    expect(binding.fetch).toHaveBeenCalled();
  });

  it('sends a data-only checkin_prompt, never a notification banner', async () => {
    stub({ rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }) });
    const { binding } = stub({ rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }) });

    await runTick({ service: db(), tracking: binding, notifications: binding }, Date.now());

    const prompt = calls.find((call) => call.url.includes('/send'));
    expect(prompt?.body).toMatchObject({ uid: 'u-vendor', type: 'checkin_prompt' });
    // The brief is absolute: a `notification` field would let the OS render a
    // banner for an app that cannot act on it.
    expect(prompt?.body).not.toHaveProperty('notification');
    expect((prompt?.body as { data: Record<string, unknown> }).data.type).toBe('checkin_prompt');
  });

  it('counts a failed prompt and keeps going, rather than failing the tick', async () => {
    stub({ rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }) });
    const { binding } = stub({
      rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }),
      binding: () => new Response('{"error":"boom"}', { status: 503 }),
    });

    const result = await runTick({ service: db(), tracking: binding, notifications: binding }, Date.now());
    expect(result.counts.promptFailures).toBe(1);
    expect(result.prompted).toEqual(['u-vendor']);
  });

  it('is a no-op on a quiet minute: no changes, no prompts, no cancels', async () => {
    stub({ rpc: tickRpc() });
    const { binding } = stub({ rpc: tickRpc() });

    const result = await runTick({ service: db(), tracking: binding, notifications: binding }, Date.now());

    expect(result).toMatchObject({
      disconnected: [],
      offline: [],
      prompted: [],
      cancelled: [],
      pinged: [],
    });
    expect(result.counts.presenceChanges).toBe(0);
    expect(calls.some((call) => call.url.includes('/send'))).toBe(false);
  });

  it('cancels what the database decided, and reports the ids', async () => {
    stub({
      rpc: tickRpc({
        vendor_watchdog: [
          { order_id: 'o1', action: 'cancel' },
          { order_id: 'o2', action: 'ping' },
        ],
        run_vendor_watchdog: [{ cancelled_order_id: 'o1' }],
      }),
    });
    const { binding } = stub({
      rpc: tickRpc({
        vendor_watchdog: [
          { order_id: 'o1', action: 'cancel' },
          { order_id: 'o2', action: 'ping' },
        ],
        run_vendor_watchdog: [{ cancelled_order_id: 'o1' }],
      }),
    });

    const result = await runTick({ service: db(), tracking: binding, notifications: binding }, Date.now());

    expect(result.cancelled).toEqual(['o1']);
    expect(result.pinged).toEqual(['o2']);
    expect(result.counts.awaitingVendor).toBe(2);
  });

  it('reads the watchdog after the presence sweep, not before', async () => {
    stub({ rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }) });
    const { binding } = stub({ rpc: tickRpc({ apply_presence_sweep: [sweepRow()] }) });

    await runTick({ service: db(), tracking: binding, notifications: binding }, Date.now());

    // A vendor who reconnected this tick must be `online` when the watchdog asks,
    // so the sweep has to run first.
    const order = calls.map((call) => call.url.split('/rpc/')[1]?.split('?')[0]).filter(Boolean);
    expect(order).toEqual([
      'apply_presence_sweep',
      'vendor_watchdog',
      'run_vendor_watchdog',
      // Response 11 added the two other deadlines, after the cancels so a dead
      // order is not also re-dispatched in the same tick.
      'expire_unaccepted_orders',
      // Response 41 put the outbox drain at the very end: a `cancelled` push queued by
      // this tick's watchdog must describe a cancel that has already happened.
      'claim_job_lease',
      'reap_stale_outbox',
      'claim_outbox',
      'outbox_health',
      'finish_job_lease',
    ]);
  });
});

/* ------------------------------------------------------------------------- */
/* The 119 / 121 boundary, cross-checked                                      */
/* ------------------------------------------------------------------------- */

describe('the two implementations of the watchdog agree', () => {
  const decision = (elapsedMs: number, overrides: Partial<WatchdogDecision> = {}): WatchdogDecision => ({
    orderId: 'o1',
    storeId: 's1',
    vendorUid: 'u-vendor',
    status: 'confirmed',
    presence: 'disconnected',
    elapsedMs,
    action: 'none',
    ...overrides,
  });

  it('agrees that 119 s of vendor silence is a ping, not a cancel', () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    const at119 = decision(VENDOR_UNREACHABLE_MS - 1_000, { action: 'ping' });
    expect(crossCheck(at119, now)).toBeNull();
  });

  it('agrees that 121 s is a cancel', () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    const at121 = decision(VENDOR_UNREACHABLE_MS + 1_000, { action: 'cancel' });
    expect(crossCheck(at121, now)).toBeNull();
  });

  it('reports a disagreement rather than hiding it', () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    // The database says ping at 130 s. `watchVendor` says cancel. That is a bug in
    // one of them, and a tick that reported success would bury it.
    const wrong = decision(VENDOR_UNREACHABLE_MS + 10_000, { action: 'ping' });
    expect(crossCheck(wrong, now)).toMatch(/database says ping, shared-math says cancel/);
  });

  it('agrees that an online kitchen is never cancelled, however long the order sat', () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    const online = decision(600_000, { presence: 'online', action: 'none' });
    expect(crossCheck(online, now)).toBeNull();
  });
});

/* ------------------------------------------------------------------------- */
/* The tick clock                                                             */
/* ------------------------------------------------------------------------- */

describe('the tick clock', () => {
  const now = Date.parse('2026-12-04T12:00:00.000Z');

  it('defaults to the server clock', () => {
    expect(resolveTickNow(undefined, now, {})).toBe(now);
    expect(resolveTickNow(null, now, {})).toBe(now);
  });

  it('accepts a timestamp near the server clock, for a replay', () => {
    const requested = new Date(now - 30 * 60_000).toISOString();
    expect(resolveTickNow(requested, now, {})).toBe(now - 30 * 60_000);
  });

  it('refuses a timestamp too far away — an unbounded now is an unbounded cancel', () => {
    const requested = new Date(now + 5 * 60 * 60_000).toISOString();
    expect(() => resolveTickNow(requested, now, {})).toThrow(/minutes from the server clock/);
  });

  it('honours a configured ceiling', () => {
    const requested = new Date(now - 5 * 60_000).toISOString();
    expect(() =>
      resolveTickNow(requested, now, { REALTIME_MAX_TICK_SKEW_MINUTES: '2' }),
    ).toThrow(/allows 2/);
  });

  it('refuses a timestamp that is not a timestamp', () => {
    expect(() => resolveTickNow('yesterday-ish', now, {})).toThrow(/not a timestamp/);
  });
});

/* ------------------------------------------------------------------------- */
/* Routes                                                                     */
/* ------------------------------------------------------------------------- */

describe('the heartbeat route', () => {
  const routes = () => {
    const { binding } = stub({ presence: presenceRow() });
    return realtimeRoutes(
      depsFrom(env({ TRACKING: binding, NOTIFICATIONS: binding }), db(), { verify: async () => null, loadRole: async () => null } as never, () =>
        Date.parse('2026-12-04T12:00:00.000Z'),
      ),
    );
  };

  it('refuses a body with no device id', async () => {
    await expect(routes().heartbeat(routeContext({ uid: 'u1', body: {} }))).rejects.toThrow(
      /device/,
    );
  });

  it('refuses a customer: presence is a vendor and rider concept', async () => {
    await expect(
      routes().heartbeat(routeContext({ uid: 'u1', role: 'customer', body: { deviceId: 'dev-a' } })),
    ).rejects.toThrow(/vendors and riders/);
  });

  it('answers with the state and the server time', async () => {
    const response = await routes().heartbeat(
      routeContext({ uid: 'u1', body: { deviceId: 'dev-a' } }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { state: string; serverTime: string };
    expect(payload.state).toBe('online');
    expect(payload.serverTime).toBe('2026-12-04T12:00:00.000Z');
  });

  it('is never cacheable — a cached heartbeat is a presence system that lies', async () => {
    const response = await routes().heartbeat(
      routeContext({ uid: 'u1', body: { deviceId: 'dev-a' } }),
    );
    // `json(..., { private: true })` with no `cacheSeconds` emits `no-store`:
    // there is no lifetime at which this answer is still true.
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('the tick route', () => {
  const deps = (secret: string | undefined) => {
    const { binding } = stub({ rpc: tickRpc() });
    return depsFrom(env(secret ? { CRON_SECRET: secret } : { CRON_SECRET: undefined, TRACKING: binding }), db(), {
      verify: async () => null,
      loadRole: async () => null,
    } as never);
  };

  it('refuses a caller with no secret', async () => {
    await expect(
      realtimeRoutes(deps('right')).tick(routeContext({ headers: { 'X-Cron-Secret': '' }, body: {} })),
    ).rejects.toThrow(/cron secret is wrong/);
  });

  it('refuses a caller with the wrong secret', async () => {
    await expect(
      realtimeRoutes(deps('right')).tick(
        routeContext({ headers: { 'X-Cron-Secret': 'wrong' }, body: {} }),
      ),
    ).rejects.toThrow(/cron secret is wrong/);
  });

  it('accepts the secret from the Authorization header too', async () => {
    stub({ rpc: tickRpc() });
    const response = await realtimeRoutes(deps('right')).tick(
      routeContext({ headers: { Authorization: 'Bearer right' }, body: {} }),
    );
    expect(response.status).toBe(200);
  });

  it('refuses to run at all when no secret is configured', async () => {
    // A Worker with no secret must not fall open; it must refuse the route.
    await expect(
      realtimeRoutes(deps(undefined)).tick(routeContext({ headers: { 'X-Cron-Secret': 'x' }, body: {} })),
    ).rejects.toThrow(/no cron secret configured/);
  });

  it('returns the report for a valid tick', async () => {
    stub({ rpc: tickRpc() });
    const response = await realtimeRoutes(deps('right')).tick(
      routeContext({ headers: { 'X-Cron-Secret': 'right' }, body: {} }),
    );
    const payload = (await response.json()) as { counts: { presenceChanges: number } };
    expect(payload.counts.presenceChanges).toBe(0);
  });
});

/* ------------------------------------------------------------------------- */
/* Reading a presence row                                                     */
/* ------------------------------------------------------------------------- */

describe('reading presence', () => {
  it('answers null for an account with no row, rather than throwing', async () => {
    stub({ presence: null });
    expect(await readPresence(db(), 'u-ghost')).toBeNull();
  });

  it('reads the two realtime columns the migration added', async () => {
    stub({ presence: presenceRow() });
    await readPresence(db(), 'u-vendor');
    expect(calls[0]?.url).toContain('prompted_at');
    expect(calls[0]?.url).toContain('disconnected_at');
  });
});
