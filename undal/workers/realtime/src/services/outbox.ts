/**
 * The outbox drain — R41.
 *
 * The platform's least glamorous and most load-bearing loop. Every "the order never rang" and
 * "the kitchen never saw it" incident is one of three things, and this file is the answer to
 * all three:
 *
 *   1. **The message was never written.** Fixed in `0188` by a trigger: the intent is written
 *      in the same transaction as the fact. This file no longer has a "send" path that runs
 *      after an insert — it only drains what the database already promised.
 *   2. **The message was written and the Worker died before sending it.** Fixed by the lease
 *      (`claim_outbox` claims with `skip locked` and a two-minute expiry; `reap_stale_outbox`
 *      counts the attempt for a row whose holder died), so the next drain picks it up and the
 *      attempt budget still ends it in `dead` rather than looping.
 *   3. **The dependency is down.** Fixed by the breaker below: after N consecutive failures a
 *      channel is *opened*, the drain stops calling it and leaves its rows pending, and the
 *      whole minute's worth of sends goes out in one burst when the dependency comes back. A
 *      retry storm against an FCM outage is how a platform turns a five-minute blip into a
 *      support queue.
 *
 * ### Why the backoff is in SQL, not here
 *
 * `settle_outbox` computes `2^attempts` up to ten minutes. Doing it here would mean two
 * Workers computing two schedules for one row, and the loser's `next_attempt_at` wins the last
 * write. The database owns the clock; this file decides *outcome*, not *time*.
 */
import type { SupabaseClient } from '@undal/shared-edge';
import { isNotificationType } from '@undal/shared-edge';

/* ------------------------------------------------------------------------- */
/* The breaker                                                                */
/* ------------------------------------------------------------------------- */

export type Channel = 'push' | 'internal' | 'webhook';

export interface BreakerOptions {
  /** Consecutive failures that open the circuit. Three is the default: one is noise, ten is an outage. */
  readonly threshold?: number;
  /** How long an open circuit stays open before one probe is allowed through. */
  readonly cooldownMs?: number;
}

export interface BreakerState {
  readonly failures: number;
  readonly openUntil: number;
  /** The last failure, for the operator screen. Never a customer payload. */
  readonly lastError: string;
}

/**
 * A circuit breaker per channel.
 *
 * `halfOpen` is the part everybody forgets: an open circuit that closes on a timer alone will
 * re-open on the next failure and never let the recovery through. This one allows a single
 * probe after the cooldown, and only a success closes it. A failure during the probe re-opens
 * immediately — a dependency that fails its probe is still down, whatever the clock says.
 */
export class ChannelBreaker {
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly state = new Map<Channel, BreakerState>();
  private probing = new Set<Channel>();

  constructor(options: BreakerOptions = {}) {
    this.threshold = options.threshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 30_000;
  }

  /** May this channel be called at `now`? */
  allows(channel: Channel, now: number): boolean {
    const entry = this.state.get(channel);
    if (!entry) return true;
    if (entry.openUntil === 0) return true;
    if (now >= entry.openUntil && !this.probing.has(channel)) {
      this.probing.add(channel);
      return true;
    }
    return false;
  }

  /** A call succeeded: the circuit closes and the failure count resets. */
  succeeded(channel: Channel): void {
    this.probing.delete(channel);
    this.state.delete(channel);
  }

  /** A call failed: count it, and open the circuit at the threshold. */
  failed(channel: Channel, error: string, now: number): void {
    const previous = this.state.get(channel) ?? { failures: 0, openUntil: 0, lastError: '' };
    const failures = previous.failures + 1;
    // A failure during a probe re-opens instantly: the dependency did not recover.
    const open = failures >= this.threshold || this.probing.has(channel);
    this.probing.delete(channel);
    this.state.set(channel, {
      failures,
      openUntil: open ? now + this.cooldownMs : 0,
      lastError: error.slice(0, 200),
    });
  }

