/**
 * BSDC push delivery worker — the hub of the notification mesh.
 *
 * ## What it is
 *
 * A Cloudflare Worker that is the reason a notification arrives on a phone
 * whose browser is closed. Three triggers, one entry point:
 *
 *   - `scheduled` — a cron every minute. This is the real path: a member likes a
 *     post, the database writes a notification row, and within a minute the
 *     device that is allowed to know about it is woken with the words already
 *     encrypted into the push.
 *   - `queue` — an optional Cloudflare Queue for bursts. The cron is enough for
 *     this platform's volume; the queue exists so a viral post cannot make one
 *     minute's run longer than a minute.
 *   - `fetch` — an authenticated endpoint, for an operator who needs to flush
 *     now (`POST /run`) or check the deployment (`GET /health`), and a
 *     Cloudflare-friendly `POST /` that a Pages Function can call.
 *
 * ## The notification mesh
 *
 * This Worker is the hub of five: `bsdc-push-web` (RFC 8291 Web Push),
 * `bsdc-push-fcm` (FCM HTTP v1), `bsdc-push-digest` (member digests) and
 * `bsdc-push-mail` (the digest wording). `POST /run` fans out to the transports
 * over Cloudflare service bindings and runs the digest pass; the same database
 * functions and the same marking rules decide what each device is told.
 *
 * With no service bindings configured—or with `MESH_DIRECT=1`—the hub runs the
 * engine itself exactly as the single Worker did, and a sibling that fails is
 * replaced by the local engine for the half it owns. See `src/mesh.ts`.
 *
 * ## What it never does
 *
 * It never holds a service key; every database call is a secret-gated function.
 * It never logs a subscription endpoint, a payload or a token. It never sends to
 * a device the database did not name for that notification, which is what stops
 * a bug here from becoming a leak there.
 *
 * ## Free tier
 *
 * One cron a minute is 1,440 invocations a day, well inside the Workers free
 * allowance, and each run exits in milliseconds when nothing is waiting. The
 * work is bounded per run so a backlog is drained over several minutes rather
 * than by one request that exceeds the subrequest limit.
 */
import { DatabaseUnavailable, callRpc } from './api';
import type { Env } from './env';
import {
  deliveryKeys,
  emptyStats,
  planDeviceDeliveries,
  runFcm,
  runPush,
  runWebPush,
  toSource,
  type EngineGate,
  type EngineOptions,
  type RunStats,
} from './engine';
import { adminOrigins, fcmCredentials } from './env';
import {
  armDigestAlarm,
  digestAlarmBound,
  handleDigestRequest,
  handleMailRequest,
  runDigestPass,
} from './digest-worker';
import { DigestAlarm } from './digest-do';
import { UserNotificationCoordinator } from './coordinator-do';
import {
  handleInternalRun,
  meshHealth,
  runMesh,
  runShardThrough,
  type InternalRunContext,
} from './mesh';
import { verifyMeshRequest } from './mesh-http';
import { handleMessengerRequest, isMessengerRow, MESSENGER_KINDS } from './msg';
import { reportDelivery, type TelemetryContext } from './telemetry';
import { createDueStreakReminders } from './reminders';
import { runEngagementPass } from './engagement';
import {
  handleSmartIngest,
  runSmartDaily,
  runSmartDueContent,
  smartDailyDue,
  type SmartDailyStats,
} from './smart';
import { bearerOf, jsonResponse, readJsonBody, runLimit, sameSecret } from './support';

export interface PushMessage {
  /** What to do. `flush` is the only one that sends. */
  type: 'flush';
  /** Cap on notifications picked up in this run. */
  limit?: number;
  /** Only send notifications created before this ISO timestamp (for replay). */
  before?: string;
}

const MAX_PER_RUN = 400;

export {
  deliveryKeys,
  planDeviceDeliveries,
  runFcm,
  runPush,
  runWebPush,
  sameSecret,
  toSource,
  runLimit,
};
export type { Env, EngineGate, EngineOptions, RunStats };
export { DigestAlarm, UserNotificationCoordinator };

function json(body: unknown, status = 200): Response {
  return jsonResponse(body, status);
}

