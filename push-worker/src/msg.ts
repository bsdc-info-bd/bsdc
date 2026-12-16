/**
 * `msg-worker`: the messenger pipeline.
 *
 * Messenger traffic is different from everything else BSDC notifies on: a 1:1
 * or group message, a call ring, a reaction to a message and a read receipt
 * are read the moment they arrive, and they must never be swallowed by a
 * digest or collapsed into a generic summary beside a post like. The
 * messenger pipeline therefore:
 *
 *   - delivers only messenger kinds (`message`, `group_message`,
 *     `call`, `call_missed`, `reaction_message`, `read_receipt`, or any row
 *     whose URL is under `/messages`) on an immediate pass, even for a member
 *     whose digest mode is `daily`/`weekly`;
 *   - collapses **per conversation**: the FCM collapse key and Web Push topic
 *     are `c-<conversation_id>` (sanitised to URL-safe characters), so ten
 *     messages from one thread replace one another instead of stacking;
 *   - keeps ring pushes ephemeral (`ttl: 0s`) and everything else persistent;
 *   - hands the filtered rows to the shared transport functions, which own the
 *     sending, marking and pruning rules.
 *
 * The Worker is stateless: `msg-worker` has no cron and no storage of its own.
 * The hub, a load shard or an operator calls `POST /msg/run` over a service
 * binding with the mesh bearer, or the hub fans messenger work out through the
 * `PUSH_MSG` binding during its normal run.
 */
import { addInto, deliveryKeys, emptyStats, runFcm, runWebPush, type RunStats } from './engine';
import { fcmCredentials, type Env } from './env';
import { callWorker, meshSecret, verifyMeshRequest } from './mesh-http';
import { jsonResponse, readJsonBody, runLimit } from './support';

/** The notification kinds that belong to the messenger pipeline. */
export const MESSENGER_KINDS: ReadonlySet<string> = new Set([
  'message',
  'group_message',
  'call',
  'call_missed',
  'reaction_message',
  'read_receipt',
]);

/** Whether a row is messenger traffic this Worker owns. */
export function isMessengerRow(row: { kind: string; url?: string | null }): boolean {
  const kind = (row.kind ?? '').trim().toLowerCase();
  if (MESSENGER_KINDS.has(kind)) return true;
  return typeof row.url === 'string' && row.url.startsWith('/messages');
}

/** Splits pending rows into messenger rows and the rest. */
export function partitionMessengerRows<T extends { kind: string; url?: string | null }>(
  rows: readonly T[],
): { messenger: T[]; rest: T[] } {
  const messenger: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    if (isMessengerRow(row)) messenger.push(row);
    else rest.push(row);
  }
  return { messenger, rest };
}

/**
 * The messenger pass.
 *
 * The paths `runWebPush` / `runFcm` take, with the messenger kinds kept and
 * everything else skipped before planning. The engine's own `planDeviceDeliveries`
 * already keeps messenger threads in their own topic (`c-<conversation>`),
 * `fcm-core` writes `collapse_key` and the Web Push `Topic` from that topic, and
 * `isEphemeralPush` turns a call ring into `ttl: 0s`.
 */
export async function runMessengerPass(
  env: Env,
  options: { limit?: number; now?: number } = {},
): Promise<RunStats> {
  const started = Date.now();
  const stats = emptyStats();
  const limit = runLimit(options.limit);
  const filter = { keep: isMessengerRow };
  if (deliveryKeys(env) !== null) {
    try {
      addInto(
        stats,
        await runWebPush(env, {
          limit,
          gate: 'off',
          filter,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
      );
    } catch {
      // One transport failing must not stop the other half of the pipeline.
    }
  }
  if (fcmCredentials(env) !== null) {
    try {
      addInto(
        stats,
        await runFcm(env, {
          limit,
          gate: 'off',
          filter,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
      );
    } catch {
      // Reported by the caller as the counters it did get.
    }
  }
  stats.milliseconds = Date.now() - started;
  return stats;
}

/** Whether this deployment has the bindings or credentials to send at all. */
export function messengerConfigured(env: Env): boolean {
  return deliveryKeys(env) !== null || fcmCredentials(env) !== null;
}

export interface MessengerRequest {
  limit: number;
  now?: number;
}

/** Parses an untrusted `/internal/msg` or `/msg/run` body. */
export function readMessengerRequest(body: Record<string, unknown> | null): MessengerRequest {
  const limit = runLimit(body?.['limit']);
  const rawNow = body?.['now'];
  const now = typeof rawNow === 'number' && Number.isFinite(rawNow) ? rawNow : undefined;
  return now !== undefined ? { limit, now } : { limit };
}

/**
 * Handles the messenger Worker's internal endpoints:
 *
 *   GET  /health       -> role and whether any transport credentials exist
 *   POST /msg/run      -> one messenger pass (mesh bearer required)
 *   POST /internal/msg -> alias the hub and load shards call
 */
export async function handleMessengerRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') {
    return jsonResponse({
      worker: 'bsdc-push-msg',
      status: messengerConfigured(env) ? 'ok' : 'unconfigured',
      vapid: deliveryKeys(env) !== null,
      fcm: fcmCredentials(env) !== null,
      secret: meshSecret(env).length >= 32,
    });
  }
  if (
    (url.pathname === '/msg/run' || url.pathname === '/internal/msg') &&
    request.method === 'POST'
  ) {
    if (!verifyMeshRequest(env, request)) return jsonResponse({ error: 'forbidden' }, 403);
    const body = await readJsonBody(request);
    if (body === null) return jsonResponse({ error: 'invalid request body' }, 400);
    const parsed = readMessengerRequest(body);
    try {
      const stats = await runMessengerPass(env, {
        limit: parsed.limit,
        ...(parsed.now !== undefined ? { now: parsed.now } : {}),
      });
      return jsonResponse(stats, 200);
    } catch (error) {
      const status =
        error !== null && typeof error === 'object' && 'status' in error
          ? Number((error as { status?: unknown }).status) || 500
          : 500;
      return jsonResponse({ error: status === 500 ? 'unexpected error' : String(error) }, status);
    }
  }
  return jsonResponse({ error: 'not found' }, 404);
}

/**
 * Called by the hub: asks `msg-worker` for its pass over a service binding, and
 * reports whether it answered. A silent messenger Worker falls back to the
 * hub's own messenger pass.
 */
export async function delegateMessenger(env: Env, limit: number): Promise<RunStats | null> {
  const binding = env.PUSH_MSG;
  if (binding === undefined) return null;
  const call = await callWorker(binding, '/msg/run', meshSecret(env), { limit });
  if (!call.ok || call.body === null) return null;
  const stats = emptyStats();
  for (const key of [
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
  ] as const) {
    const value = call.body[key];
    if (typeof value === 'number' && Number.isFinite(value)) stats[key] = value;
  }
  return stats;
}
