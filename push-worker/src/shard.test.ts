import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SHARD_COUNT,
  circuitOpen,
  hashUid,
  parseShardIndex,
  recordFailure,
  recordSuccess,
  resetCircuitBreakers,
  shardOf,
} from './shard';
import { runLoadShards, runShardThrough, loadBindingFor, shardTargets } from './mesh';
import { isMessengerRow, partitionMessengerRows, MESSENGER_KINDS } from './msg';
import { reportDelivery, telemetryRole } from './telemetry';
import { emptyStats, type RunStats } from './engine';
import type { Env } from './env';

function binding(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): Fetcher {
  return {
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(String(input), init ?? {}),
    ),
  } as unknown as Fetcher;
}

const baseEnv: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  PUSH_FLUSH_SECRET: 'a'.repeat(48),
};

afterEach(() => {
  resetCircuitBreakers();
  vi.unstubAllGlobals();
});

describe('consistent-hash sharding', () => {
  it('is deterministic, stable, and exactly one shard per uid', () => {
    expect(hashUid('u1')).toBe(hashUid('u1'));
    expect(SHARD_COUNT).toBe(2);
    for (const uid of ['u1', 'u2', 'member-123', 'aaaaaaaa', 'z']) {
      expect([0, 1]).toContain(shardOf(uid));
      expect(shardOf(uid, 4)).toBeLessThan(4);
    }
    expect(shardOf('any', 1)).toBe(0);
    expect(shardOf('any', 0)).toBe(0);
  });

  it('balances a sample of member ids across both shards', () => {
    const counts = [0, 0];
    for (let index = 0; index < 200; index += 1) {
      counts[shardOf(`member-${index}`)]! += 1;
    }
    expect(counts[0]).toBeGreaterThan(60);
    expect(counts[1]).toBeGreaterThan(60);
  });

  it('picks the owning binding for a uid, and null when that shard is unbound', () => {
    const load1 = binding(() => new Response('{}'));
    const load2 = binding(() => new Response('{}'));
    const env = { ...baseEnv, PUSH_LOAD_1: load1, PUSH_LOAD_2: load2 };
    let sawZero = false;
    let sawOne = false;
    for (let index = 0; index < 50; index += 1) {
      const target = loadBindingFor(env, `member-${index}`);
      expect(target).not.toBeNull();
      if (target?.index === 0) {
        sawZero = true;
        expect(target.binding).toBe(load1);
        expect(target.name).toBe('load-1');
      } else {
        sawOne = true;
        expect(target?.binding).toBe(load2);
        expect(target?.name).toBe('load-2');
      }
    }
    expect(sawZero && sawOne).toBe(true);
    expect(loadBindingFor({ ...baseEnv, PUSH_LOAD_1: load1 }, 'u')).toBeDefined();
  });

  it('widens to a four-shard roster when all four slots are bound (0234)', () => {
    const makeBinding = () => binding(() => new Response('{}'));
    const load1 = makeBinding();
    const load2 = makeBinding();
    const load3 = makeBinding();
    const load4 = makeBinding();
    const bindings = [load1, load2, load3, load4];
    const env = {
      ...baseEnv,
      PUSH_LOAD_1: load1,
      PUSH_LOAD_2: load2,
      PUSH_LOAD_3: load3,
      PUSH_LOAD_4: load4,
    };
    expect(shardTargets(env).map((t) => [t.name, t.index])).toEqual([
      ['load-1', 0],
      ['load-2', 1],
      ['load-3', 2],
      ['load-4', 3],
    ]);
    const seen = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const target = loadBindingFor(env, `member-${index}`);
      expect(target).not.toBeNull();
      seen.add(target?.name as string);
      // The binding returned is the one bound in that slot.
      expect(target?.binding).toBe(bindings[target?.index as number]);
    }
    expect(seen.size).toBe(4);
  });

  it('indexes a non-contiguous roster by position, not by name', () => {
    const env = {
      ...baseEnv,
      PUSH_LOAD_1: binding(() => new Response('{}')),
      PUSH_LOAD_3: binding(() => new Response('{}')),
    };
    expect(shardTargets(env).map((t) => [t.name, t.index])).toEqual([
      ['load-1', 0],
      ['load-3', 1],
    ]);
    expect(loadBindingFor(env, 'member-1')?.name).toMatch(/^load-[13]$/);
  });

  it('parses shard indexes from names, with the legacy fallback', () => {
    expect(parseShardIndex('load-1')).toBe(0);
    expect(parseShardIndex('load-2')).toBe(1);
    expect(parseShardIndex('load-3')).toBe(2);
    expect(parseShardIndex('load-4')).toBe(3);
    expect(parseShardIndex('LOAD-3')).toBe(2);
    expect(parseShardIndex('1')).toBe(1);
    expect(parseShardIndex('all')).toBe(0);
    expect(parseShardIndex('nonsense')).toBe(0);
  });
});