/** Runs the engine for a transport Worker's `/internal/run` route. */
async function runTransportFor(
  env: Env,
  role: 'web' | 'fcm' | 'hub',
  context: InternalRunContext,
): Promise<RunStats> {
  const filter =
    context.onlyMessenger === true
      ? { keep: isMessengerRow }
      : context.skipMessenger === true
        ? { keep: (row: { kind: string; url?: string | null }) => !isMessengerRow(row) }
        : undefined;
  const options: EngineOptions = {
    limit: context.limit,
    gate: context.gate,
    ...(context.uids !== undefined ? { uids: context.uids } : {}),
    ...(context.digestWords !== undefined ? { digestWords: context.digestWords } : {}),
    ...(filter !== undefined ? { filter } : {}),
  };
  if (role === 'web') return runWebPush(env, options);
  if (role === 'fcm') return runFcm(env, options);
  // A hub can also receive an internal fallback call. Run the two local
  // transports for this exact gate/filter instead of recursively starting a
  // new mesh pass, which could otherwise send the same rows a second time.
  return runPush(env, options);
}

/**
 * Dispatches a real-time notification event received at `/webhook` to the
 * mesh. Messenger events go through the msg pipeline; all others run the
 * instant delivery pass. Both paths fan out to every bound transport worker
 * in parallel so the notification reaches all devices on all workers at once.
 *
 * The event body carries `kind`, `uid`, `id`, `post_id`, `comment_id`,
 * `url` from the pg_net webhook trigger. The engine reads the notification
 * rows from the database by uid — the webhook is a wake signal, not the
 * payload, so the worker re-reads the authoritative state.
 */
async function dispatchWebhookEvent(
  env: Env,
  body: Record<string, unknown>,
  eventKind: string,
): Promise<RunStats> {
  const started = Date.now();
  // Messenger events (message, group_message, call, call_missed,
  // reaction_message, read_receipt, or any /messages URL) route through the
  // msg pipeline with the messenger filter, which delivers them immediately
  // even for digest-mode members.
  const isMessenger =
    MESSENGER_KINDS.has(eventKind) ||
    (typeof body['url'] === 'string' && body['url'].startsWith('/messages'));
  const filter = isMessenger
    ? { keep: isMessengerRow }
    : { keep: (row: { kind: string; url?: string | null }) => !isMessengerRow(row) };
  const options: EngineOptions = {
    limit: runLimit(body['limit']),
    gate: isMessenger ? 'off' : 'instant',
    filter,
  };
  const stats = await runMesh(env, options);
  stats.milliseconds = Date.now() - started;
  return stats;
}

/** A load shard's `/shard/run` pass: the rows whose uid hashes to this shard. */
async function runShardRequest(request: Request, env: Env): Promise<Response> {
  if (!verifyMeshRequest(env, request)) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await readJsonBody(request);
  if (body === null) return jsonResponse({ error: 'invalid request body' }, 400);
  const gateRaw = typeof body['gate'] === 'string' ? body['gate'] : 'instant';
  const gate: EngineGate = gateRaw === 'off' || gateRaw === 'digest' ? gateRaw : 'instant';
  const shard = typeof body['shard'] === 'string' ? body['shard'] : 'load-1';
  const of = typeof body['of'] === 'number' && Number.isFinite(body['of']) ? body['of'] : 2;
  // The hub spells out the roster position (0234) so a non-contiguous roster
  // filters on the slot meant, not on the one the shard's name implies.
  const index =
    typeof body['index'] === 'number' && Number.isFinite(body['index']) ? body['index'] : undefined;
  const limit = runLimit(body['limit']);
  const skipMessenger = body['skipMessenger'] === true;
  try {
    const stats = await runShardThrough(env, shard, of, gate, limit, skipMessenger, index);
    return jsonResponse(stats, 200);
  } catch (error) {
    const status =
      error !== null && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: unknown }).status) || 500
        : 500;
    return jsonResponse({ error: status === 500 ? 'unexpected error' : String(error) }, status);
  }
}

/** The hub's cron path: the mesh pass, with the local engine as the floor. */
async function runHub(env: Env, options: { limit?: number } = {}): Promise<RunStats> {
  return runMesh(env, options);
}

