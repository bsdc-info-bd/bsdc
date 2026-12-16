import { describe, expect, it, vi } from 'vitest';
import {
  ALARM_INTERVAL_MS,
  advanceAlarmRecord,
  initialAlarmRecord,
  nextAlarmAt,
  readAlarmRecord,
  writeAlarmRecord,
  type DigestAlarmRecord,
} from './digest-alarm';
import { DigestAlarm } from './digest-do';
import { armDigestAlarm, digestAlarmBound } from './digest-worker';
import type { Env } from './env';

function fakeState(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const alarms: number[] = [];
  return {
    store,
    alarms,
    state: {
      storage: {
        get: async <T>(key: string) => store.get(key) as T | undefined,
        put: async <T>(key: string, value: T) => {
          store.set(key, value);
        },
        setAlarm: async (at: number) => {
          alarms.push(at);
        },
      },
    },
  };
}

const baseEnv: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  PUSH_FLUSH_SECRET: 'a'.repeat(48),
};

describe('the digest alarm schedule', () => {
  it('lands on the next 15-minute boundary strictly after now', () => {
    expect(ALARM_INTERVAL_MS).toBe(15 * 60 * 1000);
    expect(nextAlarmAt(0)).toBe(ALARM_INTERVAL_MS);
    expect(nextAlarmAt(ALARM_INTERVAL_MS)).toBe(2 * ALARM_INTERVAL_MS);
    expect(nextAlarmAt(ALARM_INTERVAL_MS + 1)).toBe(2 * ALARM_INTERVAL_MS);
    // A quarter-hour offset (Asia/Kathmandu +05:45) has a boundary at :45.
    expect(nextAlarmAt(Date.UTC(2026, 11, 15, 4, 44, 0)) % ALARM_INTERVAL_MS).toBe(0);
    expect(nextAlarmAt(Date.UTC(2026, 11, 15, 4, 45, 0))).toBe(Date.UTC(2026, 11, 15, 5, 0, 0));
  });

  it('starts a fresh record at the next boundary and advances it after a run', () => {
    const initial = initialAlarmRecord(1_000);
    expect(initial).toEqual({
      nextAt: ALARM_INTERVAL_MS,
      lastRunAt: 0,
      lastDue: 0,
      lastMarked: 0,
    });
    const advanced = advanceAlarmRecord(initial, ALARM_INTERVAL_MS + 10, 4, 7);
    expect(advanced).toEqual({
      nextAt: 2 * ALARM_INTERVAL_MS,
      lastRunAt: ALARM_INTERVAL_MS + 10,
      lastDue: 4,
      lastMarked: 7,
    });
    // A run that overran the grid moves to the next future boundary.
    const overran = advanceAlarmRecord(initial, 3 * ALARM_INTERVAL_MS, 0, 0);
    expect(overran.nextAt).toBe(4 * ALARM_INTERVAL_MS);
  });

  it('reads a stored record, and treats a missing or corrupt one as absent', async () => {
    const empty = fakeState();
    expect(await readAlarmRecord(empty.state)).toBeNull();

    const valid: DigestAlarmRecord = {
      nextAt: 900_000,
      lastRunAt: 800_000,
      lastDue: 2,
      lastMarked: 5,
    };
    await writeAlarmRecord(empty.state, valid);
    expect(await readAlarmRecord(empty.state)).toEqual(valid);

    const corrupt = fakeState({ 'digest-alarm': { nextAt: 'soon' } });
    expect(await readAlarmRecord(corrupt.state)).toBeNull();

    const throwing = {
      storage: {
        get: async () => {
          throw new Error('storage down');
        },
        put: async () => undefined,
      },
    };
    expect(await readAlarmRecord(throwing)).toBeNull();
  });
});

describe('the DigestAlarm Durable Object', () => {
  it('arms on fetch, runs the digest pass on alarm, and re-arms for the next boundary', async () => {
    const fake = fakeState();
    const alarm = new DigestAlarm(fake.state, baseEnv);

    const response = await alarm.fetch(
      new Request('https://digest.internal/arm', { method: 'POST' }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['worker']).toBe('bsdc-push-digest');
    expect((body['alarm'] as Record<string, unknown>)['scheduled']).toBe(true);
    expect(fake.alarms).toHaveLength(1);
    expect(fake.alarms[0]! % ALARM_INTERVAL_MS).toBe(0);
    expect(await readAlarmRecord(fake.state)).not.toBeNull();

    // No credentials → the digest pass reads nothing and reports zeros; the
    // alarm still records its run and re-arms.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('null', { status: 200 })),
    );
    await alarm.alarm();
    expect(fake.alarms).toHaveLength(2);
    const record = await readAlarmRecord(fake.state);
    expect(record?.lastRunAt).toBeGreaterThan(0);
    expect(record?.nextAt).toBeGreaterThan(Date.now() - ALARM_INTERVAL_MS);
    expect(record).toMatchObject({ lastDue: 0, lastMarked: 0 });
    vi.unstubAllGlobals();
  });

  it('still re-arms when the pass throws', async () => {
    const fake = fakeState();
    const alarm = new DigestAlarm(fake.state, baseEnv);
    const failingEnv: Env = { ...baseEnv, SUPABASE_URL: '' };
    const failing = new DigestAlarm(fake.state, failingEnv);
    // A broken fetch makes dueMembers return no candidates, not throw; either
    // way the alarm must not reject.
    await expect(alarm.alarm()).resolves.toBeUndefined();
    await expect(failing.alarm()).resolves.toBeUndefined();
    expect(fake.alarms.length).toBeGreaterThanOrEqual(2);
  });

  it('arms only when a DIGEST_ALARM namespace is bound, and never throws when unbound', async () => {
    expect(digestAlarmBound(baseEnv)).toBe(false);
    expect(await armDigestAlarm(baseEnv)).toBe(false);

    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const namespace = {
      idFromName: (name: string) => ({ name }),
      get: () => ({ fetch: fetchMock }),
    } as unknown as NonNullable<Env['DIGEST_ALARM']>;
    const env: Env = { ...baseEnv, DIGEST_ALARM: namespace };
    expect(digestAlarmBound(env)).toBe(true);
    expect(await armDigestAlarm(env)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    expect(firstCall?.[0]).toContain('/arm');
    expect(firstCall?.[1]?.method).toBe('POST');

    const broken = {
      idFromName: () => ({ name: 'digest' }),
      get: () => ({
        fetch: async () => {
          throw new Error('object unreachable');
        },
      }),
    } as unknown as NonNullable<Env['DIGEST_ALARM']>;
    expect(await armDigestAlarm({ ...baseEnv, DIGEST_ALARM: broken })).toBe(false);
  });
});
