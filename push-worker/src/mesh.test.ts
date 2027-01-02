import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import {
  directMode,
  meshBindings,
  meshHealth,
  runMesh,
  runShardThrough,
  handleInternalRun,
  readInternalRunContext,
} from './mesh';
import { applyGate, digestCounts, planDigestDelivery, runWebPush } from './engine';
import { dueMembers } from './digest-worker';
import type { DeviceRow } from './api';
import type { Env } from './env';
import { bytesToBase64Url } from './crypto';
import { shardOf } from './shard';

async function vapidPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
  ])) as CryptoKeyPair;
  return {
    privateKey: bytesToBase64Url(
      new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer),
    ),
    publicKey: bytesToBase64Url(
      new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
    ),
  };
}

async function subscriptionKeys(): Promise<{ p256dh: string; auth: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  return {
    p256dh: bytesToBase64Url(
      new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
    ),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

async function baseEnv(overrides: Partial<Env> = {}): Promise<Env> {
  const keys = await vapidPair();
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_test',
    PUSH_FLUSH_SECRET: 'a'.repeat(48),
    PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
    PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
    PUSH_VAPID_SUBJECT: 'mailto:admin@bsdc.info.bd',
    ...overrides,
  };
}

function row(uid: string, overrides: Partial<DeviceRow> = {}): DeviceRow {
  return {
    notification_id: `00000000-0000-0000-0000-00000000000${uid.slice(-1) || '1'}`,
    uid,
    endpoint: `https://fcm.googleapis.com/wp/endpoint-${uid}`,
    p256dh: 'p',
    auth: 'a',
    language: 'en',
    kind: 'comment',
    body: 'Nice post',
    actor_name: 'Rafiq',
    actor_avatar: '',
    url: '/p/hello',
    post_id: null,
    conversation_id: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function binding(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): Fetcher {
  return {
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(String(input), init ?? {}),
    ),
  } as unknown as Fetcher;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mesh bindings and mode', () => {
  it('reads which siblings are bound, and runs direct when none are', async () => {
    const env = await baseEnv();
    expect(meshBindings(env)).toEqual({
      web: false,
      fcm: false,
      digest: false,
      msg: false,
      load1: false,
      load2: false,
    });
    expect(directMode(env)).toBe(true);
    expect(
      directMode({ ...env, MESH_DIRECT: '1', PUSH_WEB: binding(() => new Response('{}')) }),
    ).toBe(true);
    expect(directMode({ ...env, PUSH_MSG: binding(() => new Response('{}')) })).toBe(false);
    const delegated = { ...env, PUSH_WEB: binding(() => new Response('{}')) };
    expect(directMode(delegated)).toBe(false);
    expect(meshBindings(delegated)).toEqual({
      web: true,
      fcm: false,
      digest: false,
      msg: false,
      load1: false,
      load2: false,
    });
  });

  it('reports the mesh shape in health without disclosing any value', async () => {
    const env = await baseEnv({
      PUSH_WEB: binding(() => new Response('{}')),
      PUSH_DIGEST: binding(() => new Response('{}')),
      PUSH_INTERNAL_SECRET: 'i'.repeat(48),
    });
    const response = await worker.fetch(new Request('https://push.test/health'), env);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['mesh']).toBe('delegated');
    expect(body['workers']).toMatchObject({ web: true, fcm: false, digest: true });
    expect(body['internalSecret']).toBe(true);
    expect(JSON.stringify(body)).not.toContain('i'.repeat(48));
    expect(meshHealth(env)['mesh']).toBe('delegated');
  });
});

