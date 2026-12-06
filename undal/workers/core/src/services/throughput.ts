/**
 * The kitchen's throughput — R44, `0195`.
 *
 * Three questions, and the reason each is asked at a different moment:
 *
 *   1. **May this order be placed?** — asked at checkout, answered by a database trigger
 *      (`guard_store_capacity`), and mirrored here as a *read* so the store card can say
 *      "not taking orders until 20:40" before a customer fills a basket. The trigger is the
 *      guard; this is the sign on the door.
 *   2. **How busy is the shop?** — asked by the vendor board and by the customer's store
 *      card. One function (`store_capacity_state`), four words, one line.
 *   3. **What will break its promise next?** — asked only by the kitchen, because only the
 *      kitchen can still do something about it. This is a *forward* look: `0194`'s late list
 *      is history by the time it appears here.
 *
 * ### The one number this file owns
 *
 * `headroom`, and it is deliberately *not* recomputed: `store_capacity_state` returns it,
 * because the limit and the load are both the database's and subtracting them anywhere else
 * would give a second answer to "can I take one more". What this file owns is the sentence
 * when the answer is no, and the rule that a paused shop's estimate is the pause's own end
 * rather than an open-ended "later".
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

/** The four states `store_capacity_state` returns, as a union rather than a string. */
export type CapacityState = 'open' | 'busy' | 'full' | 'paused';

export interface Capacity {
  readonly state: CapacityState;
  readonly liveOrders: number;
  readonly limit: number;
  readonly headroom: number;
  readonly pausedUntil: string | null;
  readonly pauseReason: string;
  readonly pauseMinutes: number;
  readonly line: string;
}

export interface AtRiskOrder {
  readonly orderId: string;
  readonly status: string;
  readonly prepMinutes: number;
  readonly minutesElapsed: number;
  /** Negative once the promise has already broken. */
  readonly minutesLeft: number;
}

export interface Throughput {
  readonly capacity: Capacity;
  readonly atRisk: readonly AtRiskOrder[];
  readonly atRiskCount: number;
  readonly late: number;
  readonly recent: ReadonlyArray<{
    kind: string;
    liveOrders: number;
    limitOrders: number;
    reason: string;
    createdAt: string;
  }>;
  readonly line: string;
}

interface RawCapacity {
  state: string;
  liveOrders: number | string;
  limit: number | string;
  headroom: number | string;
  pausedUntil: string | null;
  pauseReason: string;
  pauseMinutes: number | string;
  line: string;
}

interface RawThroughput {
  capacity: RawCapacity;
  atRisk: Array<{
    order_id: string;
    status: string;
    prep_minutes: number | string | null;
    minutes_elapsed: number | string | null;
    minutes_left: number | string | null;
  }> | null;
  atRiskCount: number | string;
  late: number | string;
  recent: Array<{
    kind: string;
    live_orders: number | string;
    limit_orders: number | string;
    reason: string;
    created_at: string;
  }> | null;
  line: string;
}

const STATES: readonly CapacityState[] = ['open', 'busy', 'full', 'paused'];

