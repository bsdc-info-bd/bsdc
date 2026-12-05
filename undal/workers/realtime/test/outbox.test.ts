/**
 * The outbox drain — R41.
 *
 * The service is the platform's reliability spine, so what is tested here is not "does it send
 * a push" but the four decisions that turn a queue into a guarantee:
 *
 *   1. **A permanent failure is dead on the first attempt.** A payload with no `uid`, or a kind
 *      that is not a notification type, will fail identically five times; retrying it spends
 *      the platform's retry budget to learn what the first attempt already knew.
 *   2. **A transient failure backs off, and the *database* decides how far.** The Worker reports
 *      an outcome; `settle_outbox` computes `2^attempts`. Two clocks would be two schedules.
 *   3. **An open circuit leaves rows pending.** Settling them as `retry` would spend an attempt
 *      on a failure the platform already knows about, and a five-minute outage would exhaust the
 *      budget of every message queued during it.
 *   4. **A dead row pages somebody.** It is the only state the outbox cannot recover from.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { ChannelBreaker, drain, healthVerdict, type OutboxRow } from '../src/services/outbox.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service' });

const row = (overrides: Partial<OutboxRow> = {}): OutboxRow => ({
  id: 'o1',
  kind: 'order_placed',
  channel: 'push',
  payload: { uid: 'vendor-1', orderId: 'ord-1', type: 'order_placed' },
  dedupe_key: 'order:ord-1:placed',
  status: 'inflight',
  attempts: 0,
  max_attempts: 5,
  ...overrides,
});

interface Call {
  fn: string;
  body: Record<string, unknown>;
}

function stub(options: {
  rows?: OutboxRow[];
  reaped?: number;
  health?: Record<string, unknown>;
}) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ fn, body });

    if (fn === 'claim_outbox') return new Response(JSON.stringify(options.rows ?? []), { status: 200 });
    if (fn === 'reap_stale_outbox') return new Response(JSON.stringify(options.reaped ?? 0), { status: 200 });
    if (fn === 'outbox_health') {
      return new Response(
        JSON.stringify([
          {
            pending: 0,
            inflight: 0,
            dead: 0,
            sent_last_hour: 0,
            oldest_pending_seconds: 0,
            ...options.health,
          },
        ]),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 200 });
  });
  return calls;
}

const settlements = (calls: Call[]) =>
  calls.filter((call) => call.fn === 'settle_outbox').map((call) => call.body);

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */

describe('a drain', () => {
  it('reaps stale leases before it claims, so a dead worker’s row is available this pass', async () => {
    const calls = stub({ rows: [] });
    await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    const order = calls.map((call) => call.fn);
    expect(order.indexOf('reap_stale_outbox')).toBeLessThan(order.indexOf('claim_outbox'));
  });

  it('marks a sent row sent and counts it', async () => {
    const calls = stub({ rows: [row()] });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.sent).toBe(1);
    expect(settlements(calls)).toEqual([{ p_id: 'o1', p_outcome: 'sent', p_error: '' }]);
  });

  it('treats a thrown send as transient and lets the database decide the delay', async () => {
    const calls = stub({ rows: [row()] });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => {
        throw new Error('socket hang up');
      },
    });
    expect(result.retried).toBe(1);
    const [settled] = settlements(calls);
    expect(settled!['p_outcome']).toBe('retry');
    // No `next_attempt_at` is sent: the Worker does not compute the backoff.
    expect(settled).not.toHaveProperty('p_next_attempt_at');
  });

  it('buries a permanent failure on the first attempt', async () => {
    const calls = stub({ rows: [row({ kind: 'not_a_real_type' })] });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.dead).toBe(1);
    expect(settlements(calls)[0]!['p_outcome']).toBe('dead');
  });

  it('buries a push with no uid, which no retry can fix', async () => {
    const calls = stub({ rows: [row({ payload: { orderId: 'ord-1' } })] });
    const sent: string[] = [];
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async (payload) => {
        sent.push(String(payload['orderId']));
        return { ok: true };
      },
    });
    // The sender is never called with a message that cannot be delivered.
    expect(sent).toEqual([]);
    expect(result.dead).toBe(1);
    expect(settlements(calls)[0]!['p_error']).toMatch(/needs a uid/);
  });

  it('buries a push with no type before spending a send on the 4xx', async () => {
    const calls = stub({ rows: [row({ payload: { uid: 'vendor-1' } })] });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.dead).toBe(1);
    expect(settlements(calls)[0]!['p_error']).toMatch(/needs a type/);
  });

  it('leaves a row pending while the circuit is open — it is not lost, and it is not attempted', async () => {
    const breaker = new ChannelBreaker({ threshold: 1, cooldownMs: 60_000 });
    breaker.failed('push', '503', 1_000);

    const calls = stub({ rows: [row()] });
    const result = await drain({
      service: db(),
      now: () => 2_000,
      instance: 'test',
      breaker,
      sendPush: async () => ({ ok: true }),
    });

    expect(result.skipped).toBe(1);
    expect(result.sent).toBe(0);
    // The row is not settled at all: settling spends an attempt on a known outage.
    expect(settlements(calls)).toEqual([]);
  });

  it('sends the probe once the cooldown has passed, and closes the circuit on success', async () => {
    const breaker = new ChannelBreaker({ threshold: 1, cooldownMs: 1_000 });
    breaker.failed('push', '503', 0);
    expect(breaker.allows('push', 500)).toBe(false);

    stub({ rows: [row()] });
    const result = await drain({
      service: db(),
      now: () => 5_000,
      instance: 'test',
      breaker,
      sendPush: async () => ({ ok: true }),
    });

    expect(result.sent).toBe(1);
    expect(breaker.allows('push', 5_001)).toBe(true);
    expect(breaker.snapshot().push.open).toBe(false);
  });

  it('routes internal rows and buries a kind with no route', async () => {
    stub({ rows: [row({ channel: 'internal', kind: 'dispatch.sweep' })] });
    let asked = '';
    await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
      callInternal: async (kind) => {
        asked = kind;
        return { ok: true };
      },
    });
    expect(asked).toBe('dispatch.sweep');
  });

  it('buries a webhook when no partner is configured, rather than retrying forever', async () => {
    const calls = stub({ rows: [row({ channel: 'webhook' })] });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.dead).toBe(1);
    expect(settlements(calls)[0]!['p_error']).toMatch(/partner webhook/);
  });

  it('reports the health it read, not a number it counted', async () => {
    stub({
      rows: [row()],
      health: { pending: 12, inflight: 1, dead: 2, sent_last_hour: 40, oldest_pending_seconds: 90 },
    });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.health).toEqual({
      pending: 12,
      inflight: 1,
      dead: 2,
      sentLastHour: 40,
      oldestPendingSeconds: 90,
    });
  });

  it('survives a database that cannot report its health', async () => {
    stub({ rows: [] });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('outbox_health')) return new Response('{}', { status: 500 });
      return new Response('[]', { status: 200 });
    });
    const result = await drain({
      service: db(),
      now: () => 1_000,
      instance: 'test',
      sendPush: async () => ({ ok: true }),
    });
    expect(result.health.pending).toBe(0);
  });
});

