/**
 * The FCM signer and the send policy.
 *
 * The signer signs a real RS256 assertion with a real key generated here, because
 * the whole failure mode of this code is "the JWT looks fine and Google rejects
 * it". A mocked signature would test nothing.
 *
 * The send policy is where the brief's two sentences live — "3× exponential
 * backoff" and "`registration-token-not-registered` → delete token" — and both
 * have an edge that costs money or time if it is wrong:
 *
 *   * retrying a permanent 400 three times wastes a Worker's second;
 *   * *not* deleting an unregistered token means the same dead token is retried at
 *     every push until someone notices, and the fleet's delivery rate reads 60% when
 *     the installed base is fine.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASSERTION_TTL_SECONDS,
  EXPIRY_MARGIN_MS,
  FCM_SCOPE,
  TOKEN_ENDPOINT,
  createFcmSigner,
  normalisePem,
  pemToPkcs8,
  type ServiceAccount,
} from '../src/fcm.js';
import {
  NOTIFICATION_TYPES,
  androidPriorityFor,
  buildMessage,
  classifyError,
  isNotificationType,
  sendMessage,
  ttlSecondsFor,
} from '../src/fcm-send.js';
import { decodeHeader } from '../src/jwt.js';

/* ------------------------------------------------------------------------- */
/* A real service-account key pair                                            */
/* ------------------------------------------------------------------------- */

let keyPair: CryptoKeyPair | null = null;
let pem: string | null = null;

async function testAccount(): Promise<ServiceAccount> {
  if (keyPair === null || pem === null) {
    // The `generateKey` overload that takes an algorithm name returns
    // `CryptoKeyPair | CryptoKey`. The usages make it a pair; narrowing by the
    // presence of `privateKey` is honest, a cast would hide a real shape change.
    const generated = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    if (!('privateKey' in generated)) throw new Error('expected an RSA key pair');
    keyPair = generated;
    const exported = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    // `exportKey` is typed `ArrayBuffer | JsonWebKey` because it is overloaded on
    // 'jwk'; 'pkcs8' always yields bytes.
    const bytes = new Uint8Array(exported as ArrayBuffer);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const body = btoa(binary).replace(/(.{64})/g, '$1\n');
    pem = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
  }
  return { clientEmail: 'fcm@undal-test.iam.gserviceaccount.com', privateKey: pem, projectId: 'undal-test' };
}

