/**
 * The shared FCM HTTP v1 delivery SDK.
 *
 * One module owns every rule a Firebase Cloud Messaging push has to follow, so
 * the hub, the transports and the digest Worker cannot drift apart:
 *
 *   - **Service-account OAuth2.** An RS256 assertion signed with the service
 *     account key is exchanged for an access token. The token is cached for
 *     50 minutes — in module memory per isolate, and (when bound) in a KV
 *     namespace or the Cache API so a cold isolate does not re-exchange it.
 *   - **Pure data-only messages.** No `notification`, no `android.notification`,
 *     no `apns.alert`. Android would intercept those in the system tray before
 *     `BsdcFirebaseMessagingService` ever saw them; web and iOS get the same
 *     treatment so every client renders from the same flat payload.
 *   - **One flat `<string, string>` schema.** Every message carries
 *     `type, worker_source, title, body, deep_link, channel_id, collapse_key,
 *     timestamp, metadata_json` (plus the legacy aliases existing clients read:
 *     `url, path, tag, topic, icon, kind, sent_at, conversation_id, post_id,
 *     notification_id, actor_name, alarm`).
 *   - **Backoff with jitter.** A `429` or `5xx` from FCM is retried with
 *     exponential backoff and jitter (honouring `Retry-After`), never treated as
 *     a dead device. A `404`/`410`/`UNREGISTERED` is `dead` so the caller prunes
 *     the token.
 *   - **Batch dispatch.** `sendFcmBatch` sends many messages through one call
 *     with bounded concurrency, returning one outcome per message in order.
 *   - **Platform delivery controls.** Android `priority: HIGH`, `ttl: 0s` for
 *     ephemeral pushes (calls, typing) and `86400s` for persistent ones, plus a
 *     `direct_boot_ok` flag and the `collapse_key`; Web Push `Urgency: high`,
 *     `TTL: 86400`, and a `Topic` derived from the collapse key.
 */
import { base64UrlToBytes, bytesToBase64Url } from './crypto';
import type { DeliveryOutcome } from './deliver';
import type { FcmCredentials } from './env';
import type { PushWords } from './notifications';
import { retryAfterSeconds, withRetry, type RetryOptions } from './retry';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** Exchange a fresh token well before the hour Google issues it for. */
export const TOKEN_TTL_MS = 50 * 60 * 1000;
const TOKEN_TTL_SECONDS = 50 * 60;

const cachedTokens = new Map<string, { token: string; expiresAt: number }>();

/** Clears the per-isolate token cache. Tests call this between cases. */
export function clearFcmTokenCache(): void {
  cachedTokens.clear();
}

export interface CachedToken {
  token: string;
  expiresAt: number;
}

/**
 * A cache outside module memory: a KV namespace or the Cache API.
 *
 * Both are optional at runtime. When neither is bound the SDK falls back to the
 * per-isolate map, which is exactly the behaviour a single Worker always had.
 */
export interface TokenCache {
  get(key: string, now?: number): Promise<CachedToken | null>;
  put(key: string, value: CachedToken, ttlSeconds: number): Promise<void>;
}

/**
 * Reads the optional token-cache bindings from the Worker environment.
 *
 * Order: module memory (handled by the caller), then `PUSH_TOKEN_CACHE` (KV),
 * then the Cache API when the runtime exposes it. Returns null when neither is
 * available, in which case the memory cache is the whole cache.
 */
export function tokenCacheFromEnv(env: { PUSH_TOKEN_CACHE?: KVNamespace }): TokenCache | null {
  const kv = env.PUSH_TOKEN_CACHE;
  const cacheStorage =
    typeof caches !== 'undefined' && caches && 'default' in caches
      ? (caches as unknown as { default?: Cache }).default
      : undefined;
  if (kv === undefined && cacheStorage === undefined) return null;
  const cacheUrl = (key: string): string =>
    `https://fcm-token-cache.internal/${encodeURIComponent(key)}`;
  return {
    async get(key, at = Date.now()) {
      const fresh = (parsed: Partial<CachedToken>): CachedToken | null =>
        typeof parsed.token === 'string' &&
        typeof parsed.expiresAt === 'number' &&
        parsed.expiresAt > at
          ? { token: parsed.token, expiresAt: parsed.expiresAt }
          : null;
      if (kv !== undefined) {
        try {
          const raw = await kv.get(key);
          if (raw !== null) {
            const hit = fresh(JSON.parse(raw) as Partial<CachedToken>);
            if (hit !== null) return hit;
          }
        } catch {
          // A cache read that fails is a cache miss, never a send failure.
        }
      }
      if (cacheStorage !== undefined) {
        try {
          const response = await cacheStorage.match(cacheUrl(key));
          if (response !== undefined) {
            const hit = fresh((await response.json()) as Partial<CachedToken>);
            if (hit !== null) return hit;
          }
        } catch {
          // Same: a broken cache degrades to the exchange.
        }
      }
      return null;
    },
    async put(key, value, ttlSeconds) {
      const ttl = Math.max(60, Math.trunc(ttlSeconds));
      if (kv !== undefined) {
        try {
          await kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
        } catch {
          // Best effort.
        }
      }
      if (cacheStorage !== undefined) {
        try {
          await cacheStorage.put(
            cacheUrl(key),
            new Response(JSON.stringify(value), {
              headers: {
                'content-type': 'application/json',
                'cache-control': `max-age=${ttl}`,
              },
            }),
          );
        } catch {
          // Best effort.
        }
      }
    },
  };
}

