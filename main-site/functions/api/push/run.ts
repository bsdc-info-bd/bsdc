/**
 * Cloudflare Pages Function — POST /api/push/run
 *
 * The scheduler's single entry point on this deployment:
 *
 *   1. If `PUSH_WORKER_URL` is set, forward to the Worker's `POST /run` so
 *      devices receive RFC 8291 encrypted Web Push and high-priority FCM.
 *   2. Otherwise, or if the Worker does not answer, run both RFC 8291 encrypted
 *      Web Push (falling back to empty wake-up pokes if subscription keys are
 *      absent) and FCM HTTP v1 fallback delivery locally in this Pages Function.
 */
import {
  PUSH_TTL_SECONDS,
  encryptWebPushPayload,
  endpointOrigin,
  isDeadEndpointStatus,
  signVapidJwt,
  vapidAuthorizationHeader,
  vapidSubject,
} from '../../../src/lib/push/webpush';
import {
  buildFlatPushData,
  buildWordsForGroup,
  filterLocalPushRows,
  fcmFallbackDispatch,
  resolveFcmCredentials,
  type FcmEnv,
  type FcmPendingRow,
} from '../../_fcm';
import { fetchWithTimeout, rpc } from '../../_rpc';
import { bearerTokenOf, sameSecret as sameSecretSha256 } from '../../_secret';

export interface PushEnv extends FcmEnv {
  PUSH_FLUSH_SECRET?: string;
  PUSH_WORKER_URL?: string;
  PUSH_DISABLE_LOCAL_FALLBACK?: string;
  PUSH_VAPID_PRIVATE_KEY?: string;
  PUSH_VAPID_PUBLIC_KEY?: string;
  PUSH_VAPID_SUBJECT?: string;
}

/** Where the Worker lives, or null when this deployment has not set one. */
export function workerUrl(value: string | undefined): string | null {
  const raw = (value ?? '').trim();
  if (raw.length === 0) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username.length > 0 || parsed.password.length > 0) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Constant-time-shaped synchronous comparison (kept for unit-test compatibility). */
export function sameSecret(presented: string, expected: string): boolean {
  if (expected.length === 0) return false;
  const maxLen = Math.max(presented.length, expected.length);
  let difference = presented.length ^ expected.length;
  for (let index = 0; index < maxLen; index += 1) {
    difference |= (presented.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  }
  return difference === 0;
}

interface PendingRow {
  notification_id: string;
  uid: string;
  endpoint: string;
  created_at: string;
}

interface PendingDeviceRow {
  notification_id: string;
  uid: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  language: string;
  kind: string;
  body: string;
  actor_name: string;
  actor_avatar: string;
  url: string;
  post_id: string | null;
  conversation_id: string | null;
  created_at: string;
}

export interface RunOutcome {
  path: 'worker' | 'local' | 'none';
  status: number;
  body: Record<string, unknown>;
  milliseconds: number;
  workerUnavailable?: boolean;
}

const MAX_BATCH = 500;
const CONCURRENCY = 8;
const WORKER_TIMEOUT_MS = 25_000;

async function sendWebPush(
  endpoint: string,
  keys: { privateKey: string; publicKey: string; subject: string },
  options: {
    p256dh?: string;
    auth?: string;
    payload?: Record<string, unknown>;
    topic?: string;
    /** Ring pushes expire immediately (`ttl: 0`); everything else lives a day. */
    ephemeral?: boolean;
  } = {},
): Promise<'sent' | 'dead' | 'failed'> {
  const audience = endpointOrigin(endpoint);
  if (audience === null) return 'failed';

  const token = await signVapidJwt({
    privateKey: keys.privateKey,
    publicKey: keys.publicKey,
    audience,
    subject: keys.subject,
    expiresInSeconds: 12 * 60 * 60,
  });
  if (token === null) return 'failed';

  const safeTopic = (options.topic ?? 'bsdc').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'bsdc';
  const headers: Record<string, string> = {
    authorization: vapidAuthorizationHeader(token, keys.publicKey),
    ttl: String(options.ephemeral === true ? 0 : PUSH_TTL_SECONDS),
    urgency: 'high',
    topic: safeTopic,
  };

  let body: BodyInit = '';
  if (options.payload && options.p256dh && options.auth) {
    const encrypted = await encryptWebPushPayload({
      p256dh: options.p256dh,
      auth: options.auth,
      plaintext: JSON.stringify(options.payload).slice(0, 3_600),
    });
    if (encrypted !== null) {
      headers['content-encoding'] = encrypted.contentEncoding;
      headers['content-type'] = 'application/octet-stream';
      body = encrypted.body;
    }
  }

  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        body,
        redirect: 'manual',
        headers,
      },
      10_000,
    );
    void response.body?.cancel().catch(() => undefined);
    if (response.status >= 300 && response.status < 400) return 'failed';
    if (isDeadEndpointStatus(response.status)) return 'dead';
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