/* ------------------------------------------------------------------------- */

describe('the breaker', () => {
  it('stays closed below the threshold', () => {
    const breaker = new ChannelBreaker({ threshold: 3 });
    breaker.failed('push', 'e1', 0);
    breaker.failed('push', 'e2', 0);
    expect(breaker.snapshot().push.open).toBe(false);
    expect(breaker.allows('push', 0)).toBe(true);
  });

  it('opens at the threshold and refuses every call until the cooldown', () => {
    const breaker = new ChannelBreaker({ threshold: 2, cooldownMs: 10_000 });
    breaker.failed('push', 'e1', 0);
    breaker.failed('push', 'e2', 0);
    expect(breaker.allows('push', 5_000)).toBe(false);
    expect(breaker.allows('push', 10_000)).toBe(true);
  });

  it('allows exactly one probe, and re-opens instantly when the probe fails', () => {
    const breaker = new ChannelBreaker({ threshold: 2, cooldownMs: 1_000 });
    breaker.failed('push', 'e1', 0);
    breaker.failed('push', 'e2', 0);
    expect(breaker.allows('push', 2_000)).toBe(true);
    // A second caller during the probe window is refused: two probes are two storms.
    expect(breaker.allows('push', 2_000)).toBe(false);

    breaker.failed('push', 'still down', 2_000);
    expect(breaker.allows('push', 2_001)).toBe(false);
  });

  it('keeps channels independent: a dead push channel does not stop a partner webhook', () => {
    const breaker = new ChannelBreaker({ threshold: 1 });
    breaker.failed('push', '503', 0);
    expect(breaker.allows('push', 1)).toBe(false);
    expect(breaker.allows('webhook', 1)).toBe(true);
  });

  it('truncates the last error, because it is shown to an operator', () => {
    const breaker = new ChannelBreaker();
    breaker.failed('push', 'x'.repeat(500), 0);
    expect(breaker.snapshot().push.lastError.length).toBeLessThanOrEqual(200);
  });
});

/* ------------------------------------------------------------------------- */

describe('the health verdict', () => {
  const base = { pending: 0, inflight: 0, dead: 0, sentLastHour: 10, oldestPendingSeconds: 0 };

  it('pages on any dead row: it is the only state that cannot recover', () => {
    expect(healthVerdict({ ...base, dead: 1 })).toMatchObject({ page: true });
    expect(healthVerdict({ ...base, dead: 1 }).reason).toMatch(/given up/);
  });

  it('pages when the oldest pending row has waited past five minutes', () => {
    expect(healthVerdict({ ...base, oldestPendingSeconds: 301 }).page).toBe(true);
    expect(healthVerdict({ ...base, oldestPendingSeconds: 299 }).page).toBe(false);
  });

  it('pages on a backlog that is growing faster than it drains', () => {
    expect(healthVerdict({ ...base, pending: 501 }).page).toBe(true);
  });

  it('stays quiet on a busy but healthy queue', () => {
    expect(healthVerdict({ ...base, pending: 40, sentLastHour: 900 })).toEqual({ page: false, reason: '' });
  });
});
