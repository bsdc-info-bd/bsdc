import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fcmCredentials, type Env } from './env';
import {
  FCM_DATA_KEYS,
  buildFcmMessage,
  buildFlatPushData,
  clearFcmTokenCache,
  getFcmAccessToken,
  isEphemeralPush,
  sanitizeCollapseKey,
  sendFcmBatch,
  sendFcmNotification,
  tokenCacheFromEnv,
  workerSourceFor,
  type TokenCache,
} from './fcm';
import { backoffDelayMs, retryAfterSeconds, withRetry } from './retry';
import { bytesToBase64 } from './crypto';

async function rsaPem(): Promise<string> {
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
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;
}

let pem = '';

function baseEnv(overrides: Partial<Env> = {}): Env {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_test',
    PUSH_FLUSH_SECRET: 'a'.repeat(48),
    FB_PROJECT_ID: 'bsdc-bd',
    FB_CLIENT_EMAIL: 'push@bsdc-bd.iam.gserviceaccount.com',
    FB_PRIVATE_KEY: pem,
    SITE_URL: 'https://www.bsdc.info.bd',
    ...overrides,
  };
}

const words = {
  title: 'Rafiq · BSDC',
  body: 'Hello',
  url: '/messages/c1',
  tag: 'bsdc-message-c-c1',
  topic: 'c-c1',
  kind: 'message' as const,
  conversationId: 'c1',
};

beforeEach(async () => {
  clearFcmTokenCache();
  if (pem === '') pem = await rsaPem();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the flat data-only schema', () => {
  it('writes every schema key as a string on all platforms, with no notification block', () => {
    const request = {
      credentials: fcmCredentials(baseEnv())!,
      token: 'token-0123456789abcdefghijklmnop',
      platform: 'android' as const,
      words,
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 'cached-token',
      now: 1_700_000_000_000,
    };
    const { message, data } = buildFcmMessage(request);
    for (const key of FCM_DATA_KEYS) {
      expect(typeof data[key]).toBe('string');
      expect(data[key]).not.toBeUndefined();
    }
    expect(data['type']).toBe('message');
    expect(data['worker_source']).toBe('msg-worker');
    expect(data['deep_link']).toBe('/messages/c1');
    expect(data['collapse_key']).toBe('c-c1');
    expect(data['timestamp']).toBe('1700000000000');
    expect(JSON.parse(data['metadata_json'] ?? '{}')).toMatchObject({
      kind: 'message',
      conversation_id: 'c1',
    });
    // Legacy keys stay so installed clients keep working.
    expect(data['url']).toBe('/messages/c1');
    expect(data['path']).toBe('/messages/c1');
    expect(data['kind']).toBe('message');
    expect(data['sent_at']).toBe('1700000000000');
    expect(data['channel_id']).toBe('bsdc_messenger');
    expect(message['notification']).toBeUndefined();
    expect((message['android'] as { notification?: unknown }).notification).toBeUndefined();
  });

  it('honours deep_link and metadata for web, android and ios with a collapse key', () => {
    const credentials = fcmCredentials(baseEnv())!;
    for (const platform of ['web', 'android', 'ios'] as const) {
      const { message, data } = buildFcmMessage({
        credentials,
        token: 'token-0123456789abcdefghijklmnop',
        platform,
        words: { ...words, title: 'A', body: 'B' },
        siteUrl: 'https://www.bsdc.info.bd',
        accessToken: 't',
        now: 1_700_000_000_000,
      });
      expect(data['deep_link']).toBe('/messages/c1');
      expect(message['notification']).toBeUndefined();
      if (platform === 'android') {
        expect((message['android'] as { collapse_key?: string }).collapse_key).toBe('c-c1');
      }
      if (platform === 'web') {
        expect((message['webpush'] as { headers: Record<string, string> }).headers).toMatchObject({
          Urgency: 'high',
          TTL: '86400',
          Topic: 'c-c1',
        });
      }
      if (platform === 'ios') {
        expect((message['apns'] as { headers: Record<string, string> }).headers).toMatchObject({
          'apns-priority': '10',
          'apns-push-type': 'background',
        });
      }
    }
  });

  it('sanitises collapse keys and rounds the type/channel for a summary', () => {
    expect(sanitizeCollapseKey('c-abc/def:ghi')).toBe('c-abcdefghi');
    expect(sanitizeCollapseKey('x'.repeat(64))).toHaveLength(32);
    const data = buildFlatPushData({
      credentials: fcmCredentials(baseEnv())!,
      token: 't',
      platform: 'android',
      words: {
        title: 'n',
        body: 'b',
        url: '/notifications',
        tag: 'bsdc-summary',
        topic: 'bsdc-summary',
      },
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
    });
    expect(data['channel_id']).toBe('bsdc_general');
    expect(data['worker_source']).toBe('push-worker');
    expect(workerSourceFor({ kind: 'comment', url: '/p/x', digest: true })).toBe('digest-worker');
    expect(workerSourceFor({ kind: 'comment', url: '/p/x' })).toBe('push-worker');
    expect(workerSourceFor(words)).toBe('msg-worker');
  });

  it('marks call rings ephemeral with ttl 0s and keeps the rest persistent at 86400s', () => {
    expect(isEphemeralPush({ kind: 'call', url: '/messages/c1', tag: 'bsdc-call-1' })).toBe(true);
    expect(isEphemeralPush({ kind: 'message', url: '/calls/ring?x=1', tag: 'bsdc-call-1' })).toBe(
      true,
    );
    expect(isEphemeralPush(words)).toBe(false);

    const credentials = fcmCredentials(baseEnv())!;
    const ring = buildFcmMessage({
      credentials,
      token: 't',
      platform: 'android',
      words: {
        title: 'Rafiq is calling',
        body: 'Incoming call',
        url: '/calls/ring',
        tag: 'bsdc-call-r1',
        topic: 'call-r1',
        kind: 'call',
      },
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
    });
    expect((ring.message['android'] as { ttl?: string }).ttl).toBe('0s');
    expect(ring.data['worker_source']).toBe('push-worker');

    const persistent = buildFcmMessage({
      credentials,
      token: 't',
      platform: 'android',
      words,
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
    });
    expect((persistent.message['android'] as { ttl?: string }).ttl).toBe('86400s');
  });
});