async function inBatches<T>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < items.length; start += size) {
    await Promise.all(items.slice(start, start + size).map(run));
  }
}

function toFcmShape(row: PendingDeviceRow): FcmPendingRow {
  return {
    notification_id: row.notification_id,
    uid: row.uid,
    token: row.endpoint,
    platform: 'web',
    language: row.language,
    kind: row.kind,
    body: row.body,
    actor_name: row.actor_name,
    actor_avatar: row.actor_avatar,
    url: row.url,
    post_id: row.post_id,
    conversation_id: row.conversation_id,
    created_at: row.created_at,
  };
}

/** The in-function flush: RFC 8291 encrypted Web Push + FCM HTTP v1 fallback. */
async function runLocally(env: PushEnv, secret: string, limit: number): Promise<RunOutcome> {
  const started = Date.now();
  const privateKey = (env.PUSH_VAPID_PRIVATE_KEY ?? '').trim();
  const publicKey = (env.PUSH_VAPID_PUBLIC_KEY ?? '').trim();
  const hasVapid = privateKey.length > 0 && publicKey.length > 0;
  const hasFcm = resolveFcmCredentials(env) !== null;

  if (!hasVapid && !hasFcm) {
    return {
      path: 'local',
      status: 503,
      body: { error: 'neither vapid nor fcm credentials are configured on this deployment' },
      milliseconds: Date.now() - started,
    };
  }

  let webWaiting = 0;
  let webEndpoints = 0;
  let webSent = 0;
  let webDead = 0;
  let webFailed = 0;
  let webMarked = 0;
  let webHeld = 0;
  let webPushError = false;
  let webMarkFailed = 0;

  if (hasVapid) {
    const keys = { privateKey, publicKey, subject: vapidSubject(env.PUSH_VAPID_SUBJECT ?? '') };
    const richRows = await rpc<PendingDeviceRow[]>(env, 'push_pending_devices', {
      p_secret: secret,
      p_limit: limit,
      p_lookback_hours: 72,
    });
    const gatedRichRows = Array.isArray(richRows) ? await filterLocalPushRows(env, richRows) : null;
    const localRichRows = gatedRichRows?.rows ?? [];
    webWaiting = Array.isArray(richRows) ? richRows.length : 0;
    webHeld += gatedRichRows?.held ?? 0;

    if (localRichRows.length > 0) {
      const byEndpoint = new Map<string, PendingDeviceRow[]>();
      for (const row of localRichRows) {
        const list = byEndpoint.get(row.endpoint);
        if (list) list.push(row);
        else byEndpoint.set(row.endpoint, [row]);
      }
      webEndpoints = byEndpoint.size;

      const deadEndpoints = new Set<string>();
      const reachedPairs: { id: string; endpoint: string }[] = [];
      let sentCount = 0;
      let failedCount = 0;

      await inBatches(
        [...byEndpoint.entries()],
        CONCURRENCY,
        async ([endpoint, rowsForEndpoint]) => {
          const latest = rowsForEndpoint[rowsForEndpoint.length - 1]!;
          const words = buildWordsForGroup(rowsForEndpoint.map(toFcmShape));
          // The same flat data-only envelope the mesh Workers send: the nine
          // schema keys (`type`, `worker_source`, …) plus the legacy aliases
          // the push-only service worker already reads. No `notification` block.
          const data = buildFlatPushData(words, { now: Date.now() });
          const ephemeral =
            words.kind === 'call' ||
            words.kind === 'call_ring' ||
            words.kind === 'typing' ||
            words.tag.toLowerCase().startsWith('bsdc-call-');
          const outcome = await sendWebPush(endpoint, keys, {
            p256dh: latest.p256dh,
            auth: latest.auth,
            topic: words.topic,
            ...(ephemeral ? { ephemeral: true } : {}),
            payload: {
              ...data,
              badge: '/icons/maskable-512.png',
              ts: Date.now(),
            },
          });
          if (outcome === 'sent') {
            sentCount += 1;
            for (const row of rowsForEndpoint) {
              reachedPairs.push({ id: row.notification_id, endpoint });
            }
          } else if (outcome === 'dead') {
            deadEndpoints.add(endpoint);
          } else {
            failedCount += 1;
          }
        },
      );

      await Promise.all(
        [...deadEndpoints].map((endpoint) =>
          rpc(env, 'push_kill', { p_secret: secret, p_endpoint: endpoint }),
        ),
      );

      let marked: number | null = 0;
      if (failedCount > 0 || webWaiting >= limit) {
        if (reachedPairs.length > 0) {
          const perDevice = await rpc<number>(env, 'push_mark_device_deliveries', {
            p_secret: secret,
            p_pairs: reachedPairs,
          });
          if (typeof perDevice === 'number') {
            marked = perDevice;
          } else {
            // The batch may still contain another device or row. Without a
            // per-device receipt there is no safe whole-notification fallback.
            webMarkFailed += 1;
          }
        }
      } else if (reachedPairs.length > 0 || deadEndpoints.size > 0) {
        const ids = [
          ...new Set(
            localRichRows
              .filter(
                (r) =>
                  deadEndpoints.has(r.endpoint) ||
                  reachedPairs.some((p) => p.id === r.notification_id && p.endpoint === r.endpoint),
              )
              .map((r) => r.notification_id),
          ),
        ];
        if (ids.length > 0) {
          marked = await rpc<number>(env, 'push_mark', { p_secret: secret, p_ids: ids });
        }
      }

      webSent = sentCount;
      webDead = deadEndpoints.size;
      webFailed = failedCount + webMarkFailed;
      webMarked = typeof marked === 'number' ? marked : 0;
    } else if (richRows === null) {
      // Backwards-compatible fallback to `push_pending` if `push_pending_devices` is unavailable.
      let pending = await rpc<PendingRow[]>(env, 'push_pending', {
        p_secret: secret,
        p_limit: limit,
      });
      if (pending === null) {
        webPushError = true;
      } else {
        // This legacy shape has no kind/url. Do not let it bypass a known
        // digest preference: conservatively gate every row as ordinary and
        // fail closed when the preference cannot be established.
        const legacyWaiting = pending.length;
        const gatedLegacy = await filterLocalPushRows(env, pending, { failOpen: false });
        webHeld += gatedLegacy.held;
        pending = gatedLegacy.rows;
        webWaiting = legacyWaiting;
        const endpoints = [...new Set(pending.map((row) => row.endpoint))];
        webEndpoints = endpoints.length;
        const outcomes = new Map<string, 'sent' | 'dead' | 'failed'>();
        await inBatches(endpoints, CONCURRENCY, async (endpoint) => {
          outcomes.set(endpoint, await sendWebPush(endpoint, keys));
        });

        const dead = [...outcomes.entries()].filter(([, outcome]) => outcome === 'dead');
        await Promise.all(
          dead.map(([endpoint]) =>
            rpc(env, 'push_kill', { p_secret: secret, p_endpoint: endpoint }),
          ),
        );

        const reachedSent = pending.filter((row) => outcomes.get(row.endpoint) === 'sent');
        const reachedAll = pending.filter((row) => outcomes.get(row.endpoint) !== 'failed');
        const webFailedCount = [...outcomes.values()].filter((o) => o === 'failed').length;
        let marked: number | null = 0;
        if (webFailedCount > 0 || legacyWaiting >= limit) {
          if (reachedSent.length > 0) {
            const perDevice = await rpc<number>(env, 'push_mark_device_deliveries', {
              p_secret: secret,
              p_pairs: reachedSent.map((row) => ({
                id: row.notification_id,
                endpoint: row.endpoint,
              })),
            });
            if (typeof perDevice === 'number') {
              marked = perDevice;
            } else {
              webMarkFailed += 1;
            }
          }
        } else if (reachedAll.length > 0) {
          const ids = [...new Set(reachedAll.map((row) => row.notification_id))];
          marked = await rpc<number>(env, 'push_mark', { p_secret: secret, p_ids: ids });
        }

        webSent = [...outcomes.values()].filter((o) => o === 'sent').length;
        webDead = dead.length;
        webFailed = webFailedCount + webMarkFailed;
        webMarked = typeof marked === 'number' ? marked : 0;
      }
    }
  }

  const fcm = await fcmFallbackDispatch(env, secret, limit);

  if (webPushError && !hasFcm) {
    return {
      path: 'local',
      status: 502,
      body: { error: 'the database did not answer' },
      milliseconds: Date.now() - started,
    };
  }

  return {
    path: 'local',
    status: 200,
    body: {
      waiting: webWaiting + fcm.waiting,
      held: webHeld + fcm.held,
      endpoints: webEndpoints + fcm.devices,
      sent: webSent + fcm.sent,
      dead: webDead + fcm.dead,
      failed: webFailed + fcm.failed,
      marked: webMarked + fcm.marked,
      fcm,
    },
    milliseconds: Date.now() - started,
  };
}