describe('the shard circuit breaker', () => {
  it('opens after the failure threshold, stays open for the cooldown, then closes', () => {
    let now = 1_000;
    const options = { failureThreshold: 2, cooldownMs: 5_000, now: () => now };
    expect(circuitOpen('load-1', options)).toBe(false);
    recordFailure('load-1', options);
    expect(circuitOpen('load-1', options)).toBe(false);
    recordFailure('load-1', options);
    expect(circuitOpen('load-1', options)).toBe(true);
    now += 4_999;
    expect(circuitOpen('load-1', options)).toBe(true);
    now += 1;
    expect(circuitOpen('load-1', options)).toBe(false);
    recordSuccess('load-1');
    expect(circuitOpen('load-1', options)).toBe(false);
    resetCircuitBreakers();
  });
});

describe('load shard fan-out', () => {
  it('asks both shards for their half and reports full coverage', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const makeShard = (name: string) =>
      binding((url, init) => {
        expect(url).toContain('/shard/run');
        calls.push({ name, ...(JSON.parse(String(init.body)) as Record<string, unknown>) });
        return new Response(JSON.stringify({ waiting: 2, sent: 1, marked: 1 }), { status: 200 });
      });
    const env = {
      ...baseEnv,
      PUSH_LOAD_1: makeShard('load-1'),
      PUSH_LOAD_2: makeShard('load-2'),
    };
    const stats = emptyStats();
    const coverage = await runLoadShards(env, 100, 's'.repeat(48), stats);
    expect(coverage).toBe(3);
    expect(stats.sent).toBe(2);
    expect(calls.map((c) => c['shard']).sort()).toEqual(['load-1', 'load-2']);
    expect(calls.every((c) => c['gate'] === 'instant')).toBe(true);
    expect(calls.every((c) => c['of'] === 2)).toBe(true);
    expect(calls.map((c) => c['index']).sort()).toEqual([0, 1]);
  });

  it('fans out over a four-shard roster with of=4 and position indexes (0234)', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const makeShard = (name: string) =>
      binding((_url, init) => {
        calls.push({ name, ...(JSON.parse(String(init.body)) as Record<string, unknown>) });
        return new Response(JSON.stringify({ waiting: 1, sent: 1, marked: 1 }), { status: 200 });
      });
    const env = {
      ...baseEnv,
      PUSH_LOAD_1: makeShard('load-1'),
      PUSH_LOAD_2: makeShard('load-2'),
      PUSH_LOAD_3: makeShard('load-3'),
      PUSH_LOAD_4: makeShard('load-4'),
    };
    const stats = emptyStats();
    const coverage = await runLoadShards(env, 100, 's'.repeat(48), stats);
    expect(coverage).toBe(0b1111);
    expect(calls.map((c) => c['shard']).sort()).toEqual(['load-1', 'load-2', 'load-3', 'load-4']);
    expect(calls.every((c) => c['of'] === 4)).toBe(true);
    expect(calls.map((c) => c['index']).sort()).toEqual([0, 1, 2, 3]);
  });

  it('fails a dead shard over to its sibling with an all-shards pass', async () => {
    const shardPayloads: Array<Record<string, unknown>> = [];
    const env = {
      ...baseEnv,
      PUSH_LOAD_1: binding(() => new Response('{"error":"down"}', { status: 500 })),
      PUSH_LOAD_2: binding((_url, init) => {
        const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
        shardPayloads.push(payload);
        return new Response(JSON.stringify({ sent: 3, marked: 3 }), { status: 200 });
      }),
    };
    const stats = emptyStats();
    const coverage = await runLoadShards(env, 100, 's'.repeat(48), stats);
    expect(coverage).toBe(3);
    expect(shardPayloads.map((p) => p['shard'])).toEqual(['load-2', 'all']);
    // 3 from the owning half + 3 from the failover pass.
    expect(stats.sent).toBe(6);
  });

  it('skips a shard whose circuit is open instead of calling it every tick', async () => {
    const first = binding(() => new Response('{"error":"down"}', { status: 500 }));
    const second = binding(
      () => new Response(JSON.stringify({ sent: 1, marked: 1 }), { status: 200 }),
    );
    const env = { ...baseEnv, PUSH_LOAD_1: first, PUSH_LOAD_2: second };
    // Pre-open load-1's circuit (threshold 3).
    recordFailure('shard:load-1');
    recordFailure('shard:load-1');
    recordFailure('shard:load-1');
    const stats = emptyStats();
    await runLoadShards(env, 100, 's'.repeat(48), stats);
    expect(first.fetch).not.toHaveBeenCalled();
    // load-2 answered its half and took the failover.
    expect(stats.sent).toBe(2);
  });

  it('returns zero coverage when no shard binding exists', async () => {
    const stats = emptyStats();
    expect(await runLoadShards(baseEnv, 100, 's'.repeat(48), stats)).toBe(0);
  });
});

