/**
 * The watchdog: one tick, three sweeps, and a log line per thing it did.
 *
 * A tick is `POST /watchdog/tick` or the cron trigger — the same function, so
 * the scheduled run and the manual run cannot drift. What it does, in order:
 *
 *   1. **presence** — `undal.apply_presence_sweep(now)`. Rows that changed are
 *      reported; a row that did not change is not, so a quiet minute produces an
 *      empty array rather than five hundred repetitions of "still online".
 *   2. **purges** — every uid that went offline has its D1 location deleted
 *      through the `TRACKING` binding. The sweep says *which*; this step does it,
 *      because the D1 row is not in Postgres and no SQL function can reach it.
 *   3. **prompts** — every uid whose first disconnect this was gets one data-only
 *      `checkin_prompt` through `NOTIFICATIONS`. Not a banner: a data message.
 *   4. **watchdog** — `undal.run_vendor_watchdog(now)`, which cancels orders whose
 *      kitchen has been unreachable for 120 s and writes why.
 *
 * The order matters. Presence is swept first so the watchdog reads a *fresh*
 * `undal_presence` table rather than the one the previous tick left behind — a
 * vendor who reconnected between ticks is `online` by the time the watchdog asks,
 * and their order survives.
 *
 * Everything here is failure-tolerant in one direction only. A prompt that cannot
 * be sent is logged and the tick continues; an order that cannot be cancelled is
 * left alone and the next tick tries again; but a *sweep* that fails is thrown,
 * because a tick that could not see the truth must not report success.
 */
import {
  VENDOR_PING_INTERVAL_MS,
  VENDOR_UNREACHABLE_MS,
  watchVendor,
  type OrderStatus,
  type PresenceState,
} from '@undal/shared-math';
import type { SupabaseClient } from '@undal/shared-edge';
import type { Fetcher } from '../env.js';

export interface SweepChange {
  uid: string;
  previousState: PresenceState;
  nextState: PresenceState;
  purgeLocation: boolean;
  promptCheckIn: boolean;
}

export interface WatchdogDecision {
  orderId: string;
  storeId: string;
  vendorUid: string;
  status: OrderStatus;
  presence: PresenceState;
  elapsedMs: number;
  action: 'none' | 'ping' | 'cancel';
}

export interface TickResult {
  now: string;
  /** uids the sweep moved to `disconnected`, in the order the database returned them. */
  disconnected: string[];
  /** uids that crossed into `offline`; their D1 location row was purged. */
  offline: string[];
  /** uids that were asked to check in. At most one prompt per disconnect. */
  prompted: string[];
  /** Orders the watchdog cancelled this tick. */
  cancelled: string[];
  /** Orders that were pinged rather than cancelled — silent, not yet late. */
  pinged: string[];
  /** Diagnostics, so a tick that did nothing can still be distinguished from a tick that failed. */
  counts: {
    presenceChanges: number;
    purgeFailures: number;
    promptFailures: number;
    awaitingVendor: number;
  };
}

/* ------------------------------------------------------------------------- */
/* Shape of the database functions' rows                                      */
/* ------------------------------------------------------------------------- */

interface SweepRow {
  uid: string;
  previous_state: PresenceState;
  next_state: PresenceState;
  purge_location: boolean;
  prompt_checkin: boolean;
}

interface WatchdogRow {
  order_id: string;
  store_id: string;
  vendor_uid: string;
  order_status: OrderStatus;
  vendor_presence: PresenceState;
  elapsed_ms: number | string;
  action: string;
  reason: string;
}

interface CancelledRow {
  cancelled_order_id: string;
}

/* ------------------------------------------------------------------------- */
/* Step 1 — presence                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Apply the presence sweep at `now`.
 *
 * `apply_presence_sweep` both decides and writes; this only reads its result. The
 * RPC is idempotent for a repeated `now`, which is what makes a retried tick safe.
 */
export async function sweepPresence(db: SupabaseClient, now: number): Promise<SweepChange[]> {
  const rows = await db.rpc<SweepRow[]>('apply_presence_sweep', {
    p_now: new Date(now).toISOString(),
  });
  return (rows ?? []).map((row) => ({
    uid: row.uid,
    previousState: row.previous_state,
    nextState: row.next_state,
    purgeLocation: row.purge_location,
    promptCheckIn: row.prompt_checkin,
  }));
}

/* ------------------------------------------------------------------------- */
/* Step 2 — purge and prompt, through the other Workers                       */
/* ------------------------------------------------------------------------- */

/**
 * Ask `tracking.api` to delete a rider's location.
 *
 * Returns whether it worked rather than throwing: a failed purge is a row that
 * the tracking Worker's own stale sweep will collect within the hour, and it is
 * not a reason to skip the cancels later in the same tick.
 */
