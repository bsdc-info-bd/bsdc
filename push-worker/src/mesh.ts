/**
 * The notification mesh: who delegates to whom, and how a pass composes.
 *
 * Five Workers, one job each:
 *
 *   bsdc-push          the hub. `POST /run` is what the database trigger, the
 *                      site and an operator already call. It fans out to the
 *                      two transports — `bsdc-push-web` and `bsdc-push-fcm` —
 *                      over service bindings, runs the digest pass on
 *                      `bsdc-push-digest`, and answers with the summed counters.
 *                      With no bindings configured (or `MESH_DIRECT=1`) it runs
 *                      the engine itself, exactly as the single Worker always
 *                      did; if one sibling fails, the half it owns is run in
 *                      place so a mesh problem degrades rather than silences.
 *   bsdc-push-web      RFC 8291 Web Push (VAPID), `DIGEST_GATE=instant`
 *   bsdc-push-fcm      FCM HTTP v1 (data-only HIGH for Android), `DIGEST_GATE=instant`
 *   bsdc-push-digest   member digests: decides who is due, asks for the wording,
 *                      delegates the sending back to the transports
 *   bsdc-push-mail     the digest wording: turns a member's counts into one
 *                      banner in Bangla and English
 *
 * Service graph (shallow, never a cycle):
 *
 *   hub ──► web    (POST /internal/run)
 *       ──► fcm    (POST /internal/run)
 *       ──► digest (POST /digest) ──► web/fcm (POST /internal/run)
 *                                 └─► mail    (POST /compose)
 */
import type { Env } from './env';
import {
  deliveryKeys,
  emptyStats,
  parseDigestWords,
  runFcm,
  runPush,
  runWebPush,
  type RunStats,
} from './engine';
import { fcmCredentials } from './env';
import {
  callWorker,
  deliveryRunIncomplete,
  digestRunIncomplete,
  meshSecret,
  numericFields,
  TRANSPORT_COUNTER_KEYS,
  verifyMeshRequest,
} from './mesh-http';
import { jsonResponse, readJsonBody, runLimit, type WorkerCounters } from './support';
import { digestGateFrom } from './digest';
import { runDigestPass, type DigestPassResult } from './digest-worker';
import { delegateMessenger, isMessengerRow } from './msg';
import { circuitOpen, parseShardIndex, recordFailure, recordSuccess, shardOf } from './shard';

export interface MeshBindings {
  web: boolean;
  fcm: boolean;
  digest: boolean;
  msg: boolean;
  load1: boolean;
  load2: boolean;
}

/** Which Workers this deployment actually has a binding for. */
export function meshBindings(env: Env): MeshBindings {
  return {
    web: env.PUSH_WEB !== undefined,
    fcm: env.PUSH_FCM !== undefined,
    digest: env.PUSH_DIGEST !== undefined,
    msg: env.PUSH_MSG !== undefined,
    load1: env.PUSH_LOAD_1 !== undefined,
    load2: env.PUSH_LOAD_2 !== undefined,
  };
}

/** Whether the hub should run the engine itself instead of delegating. */
export function directMode(env: Env): boolean {
  if ((env.MESH_DIRECT ?? '').trim() === '1') return true;
  const bindings = meshBindings(env);
  return (
    !bindings.web &&
    !bindings.fcm &&
    !bindings.digest &&
    !bindings.msg &&
    !bindings.load1 &&
    !bindings.load2 &&
    env.PUSH_LOAD_3 === undefined &&
    env.PUSH_LOAD_4 === undefined
  );
}

function addTransportCounters(target: RunStats, source: Partial<WorkerCounters>): void {
  for (const key of TRANSPORT_COUNTER_KEYS) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      target[key] = (target[key] ?? 0) + value;
    }
  }
}