describe('the hub pass', () => {
  it('delegates to both transports and the digest Worker, summing their counters', async () => {
    const webCalls: string[] = [];
    const fcmCalls: string[] = [];
    const digestCalls: string[] = [];
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_WEB: binding((url, init) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        webCalls.push(String(headers['authorization']));
        expect(url).toContain('mesh.internal/internal/run');
        const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(sent['gate']).toBe('instant');
        return new Response(
          JSON.stringify({ waiting: 3, devices: 1, sent: 2, dead: 1, marked: 2 }),
          { status: 200 },
        );
      }),
      PUSH_FCM: binding(() => {
        fcmCalls.push('fcm');
        return new Response(JSON.stringify({ waiting: 1, sent: 1, marked: 1 }), { status: 200 });
      }),
      PUSH_DIGEST: binding((url) => {
        digestCalls.push(url);
        return new Response(
          JSON.stringify({ waiting: 4, due: 1, sent: 1, marked: 1, devices: 1 }),
          { status: 200 },
        );
      }),
    });

    const stats = await runMesh(env);
    expect(webCalls).toEqual([`Bearer ${'s'.repeat(40)}`]);
    expect(fcmCalls).toEqual(['fcm']);
    expect(digestCalls[0]).toContain('mesh.internal/digest');
    expect(stats.sent).toBe(4);
    expect(stats.dead).toBe(1);
    expect(stats.marked).toBe(4);
    expect(stats.devices).toBe(2);
    expect(stats.waiting).toBe(8);
  });

  it('runs the engine locally for a half whose sibling did not answer', async () => {
    const keys = await subscriptionKeys();
    const rpc: string[] = [];
    let profileRead = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          profileRead += 1;
          return new Response(
            JSON.stringify([
              {
                uid: 'u1',
                status: 'active',
                notification_digest_mode: 'instant',
                quiet_hours_enabled: false,
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) {
          const name = url.split('/rest/v1/rpc/')[1] ?? '';
          rpc.push(name);
          if (name === 'push_claim_devices') {
            return new Response(JSON.stringify([row('u1', { ...keys })]), { status: 200 });
          }
          if (name === 'push_mark_devices') return new Response('1', { status: 200 });
          return new Response('null', { status: 200 });
        }
        return new Response('', { status: 201 });
      }),
    );
    const env = await baseEnv({
      PUSH_WEB: binding(() => new Response('{"error":"down"}', { status: 500 })),
    });
    const stats = await runMesh(env);
    expect(stats.sent).toBe(1);
    expect(stats.marked).toBe(1);
    expect(rpc).toContain('push_claim_devices');
    expect(profileRead).toBeGreaterThanOrEqual(1);
  });

  it('keeps the direct engine when no bindings exist, exactly as the single Worker ran', async () => {
    const keys = await subscriptionKeys();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (
          url.includes('/rest/v1/rpc/push_claim_devices') ||
          url.includes('/rest/v1/rpc/push_pending_devices')
        ) {
          return new Response(JSON.stringify([row('u1', { ...keys })]), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices'))
          return new Response('1', { status: 200 });
        if (url.includes('/rest/v1/rpc/')) return new Response('null', { status: 200 });
        return new Response('', { status: 201 });
      }),
    );
    const env = await baseEnv();
    const stats = await runMesh(env);
    expect(stats.sent).toBe(1);
  });
});

