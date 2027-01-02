import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import { nextAllowedAt, runEngagementPass } from './engagement';
import { UserNotificationCoordinator } from './coordinator-do';

const SECRET = 's'.repeat(40);

interface RpcCall {
  name: string;
  body: Record<string, unknown>;
}

function stubRpc(rows: unknown): RpcCall[] {
  const calls: RpcCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: { body?: string }) => {
      const url = String(input);
      const name = url.split('/rest/v1/rpc/')[1] ?? '';
      calls.push({ name, body: JSON.parse(init?.body ?? '{}') as Record<string, unknown> });
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return calls;
}

function env(extra: Record<string, unknown> = {}): Env {
  return {
    SUPABASE_URL: 'https://proj.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    PUSH_FLUSH_SECRET: SECRET,
    ...extra,
  } as Env;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runEngagementPass', () => {
  it('calls the quota RPC with a rotating bucket and sums the result', async () => {
    const calls = stubRpc([
      { uid: 'u1', created: 1, deferred: false },
      { uid: 'u2', created: 0, deferred: true },
    ]);
    const at = new Date('2027-01-02T13:30:00.000Z');
    const stats = await runEngagementPass(env(), { at });
    expect(stats.created).toBe(1);
    expect(stats.deferred).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('ensure_daily_engagement');
    // 13:30 UTC is hour 13 of the epoch-hour rotation → bucket 13 % 10.
    expect(calls[0]?.body.p_bucket).toBe(Math.floor(at.getTime() / 3_600_000) % 10);
    expect(calls[0]?.body.p_of).toBe(10);
    expect(calls[0]?.body.p_secret).toBe(SECRET);
  });

  it('arms the coordinator for deferred members only', async () => {
    stubRpc([
      { uid: 'u1', created: 1, deferred: false },
      { uid: 'u2', created: 0, deferred: true },
    ]);
    const armed: string[] = [];
    const coordinator = {
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }) => ({
        fetch: async () => {
          armed.push(id.name);
          return new Response('{}', { status: 200 });
        },
      }),
    } as unknown as Env['COORDINATOR'];
    await runEngagementPass(env({ COORDINATOR: coordinator }), {
      at: new Date('2027-01-02T10:00:00.000Z'),
    });
    expect(armed).toEqual(['u2']);
  });

  it('passes a single-member filter for coordinator alarms', async () => {
    const calls = stubRpc([{ uid: 'u9', created: 1, deferred: false }]);
    await runEngagementPass(env(), { uid: 'u9', at: new Date('2027-01-02T10:00:00.000Z') });
    expect(calls[0]?.body.p_uid).toBe('u9');
  });
});

describe('nextAllowedAt', () => {
  it('returns today 07:00 for a 02:00 local time in Dhaka', () => {
    // 20:00 UTC = 02:00 next day in Asia/Dhaka (UTC+6).
    const out = nextAllowedAt('Asia/Dhaka', new Date('2027-01-02T20:00:00.000Z'));
    const local = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(out));
    expect(local).toBe('07:00');
    expect(new Date(out).getTime()).toBeGreaterThan(Date.parse('2027-01-02T20:00:00.000Z'));
  });

  it('returns tomorrow 07:00 for a 23:30 local time', () => {
    const out = nextAllowedAt('Asia/Dhaka', new Date('2027-01-02T17:30:00.000Z')); // 23:30 Dhaka
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
    }).format(new Date(out));
    expect(parts).toContain('07:00');
    expect(new Date(out).getTime()).toBeGreaterThan(Date.parse('2027-01-02T17:30:00.000Z'));
  });

  it('retries in two hours inside the allowed window', () => {
    const now = new Date('2027-01-02T04:00:00.000Z'); // 10:00 Dhaka
    const out = nextAllowedAt('Asia/Dhaka', now);
    expect(Date.parse(out) - now.getTime()).toBe(2 * 3_600_000);
  });

  it('falls back to Asia/Dhaka for an unknown zone', () => {
    const out = nextAllowedAt('Not/AZone', new Date('2027-01-02T04:00:00.000Z'));
    expect(Number.isFinite(Date.parse(out))).toBe(true);
  });
});

describe('UserNotificationCoordinator', () => {
  function fakeState(name: string) {
    const store = new Map<string, unknown>();
    let alarmAt: number | null = null;
    return {
      id: { name },
      storage: {
        get: async <T>(key: string): Promise<T | undefined> => store.get(key) as T | undefined,
        put: async (key: string, value: unknown): Promise<void> => {
          store.set(key, value);
        },
        delete: async (key: string): Promise<boolean> => store.delete(key),
        setAlarm: async (when: number): Promise<void> => {
          alarmAt = when;
        },
        getAlarm: async (): Promise<number | null> => alarmAt,
      },
      alarmAt: (): number | null => alarmAt,
      store,
    };
  }

  it('arms on fetch and schedules an alarm', async () => {
    const state = fakeState('u1');
    const coordinator = new UserNotificationCoordinator(state, env());
    const response = await coordinator.fetch(
      new Request('https://coordinator/arm', { method: 'POST' }),
    );
    expect(response.status).toBe(200);
    expect(state.alarmAt()).not.toBeNull();
  });

  it('runs the member pass on alarm and re-arms', async () => {
    stubRpc([{ uid: 'u1', created: 1, deferred: false }]);
    const state = fakeState('u1');
    const coordinator = new UserNotificationCoordinator(state, env());
    await coordinator.alarm();
    const record = state.store.get('coordinator') as
      | { runs: number; lastCreated: number }
      | undefined;
    expect(record?.runs).toBe(1);
    expect(record?.lastCreated).toBe(1);
    expect(state.alarmAt()).not.toBeNull();
  });
});