describe('backoff with jitter', () => {
  it('grows exponentially, caps, and honours Retry-After', () => {
    const random = () => 1;
    expect(backoffDelayMs(0, { random })).toBe(250);
    expect(backoffDelayMs(1, { random })).toBe(500);
    expect(backoffDelayMs(2, { random })).toBe(1000);
    expect(backoffDelayMs(10, { random })).toBe(4000);
    expect(backoffDelayMs(0, { random: () => 0 })).toBe(125);
    expect(backoffDelayMs(2, { random, retryAfterSeconds: 1 })).toBe(1000);
    expect(backoffDelayMs(2, { random, retryAfterSeconds: 60 })).toBe(4000);
    expect(retryAfterSeconds('3')).toBe(3);
    expect(retryAfterSeconds('Wed, 21 Oct 2015 07:28:00 GMT')).toBeNull();
    expect(retryAfterSeconds(null)).toBeNull();
  });

  it('retries only retryable answers and returns the last value', async () => {
    const waits: number[] = [];
    let calls = 0;
    const value = await withRetry(
      async () => {
        calls += 1;
        return { value: calls, retryable: calls < 3 };
      },
      { attempts: 3, random: () => 1, wait: async (ms) => void waits.push(ms) },
    );
    expect(value).toBe(3);
    expect(calls).toBe(3);
    expect(waits).toEqual([250, 500]);

    let immediate = 0;
    const first = await withRetry(
      async () => {
        immediate += 1;
        return { value: 'sent', retryable: false };
      },
      { wait: async () => undefined },
    );
    expect(first).toBe('sent');
    expect(immediate).toBe(1);
  });

  it('retries a 429 and a 503 with backoff, then succeeds', async () => {
    const waits: number[] = [];
    const statuses = [429, 503, 200];
    const fetcher = vi.fn(async () => {
      const status = statuses.shift() ?? 200;
      return new Response(status === 200 ? '{}' : '{"error":{"status":"UNAVAILABLE"}}', {
        status,
        headers: status === 429 ? { 'retry-after': '1' } : {},
      });
    }) as unknown as typeof fetch;

    const outcome = await sendFcmNotification({
      credentials: fcmCredentials(baseEnv())!,
      token: 'token-0123456789abcdefghijklmnop',
      platform: 'android',
      words,
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
      fetcher,
      now: 1_700_000_000_000,
      retry: {
        baseDelayMs: 10,
        maxDelayMs: 40,
        jitter: 0,
        wait: async (ms) => void waits.push(ms),
      },
    });
    expect(outcome).toBe('sent');
    expect(fetcher).toHaveBeenCalledTimes(3);
    // First wait honours Retry-After (1s); second is the exponential base.
    expect(waits[0]).toBe(40);
    expect(waits[1]).toBe(20);
  });

  it('returns retry after the attempts are exhausted and never marks a 429 dead', async () => {
    const fetcher = vi.fn(
      async () => new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 429 }),
    ) as unknown as typeof fetch;
    const outcome = await sendFcmNotification({
      credentials: fcmCredentials(baseEnv())!,
      token: 'token-0123456789abcdefghijklmnop',
      platform: 'android',
      words,
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
      fetcher,
      retry: { attempts: 3, baseDelayMs: 1, jitter: 0, wait: async () => undefined },
    });
    expect(outcome).toBe('retry');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('the OAuth2 token cache', () => {
  it('reuses a token cached in an external store without exchanging again', async () => {
    const store = new Map<string, string>();
    const kv = {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      put: vi.fn(async (key: string, value: string) => void store.set(key, value)),
    } as unknown as KVNamespace;
    const cache = tokenCacheFromEnv({ PUSH_TOKEN_CACHE: kv });
    expect(cache).not.toBeNull();

    const creds = fcmCredentials(baseEnv())!;
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ access_token: 'shared-token' }), { status: 200 }),
    ) as unknown as typeof fetch;

    const first = await getFcmAccessToken(creds, fetcher, 1_700_000_000_000, cache);
    expect(first).toBe('shared-token');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(kv.put).toHaveBeenCalledTimes(1);

    // A cold isolate: module memory is empty, the KV copy survives.
    clearFcmTokenCache();
    const second = await getFcmAccessToken(creds, fetcher, 1_700_000_060_000, cache);
    expect(second).toBe('shared-token');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('is null when neither KV nor the Cache API exists, and ignores a corrupt cache row', async () => {
    expect(tokenCacheFromEnv({})).toBeNull();
    const kv = {
      get: vi.fn(async () => JSON.stringify({ token: 7, expiresAt: 'never' })),
      put: vi.fn(async () => undefined),
    } as unknown as KVNamespace;
    const cache = tokenCacheFromEnv({ PUSH_TOKEN_CACHE: kv }) as TokenCache;
    expect(await cache.get('k')).toBeNull();

    const failing = {
      get: vi.fn(async () => {
        throw new Error('kv down');
      }),
      put: vi.fn(async () => undefined),
    } as unknown as KVNamespace;
    const degraded = tokenCacheFromEnv({ PUSH_TOKEN_CACHE: failing }) as TokenCache;
    expect(await degraded.get('k')).toBeNull();
  });
});