describe('fallback delivery is idempotent', () => {
  it('does not treat an incomplete shard answer as full coverage', async () => {
    const transports: Record<string, unknown>[] = [];
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_LOAD_1: binding(
        () =>
          new Response(
            JSON.stringify({ waiting: 1, sent: 0, marked: 0, configured: true, complete: false }),
            { status: 200 },
          ),
      ),
      PUSH_WEB: binding((_url, init) => {
        transports.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ waiting: 0, marked: 0, complete: true }), {
          status: 200,
        });
      }),
    });
    await runMesh(env);
    expect(transports).toHaveLength(1);
    expect(transports[0]?.['gate']).toBe('instant');
  });

  it('does not duplicate a transport send when its response is lost', async () => {
    const keys = await subscriptionKeys();
    const pendingRow = row('u1', {
      ...keys,
      notification_id: '00000000-0000-0000-0000-000000000001',
    });
    const marked = new Set<string>();
    let sends = 0;
    let transportReads = 0;
    let hubReads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const isTransport = url.includes('transport.supabase.co');
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u1', notification_digest_mode: 'instant' }]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_claim_devices')) {
          if (isTransport) transportReads += 1;
          else hubReads += 1;
          return new Response(
            JSON.stringify(marked.has(pendingRow.notification_id) ? [] : [pendingRow]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/fcm_claim_devices')) {
          return new Response('[]', { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices')) {
          const args = JSON.parse(String(init?.body ?? '{}')) as { p_ids?: string[] };
          for (const id of args.p_ids ?? []) marked.add(id);
          return new Response(String(args.p_ids?.length ?? 0), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/')) return new Response('null', { status: 200 });
        sends += 1;
        return new Response('', { status: 201 });
      }),
    );
    const transportEnv = await baseEnv({ SUPABASE_URL: 'https://transport.supabase.co' });
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_WEB: binding(async () => {
        // Simulate a send + mark followed by a lost/500 service response.
        await runWebPush(transportEnv, { limit: 100, gate: 'instant' });
        return new Response('{"error":"response lost"}', { status: 500 });
      }),
      PUSH_DIGEST: binding(
        () => new Response(JSON.stringify({ waiting: 0, due: 0, complete: true }), { status: 200 }),
      ),
    });
    await runMesh(env, { limit: 100 });
    expect(transportReads).toBe(1);
    expect(hubReads).toBe(1);
    expect(sends).toBe(1);
    expect(marked.size).toBe(1);
  });

  it('does not send a shard row twice when a sibling fails over', async () => {
    const keys = await subscriptionKeys();
    const rows = Array.from({ length: 8 }, (_, index) =>
      row(`u${index + 1}`, {
        ...keys,
        notification_id: `00000000-0000-0000-0000-0000000000${String(index + 1).padStart(2, '0')}`,
        endpoint: `https://fcm.googleapis.com/wp/endpoint-${index + 1}`,
      }),
    );
    expect(new Set(rows.map((item) => shardOf(item.uid)))).toEqual(new Set([0, 1]));
    const marked = new Set<string>();
    let sends = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify(
              rows.map((item) => ({ uid: item.uid, notification_digest_mode: 'instant' })),
            ),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_claim_devices')) {
          return new Response(
            JSON.stringify(rows.filter((item) => !marked.has(item.notification_id))),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/fcm_claim_devices')) {
          return new Response('[]', { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices')) {
          const args = JSON.parse(String(init?.body ?? '{}')) as { p_ids?: string[] };
          for (const id of args.p_ids ?? []) marked.add(id);
          return new Response(String(args.p_ids?.length ?? 0), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/')) return new Response('null', { status: 200 });
        sends += 1;
        return new Response('', { status: 201 });
      }),
    );
    const shardEnv = await baseEnv();
    const load2 = binding(async (_url, init) => {
      const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
      const result = await runShardThrough(
        shardEnv,
        String(payload['shard']),
        2,
        'instant',
        100,
        false,
      );
      return new Response(JSON.stringify(result), { status: 200 });
    });
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_LOAD_1: binding(() => new Response('{"error":"down"}', { status: 500 })),
      PUSH_LOAD_2: load2,
    });
    await runMesh(env, { limit: 100 });
    expect(sends).toBe(rows.length);
    expect(marked.size).toBe(rows.length);
  });
});

