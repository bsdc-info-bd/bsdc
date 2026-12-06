/**
 * The outbox drain, wired into the one clock the platform has — R41.
 *
 * `services/outbox.ts` knows how to drain; this file knows *when*, and when not to. Three rules,
 * and the first is the one that matters at scale:
 *
 *   1. **One tick drains, and the others step aside.** The cron fires on every instance, and
 *      `claim_outbox` already makes a double drain harmless (skip-locked). The lease is still
 *      taken, because the *log line* is what an operator reads: "two instances drained" is
 *      indistinguishable from "two instances both drained everything", and one structured line
 *      per minute is the thing that makes a quiet minute versus a broken one answerable.
 *   2. **A channel with an open circuit is left pending, not failed.** The breaker lives in the
 *      Worker because the failures it counts are per-minute; writing them to the database would
 *      be a write per send attempt, on the table the drain is already contending for.
 *   3. **A failed drain does not fail the tick.** The sweeps must still run: a push backlog is a
 *      delayed notification, and a cancelled sweep is an order nobody cancelled.
 */
import type { SupabaseClient } from '@undal/shared-edge';
import type { Fetcher } from '../env.js';
import { ChannelBreaker, drain, healthVerdict, type DrainResult } from './outbox.js';

/** How long the drain lease is held. Longer than a drain should ever take; short enough to re-run. */
const DRAIN_LEASE_SECONDS = 45;

/** One drain's worth. Twenty rows is a few seconds of sends and one `claim` round trip. */
const DRAIN_BATCH = 20;

export interface OutboxTickDeps {
  readonly service: SupabaseClient;
  readonly now: number;
  readonly instance: string;
  readonly notifications?: Fetcher;
  readonly dispatch?: Fetcher;
  readonly tracking?: Fetcher;
  readonly internalSecret?: string;
  /** Carried across ticks by the caller, so a circuit opened in one minute is still open in the next. */
  readonly breaker?: ChannelBreaker;
}

export interface OutboxTickResult {
  readonly ran: boolean;
  readonly leased: boolean;
  readonly drain: DrainResult | null;
  readonly page: boolean;
  readonly reason: string;
}

/** The payload shape the notifications Worker has always accepted. */
function pushOf(payload: Record<string, unknown>): {
  uid: string;
  type: string;
  data: Record<string, string>;
} | null {
  const uid = typeof payload['uid'] === 'string' ? payload['uid'] : '';
  const type = typeof payload['type'] === 'string' ? payload['type'] : '';
  if (!uid || !type) return null;

  const data: Record<string, string> = { type };
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'uid' || key === 'type') continue;
    if (value === null || value === undefined) continue;
    // FCM's data payload is `Record<string,string>`; a number here is a 400 from Google.
    data[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return { uid, type, data };
}

/**
 * Run one drain inside the tick.
 *
 * Returns `ran: false` when another instance holds the lease — which is not a problem and must
 * not be logged as one.
 */
export async function runOutboxTick(deps: OutboxTickDeps): Promise<OutboxTickResult> {
  const breaker = deps.breaker ?? new ChannelBreaker();

  const leased = await deps.service
    .rpc<boolean>('claim_job_lease', {
      p_name: 'outbox.drain',
      p_holder: deps.instance,
      p_seconds: DRAIN_LEASE_SECONDS,
    })
    .catch(() => false);

  if (!leased) {
    return { ran: false, leased: false, drain: null, page: false, reason: 'another instance is draining' };
  }

  try {
    const result = await drain({
      service: deps.service,
      now: () => deps.now,
      instance: deps.instance,
      batch: DRAIN_BATCH,
      breaker,
      sendPush: async (payload) => {
        const message = pushOf(payload);
        if (!message) {
          // No uid or no type: no retry will supply one, so this is permanent on the first read.
          return { ok: false as const, permanent: true, error: 'a push needs uid and type' };
        }
        if (!deps.notifications) {
          return { ok: false as const, permanent: true, error: 'the notifications binding is not attached' };
        }
        const response = await deps.notifications.fetch('https://notifications.internal/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(deps.internalSecret ? { 'X-Internal-Secret': deps.internalSecret } : {}),
          },
          body: JSON.stringify(message),
        });
        if (response.ok) return { ok: true as const };

        // The body is the only place FCM's reason appears, and the outbox keeps 300 characters
        // of it — enough to tell "unregistered token" from "quota exceeded" a week later.
        const detail = await response.text().catch(() => '');
        // 4xx is the caller's fault — a malformed payload or a token the sender refused — and
        // retrying it five times teaches nothing. 5xx and 429 are the dependency's fault.
        const permanent = response.status >= 400 && response.status < 500 && response.status !== 429;
        return { ok: false as const, permanent, error: `${response.status} ${detail.slice(0, 120)}` };
      },
      ...(deps.dispatch
        ? {
            callInternal: async (kind: string, payload: Record<string, unknown>) => {
              const route = internalRouteFor(kind);
              if (!route || !deps.dispatch) {
                return { ok: false, error: `no internal route for "${kind}"` };
              }
              const response = await deps.dispatch.fetch(route, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(deps.internalSecret ? { 'X-Internal-Secret': deps.internalSecret } : {}),
                },
                body: JSON.stringify(payload),
              });
              return response.ok ? { ok: true } : { ok: false, error: `dispatch ${response.status}` };
            },
          }
        : {}),
    });

    const verdict = healthVerdict(result.health);
    await deps.service
      .rpc('finish_job_lease', {
        p_name: 'outbox.drain',
        p_holder: deps.instance,
        p_result: `sent ${result.sent}, retry ${result.retried}, dead ${result.dead}, skipped ${result.skipped}`,
      })
      .catch(() => undefined);

    return { ran: true, leased: true, drain: result, page: verdict.page, reason: verdict.reason };
  } catch (error) {
    // Release the lease so the next minute retries rather than waiting out the expiry.
    await deps.service
      .rpc('finish_job_lease', {
        p_name: 'outbox.drain',
        p_holder: deps.instance,
        p_result: `failed: ${String((error as Error).message).slice(0, 150)}`,
      })
      .catch(() => undefined);

    return {
      ran: false,
      leased: true,
      drain: null,
      page: true,
      reason: `the drain failed: ${String((error as Error).message).slice(0, 120)}`,
    };
  }
}

/**
 * The internal route for an outbox kind.
 *
 * A list rather than a computed path: an outbox `kind` is a string that arrives from a database
 * row, and turning it into a URL by concatenation is how a queued row becomes a request to a
 * route nobody meant to expose. Unknown kinds are refused, and the row lands in `dead` where an
 * operator can see it.
 */
export function internalRouteFor(kind: string): string | null {
  switch (kind) {
    case 'dispatch.sweep':
      return 'https://dispatch.internal/offers/sweep';
    case 'tracking.sync':
      return 'https://tracking.internal/sync/order';
    default:
      return null;
  }
}