export async function purgeLocation(
  tracking: Fetcher | undefined,
  uid: string,
): Promise<boolean> {
  if (tracking === undefined) return false;
  try {
    const response = await tracking.fetch('https://tracking.internal/tracking/offline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ riderUid: uid, reason: 'presence_offline' }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Raise the check-in prompt.
 *
 * `type: 'checkin_prompt'` with a `data` payload and no `notification` field: the
 * brief is explicit that FCM is data-only, so the client's own service worker
 * decides what to render. A message that carried a `notification` block would be
 * displayed by the OS even when the app is closed, which for a vendor board means
 * a banner they cannot act on — and four of those is a vendor who turns
 * notifications off for the platform entirely.
 */
export async function promptCheckIn(
  notifications: Fetcher | undefined,
  uid: string,
): Promise<boolean> {
  if (notifications === undefined) return false;
  try {
    const response = await notifications.fetch('https://notifications.internal/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid,
        type: 'checkin_prompt',
        data: {
          type: 'checkin_prompt',
          // The grace window the client should use to decide how loudly to nag.
          graceMs: String(VENDOR_UNREACHABLE_MS),
          // Nothing here is order-specific: the prompt is "are you there", and
          // the board it wakes fetches its own orders.
          sentAt: new Date().toISOString(),
        },
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Step 3 — the vendor watchdog                                               */
/* ------------------------------------------------------------------------- */

/** Read the watchdog's decisions for `now`, without acting on them. */
export async function readWatchdog(
  db: SupabaseClient,
  now: number,
): Promise<WatchdogDecision[]> {
  const rows = await db.rpc<WatchdogRow[]>('vendor_watchdog', {
    p_now: new Date(now).toISOString(),
  });
  return (rows ?? []).map((row) => ({
    orderId: row.order_id,
    storeId: row.store_id,
    vendorUid: row.vendor_uid,
    status: row.order_status,
    presence: row.vendor_presence,
    // PostgREST returns bigint as a string; `Number` on a numeric also keeps the
    // comparison honest rather than lexicographic.
    elapsedMs: Number(row.elapsed_ms ?? 0),
    action: row.action === 'cancel' ? 'cancel' : row.action === 'ping' ? 'ping' : 'none',
  }));
}

/**
 * The decisions as `shared-math/watchVendor()` sees them.
 *
 * The database computes the same thing in SQL, because the cron path must not
 * need a TypeScript deployment to cancel an order. This function exists to
 * *cross-check* it: `POST /watchdog/tick?explain=1` returns both, and the test
 * suite asserts they agree on the 119 s / 121 s boundary. Two implementations of
 * one rule is a smell; two implementations that are asserted equal is a contract.
 */
export function crossCheck(decision: WatchdogDecision, now: number): string | null {
  const elapsed = decision.elapsedMs;
  const recomputed = watchVendor({
    orderStatus: decision.status,
    vendorPresence: decision.presence,
    dispatchedAt: now - elapsed,
    now,
  });
  const expected = recomputed.action;
  if (expected === decision.action) return null;
  return `order ${decision.orderId}: database says ${decision.action}, shared-math says ${expected}`;
}

/** Cancel every order the watchdog says is overdue. Returns the ids it moved. */
export async function runWatchdog(db: SupabaseClient, now: number): Promise<string[]> {
  const rows = await db.rpc<CancelledRow[]>('run_vendor_watchdog', {
    p_now: new Date(now).toISOString(),
  });
  return (rows ?? []).map((row) => row.cancelled_order_id).filter((id) => Boolean(id));
}

/* ------------------------------------------------------------------------- */
/* The tick                                                                   */
/* ------------------------------------------------------------------------- */

export interface TickDeps {
  readonly service: SupabaseClient;
  readonly tracking: Fetcher | undefined;
  readonly notifications: Fetcher | undefined;
}

/**
 * Run one full tick.
 *
 * Every outward call is awaited but individually caught, so one unreachable
 * binding cannot stop the cancels. The result is a complete report: what changed,
 * what was sent, what was cancelled, and how much of it failed to send.
 */
export async function runTick(deps: TickDeps, now: number): Promise<TickResult> {
  const changes = await sweepPresence(deps.service, now);

  const disconnected: string[] = [];
  const offline: string[] = [];
  const prompted: string[] = [];
  let purgeFailures = 0;
  let promptFailures = 0;

  for (const change of changes) {
    if (change.nextState === 'disconnected') disconnected.push(change.uid);

    if (change.purgeLocation) {
      offline.push(change.uid);
      const ok = await purgeLocation(deps.tracking, change.uid);
      if (!ok) purgeFailures += 1;
    }

    if (change.promptCheckIn) {
      prompted.push(change.uid);
      const ok = await promptCheckIn(deps.notifications, change.uid);
      if (!ok) promptFailures += 1;
    }
  }

  // Read the decisions *after* the presence sweep wrote, so the watchdog sees
  // the state this tick established rather than the previous tick's.
  const decisions = await readWatchdog(deps.service, now);
  const awaitingVendor = decisions.filter((d) => d.action !== 'none').length;
  const pinged = decisions.filter((d) => d.action === 'ping').map((d) => d.orderId);

  const cancelled = await runWatchdog(deps.service, now);

  return {
    now: new Date(now).toISOString(),
    disconnected,
    offline,
    prompted,
    cancelled,
    pinged,
    counts: {
      presenceChanges: changes.length,
      purgeFailures,
      promptFailures,
      awaitingVendor,
    },
  };
}

/**
 * How often the vendor is pinged while silent.
 *
 * The sweep cancels at 120 s; the ping cadence is `VENDOR_PING_INTERVAL_MS` so a
 * vendor gets seven or eight nudges in that window rather than two. Re-exported
 * from this module so the cron comment in `wrangler.toml` can cite a number
 * rather than restating one.
 */
export const PING_INTERVAL_MS = VENDOR_PING_INTERVAL_MS;