function int(value: number | string | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function capacityOf(raw: RawCapacity): Capacity {
  const state = STATES.includes(raw.state as CapacityState)
    ? (raw.state as CapacityState)
    : 'open';
  return {
    state,
    liveOrders: int(raw.liveOrders),
    limit: int(raw.limit),
    headroom: int(raw.headroom),
    pausedUntil: raw.pausedUntil ?? null,
    pauseReason: String(raw.pauseReason ?? ''),
    pauseMinutes: int(raw.pauseMinutes),
    line: String(raw.line ?? ''),
  };
}

/**
 * The sign on the door, for a customer who has not ordered yet.
 *
 * `canOrder` is the field a store card reads. It is false for `full` as well as `paused`:
 * a shop at its limit would refuse the insert anyway, and letting a customer build a basket
 * that the database will reject at the last screen is the worst possible place to say no.
 * A scheduled order is the exception, and it is the *caller's* to make — this read does not
 * know whether the customer is ordering now or for tomorrow, so it says `canOrderNow` and
 * lets the screen phrase it.
 */
export async function capacity(db: SupabaseClient, storeId: string): Promise<Capacity & {
  readonly canOrderNow: boolean;
}> {
  const raw = await db.rpc<RawCapacity>('store_capacity_state', { p_store: storeId });
  if (!raw) throw notFound('no such shop');
  const base = capacityOf(raw);
  return { ...base, canOrderNow: base.state === 'open' || base.state === 'busy' };
}

/** The kitchen's board: capacity, the forward risk list, and the pause history. */
export async function throughput(db: SupabaseClient, storeId: string): Promise<Throughput> {
  const raw = await db.rpc<RawThroughput>('store_throughput', { p_store: storeId });
  if (!raw) throw notFound('no such shop');

  const atRisk = (raw.atRisk ?? []).map<AtRiskOrder>((row) => ({
    orderId: row.order_id,
    status: row.status,
    prepMinutes: int(row.prep_minutes),
    minutesElapsed: int(row.minutes_elapsed),
    minutesLeft: int(row.minutes_left),
  }));

  return {
    capacity: capacityOf(raw.capacity),
    atRisk,
    atRiskCount: int(raw.atRiskCount),
    late: int(raw.late),
    recent: (raw.recent ?? []).map((row) => ({
      kind: row.kind,
      liveOrders: int(row.live_orders),
      limitOrders: int(row.limit_orders),
      reason: row.reason,
      createdAt: row.created_at,
    })),
    line: String(raw.line ?? ''),
  };
}

export interface CapacityChange {
  readonly capacity: Capacity;
  readonly changed: readonly string[];
  readonly line: string;
}

/**
 * Set the limit, pause, or resume.
 *
 * The worker's job here is the part the database cannot do: deciding what *changed* and
 * saying so. A caller that sends the limit it already had, and no pause, has done nothing,
 * and answering "done" to nothing is how a shop learns not to trust the button.
 */
export async function setCapacity(
  db: SupabaseClient,
  input: {
    readonly storeId: string;
    readonly actorUid: string;
    readonly liveLimit?: number;
    readonly pauseMinutes?: number;
    readonly pause?: boolean;
    readonly reason?: string;
  },
): Promise<CapacityChange> {
  const wantsChange =
    input.liveLimit !== undefined || input.pause === true || input.pause === false;
  if (!wantsChange) {
    throw badRequest('send a limit, a pause or a resume');
  }
  if (input.pause === true && String(input.reason ?? '').trim().length < 5) {
    throw badRequest('say why the shop is pausing');
  }
  if (input.liveLimit !== undefined && (input.liveLimit < 1 || input.liveLimit > 200)) {
    throw badRequest('a live-order limit is between 1 and 200');
  }

  const raw = await db
    .rpc<RawCapacity>('set_store_capacity', {
      p_store: input.storeId,
      p_actor_uid: input.actorUid,
      p_live_limit: input.liveLimit ?? null,
      p_pause_minutes: input.pauseMinutes ?? null,
      p_pause: input.pause ?? null,
      p_reason: String(input.reason ?? '').trim(),
    })
    .catch((error) => translate(error));

  if (!raw) throw conflict('the shop capacity could not be changed');

  const changed: string[] = [];
  if (input.liveLimit !== undefined) changed.push('limit');
  if (input.pause === true) changed.push('paused');
  if (input.pause === false) changed.push('resumed');

  const base = capacityOf(raw);
  return {
    capacity: base,
    changed,
    line:
      input.pause === true
        ? `Not taking new orders for ${base.pauseMinutes} minutes.`
        : input.pause === false
          ? 'Taking orders again.'
          : base.line,
  };
}

/**
 * The sweep, for the cron.
 *
 * Returns what it changed rather than a boolean: the notification worker needs to know
 * *which* shops paused, and a sweep that returns "ok" is a sweep whose effects nobody sees.
 */
export async function sweepCapacity(
  db: SupabaseClient,
): Promise<{ paused: number; resumed: number; changes: ReadonlyArray<{ storeId: string; action: string }> }> {
  const rows = await db.rpc<Array<{ store_id: string; action: string }>>(
    'sweep_store_capacity',
    { p_now: new Date().toISOString() },
  );
  const list = Array.isArray(rows) ? rows : [];
  return {
    paused: list.filter((row) => row.action === 'paused').length,
    resumed: list.filter((row) => row.action === 'resumed').length,
    changes: list.map((row) => ({ storeId: row.store_id, action: row.action })),
  };
}

function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const status = (error as { status?: unknown }).status;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message =
    /"message"\s*:\s*"((?:[^"\\]|\\.){3,300})"/.exec(haystack)?.[1] ?? undefined;

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not your shop');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such shop');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception/i.test(haystack)) {
    throw conflict(message ?? 'that change is not possible right now');
  }
  if (status === 400 && message) throw conflict(message);
  throw error as Error;
}