  /** The breaker's view, for the health line the operator reads. */
  snapshot(): Record<Channel, BreakerState & { open: boolean }> {
    const out = {} as Record<Channel, BreakerState & { open: boolean }>;
    for (const channel of ['push', 'internal', 'webhook'] as const) {
      const entry = this.state.get(channel) ?? { failures: 0, openUntil: 0, lastError: '' };
      out[channel] = { ...entry, open: entry.openUntil > 0 };
    }
    return out;
  }
}

/* ------------------------------------------------------------------------- */
/* The drain                                                                  */
/* ------------------------------------------------------------------------- */

/** One claimed row, as `claim_outbox` returns it. */
export interface OutboxRow {
  readonly id: string;
  readonly kind: string;
  readonly channel: Channel;
  readonly payload: Record<string, unknown>;
  readonly dedupe_key: string;
  readonly status: string;
  readonly attempts: number;
  readonly max_attempts: number;
}

export type Outcome = 'sent' | 'retry' | 'dead';

export interface DrainDeps {
  readonly service: SupabaseClient;
  readonly now: () => number;
  /** The instance name, so a stuck row can be attributed to a release. */
  readonly instance: string;
  /** Send one push. Throwing means "transient"; returning a refusal means "give up". */
  readonly sendPush: (
    payload: Record<string, unknown>,
  ) => Promise<{ ok: true } | { ok: false; permanent: boolean; error: string }>;
  /** Call another Worker, for `internal` rows such as a tracking mirror or a dispatch sweep. */
  readonly callInternal?: (
    kind: string,
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Partner webhooks; absent until a partner exists, and a row for one is then `dead`. */
  readonly sendWebhook?: (
    kind: string,
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string }>;
  readonly breaker?: ChannelBreaker;
  readonly batch?: number;
}

export interface DrainResult {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly dead: number;
  /** Rows left alone because their channel's circuit is open. Pending, not lost. */
  readonly skipped: number;
  readonly reaped: number;
  readonly health: {
    readonly pending: number;
    readonly inflight: number;
    readonly dead: number;
    readonly sentLastHour: number;
    readonly oldestPendingSeconds: number;
  };
}

/**
 * One drain.
 *
 * Order matters: **reap, then claim, then send**. Reaping first means a row whose lease expired
 * while its holder was dying is available in this same pass rather than the next one; claiming
 * after reaping means the batch is not half stale rows.
 */
export async function drain(deps: DrainDeps): Promise<DrainResult> {
  const now = deps.now();
  const breaker = deps.breaker ?? new ChannelBreaker();

  const reaped = await numberFrom(deps.service.rpc<number>('reap_stale_outbox', {}));

  const rows =
    (await deps.service.rpc<OutboxRow[]>('claim_outbox', {
      p_limit: deps.batch ?? 20,
      p_instance: deps.instance,
    })) ?? [];

  let sent = 0;
  let retried = 0;
  let dead = 0;
  let skipped = 0;

  for (const row of rows) {
    // An open circuit leaves the row `inflight` until its lease expires, then the reaper puts
    // it back. That is deliberate: settling it as `retry` would spend an attempt on a failure
    // the platform already knows about, and a five-minute outage would exhaust the budget of
    // every message queued during it.
    if (!breaker.allows(row.channel, now)) {
      skipped += 1;
      continue;
    }

    const result = await attempt(deps, row);
    if (result.ok) {
      breaker.succeeded(row.channel);
      await settle(deps.service, row.id, 'sent', '');
      sent += 1;
      continue;
    }

    breaker.failed(row.channel, result.error, now);
    const outcome: Outcome = result.permanent ? 'dead' : 'retry';
    await settle(deps.service, row.id, outcome, result.error);
    if (outcome === 'dead') dead += 1;
    else retried += 1;
  }

  const health = await readHealth(deps.service);

  return { claimed: rows.length, sent, retried, dead, skipped, reaped, health };
}

/**
 * Try one row once.
 *
 * A payload with no recognisable kind is **permanent**: there is no notification type that
 * matches it, so no retry will ever make it sendable, and retrying it five times spends four
 * seconds of a Worker and four rows of a log to learn what the first attempt knew.
 */
async function attempt(
  deps: DrainDeps,
  row: OutboxRow,
): Promise<{ ok: true } | { ok: false; permanent: boolean; error: string }> {
  try {
    if (row.channel === 'push') {
      if (!isNotificationType(row.kind)) {
        return { ok: false, permanent: true, error: `no notification type "${row.kind}"` };
      }
      // The recipient is checked here rather than only in the sender, because "this row can
      // never be delivered" is a decision about the row, and every sender would have to repeat
      // it. A push with no uid is dead on the first attempt, not after five.
      if (typeof row.payload['uid'] !== 'string' || row.payload['uid'] === '') {
        return { ok: false, permanent: true, error: 'a push needs a uid' };
      }
      // The `type` is what FCM routes on and what the app switches over to pick a channel. A row
      // without one is rejected by the sender as a 400 — so rejecting it here makes it dead on
      // the first attempt instead of after the 4xx path has spent a send learning it.
      if (typeof row.payload['type'] !== 'string' || row.payload['type'] === '') {
        return { ok: false, permanent: true, error: 'a push needs a type' };
      }
      return await deps.sendPush(row.payload);
    }

    if (row.channel === 'internal') {
      if (!deps.callInternal) return { ok: false, permanent: true, error: 'no internal caller bound' };
      const result = await deps.callInternal(row.kind, row.payload);
      return result.ok ? { ok: true } : { ok: false, permanent: false, error: result.error ?? 'internal call failed' };
    }

    if (!deps.sendWebhook) return { ok: false, permanent: true, error: 'no partner webhook configured' };
    const result = await deps.sendWebhook(row.kind, row.payload);
    return result.ok ? { ok: true } : { ok: false, permanent: false, error: result.error ?? 'webhook failed' };
  } catch (error) {
    // A thrown send is treated as transient: the common causes are a socket, a timeout and a
    // 503, and all three are worth one more attempt. A *malformed* message throws nothing —
    // FCM answers 400, which `sendPush` reports as permanent.
    return { ok: false, permanent: false, error: String((error as Error).message ?? error) };
  }
}

async function settle(
  service: SupabaseClient,
  id: string,
  outcome: Outcome,
  error: string,
): Promise<void> {
  await service.rpc('settle_outbox', { p_id: id, p_outcome: outcome, p_error: error });
}

async function numberFrom(promise: Promise<unknown>): Promise<number> {
  const value = await promise.catch(() => 0);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface HealthRow {
  pending: number | string;
  inflight: number | string;
  dead: number | string;
  sent_last_hour: number | string;
  oldest_pending_seconds: number | string;
}

async function readHealth(service: SupabaseClient): Promise<DrainResult['health']> {
  const rows = await service.rpc<HealthRow[]>('outbox_health', {}).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : (rows as unknown as HealthRow | undefined);
  return {
    pending: Number(row?.pending ?? 0),
    inflight: Number(row?.inflight ?? 0),
    dead: Number(row?.dead ?? 0),
    sentLastHour: Number(row?.sent_last_hour ?? 0),
    oldestPendingSeconds: Number(row?.oldest_pending_seconds ?? 0),
  };
}

/**
 * Should this health reading page somebody?
 *
 * Three conditions, and each has been the first sign of a different incident:
 *   * **dead > 0** — a message the platform has given up on. Always worth a page: it is the only
 *     state the outbox cannot recover from on its own.
 *   * **oldest pending > 5 minutes** — the drain is not running, or the circuit is open past any
 *     plausible blip. Five minutes is the threshold because the dispatch sweep runs every
 *     minute and a rider offer expires in sixty seconds.
 *   * **pending > 500** — a backlog that is growing faster than it drains, even if the oldest
 *     row is recent.
 */
export function healthVerdict(health: DrainResult['health']): {
  readonly page: boolean;
  readonly reason: string;
} {
  if (health.dead > 0) {
    return { page: true, reason: `${health.dead} delivery(ies) given up on` };
  }
  if (health.oldestPendingSeconds > 300) {
    return {
      page: true,
      reason: `oldest queued delivery has waited ${Math.round(health.oldestPendingSeconds / 60)} minutes`,
    };
  }
  if (health.pending > 500) {
    return { page: true, reason: `${health.pending} deliveries queued and not draining` };
  }
  return { page: false, reason: '' };
}