/** PKCS#8 DER from a PEM private key, without embedding a literal PEM header. */
function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64UrlToBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Signs the short-lived RS256 assertion Google exchanges for an access token. */
export async function signServiceAccountAssertion(
  credentials: FcmCredentials,
  now: number = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  const encoder = new TextEncoder();
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        iss: credentials.clientEmail,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(credentials.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claim}`)),
  );
  return `${header}.${claim}.${bytesToBase64Url(signature)}`;
}

/**
 * The OAuth2 access token for FCM HTTP v1.
 *
 * Cached in module memory for 50 minutes; when a `cache` is supplied (built by
 * `tokenCacheFromEnv` from KV and the Cache API), a cached token shared by other
 * isolates is preferred over a fresh exchange.
 */
export async function getFcmAccessToken(
  credentials: FcmCredentials,
  fetcher: typeof fetch = fetch,
  now: number = Date.now(),
  cache: TokenCache | null = null,
): Promise<string> {
  const cacheKey = `${credentials.projectId}:${credentials.clientEmail}`;
  const cached = cachedTokens.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.token;

  if (cache !== null) {
    const shared = await cache.get(cacheKey, now);
    if (shared !== null && shared.expiresAt > now) {
      cachedTokens.set(cacheKey, shared);
      return shared.token;
    }
  }

  const assertion = await signServiceAccountAssertion(credentials, now);
  const response = await fetcher(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    await response.text().catch(() => '');
    throw new Error(`fcm-token-exchange-${response.status}`);
  }
  const body = (await response.json()) as { access_token?: unknown };
  if (typeof body.access_token !== 'string' || body.access_token.length === 0) {
    throw new Error('fcm-token-missing');
  }
  const entry: CachedToken = { token: body.access_token, expiresAt: now + TOKEN_TTL_MS };
  cachedTokens.set(cacheKey, entry);
  if (cache !== null) await cache.put(cacheKey, entry, TOKEN_TTL_SECONDS);
  return body.access_token;
}

/** Maps an FCM HTTP v1 response to the engine's delivery outcome. */
export function classifyFcmError(status: number, bodyText: string): DeliveryOutcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'dead';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 429 || status >= 500) return 'retry';

  if (status === 400) {
    const upper = bodyText.toUpperCase();
    if (upper.includes('UNREGISTERED')) return 'dead';
    if (upper.includes('INVALID_ARGUMENT') && upper.includes('REGISTRATION')) return 'invalid';
  }
  return 'failed';
}

export type AndroidChannelId =
  | 'bsdc_messenger'
  | 'bsdc_social'
  | 'bsdc_orders'
  | 'bsdc_verify_alerts'
  | 'bsdc_general';

/** Infers domain kind from a collapse tag (`bsdc-<kind>-<topic>`). */
export function inferKindFromTag(tag: string): string {
  const lower = tag.toLowerCase();
  if (!lower.startsWith('bsdc-')) return 'general';
  const rest = lower.slice(5);
  const dash = rest.indexOf('-');
  return dash > 0 ? rest.slice(0, dash) : rest || 'general';
}

/** Maps push tag & topic to the exact Android O+ NotificationChannel the app creates. */
export function resolveAndroidChannelId(
  words: Pick<PushWords, 'tag' | 'url' | 'kind'>,
): AndroidChannelId {
  const tag = words.tag.toLowerCase();
  if (
    tag.startsWith('bsdc-message-') ||
    tag.startsWith('bsdc-group_message-') ||
    tag.startsWith('bsdc-reaction_message-') ||
    tag.startsWith('bsdc-read_receipt-') ||
    words.url.startsWith('/messages')
  ) {
    return 'bsdc_messenger';
  }
  // Daily insights reminders deliberately stay on the general channel. The
  // path-based messenger rule above remains authoritative for legacy rows.
  if (words.kind === 'notice_reminder' || tag.startsWith('bsdc-notice_reminder-')) {
    return 'bsdc_general';
  }
  if (
    tag.startsWith('bsdc-order-') ||
    tag.startsWith('bsdc-review-') ||
    tag.startsWith('bsdc-payout-')
  ) {
    return 'bsdc_orders';
  }
  if (
    tag.startsWith('bsdc-moderation-') ||
    tag.startsWith('bsdc-certificate-') ||
    tag.startsWith('bsdc-course-') ||
    tag.startsWith('bsdc-job-') ||
    tag.startsWith('bsdc-event-')
  ) {
    return 'bsdc_verify_alerts';
  }
  if (
    tag.startsWith('bsdc-follow-') ||
    tag.startsWith('bsdc-reaction-') ||
    tag.startsWith('bsdc-comment-') ||
    tag.startsWith('bsdc-reply-') ||
    tag.startsWith('bsdc-mention-') ||
    tag.startsWith('bsdc-mention_group-') ||
    tag.startsWith('bsdc-bookmark-') ||
    tag.startsWith('bsdc-share-') ||
    tag.startsWith('bsdc-post_published-') ||
    tag.startsWith('bsdc-group_invite-') ||
    tag.startsWith('bsdc-feedback-')
  ) {
    return 'bsdc_social';
  }
  return 'bsdc_general';
}

/**
 * A brand-new order for a shop. The database links that notification to
 * `/vendor/console?alarm=new` (0109), and only that one. The Android app plays
 * its looping order alarm for it; every other order update stays a plain alert.
 */
export function isNewOrderAlarm(words: { kind: string; url: string }): boolean {
  return words.kind === 'order' && /[?&]alarm=new(?:&|$)/.test(words.url);
}

/**
 * Ephemeral pushes expire immediately (`ttl: 0s`): a call ring or a typing
 * indicator is worthless two minutes later. Everything else is persisted for a
 * day so a phone that was off still learns what happened.
 */
export function isEphemeralPush(words: Pick<PushWords, 'kind' | 'url' | 'tag'>): boolean {
  const kind = (words.kind ?? '').toLowerCase();
  if (kind === 'call' || kind === 'call_ring' || kind === 'typing') return true;
  if (/[?&](call|ring)=/.test(words.url)) return true;
  if (/^\/call(\/|\?|$)|\/calls?\//.test(words.url)) return true;
  return words.tag.toLowerCase().startsWith('bsdc-call-');
}

/** Which Worker generated a payload: messenger, digest, or the router. */
export function workerSourceFor(
  words: Pick<PushWords, 'kind' | 'url' | 'digest'>,
): 'msg-worker' | 'digest-worker' | 'push-worker' {
  if (words.digest === true) return 'digest-worker';
  if (words.kind === 'message' || words.url.startsWith('/messages')) return 'msg-worker';
  return 'push-worker';
}

/** The exact keys every FCM `data` map carries, in schema order. */
export const FCM_DATA_KEYS = [
  'type',
  'worker_source',
  'title',
  'body',
  'deep_link',
  'channel_id',
  'collapse_key',
  'timestamp',
  'metadata_json',
] as const;

/** The legacy keys existing Android and Web clients read beside the schema. */
export const FCM_LEGACY_DATA_KEYS = [
  'url',
  'path',
  'tag',
  'topic',
  'icon',
  'kind',
  'sent_at',
] as const;

/** Collapse keys and Web Push topics may only hold URL-safe characters, ≤ 32. */
export function sanitizeCollapseKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
}

export interface FcmSendRequest {
  credentials: FcmCredentials;
  token: string;
  platform: 'web' | 'android' | 'ios';
  words: PushWords;
  siteUrl: string;
  /** Retained for callers; Web Push urgency is always `high` on this SDK. */
  urgency?: 'normal' | 'high';
  notificationId?: string;
  actorName?: string;
  conversationId?: string;
  postId?: string;
  accessToken?: string;
  fetcher?: typeof fetch;
  /** Explicit ephemeral flag; otherwise inferred from the words. */
  ephemeral?: boolean;
  /** Override the Worker name recorded in `worker_source`. */
  workerSource?: 'push-worker' | 'msg-worker' | 'digest-worker';
  /** Test seam: a fixed timestamp for `data.timestamp`. */
  now?: number;
  /** Backoff overrides for the 429/5xx retry loop. */
  retry?: RetryOptions;
  /** External token cache (KV / Cache API). */
  tokenCache?: TokenCache | null;
  /**
   * Messages that share a group (one device) are attempted in input order and
   * the group stops at the first outcome that is not `sent`, so a dead token
   * is not hammered with its remaining topic plans.
   */
  group?: string;
}

export interface FcmMessageRequest extends FcmSendRequest {
  /** Override the timestamp written to the payload. */
  timestamp?: number;
}

/**
 * The flat `<string, string>` data map.
 *
 * Every value is a string because FCM rejects non-string data values. The nine
 * schema keys are always present (empty string when a value is not applicable),
 * so a client can parse the schema without optional-field branches.
 */
export function buildFlatPushData(request: FcmMessageRequest): Record<string, string> {
  const words = request.words;
  const kind = words.kind ?? inferKindFromTag(words.tag);
  const channelId = resolveAndroidChannelId(words);
  const rawTopic = words.topic.length > 0 ? words.topic : words.tag;
  const collapseKey = sanitizeCollapseKey(rawTopic);
  const timestamp = String(request.timestamp ?? request.now ?? Date.now());
  const resolvedConversationId = request.conversationId ?? words.conversationId ?? '';
  const metadata: Record<string, string> = {
    kind,
    tag: words.tag,
    topic: words.topic,
    ...(request.notificationId ? { notification_id: request.notificationId } : {}),
    ...(request.actorName ? { actor_name: request.actorName } : {}),
    ...(resolvedConversationId ? { conversation_id: resolvedConversationId } : {}),
    ...(request.postId ? { post_id: request.postId } : {}),
  };
  let metadataJson = '';
  try {
    metadataJson = JSON.stringify(metadata);
  } catch {
    metadataJson = '{}';
  }
  if (metadataJson.length > 1_200) metadataJson = metadataJson.slice(0, 1_200);

  const data: Record<string, string> = {
    // The flat schema.
    type: kind,
    worker_source: request.workerSource ?? workerSourceFor(words),
    title: words.title,
    body: words.body,
    deep_link: words.url,
    channel_id: channelId,
    collapse_key: collapseKey,
    timestamp,
    metadata_json: metadataJson,
    // Legacy aliases kept so installed Android and Web clients keep working.
    url: words.url,
    path: words.url,
    tag: words.tag,
    topic: words.topic,
    icon: '/icons/icon-192.png',
    kind,
    sent_at: timestamp,
  };
  if (request.notificationId) data.notification_id = request.notificationId;
  if (request.actorName) data.actor_name = request.actorName;
  if (resolvedConversationId) data.conversation_id = resolvedConversationId;
  if (request.postId) data.post_id = request.postId;
  if (request.platform === 'android' && isNewOrderAlarm({ kind, url: words.url })) {
    data.alarm = 'order_loop';
  }
  return data;
}

/**
 * Builds the FCM HTTP v1 `message` object for one device.
 *
 * Pure data-only on every platform: there is no `notification` object, no
 * `android.notification`, no `webpush.notification`, and no `apns` alert.
 */
export function buildFcmMessage(request: FcmMessageRequest): {
  message: Record<string, unknown>;
  data: Record<string, string>;
} {
  const data = buildFlatPushData(request);
  const words = request.words;
  const ephemeral = request.ephemeral ?? isEphemeralPush(words);
  const collapseKey = data['collapse_key'] ?? '';
  const base = request.siteUrl.replace(/\/+$/, '');
  const link = `${base}${words.url}`;

  let message: Record<string, unknown>;
  if (request.platform === 'android') {
    message = {
      token: request.token,
      data,
      android: {
        priority: 'HIGH',
        ttl: ephemeral ? '0s' : '86400s',
        direct_boot_ok: true,
        ...(collapseKey.length > 0 ? { collapse_key: collapseKey } : {}),
      },
    };
  } else if (request.platform === 'web') {
    message = {
      token: request.token,
      data,
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: ephemeral ? '0' : '86400',
          ...(collapseKey.length > 0 ? { Topic: collapseKey } : {}),
        },
        fcm_options: { link },
      },
    };
  } else {
    message = {
      token: request.token,
      data,
      apns: {
        headers: {
          'apns-priority': '10',
          'apns-push-type': 'background',
          ...(ephemeral ? { 'apns-expiration': '0' } : {}),
        },
        payload: {
          aps: {
            'content-available': 1,
            ...(ephemeral ? {} : { 'mutable-content': 1 }),
          },
        },
      },
    };
  }
  return { message, data };
}

/** The FCM HTTP v1 send URL for a project. */
export function fcmSendUrl(projectId: string): string {
  return `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
}