/** Keep recommendation planning from delaying or blocking ordinary delivery. */
async function runScheduledSmart(env: Env, at: number): Promise<void> {
  if (!smartDailyDue(at)) return;
  try {
    const due = await runSmartDueContent(env, at);
    if (due.errors > 0) {
      console.warn(`smart due scan incomplete: errors=${due.errors} scanned=${due.scanned}`);
    }
  } catch {
    console.warn('smart due scan failed: unexpected error');
  }
  try {
    const stats: SmartDailyStats = await runSmartDaily(env, at);
    if (stats.errors > 0) {
      console.warn(
        `smart daily run incomplete: errors=${stats.errors} committed=${stats.committed}`,
      );
    }
  } catch {
    console.warn('smart daily run failed: unexpected error');
  }
}

/**
 * The affinity engine's periodic work: refresh materialized views and
 * generate personalized digests. This runs on the hourly cron alongside
 * the delivery pass — the pg_net webhook handles real-time dispatch, the
 * cron handles the scheduled/batch work the webhook cannot.
 */
async function runAffinityCron(env: Env, at: number): Promise<void> {
  // Refresh the tag co-occurrence and trending materialized views.
  try {
    await callRpc(env, 'bsdc.refresh_tag_materialized_views', {});
  } catch {
    console.warn('affinity materialized view refresh failed');
  }

  // Generate daily personalized digests for members who have not received
  // one today. The RPC is idempotent per (uid, date, cadence).
  const localDate = new Date(at).toISOString().slice(0, 10);
  try {
    const result = await callRpc<
      Array<{
        uid: string;
        digest_created: boolean;
        post_count: number;
        opportunity_count: number;
        tag_count: number;
      }>
    >(env, 'bsdc.generate_personalized_digests', { p_date: localDate, p_cadence: 'daily' });
    if (Array.isArray(result) && result.length > 0) {
      console.warn(
        `personalized digests: users=${result.length} created=${result.filter((r) => r.digest_created).length}`,
      );
    }
  } catch {
    console.warn('personalized digest generation failed');
  }

  // Generate weekly digests on Sundays (day 0 in ISO).
  const dayOfWeek = new Date(at).getUTCDay();
  if (dayOfWeek === 0) {
    try {
      const result = await callRpc<
        Array<{
          uid: string;
          digest_created: boolean;
          post_count: number;
          opportunity_count: number;
          tag_count: number;
        }>
      >(env, 'bsdc.generate_personalized_digests', { p_date: localDate, p_cadence: 'weekly' });
      if (Array.isArray(result) && result.length > 0) {
        console.warn(
          `weekly personalized digests: users=${result.length} created=${result.filter((r) => r.digest_created).length}`,
        );
      }
    } catch {
      console.warn('weekly personalized digest generation failed');
    }
  }
}