function addDigestResult(target: RunStats, source: Partial<DigestPassResult>): void {
  target.waiting += source.waiting ?? 0;
  target.devices += source.devices ?? 0;
  target.sent += source.sent ?? 0;
  target.dead += source.dead ?? 0;
  target.invalid += source.invalid ?? 0;
  target.unauthorized += source.unauthorized ?? 0;
  target.retry += source.retry ?? 0;
  target.failed += source.failed ?? 0;
  target.marked += source.marked ?? 0;
  target.skipped += source.skipped ?? 0;
}

interface ShardTarget {
  name: string;
  index: number;
  binding: Fetcher;
}

/**
 * The live load-shard roster: whichever `PUSH_LOAD_N` bindings exist, in slot
 * order, indexed by roster position (0234). The roster — not a constant — is
 * the hash space: with four bound shards a uid lands on `hash(uid) % 4`, with
 * two on `hash(uid) % 2`, and an unbound middle slot (`load-2` missing,
 * `load-3` bound) simply does not exist for this deployment. Every pass
 * recomputes the roster from the environment, so binding a new shard worker
 * widens distribution on the next deploy with no code change.
 */
export function shardTargets(env: Env): ShardTarget[] {
  const slots: Array<readonly [string, Fetcher | undefined]> = [
    ['load-1', env.PUSH_LOAD_1],
    ['load-2', env.PUSH_LOAD_2],
    ['load-3', env.PUSH_LOAD_3],
    ['load-4', env.PUSH_LOAD_4],
  ];
  const targets: ShardTarget[] = [];
  for (const [name, binding] of slots) {
    if (binding !== undefined) targets.push({ name, index: targets.length, binding });
  }
  return targets;
}

/** The binding that owns a member's uid: `hash(uid) % rosterSize` over the live roster. */
export function loadBindingFor(
  env: Env,
  uid: string,
): { name: string; binding: Fetcher; index: number } | null {
  const targets = shardTargets(env);
  if (targets.length === 0) return null;
  return targets[shardOf(uid, targets.length)] ?? null;
}

async function callShard(
  shard: ShardTarget,
  secret: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const call = await callWorker(shard.binding, '/shard/run', secret, payload);
  return call.ok && call.body !== null ? call.body : null;
}

/**
 * Asks the bound load shards to run their half of the instant pass.
 *
 * Each shard covers the members whose uid hashes to its index. The circuit
 * breaker skips a shard that is already known-down instead of waiting on it
 * every minute; a shard that fails this round is failed over to its sibling,
 * which is asked once to cover the whole uid space (`shard: 'all'`).
 *
 * Returns a bitmask of covered shard indexes: all shards covered means the
 * transports do not need to repeat the pass.
 */
export async function runLoadShards(
  env: Env,
  limit: number,
  secret: string,
  stats: RunStats,
  skipMessenger = env.PUSH_MSG !== undefined,
): Promise<number> {
  const targets = shardTargets(env);
  if (targets.length === 0) return 0;

  const skipped: ShardTarget[] = [];
  const candidates: ShardTarget[] = [];
  for (const target of targets) {
    if (circuitOpen(`shard:${target.name}`)) skipped.push(target);
    else candidates.push(target);
  }

  type Round = { target: ShardTarget; body: Record<string, unknown> | null };
  const rounds = await Promise.all(
    candidates.map(
      async (target): Promise<Round> => ({
        target,
        body: await callShard(target, secret, {
          limit,
          gate: 'instant',
          shard: target.name,
          // The roster position is spelled out (0234): with a non-contiguous
          // roster `load-4` may sit at position 2 of 3, and the worker must
          // filter on the position the hub meant, not on its name.
          index: target.index,
          of: targets.length,
          skipMessenger,
        }),
      }),
    ),
  );

  let coverage = 0;
  const failed: ShardTarget[] = [...skipped];
  let survivor: ShardTarget | null = null;
  for (const round of rounds) {
    if (round.body !== null) {
      addTransportCounters(stats, numericFields(round.body, TRANSPORT_COUNTER_KEYS));
      if (!deliveryRunIncomplete(round.body)) {
        recordSuccess(`shard:${round.target.name}`);
        coverage |= 1 << round.target.index;
        survivor = round.target;
      } else {
        // The shard answered, but did not finish its slice. Its successful
        // per-device marks remain in the database; the sibling/hub fallback
        // will read only rows that are still pending.
        recordFailure(`shard:${round.target.name}`);
        failed.push(round.target);
      }
    } else {
      recordFailure(`shard:${round.target.name}`);
      failed.push(round.target);
    }
  }

  // Failover: one failed shard's members are handed to a sibling that just
  // answered, which runs the whole uid space once.
  if (failed.length > 0 && survivor !== null && failed.length < targets.length) {
    const body = await callShard(survivor, secret, {
      limit,
      gate: 'instant',
      shard: 'all',
      of: targets.length,
      skipMessenger,
    });
    if (body !== null) {
      addTransportCounters(stats, numericFields(body, TRANSPORT_COUNTER_KEYS));
      if (!deliveryRunIncomplete(body)) {
        recordSuccess(`shard:${survivor.name}`);
        coverage = (1 << targets.length) - 1;
      } else {
        recordFailure(`shard:${survivor.name}`);
      }
    } else {
      recordFailure(`shard:${survivor.name}`);
    }
  }
  return coverage;
}