const WORKER_RUN_COUNTERS = [
  'waiting',
  'devices',
  'sent',
  'dead',
  'invalid',
  'unauthorized',
  'retry',
  'failed',
  'marked',
  'skipped',
  'due',
  'held',
] as const;

/**
 * A successful Worker answer must contain at least one delivery counter. Older
 * Workers returned partial statistics, so do not require the whole schema, but
 * do not mistake an error page, an array, or an empty object for a completed
 * run and thereby suppress the local safety net.
 */
function isWorkerRunBody(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  if (typeof body['error'] === 'string') return false;
  return WORKER_RUN_COUNTERS.some((key) => {
    const counter = body[key];
    return typeof counter === 'number' && Number.isFinite(counter);
  });
}

/** The Worker path: ask it to run, and accept only a recognisable run answer. */
async function runAtWorker(
  root: string,
  secret: string,
  limit: number,
  timeoutMs: number,
): Promise<RunOutcome | null> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${root}/run?limit=${limit}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secret}`,
        'cache-control': 'no-store',
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (isWorkerRunBody(parsed)) body = parsed;
    } catch {
      // Non-JSON response triggers fallback below.
    }
    if (!response.ok || body === null) return null;
    return { path: 'worker', status: 200, body, milliseconds: Date.now() - started };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function executePushRun(
  env: PushEnv,
  options: { limit?: number; fallbackWorkerUrl?: string; workerTimeoutMs?: number } = {},
): Promise<RunOutcome> {
  const started = Date.now();
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 200)), MAX_BATCH);
  const configuredRoot = workerUrl(env.PUSH_WORKER_URL);
  const root = configuredRoot ?? workerUrl(options.fallbackWorkerUrl);

  if (root !== null) {
    const viaWorker = await runAtWorker(
      root,
      secret,
      limit,
      options.workerTimeoutMs ?? WORKER_TIMEOUT_MS,
    );
    if (viaWorker !== null) return viaWorker;
  }

  if ((env.PUSH_DISABLE_LOCAL_FALLBACK ?? '').trim() === '1') {
    return {
      path: 'none',
      status: 502,
      body: {
        error:
          root === null
            ? 'no push worker is configured and the local fallback is disabled'
            : 'the push worker did not answer and the local fallback is disabled',
      },
      milliseconds: Date.now() - started,
    };
  }

  const local = await runLocally(env, secret, limit);
  return {
    ...local,
    ...(configuredRoot !== null ? { workerUnavailable: true } : {}),
  };
}

export const onRequestPost: PagesFunction<PushEnv> = async (context) => {
  const { env, request } = context;

  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) {
    return json({ error: 'push is not configured on this deployment' }, 503);
  }

  const presented = bearerTokenOf(request);
  if (presented === null || !(await sameSecretSha256(presented, secret))) {
    return json({ error: 'forbidden' }, 403);
  }

  const url = new URL(request.url);
  const requested = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(1, requested), MAX_BATCH) : 200;

  const result = await executePushRun(env, { limit });
  return json(
    {
      ...result.body,
      path: result.path,
      ...(result.workerUnavailable ? { workerUnavailable: true } : {}),
      milliseconds: result.milliseconds,
    },
    result.status,
  );
};

export const onRequestGet: PagesFunction<PushEnv> = () =>
  json({ error: 'method not allowed' }, 405);