describe('direct delivery preferences and messenger rows', () => {
  const DUE_AT_10_DHAKA = Date.UTC(2026, 11, 15, 4, 0, 0);

  it.each([
    { hour: '10', expected: 1, label: 'releases at the local boundary' },
    { hour: '11', expected: 0, label: 'holds an ordinary row before the boundary' },
  ])('direct mode $label', async ({ hour, expected }) => {
    vi.useFakeTimers();
    vi.setSystemTime(DUE_AT_10_DHAKA);
    const keys = await subscriptionKeys();
    let sends = 0;
    const marked: string[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u1', status: 'active', notification_digest_mode: 'daily' }]),
            { status: 200 },
          );
        }
        if (
          url.includes('/rest/v1/rpc/push_claim_devices') ||
          url.includes('/rest/v1/rpc/push_pending_devices')
        ) {
          // The engine claims (0232); the digest candidate read still uses
          // the pending routine. One stateless stub answers both names.
          return new Response(JSON.stringify([row('u1', { ...keys })]), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/fcm_claim_devices')) {
          return new Response('[]', { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices')) {
          const args = JSON.parse(String(init?.body ?? '{}')) as { p_ids?: string[] };
          marked.push(args.p_ids ?? []);
          return new Response(String(marked.at(-1)?.length ?? 0), { status: 200 });
        }
        if (url.includes('fcm.googleapis.com')) {
          sends += 1;
          return new Response('', { status: 201 });
        }
        return new Response('null', { status: 200 });
      }),
    );
    const stats = await runMesh(await baseEnv({ DIGEST_HOUR: hour }));
    expect(sends).toBe(expected);
    expect(stats.sent).toBe(expected);
    expect(stats.marked).toBe(expected);
    expect(marked).toHaveLength(expected);
  });

  it('keeps messenger rows immediate without putting them in a digest', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(DUE_AT_10_DHAKA);
    const keys = await subscriptionKeys();
    let sends = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u1', status: 'active', notification_digest_mode: 'daily' }]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_claim_devices')) {
          return new Response(
            JSON.stringify([
              row('u1', {
                ...keys,
                kind: 'message',
                url: '/messages/c-1',
                conversation_id: 'c-1',
              }),
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/fcm_claim_devices')) {
          return new Response('[]', { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices'))
          return new Response('1', { status: 200 });
        if (url.includes('fcm.googleapis.com')) {
          sends += 1;
          return new Response('', { status: 201 });
        }
        return new Response('null', { status: 200 });
      }),
    );
    const env = await baseEnv({ DIGEST_HOUR: '11' });
    const stats = await runMesh(env);
    expect(sends).toBe(1);
    expect(stats.sent).toBe(1);
    const candidates = await dueMembers(env, DUE_AT_10_DHAKA);
    expect(candidates.due).toEqual([]);
    expect(candidates.rowsByUid.size).toBe(0);
  });

  it('skips messenger rows in transports after a complete delegate pass', async () => {
    const bodies: Record<string, unknown>[] = [];
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_MSG: binding(
        () =>
          new Response(
            JSON.stringify({ waiting: 1, sent: 1, marked: 1, configured: true, complete: true }),
            { status: 200 },
          ),
      ),
      PUSH_WEB: binding((_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ waiting: 0, marked: 0, complete: true }), {
          status: 200,
        });
      }),
      PUSH_DIGEST: binding(
        () => new Response(JSON.stringify({ waiting: 0, due: 0, complete: true }), { status: 200 }),
      ),
    });
    const stats = await runMesh(env);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.['skipMessenger']).toBe(true);
    expect(bodies[0]?.['onlyMessenger']).toBeUndefined();
    expect(stats.sent).toBe(1);
    expect(stats.marked).toBe(1);
  });

  it('accepts a legacy all-zero messenger answer without a redundant fallback', async () => {
    const bodies: Record<string, unknown>[] = [];
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_MSG: binding(
        () =>
          new Response(
            JSON.stringify({
              waiting: 0,
              devices: 0,
              sent: 0,
              dead: 0,
              invalid: 0,
              unauthorized: 0,
              retry: 0,
              failed: 0,
              marked: 0,
              skipped: 0,
            }),
            { status: 200 },
          ),
      ),
      PUSH_WEB: binding((_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ waiting: 0, marked: 0, complete: true }), {
          status: 200,
        });
      }),
      PUSH_DIGEST: binding(
        () => new Response(JSON.stringify({ waiting: 0, due: 0, complete: true }), { status: 200 }),
      ),
    });

    await runMesh(env);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.['skipMessenger']).toBe(true);
    expect(bodies[0]?.['onlyMessenger']).toBeUndefined();
  });

  it('uses a messenger-only fallback when the delegate is incomplete', async () => {
    const bodies: Record<string, unknown>[] = [];
    const env = await baseEnv({
      PUSH_INTERNAL_SECRET: 's'.repeat(40),
      PUSH_MSG: binding(
        () =>
          new Response(JSON.stringify({ waiting: 1, marked: 0, failed: 1, configured: true }), {
            status: 200,
          }),
      ),
      PUSH_WEB: binding((_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ waiting: 0, marked: 0 }), { status: 200 });
      }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await runMesh(env);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.['skipMessenger']).toBe(true);
    expect(bodies[1]?.['onlyMessenger']).toBe(true);
  });
});