export default {
  /** The cron. Every minute, and it costs nothing when nothing is waiting. */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const role = (env.MESH_ROLE ?? 'hub').trim().toLowerCase();
    // The hub owns the clock. Every sibling is driven over a service binding;
    // a sibling that somehow received a cron tick still runs nothing.
    if (role !== 'hub' && role !== 'digest') return;
    if (role === 'digest') {
      ctx.waitUntil(
        armDigestAlarm(env)
          .then(() => runDigestPass(env))
          .then((stats) => {
            if (stats.due > 0) {
              console.warn(
                `digest run: waiting=${stats.waiting} due=${stats.due} sent=${stats.sent} marked=${stats.marked} ms=${stats.milliseconds} cron=${controller.cron}`,
              );
            }
          })
          .catch(() => {
            console.error('digest run failed: unexpected error');
          }),
      );
      return;
    }
    // Start optional work and ordinary delivery together. A slow recommendation
    // planner must not postpone the push pass, and each optional stage contains
    // its own failure so one cannot cancel the others.
    const optionalStages = Promise.all([
      createDueStreakReminders(env, controller.scheduledTime).catch(() => 0),
      runEngagementPass(env, { at: new Date(controller.scheduledTime) }).catch(() => undefined),
      runScheduledSmart(env, controller.scheduledTime).catch(() => undefined),
      runAffinityCron(env, controller.scheduledTime).catch(() => undefined),
      armDigestAlarm(env).catch(() => undefined),
    ]);
    const delivery = runHub(env).then((stats) => {
      reportDelivery(env, ctx, stats, { gate: 'instant', source: 'cron' });
      if (stats.waiting > 0) {
        console.warn(
          `push run: waiting=${stats.waiting} devices=${stats.devices} sent=${stats.sent} dead=${stats.dead} invalid=${stats.invalid} unauthorized=${stats.unauthorized} retry=${stats.retry} failed=${stats.failed} marked=${stats.marked} ms=${stats.milliseconds} cron=${controller.cron}`,
        );
      }
    });
    ctx.waitUntil(
      Promise.all([optionalStages, delivery])
        .then(() => undefined)
        .catch((error: unknown) => {
          // Awaited by `waitUntil`, so it reaches the Workers log. It carries a
          // message and never a payload, an endpoint or a token.
          console.error(
            `push run failed: ${error instanceof DatabaseUnavailable ? `${error.status} ${error.message}` : 'unexpected error'}`,
          );
        }),
    );
  },

  /** The optional queue, for a burst the cron should not have to wait a minute for. */
  async queue(batch: MessageBatch<PushMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      try {
        if (message.body.type !== 'flush') {
          message.ack();
          continue;
        }
        const stats = await runHub(env, {
          ...(message.body.limit !== undefined ? { limit: message.body.limit } : {}),
        });
        reportDelivery(env, undefined, stats, { gate: 'instant', source: 'queue' });
        message.ack();
      } catch (error) {
        // `retry` puts it back on the queue with its own backoff. A message that
        // cannot be delivered is retried by the queue, not by a loop here.
        void error;
        message.retry({ delaySeconds: 30 });
      }
    }
  },

  /** The HTTP trigger: health for a monitor, and a manual run for an operator. */
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin') ?? '';
    const allowed = adminOrigins(env.ADMIN_ORIGINS);
    const corsHeaders: Record<string, string> = {
      vary: 'origin',
      ...(allowed.includes(origin)
        ? {
            'access-control-allow-origin': origin,
            'access-control-allow-headers': 'authorization, content-type',
            'access-control-allow-methods': 'GET, POST, OPTIONS',
            'access-control-max-age': '600',
          }
        : {}),
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // The digest and mail Workers share this entry point; each deployment's
    // `MESH_ROLE` selects which surface it answers, and the hub is the default.
    const role = (env.MESH_ROLE ?? 'hub').trim().toLowerCase();
    if (role === 'mail') return handleMailRequest(request, env);
    if (
      role === 'digest' &&
      (url.pathname === '/health' ||
        url.pathname === '/digest' ||
        url.pathname === '/internal/digest')
    ) {
      return handleDigestRequest(request, env);
    }
    if (role === 'msg') return handleMessengerRequest(request, env);
    if (url.pathname === '/ingest') {
      if (role !== 'hub') return json({ error: 'not found' }, 404);
      return handleSmartIngest(request, env);
    }
    // The real-time event intake. A Supabase pg_net webhook trigger fires
    // this endpoint the moment a notification row is inserted — replacing
    // the 1-minute cron poll with zero-latency event-driven dispatch. The
    // worker fans the event out to all mesh transports in parallel.
    if (url.pathname === '/webhook' && request.method === 'POST') {
      if (role !== 'hub') return json({ error: 'not found' }, 404);
      const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
      if (secret.length < 32) {
        return json({ error: 'push is not configured on this deployment' }, 503);
      }
      if (!sameSecret(bearerOf(request), secret)) {
        return json({ error: 'forbidden' }, 403);
      }
      const body = await readJsonBody(request);
      if (body === null) return jsonResponse({ error: 'invalid request body' }, 400);
      const eventKind = typeof body['kind'] === 'string' ? body['kind'] : '';
      // Messenger events route to the msg pipeline for immediate delivery;
      // everything else runs the instant delivery pass. Both dispatch to
      // all mesh workers in parallel via the service bindings.
      if (ctx !== undefined) {
        ctx.waitUntil(
          dispatchWebhookEvent(env, body, eventKind)
            .then((stats) => {
              if (stats.waiting > 0 || stats.sent > 0) {
                console.warn(
                  `webhook dispatch: kind=${eventKind} waiting=${stats.waiting} devices=${stats.devices} sent=${stats.sent} ms=${stats.milliseconds}`,
                );
              }
            })
            .catch(() => {
              console.error('webhook dispatch failed: unexpected error');
            }),
        );
      }
      return jsonResponse({ accepted: true, kind: eventKind }, 202);
    }
    if (/^load-\d+$/.test(role) && url.pathname === '/shard/run') {
      if (request.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405);
      return runShardRequest(request, env);
    }

    // An internal call from a sibling Worker to a transport or the hub.
    if (url.pathname === '/internal/run' && (role === 'hub' || role === 'web' || role === 'fcm')) {
      const roleKind = role === 'web' ? 'web' : role === 'fcm' ? 'fcm' : 'hub';
      const handled = await handleInternalRun(request, env, (targetEnv, context) =>
        runTransportFor(targetEnv, roleKind, context),
      );
      if (handled !== null) return handled;
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      const keys = deliveryKeys(env);
      const fcm = fcmCredentials(env);
      const roleName =
        role === 'web'
          ? 'bsdc-push-web'
          : role === 'fcm'
            ? 'bsdc-push-fcm'
            : role === 'digest'
              ? 'bsdc-push-digest'
              : role === 'mail'
                ? 'bsdc-push-mail'
                : role === 'msg'
                  ? 'bsdc-push-msg'
                  : role === 'load-1'
                    ? 'bsdc-push-load-1'
                    : role === 'load-2'
                      ? 'bsdc-push-load-2'
                      : 'bsdc-push';
      const configured =
        role === 'web'
          ? keys !== null
          : role === 'fcm'
            ? fcm !== null
            : role === 'digest'
              ? keys !== null ||
                fcm !== null ||
                env.PUSH_WEB !== undefined ||
                env.PUSH_FCM !== undefined
              : role === 'load-1' || role === 'load-2'
                ? keys !== null || fcm !== null
                : keys !== null || fcm !== null;
      return json(
        {
          worker: roleName,
          status: configured ? 'ok' : 'unconfigured',
          vapid: keys !== null,
          fcm: fcm !== null,
          secret: (env.PUSH_FLUSH_SECRET ?? '').trim().length >= 32,
          database:
            (env.SUPABASE_URL ?? '').trim().length > 0 &&
            (env.SUPABASE_ANON_KEY ?? '').trim().length > 0,
          time: new Date().toISOString(),
          alarm: digestAlarmBound(env),
          ...(role === 'hub' ? meshHealth(env) : {}),
        },
        200,
      );
    }

    if ((url.pathname === '/' || url.pathname === '/run') && request.method === 'POST') {
      if (role !== 'hub' && role !== 'digest') {
        return json({ error: 'not found' }, 404);
      }
      const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
      if (secret.length < 32) {
        // Nothing can be authorised on a deployment that has no secret, so this
        // is a configuration answer, not a rejection: saying "forbidden" would
        // send an operator looking for a wrong password that does not exist.
        return json({ error: 'push is not configured on this deployment' }, 503);
      }
      if (!sameSecret(bearerOf(request), secret)) {
        return json({ error: 'forbidden' }, 403);
      }
      try {
        const stats =
          role === 'digest'
            ? await runDigestPass(env)
            : await runHub(env, {
                ...(url.searchParams.get('limit')
                  ? { limit: Number(url.searchParams.get('limit')) }
                  : {}),
              });
        reportDelivery(env, ctx as TelemetryContext | undefined, stats, {
          gate: role === 'digest' ? 'digest' : 'off',
          source: 'http',
        });
        return new Response(JSON.stringify(stats), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            ...corsHeaders,
          },
        });
      } catch (error) {
        const status =
          error !== null && typeof error === 'object' && 'status' in error
            ? Number((error as { status?: unknown }).status) || 500
            : error instanceof DatabaseUnavailable
              ? error.status
              : 500;
        return json(
          {
            error:
              error instanceof DatabaseUnavailable
                ? error.message
                : status !== 500
                  ? String((error as Error).message ?? 'request refused')
                  : 'unexpected error',
          },
          status,
        );
      }
    }

    return json({ error: 'not found' }, 404);
  },
};

export { emptyStats, MAX_PER_RUN };