/**
 * One shard's pass: the rows whose uid hashes to this shard. `runWebPush` and
 * `runFcm` take a row filter, so the shard runs the same engine over half the
 * uid space; when messenger rows belong to `msg-worker` the shard skips them so
 * a message is never delivered twice.
 */
export interface ShardRunStats extends RunStats {
  /** Whether this shard had at least one usable local transport. */
  configured: boolean;
  /** False when a configured transport failed or left rows retryable. */
  complete: boolean;
}

export async function runShardThrough(
  env: Env,
  shard: string,
  of: number,
  gate: 'off' | 'instant' | 'digest',
  limit: number,
  skipMessenger: boolean,
  indexOverride?: number,
): Promise<ShardRunStats> {
  const size = Math.max(1, Math.trunc(of));
  const all = shard === 'all';
  // The hub sends the roster position it meant (0234); the name is only the
  // fallback for older callers, where `load-2` was the sole non-zero name.
  const index =
    indexOverride !== undefined && Number.isFinite(indexOverride)
      ? Math.max(0, Math.trunc(indexOverride))
      : parseShardIndex(shard);
  const keep = (row: { kind: string; url?: string | null } & { uid?: string }): boolean => {
    if (skipMessenger && isMessengerRow(row)) return false;
    if (all) return true;
    return typeof row.uid === 'string' && shardOf(row.uid, size) === index;
  };
  const stats: ShardRunStats = { ...emptyStats(), configured: false, complete: true };
  const transports: Array<{
    available: boolean;
    run: typeof runWebPush | typeof runFcm;
  }> = [
    { available: deliveryKeys(env) !== null, run: runWebPush },
    { available: fcmCredentials(env) !== null, run: runFcm },
  ];
  for (const transport of transports) {
    if (!transport.available) continue;
    stats.configured = true;
    try {
      const result = await transport.run(env, { limit, gate, filter: { keep } });
      for (const key of TRANSPORT_COUNTER_KEYS) {
        const value = result[key];
        if (typeof value === 'number' && Number.isFinite(value)) {
          stats[key] = (stats[key] ?? 0) + value;
        }
      }
      if (deliveryRunIncomplete({ ...result })) stats.complete = false;
    } catch {
      // Do not report a shard as covered when its only configured transport
      // could not run. The hub will use its transports instead.
      stats.complete = false;
    }
  }
  if (!stats.configured) stats.complete = false;
  return stats;
}

export interface MeshRunOptions {
  limit?: number;
}

/**
 * One pass of the mesh.
 *
 * The hub owns the clock and fans the pass out over service bindings:
 *
 *   1. `msg-worker` (when bound) delivers messenger rows immediately.
 *   2. The two consistent-hash load shards (when bound) deliver the rest of the
 *      `instant` pass — each member belongs to `hash(uid) % 2` — with
 *      `load-1 → load-2` failover when one shard is down.
 *   3. `digest-worker` ticks for the members whose digest boundary is reached.
 *   4. When the shards are not bound (or none answered), `bsdc-push-web` and
 *      `bsdc-push-fcm` take the instant pass exactly as they did before the
 *      shards existed; whichever half still did not answer is run in place.
 *
 * Every half degrades rather than silences: a missing or silent sibling is
 * replaced by the hub's own engine for that slice of the work.
 */