describe('batch dispatch', () => {
  it('sends every message, keeps input order, and stops a dead token’s remaining plans', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        message: { token: string };
      };
      calls.push(body.message.token);
      if (body.message.token === 'dead-token-000000000000000000') {
        return new Response('{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}', {
          status: 404,
        });
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const credentials = fcmCredentials(baseEnv())!;
    const base = {
      credentials,
      platform: 'android' as const,
      siteUrl: 'https://www.bsdc.info.bd',
      accessToken: 't',
      fetcher,
    };
    const outcomes = await sendFcmBatch(
      [
        {
          ...base,
          token: 'ok-token-00000000000000000000',
          words,
          group: 'ok-token-00000000000000000000',
        },
        {
          ...base,
          token: 'ok-token-00000000000000000000',
          words: { ...words, tag: 'bsdc-message-c2', topic: 'c-c2' },
          group: 'ok-token-00000000000000000000',
        },
        {
          ...base,
          token: 'dead-token-000000000000000000',
          words,
          group: 'dead-token-000000000000000000',
        },
        {
          ...base,
          token: 'dead-token-000000000000000000',
          words: { ...words, tag: 'bsdc-message-c3', topic: 'c-c3' },
          group: 'dead-token-000000000000000000',
        },
        { ...base, token: 'third-token-0000000000000000', words },
      ],
      { concurrency: 2 },
    );
    expect(outcomes).toEqual(['sent', 'sent', 'dead', null, 'sent']);
    expect(calls.filter((token) => token === 'dead-token-000000000000000000')).toHaveLength(1);
  });
});
