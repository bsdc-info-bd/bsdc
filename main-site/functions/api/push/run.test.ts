import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign, webcrypto } from 'node:crypto';

import { onRequestGet as onConfigGet } from './config';
import { executePushRun, json, sameSecret, workerUrl } from './run';
import { onRequestPost as onWakePost } from './wake';

function installNodeWebCrypto(): void {
  vi.stubGlobal('crypto', webcrypto);
  // Node 20 Web Crypto rejects a jsdom-realm ArrayBuffer on importKey.
  // Cloudflare uses one realm; match its typed-array constructors in tests.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  vi.stubGlobal('ArrayBuffer', Buffer.alloc(0).buffer.constructor);
}

async function makeVapidPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const publicRaw = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
  const privateJwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKey: Buffer.from(publicRaw).toString('base64url'),
    privateKey: privateJwk.d ?? '',
  };
}

async function makeSubscriptionKeys(): Promise<{ p256dh: string; auth: string }> {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const publicRaw = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
  const auth = webcrypto.getRandomValues(new Uint8Array(16));
  return {
    p256dh: Buffer.from(publicRaw).toString('base64url'),
    auth: Buffer.from(auth).toString('base64url'),
  };
}

describe('where the push worker is', () => {
  it('is nothing when the deployment has not set one', () => {
    expect(workerUrl(undefined)).toBeNull();
    expect(workerUrl('')).toBeNull();
    expect(workerUrl('   ')).toBeNull();
  });

  it('is the origin, with any path kept and any trailing slash dropped', () => {
    expect(workerUrl('https://bsdc-push.example.workers.dev')).toBe(
      'https://bsdc-push.example.workers.dev',
    );
    expect(workerUrl('https://bsdc-push.example.workers.dev/')).toBe(
      'https://bsdc-push.example.workers.dev',
    );
    expect(workerUrl('https://example.com/push/')).toBe('https://example.com/push');
  });

  it('refuses a plaintext address, credentials, or invalid urls', () => {
    expect(workerUrl('http://bsdc-push.example.workers.dev')).toBeNull();
    expect(workerUrl('https://user:pass@bsdc-push.example.workers.dev')).toBeNull();
    expect(workerUrl('bsdc-push.example.workers.dev')).toBeNull();
    expect(workerUrl('not a url')).toBeNull();
    expect(workerUrl('ftp://example.com')).toBeNull();
  });
});

describe('the flush secret', () => {
  it('matches only when both halves are the same length and the same bytes', () => {
    const secret = 'a'.repeat(48);
    expect(sameSecret(secret, secret)).toBe(true);
    expect(sameSecret(`${'a'.repeat(47)}b`, secret)).toBe(false);
    expect(sameSecret('a'.repeat(47), secret)).toBe(false);
    expect(sameSecret(`${secret}extra`, secret)).toBe(false);
  });

  it('never matches an absent secret, even when the caller presents nothing', () => {
    expect(sameSecret('', '')).toBe(false);
    expect(sameSecret('anything', '')).toBe(false);
  });
});

describe('the answers this function gives', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is JSON, uncached, and not sniffable as something else', async () => {
    const response = json({ ok: true }, 200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('carries the status it was given, so a 503 stays a 503', () => {
    expect(json({ error: 'not configured' }, 503).status).toBe(503);
    expect(json({ error: 'forbidden' }, 403).status).toBe(403);
    expect(json({ waiting: 0 }).status).toBe(200);
  });
});

describe('GET /api/push/config', () => {
  it('exposes the public VAPID key from runtime secret or Vite env', async () => {
    const res = await onConfigGet({
      request: new Request('https://www.bsdc.info.bd/api/push/config'),
      env: { PUSH_VAPID_PUBLIC_KEY: 'BPublicKeyExample123' },
    } as Parameters<typeof onConfigGet>[0]);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      enabled: true,
      vapidPublicKey: 'BPublicKeyExample123',
    });
  });

  it('returns enabled=false when unconfigured', async () => {
    const res = await onConfigGet({
      request: new Request('https://www.bsdc.info.bd/api/push/config'),
      env: {},
    } as Parameters<typeof onConfigGet>[0]);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ enabled: false, vapidPublicKey: null });
  });

  it('falls back to the public push_public_config RPC when runtime VAPID env is unset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/rpc/push_public_config')) {
          return new Response(
            JSON.stringify({ enabled: true, vapid_public_key: 'BDbStoredVapidPublicKey987654321' }),
            { status: 200 },
          );
        }
        return new Response('', { status: 404 });
      }),
    );

    const res = await onConfigGet({
      request: new Request('https://www.bsdc.info.bd/api/push/config'),
      env: {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
      },
    } as Parameters<typeof onConfigGet>[0]);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      enabled: true,
      vapidPublicKey: 'BDbStoredVapidPublicKey987654321',
    });
    vi.unstubAllGlobals();
  });
});