export async function runMesh(env: Env, options: MeshRunOptions = {}): Promise<RunStats> {
  const started = Date.now();
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) {
    const error = new Error('PUSH_FLUSH_SECRET is not set to a long enough value');
    (error as Error & { status?: number }).status = 503;
    throw error;
  }
  const limit = runLimit(options.limit);
  if (directMode(env)) {
    // A single-worker deployment still has to honour digest preferences. The
    // instant gate lets messenger rows through immediately, holds ordinary
    // digest rows, and the digest pass releases only rows whose boundary is due.
    const stats = await runPush(env, { limit, gate: 'instant' });
    if (stats.skipped > 0) {
      try {
        addDigestResult(stats, await runDigestPass(env, { now: Date.now() }));
      } catch {
        // Instant delivery still answers if the digest half is unavailable.
      }
    }
    stats.milliseconds = Date.now() - started;
    return stats;
  }

  const stats = emptyStats();
  const mesh = meshSecret(env);
  const webBinding = env.PUSH_WEB;
  const fcmBinding = env.PUSH_FCM;
  const digestBinding = env.PUSH_DIGEST;
  const msgBinding = env.PUSH_MSG;
  const shardRoster = shardTargets(env);
  const hasShards = shardRoster.length > 0;
  let answeredDigest = false;

  // The digest tick covers members on hourly/daily/weekly; it runs beside the
  // instant pass because it never sends an urgent or instant row.
  const digestCall = (): Promise<void> =>
    digestBinding === undefined
      ? Promise.resolve()
      : callWorker(digestBinding, '/digest', mesh, { now: Date.now() }).then((call) => {
          if (call.ok && call.body !== null) {
            answeredDigest = !digestRunIncomplete(call.body);
            addDigestResult(stats, call.body as Partial<DigestPassResult>);
          }
        });

  // Start the messenger and digest halves together. Instant passes always
  // exclude messenger rows when a delegate is configured; if that delegate
  // fails or is incomplete, the messenger-only fallback below retries the rows
  // which are still pending. Successful rows are already marked per device.
  const messenger = (): Promise<boolean> =>
    msgBinding === undefined
      ? Promise.resolve(false)
      : delegateMessenger(env, limit)
          .then((result) => {
            if (result === null) return false;
            addTransportCounters(stats, result as Partial<WorkerCounters>);
            return result.complete !== false;
          })
          .catch(() => false);
  let messengerAnswered = false;
  const messengerPromise = messenger().then((answered) => {
    messengerAnswered = answered;
    return answered;
  });
  const digestPromise = digestCall();
  const skipMessenger = msgBinding !== undefined;
  const instantBody = {
    limit,
    gate: 'instant' as const,
    ...(skipMessenger ? { skipMessenger: true } : {}),
  };

  if (hasShards) {
    const [, coverage] = await Promise.all([
      messengerPromise,
      runLoadShards(env, limit, mesh, stats, skipMessenger),
    ]);
    const allCovered = coverage === (1 << shardRoster.length) - 1;
    if (!allCovered) {
      // At least one shard did not answer its half: the transports (or the
      // hub's own engine) cover the instant pass. Rows already delivered by a
      // working shard are marked in the database and will not be picked again.
      await runInstantFallback(env, {
        limit,
        mesh,
        stats,
        skipMessenger,
        webBinding,
        fcmBinding,
      });
    }
  } else {
    const webAnswered =
      webBinding === undefined
        ? Promise.resolve(false)
        : callWorker(webBinding, '/internal/run', mesh, instantBody).then((call) => {
            if (call.ok && call.body !== null) {
              addTransportCounters(stats, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
              return !deliveryRunIncomplete(call.body);
            }
            return false;
          });
    const fcmAnswered =
      fcmBinding === undefined
        ? Promise.resolve(false)
        : callWorker(fcmBinding, '/internal/run', mesh, instantBody).then((call) => {
            if (call.ok && call.body !== null) {
              addTransportCounters(stats, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
              return !deliveryRunIncomplete(call.body);
            }
            return false;
          });
    const [, webOk, fcmOk] = await Promise.all([messengerPromise, webAnswered, fcmAnswered]);
    if (!webOk && deliveryKeys(env) !== null) {
      try {
        addDigestResult(
          stats,
          await runWebPush(env, {
            limit,
            gate: 'instant',
            ...(skipMessenger ? { filter: { keep: (row) => !isMessengerRow(row) } } : {}),
          }),
        );
      } catch {
        // The hub still answers with what the other halves did.
      }
    }
    if (!fcmOk && fcmCredentials(env) !== null) {
      try {
        addDigestResult(
          stats,
          await runFcm(env, {
            limit,
            gate: 'instant',
            ...(skipMessenger ? { filter: { keep: (row) => !isMessengerRow(row) } } : {}),
          }),
        );
      } catch {
        // Same.
      }
    }
  }

  await messengerPromise;
  if (msgBinding !== undefined && !messengerAnswered) {
    // The delegate did not finish every pending messenger row. Retry only
    // those rows through the transports; the instant pass above deliberately
    // excluded them, so this cannot duplicate a successful delegate send.
    await runInstantFallback(env, {
      limit,
      mesh,
      stats,
      skipMessenger: false,
      onlyMessenger: true,
      webBinding,
      fcmBinding,
    });
  }

  await digestPromise;
  if (!answeredDigest) {
    // No digest Worker answered — unbound, or bound and silent. Running the
    // digest pass here keeps hourly/daily/weekly members' held rows moving.
    try {
      addDigestResult(stats, await runDigestPass(env, { now: Date.now() }));
    } catch {
      // Same.
    }
  }

  stats.milliseconds = Date.now() - started;
  return stats;
}

/** The transports (and the hub's own engine) covering an unanswered instant pass. */
async function runInstantFallback(
  env: Env,
  options: {
    limit: number;
    mesh: string;
    stats: RunStats;
    skipMessenger: boolean;
    onlyMessenger?: boolean;
    webBinding: Fetcher | undefined;
    fcmBinding: Fetcher | undefined;
  },
): Promise<void> {
  const {
    limit,
    mesh,
    stats,
    skipMessenger,
    onlyMessenger = false,
    webBinding,
    fcmBinding,
  } = options;
  const keep = onlyMessenger
    ? { keep: isMessengerRow }
    : skipMessenger
      ? { keep: (row: { kind: string; url?: string | null }) => !isMessengerRow(row) }
      : undefined;
  const body = {
    limit,
    gate: 'instant',
    ...(onlyMessenger ? { onlyMessenger: true } : skipMessenger ? { skipMessenger: true } : {}),
  };
  const [webOk, fcmOk] = await Promise.all([
    webBinding === undefined
      ? Promise.resolve(false)
      : callWorker(webBinding, '/internal/run', mesh, body).then((call) => {
          if (call.ok && call.body !== null) {
            addTransportCounters(stats, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
            return !deliveryRunIncomplete(call.body);
          }
          return false;
        }),
    fcmBinding === undefined
      ? Promise.resolve(false)
      : callWorker(fcmBinding, '/internal/run', mesh, body).then((call) => {
          if (call.ok && call.body !== null) {
            addTransportCounters(stats, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
            return !deliveryRunIncomplete(call.body);
          }
          return false;
        }),
  ]);
  if (!webOk && deliveryKeys(env) !== null) {
    try {
      addDigestResult(
        stats,
        await runWebPush(env, {
          limit,
          gate: 'instant',
          ...(keep !== undefined ? { filter: keep } : {}),
        }),
      );
    } catch {
      // The hub still answers with what the other halves did.
    }
  }
  if (!fcmOk && fcmCredentials(env) !== null) {
    try {
      addDigestResult(
        stats,
        await runFcm(env, {
          limit,
          gate: 'instant',
          ...(keep !== undefined ? { filter: keep } : {}),
        }),
      );
    } catch {
      // Same.
    }
  }
}

/** A small status document for `GET /health` on the hub. */
export function meshHealth(env: Env): Record<string, unknown> {
  const bindings = meshBindings(env);
  return {
    mesh: directMode(env) ? 'direct' : 'delegated',
    workers: {
      web: bindings.web,
      fcm: bindings.fcm,
      digest: bindings.digest,
      msg: bindings.msg,
      load1: bindings.load1,
      load2: bindings.load2,
      load3: env.PUSH_LOAD_3 !== undefined,
      load4: env.PUSH_LOAD_4 !== undefined,
    },
    /** Live load-shard roster size (0234): the bound `PUSH_LOAD_N` count. */
    shards: shardTargets(env).length,
    internalSecret: (env.PUSH_INTERNAL_SECRET ?? '').trim().length >= 32,
    alarm: env.DIGEST_ALARM !== undefined,
  };
}

const GATES = new Set(['off', 'instant', 'digest']);

/**
 * Handles an authenticated internal call from a sibling Worker to a transport.
 * Returns null when the path is not `/internal/run`, so the caller falls
 * through to its public routes.
 */
export interface InternalRunContext {
  gate: 'off' | 'instant' | 'digest';
  limit: number;
  uids?: string[];
  digestWords?: NonNullable<ReturnType<typeof parseDigestWords>>;
  /** Skip messenger rows: the `msg-worker` already delivered them this tick. */
  skipMessenger?: boolean;
  /** Retry only messenger rows after a failed or incomplete messenger delegate. */
  onlyMessenger?: boolean;
}

export type InternalRunRunner = (env: Env, context: InternalRunContext) => Promise<RunStats>;

export async function handleInternalRun(
  request: Request,
  env: Env,
  run: InternalRunRunner,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/internal/run') return null;
  if (request.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405);
  if (!verifyMeshRequest(env, request)) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await readJsonBody(request);
  if (body === null) return jsonResponse({ error: 'invalid request body' }, 400);
  const limit = runLimit(body['limit']);
  const configured = digestGateFrom(env);
  const requested = typeof body['gate'] === 'string' ? body['gate'] : '';
  // The caller names the pass it is running; the deployment's own gate is the
  // default when the body names none (an operator calling /internal/run by hand).
  const gate = GATES.has(requested) ? (requested as 'off' | 'instant' | 'digest') : configured;
  try {
    const stats = await run(env, readInternalRunContext(body, gate, limit));
    return jsonResponse({ ...stats, complete: !deliveryRunIncomplete({ ...stats }) }, 200);
  } catch (error) {
    const status =
      error !== null && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: unknown }).status) || 500
        : 500;
    const message = error instanceof Error && status !== 500 ? error.message : 'unexpected error';
    return jsonResponse({ error: message }, status);
  }
}

/** Parses the optional per-member narrowing out of an internal run body. */
export function readInternalRunContext(
  body: Record<string, unknown>,
  gate: 'off' | 'instant' | 'digest',
  limit: number,
): InternalRunContext {
  const rawUids = body['uids'];
  const uids = Array.isArray(rawUids)
    ? rawUids
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
        .slice(0, 50)
    : undefined;
  const digestWords = parseDigestWords(body['digestWords']);
  const onlyMessenger = body['onlyMessenger'] === true;
  const skipMessenger = !onlyMessenger && body['skipMessenger'] === true;
  return {
    gate,
    limit,
    ...(uids !== undefined && uids.length > 0 ? { uids } : {}),
    ...(digestWords !== null ? { digestWords } : {}),
    ...(skipMessenger ? { skipMessenger } : {}),
    ...(onlyMessenger ? { onlyMessenger } : {}),
  };
}
