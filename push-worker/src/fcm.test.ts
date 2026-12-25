import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64UrlToBytes, bytesToBase64, bytesToBase64Url } from './crypto';
import { fcmCredentials, siteOrigin, type Env } from './env';
import {
  classifyFcmError,
  clearFcmTokenCache,
  getFcmAccessToken,
  isNewOrderAlarm,
  resolveAndroidChannelId,
  sendFcmNotification,
} from './fcm';
import worker, { planDeviceDeliveries } from './index';

async function rsaKeyPair(): Promise<{ pem: string; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  const b64 = bytesToBase64(pkcs8).replace(/(.{64})/g, '$1\n');
  return {
    pem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`,
    publicKey: pair.publicKey,
  };
}

let testPem = '';
let testPublicKey: CryptoKey;

function baseEnv(overrides: Partial<Env> = {}): Env {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_test',
    PUSH_FLUSH_SECRET: 'a'.repeat(48),
    FB_PROJECT_ID: 'bsdc-bd',
    FB_CLIENT_EMAIL: 'push@bsdc-bd.iam.gserviceaccount.com',
    FB_PRIVATE_KEY: testPem,
    SITE_URL: 'https://www.bsdc.info.bd',
    ...overrides,
  };
}

beforeEach(async () => {
  clearFcmTokenCache();
  if (testPem === '') {
    const generated = await rsaKeyPair();
    testPem = generated.pem;
    testPublicKey = generated.publicKey;
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FCM configuration', () => {
  it('reads credentials from FIREBASE_SERVICE_ACCOUNT_BSDC_BD JSON or split FB_* fields', () => {
    const fromJson = fcmCredentials({
      ...baseEnv(),
      FB_PROJECT_ID: '',
      FIREBASE_SERVICE_ACCOUNT_BSDC_BD: JSON.stringify({
        project_id: 'bsdc-bd',
        client_email: 'svc@bsdc-bd.iam.gserviceaccount.com',
        private_key: testPem,
      }),
    });
    expect(fromJson).toMatchObject({
      projectId: 'bsdc-bd',
      clientEmail: 'svc@bsdc-bd.iam.gserviceaccount.com',
    });

    const fromSplit = fcmCredentials(baseEnv());
    expect(fromSplit).toMatchObject({
      projectId: 'bsdc-bd',
      clientEmail: 'push@bsdc-bd.iam.gserviceaccount.com',
    });

    expect(
      fcmCredentials({
        ...baseEnv(),
        FB_PROJECT_ID: '',
        FB_CLIENT_EMAIL: '',
        FB_PRIVATE_KEY: '',
      }),
    ).toBeNull();
  });

  it('normalises siteOrigin to https://www.bsdc.info.bd when unset or invalid', () => {
    expect(siteOrigin(undefined)).toBe('https://www.bsdc.info.bd');
    expect(siteOrigin('http://insecure.test')).toBe('https://www.bsdc.info.bd');
    expect(siteOrigin('https://www.bsdc.info.bd/')).toBe('https://www.bsdc.info.bd');
  });
});

describe('FCM HTTP v1 delivery', () => {
  it('signs a valid RS256 OAuth2 assertion and caches the exchanged access token', async () => {
    let exchangeCalls = 0;
    let capturedAssertion = '';
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      exchangeCalls += 1;
      const body = init?.body as URLSearchParams;
      capturedAssertion = body.get('assertion') ?? '';
      return new Response(JSON.stringify({ access_token: 'fcm-access-1' }), { status: 200 });
    }) as unknown as typeof fetch;

    const creds = fcmCredentials(baseEnv())!;
    const t1 = await getFcmAccessToken(creds, fetcher, 1_700_000_000_000);
    const t2 = await getFcmAccessToken(creds, fetcher, 1_700_000_060_000);
    expect(t1).toBe('fcm-access-1');
    expect(t2).toBe('fcm-access-1');
    expect(exchangeCalls).toBe(1);

    const [header, payload, signature] = capturedAssertion.split('.');
    const sigBytes = base64UrlToBytes(signature!);
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      testPublicKey,
      sigBytes,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(ok).toBe(true);
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload!))) as {
      scope?: string;
    };
    expect(decoded.scope).toBe('https://www.googleapis.com/auth/firebase.messaging');
  });

  it('classifies FCM HTTP v1 status and error bodies accurately', () => {
    expect(classifyFcmError(200, '{}')).toBe('sent');
    expect(classifyFcmError(410, '')).toBe('dead');
    expect(classifyFcmError(404, '{"error":{"status":"NOT_FOUND"}}')).toBe('dead');
    expect(classifyFcmError(400, '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}')).toBe(
      'dead',
    );
    expect(
      classifyFcmError(
        400,
        '{"error":{"status":"INVALID_ARGUMENT","message":"registration token"}}',
      ),
    ).toBe('invalid');
    expect(classifyFcmError(401, '')).toBe('unauthorized');
    expect(classifyFcmError(403, '')).toBe('unauthorized');
    expect(classifyFcmError(429, '')).toBe('retry');
    expect(classifyFcmError(503, '')).toBe('retry');
  });

  it('posts pure data-only HIGH-priority FCM v1 message payload for Android devices', async () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ name: 'projects/bsdc-bd/messages/1' }), { status: 200 });
    }) as unknown as typeof fetch;

    const outcome = await sendFcmNotification({
      credentials: fcmCredentials(baseEnv())!,
      token: 'fcm-token-0123456789abcdefghijk',
      platform: 'android',
      words: {
        title: 'Rafiq · BSDC',
        body: 'Hello world',
        url: '/messages/c1',
        tag: 'bsdc-message-c1',
        topic: 'c-c1',
        kind: 'message',
        conversationId: 'c1',
      },
      siteUrl: 'https://www.bsdc.info.bd',
      urgency: 'normal',
      notificationId: 'notif-1',
      actorName: 'Rafiq',
      accessToken: 'cached-token',
      fetcher,
    });

    expect(outcome).toBe('sent');
    expect(sent[0]?.url).toBe('https://fcm.googleapis.com/v1/projects/bsdc-bd/messages:send');
    const msg = sent[0]?.body['message'] as Record<string, unknown>;
    expect(msg['token']).toBe('fcm-token-0123456789abcdefghijk');
    // Must omit top-level notification & android.notification so Android invokes onMessageReceived when killed/locked
    expect(msg['notification']).toBeUndefined();
    expect(msg['webpush']).toBeUndefined();
    const androidCfg = msg['android'] as {
      priority?: string;
      ttl?: string;
      direct_boot_ok?: boolean;
      notification?: unknown;
    };
    expect(androidCfg.priority).toBe('HIGH');
    expect(androidCfg.ttl).toBe('86400s');
    expect(androidCfg.direct_boot_ok).toBe(true);
    expect(androidCfg.notification).toBeUndefined();

    const data = msg['data'] as Record<string, string>;
    expect(data['path']).toBe('/messages/c1');
    expect(data['kind']).toBe('message');
    expect(data['conversation_id']).toBe('c1');
    expect(data['channel_id']).toBe('bsdc_messenger');
    expect(data['notification_id']).toBe('notif-1');
    expect(resolveAndroidChannelId({ tag: 'bsdc-comment-p1', url: '/p/p1' })).toBe('bsdc_social');
    expect(resolveAndroidChannelId({ tag: 'bsdc-feedback-p1', url: '/p/p1' })).toBe('bsdc_social');
    expect(resolveAndroidChannelId({ tag: 'bsdc-order-o1', url: '/orders/o1' })).toBe(
      'bsdc_orders',
    );
    expect(resolveAndroidChannelId({ tag: 'bsdc-certificate-c1', url: '/certificates' })).toBe(
      'bsdc_verify_alerts',
    );
    expect(resolveAndroidChannelId({ tag: 'bsdc-summary', url: '/notifications' })).toBe(
      'bsdc_general',
    );
    expect(resolveAndroidChannelId({ tag: 'bsdc-notice_reminder-n1', url: '/streak' })).toBe(
      'bsdc_general',
    );
    expect(
      resolveAndroidChannelId({ kind: 'notice_reminder', tag: 'legacy', url: '/streak' }),
    ).toBe('bsdc_general');
  });

  it.each(['message', 'group_message', 'reaction_message', 'read_receipt'])(
    'routes the %s kind to the messenger channel even without a messenger URL',
    (kind) => {
      expect(resolveAndroidChannelId({ tag: `bsdc-${kind}-c1`, url: '/notifications' })).toBe(
        'bsdc_messenger',
      );
    },
  );

  it('marks only a brand-new order for the Android looping alarm', async () => {
    const sent: Record<string, unknown>[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const base = {
      credentials: fcmCredentials(baseEnv())!,
      token: 'fcm-token-0123456789abcdefghijk',
      platform: 'android' as const,
      siteUrl: 'https://www.bsdc.info.bd',
      urgency: 'normal' as const,
      accessToken: 'cached-token',
      fetcher,
    };
    const alarmWords = {
      title: 'Order BSDC-1 · New',
      body: 'Order BSDC-1 · Placed',
      url: '/vendor/console?alarm=new',
      tag: 'bsdc-order-n1',
      topic: 'n-n1',
      kind: 'order' as const,
    };
    await sendFcmNotification({ ...base, words: alarmWords });
    await sendFcmNotification({
      ...base,
      words: { ...alarmWords, url: '/vendor/console', tag: 'bsdc-order-n2', topic: 'n-n2' },
    });
    await sendFcmNotification({
      ...base,
      platform: 'web',
      words: { ...alarmWords, tag: 'bsdc-order-n3', topic: 'n-n3' },
    });

    const data = (index: number) =>
      (sent[index]?.['message'] as Record<string, unknown>)['data'] as Record<string, string>;
    expect(data(0)['alarm']).toBe('order_loop');
    expect(data(1)['alarm']).toBeUndefined();
    expect(data(2)['alarm']).toBeUndefined();

    expect(isNewOrderAlarm({ kind: 'order', url: '/vendor/console?alarm=new' })).toBe(true);
    expect(isNewOrderAlarm({ kind: 'message', url: '/vendor/console?alarm=new' })).toBe(false);
    expect(isNewOrderAlarm({ kind: 'order', url: '/vendor/console?alarm=newer' })).toBe(false);
    expect(isNewOrderAlarm({ kind: 'order', url: '/vendor/console' })).toBe(false);
  });

  it('posts a pure data-only Web Push message for web FCM registrations', async () => {
    const sent: { body: Record<string, unknown> }[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      return new Response(JSON.stringify({ name: 'projects/bsdc-bd/messages/2' }), { status: 200 });
    }) as unknown as typeof fetch;

    const outcome = await sendFcmNotification({
      credentials: fcmCredentials(baseEnv())!,
      token: 'web-fcm-token-0123456789abcdefghijk',
      platform: 'web',
      words: {
        title: 'New message · BSDC',
        body: 'Ping',
        url: '/messages/c1',
        tag: 'bsdc-message-c1',
        topic: 'c-c1',
        kind: 'message',
      },
      siteUrl: 'https://www.bsdc.info.bd',
      urgency: 'high',
      accessToken: 'cached-token',
      fetcher,
    });

    expect(outcome).toBe('sent');
    const msg = sent[0]?.body['message'] as Record<string, unknown>;
    // 100% data-only: no notification block on any platform, including web.
    expect(msg['notification']).toBeUndefined();
    expect(msg['apns']).toBeUndefined();
    expect(msg['webpush']).toMatchObject({
      headers: { Urgency: 'high', TTL: '86400', Topic: 'c-c1' },
    });
    expect((msg['webpush'] as { fcm_options?: { link?: string } }).fcm_options?.link).toBe(
      'https://www.bsdc.info.bd/messages/c1',
    );
    expect((msg['webpush'] as { notification?: unknown }).notification).toBeUndefined();
    const data = msg['data'] as Record<string, string>;
    expect(data['kind']).toBe('message');
    expect(data['type']).toBe('message');
    expect(data['worker_source']).toBe('msg-worker');
    expect(data['title']).toBe('New message · BSDC');
    expect(data['body']).toBe('Ping');
    expect(data['deep_link']).toBe('/messages/c1');
    expect(data['channel_id']).toBe('bsdc_messenger');
    expect(data['collapse_key']).toBe('c-c1');
    expect(data['timestamp']).toMatch(/^\d{13}$/);
    expect(JSON.parse(data['metadata_json'] ?? '{}')).toMatchObject({ kind: 'message' });
  });

  it('keeps distinct topics separate up to 4 threads and summarises at 5+ while keeping new-order alarms isolated', () => {
    const mkRow = (id: string, kind: string, extra: Record<string, string | null> = {}) => ({
      notification_id: id,
      kind,
      actor_name: 'Karim',
      body: 'Check this out',
      url: extra['url'] ?? `/p/${id}`,
      conversation_id: extra['conversation_id'] ?? null,
      post_id: extra['post_id'] ?? null,
    });
    const separate = planDeviceDeliveries(
      [
        mkRow('n1', 'message', { conversation_id: 'c1', url: '/messages/c1' }),
        mkRow('n2', 'comment', { post_id: 'p1', url: '/p/p1' }),
      ],
      'en',
    );
    expect(separate).toHaveLength(2);
    expect(separate[0]?.words.url).toBe('/messages/c1');
    expect(separate[0]?.words.kind).toBe('message');
    expect(separate[1]?.words.url).toBe('/p/p1');

    const summarised = planDeviceDeliveries(
      [
        mkRow('n1', 'message', { conversation_id: 'c1', url: '/messages/c1' }),
        mkRow('n2', 'comment', { post_id: 'p1', url: '/p/p1' }),
        mkRow('n3', 'reaction', { post_id: 'p2', url: '/p/p2' }),
        mkRow('n4', 'follow', { url: '/u/karim' }),
        mkRow('n5', 'order', { url: '/orders/o1' }),
      ],
      'en',
    );
    expect(summarised).toHaveLength(1);
    expect(summarised[0]?.words.tag).toBe('bsdc-summary');

    const withAlarm = planDeviceDeliveries(
      [
        mkRow('n1', 'message', { conversation_id: 'c1', url: '/messages/c1' }),
        mkRow('n2', 'comment', { post_id: 'p1', url: '/p/p1' }),
        mkRow('n3', 'reaction', { post_id: 'p2', url: '/p/p2' }),
        mkRow('n4', 'follow', { url: '/u/karim' }),
        mkRow('n5', 'bookmark', { post_id: 'p3', url: '/p/p3' }),
        mkRow('n6', 'order', { url: '/vendor/console?alarm=new' }),
      ],
      'en',
    );
    expect(withAlarm).toHaveLength(2);
    expect(withAlarm[0]?.words.url).toBe('/vendor/console?alarm=new');
    expect(withAlarm[0]?.words.kind).toBe('order');
    expect(withAlarm[1]?.words.tag).toBe('bsdc-summary');
  });

  it('delivers pending FCM devices end-to-end inside run /health even without VAPID', async () => {
    const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
    const fcmCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/')) {
          const name = url.split('/rest/v1/rpc/')[1] ?? '';
          const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          rpcCalls.push({ name, args });
          if (name === 'fcm_pending_devices') {
            return new Response(
              JSON.stringify([
                {
                  notification_id: '00000000-0000-0000-0000-000000000099',
                  uid: 'u1',
                  token: 'fcm-token-long-enough-1234567890',
                  platform: 'web',
                  language: 'en',
                  kind: 'message',
                  body: 'Hi there',
                  actor_name: 'Karim',
                  actor_avatar: '',
                  url: '/messages/c1',
                  post_id: null,
                  conversation_id: 'c1',
                  created_at: new Date().toISOString(),
                },
              ]),
              { status: 200 },
            );
          }
          if (name === 'fcm_mark_devices') return new Response(JSON.stringify(1), { status: 200 });
          return new Response('null', { status: 200 });
        }
        if (url.includes('fcm.googleapis.com/v1/')) {
          fcmCalls.push(url);
          return new Response(JSON.stringify({ name: 'msg-1' }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const health = await worker.fetch(new Request('https://push.test/health'), baseEnv());
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toMatchObject({
      status: 'ok',
      vapid: false,
      fcm: true,
    });

    const runRes = await worker.fetch(
      new Request('https://push.test/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${'a'.repeat(48)}` },
      }),
      baseEnv(),
    );
    expect(runRes.status).toBe(200);
    await expect(runRes.json()).resolves.toMatchObject({ sent: 1, marked: 1 });
    expect(fcmCalls).toHaveLength(1);
    expect(rpcCalls.find((c) => c.name === 'fcm_mark_devices')?.args['p_ids']).toEqual([
      '00000000-0000-0000-0000-000000000099',
    ]);
  });
});

void bytesToBase64Url;