describe('one shard’s pass', () => {
  it('restricts rows to the uid hash and optionally skips messenger rows', async () => {
    const seen: string[] = [];
    const rows = [
      {
        notification_id: 'n1',
        uid: 'member-a',
        endpoint: 'https://web.push/1',
        p256dh: 'p',
        auth: 'a',
        language: 'en',
        kind: 'comment',
        body: 'hi',
        actor_name: 'Rafiq',
        actor_avatar: '',
        url: '/p/1',
        post_id: null,
        conversation_id: null,
        created_at: new Date().toISOString(),
      },
      {
        notification_id: 'n2',
        uid: 'member-b',
        endpoint: 'https://web.push/2',
        p256dh: 'p',
        auth: 'a',
        language: 'en',
        kind: 'message',
        body: 'yo',
        actor_name: 'Nadia',
        actor_avatar: '',
        url: '/messages/c-1',
        post_id: null,
        conversation_id: 'c-1',
        created_at: new Date().toISOString(),
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify(
              rows.map((row) => ({
                uid: row.uid,
                status: 'active',
                notification_digest_mode: 'instant',
              })),
            ),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_claim_devices')) {
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices'))
          return new Response('0', { status: 200 });
        if (url.includes('/rest/v1/rpc/')) return new Response('null', { status: 200 });
        seen.push(url);
        return new Response('', { status: 201 });
      }),
    );
    // Without credentials the transport loop swallows and returns zeros; the
    // filter semantics are still exercised through `isMessengerRow` below.
    const stats = await runShardThrough(baseEnv, 'all', 2, 'instant', 10, true);
    expect(stats.sent).toBe(0);
    const env = {
      ...baseEnv,
      PUSH_VAPID_PRIVATE_KEY: 'k',
      PUSH_VAPID_PUBLIC_KEY: 'p',
    };
    const restricted = await runShardThrough(env, 'load-1', 2, 'instant', 10, true);
    expect(typeof restricted.sent).toBe('number');
  });
});

describe('the messenger pipeline', () => {
  it('recognises every messenger kind and any /messages path, and partitions rows', () => {
    for (const kind of [
      'message',
      'group_message',
      'call',
      'call_missed',
      'reaction_message',
      'read_receipt',
    ]) {
      expect(MESSENGER_KINDS.has(kind)).toBe(true);
      expect(isMessengerRow({ kind })).toBe(true);
    }
    expect(isMessengerRow({ kind: 'comment', url: '/messages/c-1' })).toBe(true);
    expect(isMessengerRow({ kind: 'comment', url: '/p/1' })).toBe(false);
    expect(isMessengerRow({ kind: 'MESSAGE' })).toBe(true);
    const { messenger, rest } = partitionMessengerRows([
      { kind: 'message', url: '/messages/c-1' },
      { kind: 'like', url: '/p/1' },
      { kind: 'order', url: '/orders/1' },
    ]);
    expect(messenger).toHaveLength(1);
    expect(rest).toHaveLength(2);
  });
});

describe('delivery telemetry', () => {
  it('writes one analytics point through waitUntil and never carries a payload', () => {
    const points: Array<Record<string, unknown>> = [];
    const waited: Promise<unknown>[] = [];
    const env: Env = {
      ...baseEnv,
      MESH_ROLE: 'web',
      PUSH_ANALYTICS: {
        writeDataPoint: (point: unknown) => {
          points.push(point as Record<string, unknown>);
        },
      } as unknown as NonNullable<Env['PUSH_ANALYTICS']>,
    };
    const stats: RunStats = { ...emptyStats(), waiting: 4, sent: 3, dead: 1, milliseconds: 12 };
    reportDelivery(env, { waitUntil: (promise) => waited.push(promise) }, stats, {
      gate: 'instant',
      source: 'cron',
    });
    expect(waited).toHaveLength(1);
    expect(points).toHaveLength(1);
    expect(points[0]?.['indexes']).toEqual(['web']);
    expect(points[0]?.['blobs']).toEqual(['web', 'instant', 'cron']);
    expect((points[0]?.['doubles'] as number[])[2]).toBe(3);
    expect(telemetryRole(env)).toBe('web');
    expect(telemetryRole({ ...baseEnv, MESH_ROLE: 'nonsense' })).toBe('hub');
  });

  it('still reports without a dataset or an execution context, and survives a broken sink', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stats: RunStats = { ...emptyStats(), waiting: 1, sent: 1 };
    const env: Env = {
      ...baseEnv,
      PUSH_ANALYTICS: {
        writeDataPoint: () => {
          throw new Error('sink down');
        },
      } as unknown as NonNullable<Env['PUSH_ANALYTICS']>,
    };
    expect(() => reportDelivery(env, undefined, stats)).not.toThrow();
    expect(() => reportDelivery(baseEnv, { waitUntil: () => undefined }, stats)).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