function decodeJsonPart(part: string): Record<string, unknown> {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* PEM handling                                                               */
/* ------------------------------------------------------------------------- */

describe('reading the private key', () => {
  it('accepts the escaped newlines a GitHub Actions secret forces on you', async () => {
    // This is the single most common way this code fails in production: the key
    // works locally and not in CI, because the secret holds literal \n.
    const account = await testAccount();
    const escaped = account.privateKey.replace(/\n/g, '\\n');
    expect(normalisePem(escaped)).toContain('\n');
    expect(normalisePem(escaped)).toBe(normalisePem(account.privateKey));
  });

  it('decodes the PEM body to bytes', async () => {
    const account = await testAccount();
    const bytes = pemToPkcs8(account.privateKey);
    expect(bytes.byteLength).toBeGreaterThan(1000);
  });

  it('refuses an empty key rather than signing with nothing', () => {
    expect(() => pemToPkcs8('-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----')).toThrow(
      /empty after PEM parsing/,
    );
  });
});

/* ------------------------------------------------------------------------- */
/* The assertion                                                              */
/* ------------------------------------------------------------------------- */

describe('the service-account assertion', () => {
  it('carries the three claims Google checks', async () => {
    const account = await testAccount();
    const signer = createFcmSigner({ account, now: () => 1_800_000_000_000 });
    const jwt = await signer.assertion(1_800_000_000_000);
    const payload = decodeJsonPart(jwt.split('.')[1] as string);

    expect(payload['iss']).toBe(account.clientEmail);
    expect(payload['scope']).toBe(FCM_SCOPE);
    expect(payload['aud']).toBe(TOKEN_ENDPOINT);
    expect(payload['exp']).toBe(Math.floor(1_800_000_000_000 / 1000) + ASSERTION_TTL_SECONDS);
  });

  it('dates `iat` a minute in the past, so a fast clock is not a 400', async () => {
    const account = await testAccount();
    const signer = createFcmSigner({ account, now: () => 1_800_000_000_000 });
    const jwt = await signer.assertion(1_800_000_000_000);
    const payload = decodeJsonPart(jwt.split('.')[1] as string);
    expect(payload['iat']).toBe(Math.floor(1_800_000_000_000 / 1000) - 60);
  });

  it('signs with RS256 and a real signature', async () => {
    const account = await testAccount();
    const signer = createFcmSigner({ account, now: () => 1_800_000_000_000 });
    const jwt = await signer.assertion(1_800_000_000_000);

    expect(decodeHeader(jwt)['alg']).toBe('RS256');

    const [header, payload, signature] = jwt.split('.') as [string, string, string];
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      (keyPair as CryptoKeyPair).publicKey,
      Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(verified).toBe(true);
  });

  it('narrows the scope: this key cannot touch a storage bucket', async () => {
    const account = await testAccount();
    const signer = createFcmSigner({ account, now: () => 1_800_000_000_000 });
    const jwt = await signer.assertion(1_800_000_000_000);
    const payload = decodeJsonPart(jwt.split('.')[1] as string);
    expect(payload['scope']).toBe('https://www.googleapis.com/auth/firebase.messaging');
    expect(String(payload['scope'])).not.toContain('cloud-platform');
  });
});

/* ------------------------------------------------------------------------- */
/* The token cache                                                            */
/* ------------------------------------------------------------------------- */

describe('caching the access token', () => {
  it('buys one token for many sends, not one per send', async () => {
    const account = await testAccount();
    let clock = 1_800_000_000_000;
    const fetchToken = vi.fn(async () => ({ access_token: 'ya29.one', expires_in: 3600, token_type: 'Bearer' }));
    const signer = createFcmSigner({ account, fetchToken, now: () => clock });

    const first = await signer.accessToken();
    clock += 1_000;
    const second = await signer.accessToken();

    expect(first.token).toBe('ya29.one');
    expect(second.token).toBe('ya29.one');
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it('renews before the stated expiry, not at it', async () => {
    const account = await testAccount();
    let clock = 1_800_000_000_000;
    let issued = 0;
    const fetchToken = vi.fn(async () => ({
      access_token: `ya29.${++issued}`,
      expires_in: 3600,
      token_type: 'Bearer',
    }));
    const signer = createFcmSigner({ account, fetchToken, now: () => clock });

    const first = await signer.accessToken();
    expect(first.expiresAt).toBe(clock + 3600_000 - EXPIRY_MARGIN_MS);

    // One millisecond before the buffer expires: still the same token.
    clock = first.expiresAt - 1;
    expect((await signer.accessToken()).token).toBe('ya29.1');

    // At the buffer's edge: renewed, five minutes before Google would refuse it.
    clock = first.expiresAt;
    expect((await signer.accessToken()).token).toBe('ya29.2');
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it('collapses a burst into one token request', async () => {
    const account = await testAccount();
    const fetchToken = vi.fn(
      async () =>
        new Promise<{ access_token: string; expires_in: number; token_type: string }>((resolve) =>
          setTimeout(() => resolve({ access_token: 'ya29.burst', expires_in: 3600, token_type: 'Bearer' }), 5),
        ),
    );
    const signer = createFcmSigner({ account, fetchToken, now: () => 1_800_000_000_000 });

    const ten = await Promise.all(Array.from({ length: 10 }, () => signer.accessToken()));
    expect(ten.every((token) => token.token === 'ya29.burst')).toBe(true);
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it('drops the cache on invalidate, so a 401 can be recovered', async () => {
    const account = await testAccount();
    let issued = 0;
    const fetchToken = vi.fn(async () => ({
      access_token: `ya29.${++issued}`,
      expires_in: 3600,
      token_type: 'Bearer',
    }));
    const signer = createFcmSigner({ account, fetchToken, now: () => 1_800_000_000_000 });

    await signer.accessToken();
    signer.invalidate();
    expect((await signer.accessToken()).token).toBe('ya29.2');
  });

  it('surfaces a token-exchange failure instead of sending unauthenticated', async () => {
    const account = await testAccount();
    const signer = createFcmSigner({
      account,
      fetchToken: async () => {
        throw new Error('invalid_grant');
      },
      now: () => 1_800_000_000_000,
    });
    await expect(signer.accessToken()).rejects.toThrow(/invalid_grant/);
  });
});

/* ------------------------------------------------------------------------- */
/* The message                                                                */
/* ------------------------------------------------------------------------- */

describe('the message shape', () => {
  it('never carries a top-level `notification` block', () => {
    // The brief is absolute, and the reason is practical: an OS-rendered banner
    // for an order a vendor cannot act on is worse than no banner.
    //
    // R32 added `android.notification.channel_id`, which is a *different* thing: it is
    // the Android channel, and it is only a routing hint. The check is therefore on the
    // top-level key the OS renders, not on the substring — the substring assertion this
    // replaces would now fail for a message that is still correctly data-only.
    const message = buildMessage({ token: 't', type: 'dispatch_offer', data: { orderId: 'o1' } });
    expect(message.message).not.toHaveProperty('notification');
    expect(message.message.data).toEqual({
      orderId: 'o1',
      type: 'dispatch_offer',
      channelId: 'dispatch',
    });
  });

  it('always carries the type inside the data payload', () => {
    const message = buildMessage({ token: 't', type: 'delivered', data: { orderId: 'o1' } });
    expect(message.message.data).toEqual({
      orderId: 'o1',
      type: 'delivered',
      channelId: 'order_updates',
    });
  });

  it('uses high priority for anything with a clock on it', () => {
    expect(androidPriorityFor('dispatch_offer')).toBe('high');
    expect(androidPriorityFor('checkin_prompt')).toBe('high');
    expect(androidPriorityFor('cancelled')).toBe('high');
    expect(androidPriorityFor('invoice_ready')).toBe('normal');
    expect(androidPriorityFor('kyc_decision')).toBe('normal');
  });

  it('expires a dispatch offer in 60 s, because a late offer is a 409', () => {
    expect(ttlSecondsFor('dispatch_offer')).toBe(60);
    expect(ttlSecondsFor('cancelled')).toBe(600);
    expect(ttlSecondsFor('delivered')).toBe(3600);
    const message = buildMessage({ token: 't', type: 'dispatch_offer', data: {} });
    expect(message.message.android.ttl).toBe('60s');
  });

  it('tells iOS this is a background message, not a banner', () => {
    const message = buildMessage({ token: 't', type: 'rider_assigned', data: {} });
    expect(message.message.apns.headers['apns-push-type']).toBe('background');
    expect(message.message.apns.payload.aps['content-available']).toBe(1);
    expect(message.message.apns.headers['apns-priority']).toBe('10');
  });

  it('accepts exactly the thirteen types the brief lists', () => {
    expect(NOTIFICATION_TYPES).toHaveLength(13);
    for (const type of NOTIFICATION_TYPES) expect(isNotificationType(type)).toBe(true);
    expect(isNotificationType('promo_push')).toBe(false);
    expect(isNotificationType('')).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* Classifying failures                                                       */
/* ------------------------------------------------------------------------- */

describe('classifying a failure', () => {
  it('reads UNREGISTERED out of the body, where FCM actually puts it', () => {
    const body = JSON.stringify({
      error: {
        code: 404,
        status: 'NOT_FOUND',
        details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
      },
    });
    expect(classifyError(404, body).status).toBe('unregistered');
  });

  it('treats a bare 404 as unregistered — a token that does not exist', () => {
    expect(classifyError(404, '{}').status).toBe('unregistered');
  });

  it('retries a 503 and a 429', () => {
    expect(classifyError(503, '{}')).toMatchObject({ status: 'failed', retryable: true });
    expect(classifyError(429, '{}')).toMatchObject({ status: 'failed', retryable: true });
  });

  it('does not retry a malformed message: three failures are still a failure', () => {
    expect(classifyError(400, '{"error":{"status":"INVALID_ARGUMENT"}}')).toMatchObject({
      status: 'failed',
      retryable: false,
    });
  });
});

/* ------------------------------------------------------------------------- */
/* Sending                                                                    */
/* ------------------------------------------------------------------------- */

describe('sending', () => {
  const signerWith = () => {
    const signer = {
      accessToken: vi.fn(async () => ({ token: 'ya29.test', expiresAt: Date.now() + 60_000 })),
      assertion: vi.fn(async () => 'assertion'),
      invalidate: vi.fn(),
    };
    return signer;
  };

  it('sends and returns the message id', async () => {
    const signer = signerWith();
    const outcome = await sendMessage(
      { token: 'device-1', type: 'delivered', data: { orderId: 'o1' } },
      {
        projectId: 'undal-test',
        signer,
        fetchMessage: async (request) => ({
          status: 200,
          body: JSON.stringify({ name: `projects/undal-test/messages/${request.body.message.token === 'device-1' ? '123' : '?'}` }),
        }),
      },
    );
    expect(outcome).toEqual({ status: 'sent', messageId: 'projects/undal-test/messages/123' });
  });

  it('targets the v1 endpoint for the configured project', async () => {
    const signer = signerWith();
    let seen = '';
    await sendMessage(
      { token: 't', type: 'delivered', data: {} },
      {
        projectId: 'undal-prod',
        signer,
        fetchMessage: async (request) => {
          seen = request.url;
          return { status: 200, body: '{}' };
        },
      },
    );
    expect(seen).toBe('https://fcm.googleapis.com/v1/projects/undal-prod/messages:send');
  });

  it('returns UNREGISTERED without a single retry, so the row can be deleted', async () => {
    const signer = signerWith();
    const fetchMessage = vi.fn(async () => ({
      status: 404,
      body: '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}',
    }));
    const outcome = await sendMessage(
      { token: 'dead', type: 'delivered', data: {} },
      { projectId: 'p', signer, fetchMessage, sleep: async () => {} },
    );
    expect(outcome.status).toBe('unregistered');
    expect(fetchMessage).toHaveBeenCalledTimes(1);
  });

  it('retries a 503 three times, with exponential backoff', async () => {
    const signer = signerWith();
    const delays: number[] = [];
    const fetchMessage = vi.fn(async () => ({ status: 503, body: '{}' }));
    const outcome = await sendMessage(
      { token: 't', type: 'delivered', data: {} },
      {
        projectId: 'p',
        signer,
        fetchMessage,
        sleep: async (ms) => {
          delays.push(ms);
        },
        baseDelayMs: 250,
      },
    );
    expect(outcome).toMatchObject({ status: 'failed', retryable: true });
    expect(fetchMessage).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([250, 500]);
  });

  it('does not retry a 400', async () => {
    const signer = signerWith();
    const fetchMessage = vi.fn(async () => ({ status: 400, body: '{"error":{"status":"INVALID_ARGUMENT"}}' }));
    const outcome = await sendMessage(
      { token: 't', type: 'delivered', data: {} },
      { projectId: 'p', signer, fetchMessage, sleep: async () => {} },
    );
    expect(outcome).toMatchObject({ status: 'failed', retryable: false });
    expect(fetchMessage).toHaveBeenCalledTimes(1);
  });

  it('recovers from a stale token: invalidate, re-mint, send again', async () => {
    const signer = signerWith();
    let attempt = 0;
    const fetchMessage = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) return { status: 401, body: 'expired' };
      return { status: 200, body: '{"name":"ok"}' };
    });
    const outcome = await sendMessage(
      { token: 't', type: 'delivered', data: {} },
      { projectId: 'p', signer, fetchMessage, sleep: async () => {} },
    );
    expect(outcome.status).toBe('sent');
    expect(signer.invalidate).toHaveBeenCalledTimes(1);
    expect(fetchMessage).toHaveBeenCalledTimes(2);
  });

  it('reports a bad key as a failure, not as "0 sent"', async () => {
    const signer = {
      accessToken: async () => {
        throw new Error('Google token exchange failed (400): invalid_grant');
      },
      assertion: async () => 'x',
      invalidate: () => undefined,
    };
    const outcome = await sendMessage(
      { token: 't', type: 'delivered', data: {} },
      { projectId: 'p', signer, fetchMessage: async () => ({ status: 200, body: '{}' }) },
    );
    expect(outcome.status).toBe('failed');
    if (outcome.status === 'failed') expect(outcome.detail).toContain('invalid_grant');
    expect(outcome.status).not.toBe('sent');
  });
});