describe('POST /api/push/wake and FCM fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await onWakePost({
      request: new Request('https://www.bsdc.info.bd/api/push/wake', { method: 'POST' }),
      env: { PUSH_FLUSH_SECRET: 's'.repeat(48) },
    } as Parameters<typeof onWakePost>[0]);
    expect(res.status).toBe(401);
  });

  it('accepts verified Firebase ID token on POST /api/push/wake and forwards push run', async () => {
    installNodeWebCrypto();
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'wake-kid', alg: 'RS256' };
    const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = [
      b64({ alg: 'RS256', kid: 'wake-kid' }),
      b64({
        iss: 'https://securetoken.google.com/bsdc-bd',
        aud: 'bsdc-bd',
        exp: Math.floor(Date.now() / 1000) + 3600,
        sub: 'member-uid-1',
      }),
    ].join('.');
    const idToken = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('securetoken@system.gserviceaccount.com')) {
          return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
        }
        if (url === 'https://push.api.bsdc.info.bd/run?limit=60') {
          return new Response(JSON.stringify({ waiting: 2, sent: 2 }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const res = await onWakePost({
      request: new Request('https://www.bsdc.info.bd/api/push/wake', {
        method: 'POST',
        headers: { authorization: `Bearer ${idToken}` },
      }),
      env: { PUSH_FLUSH_SECRET: 's'.repeat(48) },
    } as Parameters<typeof onWakePost>[0]);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      path: 'worker',
      waiting: 2,
      sent: 2,
    });
  });

  it('dispatches pure data-only HIGH priority Android FCM messages in local fallback', async () => {
    installNodeWebCrypto();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sentBodies: Record<string, unknown>[] = [];
    const rpcCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/')) {
          const fn = url.split('/rest/v1/rpc/')[1] ?? '';
          rpcCalls.push(fn);
          if (fn === 'fcm_pending_devices') {
            return new Response(
              JSON.stringify([
                {
                  notification_id: 'n-android-1',
                  uid: 'u1',
                  token: 'android-fcm-token-long-enough-123456',
                  platform: 'android',
                  language: 'en',
                  kind: 'message',
                  body: 'Meet at 5pm?',
                  actor_name: 'Nadia',
                  actor_avatar: '',
                  url: '/messages/c-99',
                  post_id: null,
                  conversation_id: 'c-99',
                  created_at: new Date().toISOString(),
                },
              ]),
              { status: 200 },
            );
          }
          if (fn === 'fcm_mark_devices') return new Response('1', { status: 200 });
          return new Response('null', { status: 200 });
        }
        if (url.includes('fcm.googleapis.com/v1/')) {
          sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ name: 'msg-ok' }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        FB_PROJECT_ID: 'bsdc-bd',
        FB_CLIENT_EMAIL: 'fcm@bsdc-bd.iam.gserviceaccount.com',
        FB_PRIVATE_KEY: pem,
      },
      { limit: 50 },
    );

    expect(outcome.path).toBe('local');
    expect(outcome.status).toBe(200);
    expect(outcome.body['sent']).toBe(1);
    expect(outcome.body['marked']).toBe(1);
    expect(rpcCalls).toContain('fcm_mark_devices');

    const msg = sentBodies[0]?.['message'] as Record<string, unknown>;
    expect(msg['notification']).toBeUndefined();
    expect((msg['android'] as { priority?: string; notification?: unknown }).priority).toBe('HIGH');
    expect((msg['android'] as { notification?: unknown }).notification).toBeUndefined();
    expect(
      (msg['data'] as { kind?: string; channel_id?: string; conversation_id?: string }).kind,
    ).toBe('message');
    expect((msg['data'] as { channel_id?: string }).channel_id).toBe('bsdc_messenger');
    expect((msg['data'] as { conversation_id?: string }).conversation_id).toBe('c-99');
    // The flat data-only schema: nine string keys on every platform.
    const data = msg['data'] as Record<string, unknown>;
    for (const key of [
      'type',
      'worker_source',
      'title',
      'body',
      'deep_link',
      'channel_id',
      'collapse_key',
      'timestamp',
      'metadata_json',
    ]) {
      expect(typeof data[key]).toBe('string');
    }
    expect(data['type']).toBe('message');
    expect(data['worker_source']).toBe('msg-worker');
    expect((msg['android'] as { ttl?: string }).ttl).toBe('86400s');
    expect((msg['android'] as { collapse_key?: string }).collapse_key).toMatch(
      /^[A-Za-z0-9_-]{1,32}$/,
    );
  });

  it('sends the flat data-only envelope to web and ios registrations too, with no notification block', async () => {
    installNodeWebCrypto();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sentBodies: Record<string, unknown>[] = [];

    const makeRow = (token: string, platform: 'web' | 'ios') => ({
      notification_id: `n-${platform}-1`,
      uid: 'u1',
      token,
      platform,
      language: 'en',
      kind: 'call',
      body: 'Incoming call',
      actor_name: 'Nadia',
      actor_avatar: '',
      url: '/messages/c-7?call=1',
      post_id: null,
      conversation_id: 'c-7',
      created_at: new Date().toISOString(),
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/fcm_pending_devices')) {
          return new Response(
            JSON.stringify([
              makeRow('web-fcm-token-long-enough-1234567890', 'web'),
              makeRow('ios-fcm-token-long-enough-1234567890', 'ios'),
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) return new Response('2', { status: 200 });
        if (url.includes('fcm.googleapis.com/v1/')) {
          sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ name: 'msg-ok' }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        FB_PROJECT_ID: 'bsdc-bd',
        FB_CLIENT_EMAIL: 'fcm@bsdc-bd.iam.gserviceaccount.com',
        FB_PRIVATE_KEY: pem,
      },
      { limit: 50 },
    );

    expect(outcome.status).toBe(200);
    expect(sentBodies).toHaveLength(2);
    const web = sentBodies.find((b) =>
      String((b['message'] as { token?: string }).token).startsWith('web-'),
    )?.['message'] as Record<string, unknown>;
    const ios = sentBodies.find((b) =>
      String((b['message'] as { token?: string }).token).startsWith('ios-'),
    )?.['message'] as Record<string, unknown>;
    for (const msg of [web, ios]) {
      expect(msg['notification']).toBeUndefined();
      expect((msg['data'] as Record<string, unknown>)['worker_source']).toBe('msg-worker');
    }
    // A call ring is ephemeral: web TTL 0, ios apns-expiration 0.
    const webpush = web['webpush'] as { headers?: Record<string, string>; notification?: unknown };
    expect(webpush.notification).toBeUndefined();
    expect(webpush.headers?.['Urgency']).toBe('high');
    expect(webpush.headers?.['TTL']).toBe('0');
    const apns = ios['apns'] as {
      headers?: Record<string, string>;
      payload?: { aps?: Record<string, unknown> };
    };
    expect(apns.headers?.['apns-push-type']).toBe('background');
    expect(apns.headers?.['apns-expiration']).toBe('0');
    expect(apns.payload?.aps?.['content-available']).toBe(1);
    expect(apns.payload?.aps?.['alert']).toBeUndefined();
  });

  it('retries a 429, honours Retry-After, and never marks a rate-limited device dead', async () => {
    installNodeWebCrypto();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let fcmCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/fcm_pending_devices')) {
          return new Response(
            JSON.stringify([
              {
                notification_id: 'n-rate-1',
                uid: 'u1',
                token: 'android-fcm-token-rate-1234567890',
                platform: 'android',
                language: 'en',
                kind: 'order',
                body: 'Order shipped',
                actor_name: '',
                actor_avatar: '',
                url: '/orders/o-1',
                post_id: null,
                conversation_id: null,
                created_at: new Date().toISOString(),
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) {
          const body = String(init?.body ?? '');
          expect(url).not.toContain('fcm_kill_device');
          void body;
          return new Response('1', { status: 200 });
        }
        if (url.includes('fcm.googleapis.com/v1/')) {
          fcmCalls += 1;
          if (fcmCalls === 1) {
            return new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', {
              status: 429,
              headers: { 'retry-after': '0' },
            });
          }
          return new Response(JSON.stringify({ name: 'msg-ok' }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        FB_PROJECT_ID: 'bsdc-bd',
        FB_CLIENT_EMAIL: 'fcm@bsdc-bd.iam.gserviceaccount.com',
        FB_PRIVATE_KEY: pem,
      },
      { limit: 50 },
    );

    expect(outcome.status).toBe(200);
    expect(fcmCalls).toBe(2);
    expect(outcome.body['sent']).toBe(1);
    const fcm = outcome.body['fcm'] as Record<string, unknown>;
    expect(fcm['dead']).toBe(0);
    expect(fcm['failed']).toBe(0);
  });

  it.each([
    { markResponse: '1', expectedFailed: 1, expectedMarked: 1 },
    { markResponse: 'null', expectedFailed: 2, expectedMarked: 0 },
  ])(
    'uses per-device FCM marking when a sibling fails (mark response $markResponse)',
    async ({ markResponse, expectedFailed, expectedMarked }) => {
      installNodeWebCrypto();
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const rpcCalls: { name: string; body: Record<string, unknown> }[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url === 'https://oauth2.googleapis.com/token') {
            return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
          }
          if (url.includes('/rest/v1/rpc/')) {
            const name = url.split('/rest/v1/rpc/')[1] ?? '';
            const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
            rpcCalls.push({ name, body });
            if (name === 'fcm_pending_devices') {
              return new Response(
                JSON.stringify([
                  {
                    notification_id: 'n-multi-1',
                    uid: 'u1',
                    token: 'android-fcm-token-ok-1234567890',
                    platform: 'android',
                    language: 'en',
                    kind: 'message',
                    body: 'Hi',
                    actor_name: 'Nadia',
                    actor_avatar: '',
                    url: '/messages/c-99',
                    post_id: null,
                    conversation_id: 'c-99',
                    created_at: new Date().toISOString(),
                  },
                  {
                    notification_id: 'n-multi-1',
                    uid: 'u1',
                    token: 'android-fcm-token-retry-123456',
                    platform: 'android',
                    language: 'en',
                    kind: 'message',
                    body: 'Hi',
                    actor_name: 'Nadia',
                    actor_avatar: '',
                    url: '/messages/c-99',
                    post_id: null,
                    conversation_id: 'c-99',
                    created_at: new Date().toISOString(),
                  },
                ]),
                { status: 200 },
              );
            }
            if (name === 'fcm_mark_device_deliveries') {
              return new Response(markResponse, { status: 200 });
            }
            return new Response('null', { status: 200 });
          }
          if (url.includes('fcm.googleapis.com/v1/')) {
            const bodyText = String(init?.body ?? '');
            if (bodyText.includes('android-fcm-token-retry-123456')) {
              return new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 });
            }
            return new Response(JSON.stringify({ name: 'msg-ok' }), { status: 200 });
          }
          return new Response('', { status: 404 });
        }),
      );

      const outcome = await executePushRun(
        {
          SUPABASE_URL: 'https://proj.supabase.co',
          SUPABASE_ANON_KEY: 'sb_publishable_key',
          PUSH_FLUSH_SECRET: 's'.repeat(48),
          FB_PROJECT_ID: 'bsdc-bd',
          FB_CLIENT_EMAIL: 'fcm@bsdc-bd.iam.gserviceaccount.com',
          FB_PRIVATE_KEY: pem,
        },
        { limit: 50 },
      );

      expect(outcome.status).toBe(200);
      expect(outcome.body['sent']).toBe(1);
      expect(outcome.body['failed']).toBe(expectedFailed);
      expect(outcome.body['marked']).toBe(expectedMarked);
      expect(rpcCalls.some((c) => c.name === 'fcm_mark_devices')).toBe(false);
      const pairCall = rpcCalls.find((c) => c.name === 'fcm_mark_device_deliveries');
      expect(pairCall?.body['p_pairs']).toEqual([
        { id: 'n-multi-1', token: 'android-fcm-token-ok-1234567890' },
      ]);
    },
  );

  it('parses FIREBASE_SERVICE_ACCOUNT_BSDC_BD JSON and isolates ?alarm=new order alarms from summary digests', async () => {
    installNodeWebCrypto();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sentBodies: Record<string, unknown>[] = [];

    const rows = [
      {
        notification_id: 'n-order-alarm',
        uid: 'u-vendor',
        token: 'android-vendor-token-1234567890',
        platform: 'android',
        language: 'en',
        kind: 'order',
        body: 'BSDC-1001 · ৳550',
        actor_name: 'Buyer One',
        actor_avatar: '',
        url: '/vendor/console?tab=orders&alarm=new',
        post_id: null,
        conversation_id: null,
        created_at: new Date().toISOString(),
      },
      ...Array.from({ length: 5 }, (_, idx) => ({
        notification_id: `n-like-${idx}`,
        uid: 'u-vendor',
        token: 'android-vendor-token-1234567890',
        platform: 'android',
        language: 'en',
        kind: 'like',
        body: '',
        actor_name: `Member ${idx}`,
        actor_avatar: '',
        url: `/posts/p-${idx}`,
        post_id: `p-${idx}`,
        conversation_id: null,
        created_at: new Date().toISOString(),
      })),
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/fcm_pending_devices')) {
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/')) {
          return new Response('6', { status: 200 });
        }
        if (url.includes('fcm.googleapis.com/v1/')) {
          sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ name: 'msg-ok' }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        FIREBASE_SERVICE_ACCOUNT_BSDC_BD: JSON.stringify({
          project_id: 'bsdc-bd',
          client_email: 'fcm@bsdc-bd.iam.gserviceaccount.com',
          private_key: pem,
        }),
      },
      { limit: 50 },
    );

    expect(outcome.status).toBe(200);
    expect(sentBodies).toHaveLength(2);
    const alarmMsg = sentBodies
      .map((b) => b['message'] as { data?: Record<string, string> })
      .find((m) => m.data?.['alarm'] === 'order_loop');
    expect(alarmMsg?.data?.['kind']).toBe('order');
    expect(alarmMsg?.data?.['url']).toBe('/vendor/console?tab=orders&alarm=new');
  });

  it('holds a digest FCM row before OAuth and never sends or marks it', async () => {
    installNodeWebCrypto();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let oauthCalls = 0;
    let sends = 0;
    let marks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u-held', notification_digest_mode: 'daily' }]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/fcm_pending_devices')) {
          return new Response(
            JSON.stringify([
              {
                notification_id: 'n-held-fcm',
                uid: 'u-held',
                token: 'android-held-token-1234567890',
                platform: 'android',
                language: 'en',
                kind: 'comment',
                body: 'Hold this for the daily digest',
                actor_name: 'Rafiq',
                actor_avatar: '',
                url: '/p/hello',
                post_id: null,
                conversation_id: null,
                created_at: new Date().toISOString(),
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) {
          if (url.includes('mark')) marks += 1;
          return new Response('1', { status: 200 });
        }
        if (url === 'https://oauth2.googleapis.com/token') {
          oauthCalls += 1;
          return new Response('{"access_token":"should-not-be-used"}', { status: 200 });
        }
        if (url.includes('fcm.googleapis.com/v1/')) {
          sends += 1;
          return new Response('{"name":"should-not-send"}', { status: 200 });
        }
        return new Response('null', { status: 200 });
      }),
    );
    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        FB_PROJECT_ID: 'bsdc-bd',
        FB_CLIENT_EMAIL: 'fcm@bsdc-bd.iam.gserviceaccount.com',
        FB_PRIVATE_KEY: pem,
      },
      { limit: 20 },
    );
    expect(outcome.body).toMatchObject({ waiting: 1, held: 1, sent: 0, marked: 0 });
    expect({ oauthCalls, sends, marks }).toEqual({ oauthCalls: 0, sends: 0, marks: 0 });
  });

  it('holds a digest Web Push row and never sends or marks it', async () => {
    installNodeWebCrypto();
    const vapid = await makeVapidPair();
    const subscription = await makeSubscriptionKeys();
    let sends = 0;
    let marks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/profiles?')) {
          return new Response(
            JSON.stringify([{ uid: 'u-held-web', notification_digest_mode: 'weekly' }]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_pending_devices')) {
          return new Response(
            JSON.stringify([
              {
                notification_id: 'n-held-web',
                uid: 'u-held-web',
                endpoint: 'https://fcm.googleapis.com/wp/held-web',
                ...subscription,
                language: 'en',
                kind: 'comment',
                body: 'Hold this for the weekly digest',
                actor_name: 'Rafiq',
                actor_avatar: '',
                url: '/p/hello',
                post_id: null,
                conversation_id: null,
                created_at: new Date().toISOString(),
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/')) {
          if (url.includes('mark')) marks += 1;
          return new Response('1', { status: 200 });
        }
        if (url.startsWith('https://fcm.googleapis.com/')) {
          sends += 1;
          return new Response('', { status: 201 });
        }
        return new Response('null', { status: 200 });
      }),
    );
    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        PUSH_VAPID_PRIVATE_KEY: vapid.privateKey,
        PUSH_VAPID_PUBLIC_KEY: vapid.publicKey,
        PUSH_VAPID_SUBJECT: 'mailto:hello@bsdc.info.bd',
      },
      { limit: 20 },
    );
    expect(outcome.body).toMatchObject({ waiting: 1, held: 1, sent: 0, marked: 0 });
    expect({ sends, marks }).toEqual({ sends: 0, marks: 0 });
  });

  it.each([
    { markResponse: '1', expectedFailed: 0, expectedMarked: 1 },
    { markResponse: 'null', expectedFailed: 1, expectedMarked: 0 },
  ])(
    'uses per-device marking for a full legacy batch after digest rows are held (mark response $markResponse)',
    async ({ markResponse, expectedFailed, expectedMarked }) => {
      installNodeWebCrypto();
      const vapid = await makeVapidPair();
      const rpcNames: string[] = [];
      const sentEndpoints: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/rest/v1/profiles?')) {
            return new Response(
              JSON.stringify([
                { uid: 'u-instant', notification_digest_mode: 'instant' },
                { uid: 'u-digest', notification_digest_mode: 'daily' },
              ]),
              { status: 200 },
            );
          }
          if (url.includes('/rest/v1/rpc/')) {
            const name = url.split('/rest/v1/rpc/')[1] ?? '';
            rpcNames.push(name);
            if (name === 'push_pending_devices') return new Response('null', { status: 200 });
            if (name === 'push_pending') {
              return new Response(
                JSON.stringify([
                  {
                    notification_id: '00000000-0000-0000-0000-000000000001',
                    uid: 'u-instant',
                    endpoint: 'https://fcm.googleapis.com/wp/sent',
                    created_at: new Date().toISOString(),
                  },
                  {
                    notification_id: '00000000-0000-0000-0000-000000000002',
                    uid: 'u-digest',
                    endpoint: 'https://fcm.googleapis.com/wp/held',
                    created_at: new Date().toISOString(),
                  },
                ]),
                { status: 200 },
              );
            }
            if (name === 'push_mark_device_deliveries') {
              return new Response(markResponse, { status: 200 });
            }
            return new Response('0', { status: 200 });
          }
          if (url.startsWith('https://fcm.googleapis.com/wp/')) {
            sentEndpoints.push(url);
            return new Response('', { status: 201 });
          }
          return new Response('null', { status: 200 });
        }),
      );

      const outcome = await executePushRun(
        {
          SUPABASE_URL: 'https://proj.supabase.co',
          SUPABASE_ANON_KEY: 'sb_publishable_key',
          PUSH_FLUSH_SECRET: 's'.repeat(48),
          PUSH_VAPID_PRIVATE_KEY: vapid.privateKey,
          PUSH_VAPID_PUBLIC_KEY: vapid.publicKey,
          PUSH_VAPID_SUBJECT: 'mailto:hello@bsdc.info.bd',
        },
        { limit: 2 },
      );

      expect(outcome.body).toMatchObject({
        waiting: 2,
        held: 1,
        sent: 1,
        failed: expectedFailed,
        marked: expectedMarked,
      });
      expect(sentEndpoints).toEqual(['https://fcm.googleapis.com/wp/sent']);
      expect(rpcNames).toContain('push_mark_device_deliveries');
      expect(rpcNames).not.toContain('push_mark');
    },
  );

  it('sends RFC 8291 aes128gcm encrypted Web Push payloads in local fallback', async () => {
    installNodeWebCrypto();
    // Generate P-256 VAPID keypair + P-256 browser subscription keypair + 16-byte auth secret.
    const vapidPair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const vapidPublicRaw = new Uint8Array(
      await webcrypto.subtle.exportKey('raw', vapidPair.publicKey),
    );
    const vapidJwk = await webcrypto.subtle.exportKey('jwk', vapidPair.privateKey);
    const vapidPublicB64 = Buffer.from(vapidPublicRaw).toString('base64url');
    const vapidPrivateB64 = vapidJwk.d ?? '';

    const subPair = await webcrypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const subPublicRaw = new Uint8Array(await webcrypto.subtle.exportKey('raw', subPair.publicKey));
    const p256dh = Buffer.from(subPublicRaw).toString('base64url');
    const auth = Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString('base64url');

    const pushedHeaders: Record<string, string> = {};
    let pushedBodyLength = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/rest/v1/rpc/push_pending_devices')) {
          return new Response(
            JSON.stringify([
              {
                notification_id: 'n-web-1',
                uid: 'u1',
                endpoint: 'https://fcm.googleapis.com/fcm/send/sub-1',
                p256dh,
                auth,
                language: 'en',
                kind: 'order',
                body: 'BSDC-2002 · ৳900',
                actor_name: 'Nadia',
                actor_avatar: '',
                url: '/vendor/console?tab=orders&alarm=new',
                post_id: null,
                conversation_id: null,
                created_at: new Date().toISOString(),
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/rest/v1/rpc/push_mark_devices')) {
          return new Response('1', { status: 200 });
        }
        if (url.startsWith('https://fcm.googleapis.com/fcm/send/')) {
          new Headers(init?.headers).forEach((value, key) => {
            pushedHeaders[key.toLowerCase()] = value;
          });
          const rawBody = init?.body as Uint8Array | ArrayBuffer | undefined;
          pushedBodyLength = rawBody ? rawBody.byteLength : 0;
          return new Response('', { status: 201 });
        }
        return new Response('[]', { status: 200 });
      }),
    );

    const outcome = await executePushRun(
      {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_key',
        PUSH_FLUSH_SECRET: 's'.repeat(48),
        PUSH_VAPID_PUBLIC_KEY: vapidPublicB64,
        PUSH_VAPID_PRIVATE_KEY: vapidPrivateB64,
        PUSH_VAPID_SUBJECT: 'mailto:hello@bsdc.info.bd',
      },
      { limit: 20 },
    );

    expect(outcome.status).toBe(200);
    expect(outcome.body['sent']).toBe(1);
    expect(pushedHeaders['content-encoding']).toBe('aes128gcm');
    expect(pushedHeaders['urgency']).toBe('high');
    expect(Number(pushedHeaders['ttl'])).toBeGreaterThan(0);
    expect(pushedBodyLength).toBeGreaterThan(86);
  });
});

describe('the Pages-to-Worker handoff', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['non-JSON', 'not json'],
    ['an array', JSON.stringify([])],
    ['an explicit error', JSON.stringify({ error: 'worker failed' })],
    ['an empty object', '{}'],
  ])('falls back locally instead of accepting %s as a successful run', async (_label, body) => {
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await executePushRun({
      PUSH_FLUSH_SECRET: 's'.repeat(48),
      PUSH_WORKER_URL: 'https://push.example.com',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(outcome.path).toBe('local');
    expect(outcome.status).toBe(503);
    expect(outcome.workerUnavailable).toBe(true);
  });

  it('continues to accept the partial statistics returned by older Workers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ waiting: 2, sent: 2 }), {
            status: 200,
          }),
      ),
    );

    const outcome = await executePushRun({
      PUSH_FLUSH_SECRET: 's'.repeat(48),
      PUSH_WORKER_URL: 'https://push.example.com',
    });

    expect(outcome.path).toBe('worker');
    expect(outcome.status).toBe(200);
    expect(outcome.body).toMatchObject({ waiting: 2, sent: 2 });
  });
});