describe('the digest gate', () => {
  const TUESDAY_10_DHAKA = Date.UTC(2026, 11, 15, 4, 0, 0);

  function stubProfiles(rows: Record<string, unknown>[]): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        return new Response('[]', { status: 200 });
      }),
    );
  }

  it('instant passes urgent rows and instant members, holding digest members’ ordinary rows', async () => {
    stubProfiles([
      { uid: 'u1', status: 'active', notification_digest_mode: 'instant' },
      { uid: 'u2', status: 'active', notification_digest_mode: 'daily' },
      { uid: 'u3', status: 'active', notification_digest_mode: 'hourly' },
    ]);
    const env = await baseEnv();
    const rows = [
      row('u1'),
      row('u2'),
      row('u2', {
        notification_id: '00000000-0000-0000-0000-000000000099',
        kind: 'order',
        url: '/vendor/console?alarm=new',
      }),
      row('u3'),
    ];
    const gated = await applyGate(env, rows, 'instant', { now: TUESDAY_10_DHAKA });
    expect(gated.rows.map((r) => r.uid)).toEqual(['u1', 'u2']);
    expect(gated.rows[1]?.kind).toBe('order');
    expect(gated.held).toBe(2);
  });

  it('digest passes a due member’s ordinary rows and holds urgent rows and non-due members', async () => {
    stubProfiles([
      { uid: 'u2', status: 'active', notification_digest_mode: 'daily' },
      { uid: 'u3', status: 'active', notification_digest_mode: 'hourly' },
      { uid: 'u4', status: 'active', notification_digest_mode: 'daily' },
      { uid: 'u5', status: 'active', notification_digest_mode: 'instant' },
    ]);
    const env = await baseEnv({ DIGEST_HOUR: '10' });
    const rows = [
      row('u2'),
      row('u3', { notification_id: '00000000-0000-0000-0000-000000000093' }),
      row('u4', {
        notification_id: '00000000-0000-0000-0000-000000000094',
        kind: 'moderation',
        url: '/moderation',
      }),
      row('u5', { notification_id: '00000000-0000-0000-0000-000000000095' }),
    ];
    const gated = await applyGate(env, rows, 'digest', { now: TUESDAY_10_DHAKA });
    // u2 is daily at 10:00 (due); u3 is hourly and 10:00 is the top of the hour (due);
    // u4 is urgent (instant owns it); u5 is on instant mode.
    expect(gated.rows.map((r) => r.uid)).toEqual(['u2', 'u3']);
    expect(gated.held).toBe(2);
  });

  it('holds messenger rows out of a due digest even when their member is due', async () => {
    stubProfiles([{ uid: 'u2', status: 'active', notification_digest_mode: 'daily' }]);
    const env = await baseEnv({ DIGEST_HOUR: '10' });
    const gated = await applyGate(
      env,
      [
        row('u2'),
        row('u2', {
          notification_id: '00000000-0000-0000-0000-000000000096',
          kind: 'message',
          url: '/messages/c-2',
          conversation_id: 'c-2',
        }),
      ],
      'digest',
      { now: TUESDAY_10_DHAKA },
    );
    expect(gated.rows.map((item) => item.kind)).toEqual(['comment']);
    expect(gated.held).toBe(1);
  });

  it('narrows a digest pass to the named uids', async () => {
    stubProfiles([{ uid: 'u2', status: 'active', notification_digest_mode: 'hourly' }]);
    const env = await baseEnv();
    const rows = [row('u2')];
    const gated = await applyGate(env, rows, 'digest', {
      now: TUESDAY_10_DHAKA,
      uids: ['someone-else'],
    });
    expect(gated.rows).toEqual([]);
    expect(gated.held).toBe(1);
  });

  it('treats a member whose preference cannot be read as instant', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 500 })),
    );
    const env = await baseEnv();
    const gated = await applyGate(env, [row('u9')], 'instant', { now: TUESDAY_10_DHAKA });
    expect(gated.rows).toHaveLength(1);
    const gatedDigest = await applyGate(env, [row('u9')], 'digest', { now: TUESDAY_10_DHAKA });
    expect(gatedDigest.rows).toEqual([]);
  });

  it('collapses a device’s digest rows into one banner, using the wording supplied', async () => {
    const keys = await subscriptionKeys();
    const sends: { endpoint: string; body: Uint8Array }[] = [];
    const rpc: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u2', status: 'active', notification_digest_mode: 'hourly' }]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) {
          const name = url.split('/rest/v1/rpc/')[1] ?? '';
          rpc.push(name);
          if (name === 'push_claim_devices') {
            return new Response(
              JSON.stringify([
                row('u2', { ...keys, notification_id: '00000000-0000-0000-0000-0000000000a1' }),
                row('u2', {
                  ...keys,
                  notification_id: '00000000-0000-0000-0000-0000000000a2',
                  kind: 'reaction',
                }),
                row('u2', {
                  ...keys,
                  notification_id: '00000000-0000-0000-0000-0000000000a3',
                  kind: 'follow',
                  url: '/@ka',
                }),
              ]),
              { status: 200 },
            );
          }
          if (name === 'push_mark_devices') return new Response('3', { status: 200 });
          return new Response('null', { status: 200 });
        }
        sends.push({ endpoint: url, body: init?.body as Uint8Array });
        return new Response('', { status: 201 });
      }),
    );
    const env = await baseEnv();
    const words = {
      bn: {
        title: 'গত এক ঘণ্টার সারসংক্ষেপ · BSDC',
        body: '৩টি নতুন বিজ্ঞপ্তি · নতুন মন্তব্য',
        url: '/notifications',
        tag: 'bsdc-digest-hourly',
        topic: 'bsdc-digest-hourly',
        digest: true,
      },
      en: {
        title: 'Your last hour · BSDC',
        body: '3 new notifications · New comment',
        url: '/notifications',
        tag: 'bsdc-digest-hourly',
        topic: 'bsdc-digest-hourly',
        digest: true,
      },
    };
    const stats = await runWebPush(env, {
      gate: 'digest',
      now: TUESDAY_10_DHAKA,
      digestWords: words,
    });
    expect(sends).toHaveLength(1);
    expect(stats.sent).toBe(1);
    expect(stats.marked).toBe(3);
    expect(rpc).toContain('push_mark_devices');
  });

  it('counts distinct notifications by kind, busiest first', () => {
    const counts = digestCounts([
      { kind: 'comment', notification_id: 'a' },
      { kind: 'comment', notification_id: 'a' },
      { kind: 'reaction', notification_id: 'b' },
      { kind: 'comment', notification_id: 'c' },
    ]);
    expect(counts).toEqual([
      { kind: 'comment', count: 2 },
      { kind: 'reaction', count: 1 },
    ]);
  });

  it('falls back to a locally composed banner when no wording was supplied', () => {
    const plan = planDigestDelivery(
      [row('u2', { notification_id: '00000000-0000-0000-0000-0000000000b1' })],
      new Map([
        [
          'u2',
          {
            mode: 'daily' as const,
            quietEnabled: false,
            quietStart: '22:00',
            quietEnd: '07:00',
            tz: 'Asia/Dhaka',
          },
        ],
      ]),
      'en',
    );
    expect(plan?.words.tag).toBe('bsdc-digest-daily');
    expect(plan?.words.digest).toBe(true);
    expect(plan?.words.url).toBe('/notifications');
    expect(plan?.words.title).toContain('daily summary');
  });
});