const DEFAULT_RETRY: RetryOptions = {
  attempts: 3,
  baseDelayMs: 250,
  maxDelayMs: 4_000,
  jitter: 0.5,
};

/**
 * Sends one data-only FCM message, retrying `429`/`5xx` responses with
 * exponential backoff and jitter. `dead` (404/410/UNREGISTERED) and `invalid`
 * are returned immediately for the caller to prune the token.
 */
export async function sendFcmNotification(request: FcmSendRequest): Promise<DeliveryOutcome> {
  const fetcher = request.fetcher ?? fetch;

  let bearerToken: string;
  try {
    bearerToken =
      request.accessToken ??
      (await getFcmAccessToken(
        request.credentials,
        fetcher,
        request.now ?? Date.now(),
        request.tokenCache ?? null,
      ));
  } catch {
    return 'unauthorized';
  }

  const { message } = buildFcmMessage(request);
  const body = JSON.stringify({ message });
  const url = fcmSendUrl(request.credentials.projectId);
  const retryOptions: RetryOptions = { ...DEFAULT_RETRY, ...(request.retry ?? {}) };

  return withRetry<DeliveryOutcome>(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bearerToken}`,
          'content-type': 'application/json',
        },
        body,
        signal: controller.signal,
      });
      const text = response.ok ? '' : await response.text().catch(() => '');
      if (response.ok) void response.body?.cancel().catch(() => undefined);
      const outcome = classifyFcmError(response.status, text);
      return {
        value: outcome,
        retryable: outcome === 'retry',
        retryAfter: retryAfterSeconds(response.headers.get('retry-after')),
      };
    } catch {
      // A network error is about this attempt, not the device: `failed` keeps
      // the row pending for the next run without pruning the token.
      return { value: 'failed' as DeliveryOutcome, retryable: false };
    } finally {
      clearTimeout(timeout);
    }
  }, retryOptions);
}

export interface FcmBatchOptions {
  /** How many FCM requests are in flight at once. */
  concurrency?: number;
  /** Shared access token; when omitted each message resolves the cached one. */
  accessToken?: string;
  /** External token cache (KV / Cache API). */
  tokenCache?: TokenCache | null;
}

/**
 * Sends a batch of FCM messages with bounded concurrency.
 *
 * Outcomes are returned in input order so the caller can zip them back to its
 * own rows; `null` means "not attempted" because an earlier message in the same
 * `group` did not succeed. Requests that share a `group` run sequentially; when
 * no request is grouped the whole batch runs at the configured concurrency. One
 * message failing (or being rate-limited past its retries) never stops the rest
 * of the batch.
 */
export async function sendFcmBatch(
  requests: readonly FcmSendRequest[],
  options: FcmBatchOptions = {},
): Promise<(DeliveryOutcome | null)[]> {
  const outcomes: (DeliveryOutcome | null)[] = new Array<DeliveryOutcome | null>(requests.length);
  const concurrency = Math.max(1, Math.trunc(options.concurrency ?? 10));
  const merged = (request: FcmSendRequest): FcmSendRequest => ({
    ...request,
    ...(options.accessToken !== undefined && request.accessToken === undefined
      ? { accessToken: options.accessToken }
      : {}),
    ...(options.tokenCache !== undefined && request.tokenCache === undefined
      ? { tokenCache: options.tokenCache }
      : {}),
  });

  const groups = new Map<string, number[]>();
  const plain: number[] = [];
  requests.forEach((request, index) => {
    if (request.group !== undefined && request.group.length > 0) {
      const list = groups.get(request.group);
      if (list === undefined) groups.set(request.group, [index]);
      else list.push(index);
    } else {
      plain.push(index);
    }
  });

  // A pool of workers pulls tasks from a shared queue.
  type Task = () => Promise<void>;
  const tasks: Task[] = [];
  for (const index of plain) {
    tasks.push(async () => {
      const request = requests[index];
      outcomes[index] =
        request === undefined ? 'failed' : await sendFcmNotification(merged(request));
    });
  }
  for (const indexes of groups.values()) {
    tasks.push(async () => {
      let stopped = false;
      for (const index of indexes) {
        const request = requests[index];
        if (stopped || request === undefined) {
          outcomes[index] = stopped ? null : 'failed';
          continue;
        }
        const outcome = await sendFcmNotification(merged(request));
        outcomes[index] = outcome;
        if (outcome !== 'sent') stopped = true;
      }
    });
  }

  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (task === undefined) return;
      await task();
    }
  };
  const workers = Math.min(concurrency, Math.max(1, tasks.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return outcomes;
}