describe('internal endpoints and the mail Worker', () => {
  it('refuses an internal run with the wrong or missing bearer before touching the database', async () => {
    const env = await baseEnv();
    const response = await worker.fetch(
      new Request('https://push.test/internal/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'z'.repeat(48)}` },
        body: '{}',
      }),
      env,
    );
    expect(response.status).toBe(403);
    const missing = await worker.fetch(
      new Request('https://push.test/internal/run', { method: 'POST', body: '{}' }),
      env,
    );
    expect(missing.status).toBe(403);
  });

  it('accepts the mesh secret or the flush secret for an internal run', async () => {
    const internal = 'i'.repeat(40);
    const env = await baseEnv({ PUSH_INTERNAL_SECRET: internal });
    const dbCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        dbCalls.push(url);
        if (url.includes('/rest/v1/rpc/')) return new Response('[]', { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    for (const secret of [internal, 'a'.repeat(48)]) {
      const response = await worker.fetch(
        new Request('https://push.test/internal/run', {
          method: 'POST',
          headers: { authorization: `Bearer ${secret}` },
          body: JSON.stringify({ limit: 5, gate: 'instant' }),
        }),
        env,
      );
      expect(response.status).toBe(200);
    }
    expect(dbCalls.some((url) => url.includes('push_claim_devices'))).toBe(true);
  });

  it('parses the internal body: limit, gate, uids and digest wording', () => {
    const context = readInternalRunContext(
      {
        limit: 12,
        uids: ['u1', 'u2', 7],
        digestWords: {
          bn: { title: 't', body: 'b', url: '/notifications', tag: 'g', topic: 'p' },
          en: { title: 't', body: 'b', url: '/notifications', tag: 'g', topic: 'p' },
        },
      },
      'digest',
      12,
    );
    expect(context.gate).toBe('digest');
    expect(context.limit).toBe(12);
    expect(context.uids).toEqual(['u1', 'u2']);
    expect(context.digestWords?.en.tag).toBe('g');
    const bad = readInternalRunContext({ uids: 'not-an-array' }, 'instant', 20);
    expect(bad.uids).toBeUndefined();
  });

  it('turns a malformed internal body into a 400 rather than a crash', async () => {
    const env = await baseEnv();
    const response = await handleInternalRun(
      new Request('https://push.test/internal/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body: 'not json',
      }),
      env,
      async () => {
        throw new Error('should not run');
      },
    );
    expect(response?.status).toBe(400);
  });

  it('answers the mail Worker’s compose endpoint with the digest banner, both languages', async () => {
    const env = await baseEnv({ MESH_ROLE: 'mail' });
    const body = JSON.stringify({
      counts: [
        { kind: 'comment', count: 4 },
        { kind: 'reaction', count: 1 },
      ],
      cadence: 'daily',
      language: 'en',
    });
    const unauthorised = await worker.fetch(
      new Request('https://mail.test/compose', { method: 'POST', body }),
      env,
    );
    expect(unauthorised.status).toBe(403);
    const ok = await worker.fetch(
      new Request('https://mail.test/compose', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body,
      }),
      env,
    );
    expect(ok.status).toBe(200);
    const answer = (await ok.json()) as Record<string, string>;
    expect(answer['title']).toBe('Your daily summary · BSDC');
    expect(answer['body']).toBe('5 new notifications · New comment');
    expect(answer['url']).toBe('/notifications');
    expect(answer['tag']).toBe('bsdc-digest-daily');
    const health = await worker.fetch(new Request('https://mail.test/health'), env);
    await expect(health.json()).resolves.toMatchObject({
      worker: 'bsdc-push-mail',
      status: 'ok',
      secret: true,
    });
  });

  it('keeps digest health on the digest handler, including its internal secret', async () => {
    const env = await baseEnv({
      MESH_ROLE: 'digest',
      PUSH_FLUSH_SECRET: '',
      PUSH_INTERNAL_SECRET: 'i'.repeat(48),
    });
    const response = await worker.fetch(new Request('https://digest.test/health'), env);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      worker: 'bsdc-push-digest',
      status: 'ok',
      secret: true,
    });
  });

  it.each(['mail', 'msg', 'load-1', 'load-2'])(
    'does not expose the hub internal run route on the %s Worker',
    async (role) => {
      const env = await baseEnv({ MESH_ROLE: role });
      const response = await worker.fetch(
        new Request(`https://${role}.test/internal/run`, {
          method: 'POST',
          headers: { authorization: `Bearer ${'a'.repeat(48)}` },
          body: '{}',
        }),
        env,
      );
      expect(response.status).toBe(404);
    },
  );

  it('leaves messenger rows pending when per-device marking is unavailable', async () => {
    const keysA = await subscriptionKeys();
    const keysB = await subscriptionKeys();
    const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
    const pendingRows = [
      row('u1', {
        ...keysA,
        notification_id: '00000000-0000-0000-0000-000000000101',
        endpoint: 'https://fcm.googleapis.com/wp/device-ok-123456',
        kind: 'message',
        url: '/messages/c-1',
        conversation_id: 'c-1',
      }),
      row('u1', {
        ...keysB,
        notification_id: '00000000-0000-0000-0000-000000000102',
        endpoint: 'https://fcm.googleapis.com/wp/device-fail-123456',
        kind: 'message',
        url: '/messages/c-2',
        conversation_id: 'c-2',
      }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/rest/v1/rpc/')) {
          const name = url.split('/rest/v1/rpc/')[1] ?? '';
          const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          rpcCalls.push({ name, args });
          if (name === 'push_claim_devices') {
            return new Response(JSON.stringify(pendingRows), { status: 200 });
          }
          if (name === 'push_mark_device_deliveries') {
            return new Response('null', { status: 200 });
          }
          if (name === 'push_mark_devices') return new Response('2', { status: 200 });
          return new Response('null', { status: 200 });
        }
        if (url.includes('device-ok')) return new Response('', { status: 201 });
        if (url.includes('device-fail')) return new Response('', { status: 503 });
        return new Response('null', { status: 200 });
      }),
    );

    const response = await worker.fetch(
      new Request('https://msg.test/msg/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body: '{}',
      }),
      await baseEnv({ MESH_ROLE: 'msg' }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      sent: 1,
      retry: 1,
      marked: 0,
      complete: false,
    });
    expect(rpcCalls.some((call) => call.name === 'push_mark_devices')).toBe(false);
    expect(rpcCalls.some((call) => call.name === 'push_mark_device_deliveries')).toBe(true);
  });

  it('reports a messenger transport exception as incomplete', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    const response = await worker.fetch(
      new Request('https://msg.test/msg/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body: '{}',
      }),
      await baseEnv({ MESH_ROLE: 'msg' }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ failed: 1, complete: false });
  });

  it('answers the digest Worker’s tick with who is due and what was sent', async () => {
    const env = await baseEnv({ MESH_ROLE: 'digest' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/rpc/')) return new Response('[]', { status: 200 });
        if (url.includes('/rest/v1/profiles?')) return new Response('[]', { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    const response = await worker.fetch(
      new Request('https://digest.test/digest', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body: JSON.stringify({ now: Date.UTC(2026, 11, 15, 4, 0, 0) }),
      }),
      env,
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ due: 0, sent: 0, waiting: 0 });
  });

  it.each(['/', '/run'])('answers the digest Worker’s authenticated %s route', async (path) => {
    const env = await baseEnv({ MESH_ROLE: 'digest' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    const response = await worker.fetch(
      new Request(`https://digest.test${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
      }),
      env,
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ due: 0, sent: 0, waiting: 0 });
  });

  it('does not expose the hub internal run route on the digest Worker', async () => {
    const env = await baseEnv({ MESH_ROLE: 'digest' });
    const response = await worker.fetch(
      new Request('https://digest.test/internal/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
        body: '{}',
      }),
      env,
    );
    expect(response.status).toBe(404);
  });

  it('does not let a transport Worker serve the public run endpoint', async () => {
    const env = await baseEnv({ MESH_ROLE: 'web' });
    const response = await worker.fetch(
      new Request('https://web.test/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
      }),
      env,
    );
    expect(response.status).toBe(404);
    const health = await worker.fetch(new Request('https://web.test/health'), env);
    await expect(health.json()).resolves.toMatchObject({ worker: 'bsdc-push-web', status: 'ok' });
  });
});
