/**
 * The rider's queue — R44, `0194`.
 *
 * `0181` ended with an offer and a sixty-second wait. `redispatch_batch` is what happens when
 * the wait expires and the bags still need a rider: the *same* orders, the *next* rider, a
 * recorded reason, and a cap.
 *
 * ### The cap is the interesting part
 *
 * Four offers per order. Past that, the reason the orders are not moving is almost never "no
 * rider" — it is a route the riders know is bad, a store that is closed behind a gate, or a
 * drop with no address. Continuing to offer is a way of appearing busy while two customers
 * watch a countdown. `redispatch` therefore *stops at the cap* and says so, and
 * `rewind` hands the orders back to the board as singles, which is a worse batching outcome
 * and a better delivery.
 *
 * ### What this file does not do
 *
 * It does not choose the next rider. Ranking is `shared-math`'s `rankRiders` and the
 * dispatch planner's job; a second ranking here would be a second opinion about who is
 * closest, and the two would disagree exactly when it mattered.
 */
import { conflict, notFound, type SupabaseClient } from '@undal/shared-edge';

export const MAX_OFFERS_PER_ORDER = 4;

export interface RedispatchResult {
  readonly previousBatchId: string;
  readonly batchId: string;
  readonly riderUid: string;
  readonly expiresAt: string;
  readonly offersRemaining: number;
}

/**
 * Re-offer one batch to a different rider.
 *
 * `attemptsSoFar` is read before the write so the response can say "this is the last try"
 * rather than leaving the caller to discover the cap as a refusal on the next attempt. The
 * count is per *order*, from the database, because two batches can share no orders and still
 * be the same two bags being passed around.
 */
export async function redispatch(
  db: SupabaseClient,
  input: {
    readonly batchId: string;
    readonly nextRiderUid: string;
    readonly reason: string;
    readonly ttlSeconds?: number;
    readonly now: number;
  },
): Promise<RedispatchResult> {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 5) {
    throw conflict('say why the batch is being passed on');
  }
  const ttl = Math.min(Math.max(input.ttlSeconds ?? 60, 10), 300);

  const attempts = await offersSoFar(db, input.batchId);
  if (attempts >= MAX_OFFERS_PER_ORDER) {
    throw conflict(
      `these orders have been offered ${attempts} times; send them back to the board`,
    );
  }

  const batchId = await db
    .rpc<string>('redispatch_batch', {
      p_batch_id: input.batchId,
      p_next_rider_uid: input.nextRiderUid,
      p_reason: reason,
      p_ttl_seconds: ttl,
      p_now: new Date(input.now).toISOString(),
    })
    .catch((error) => translate(error));

  if (!batchId || typeof batchId !== 'string') {
    throw conflict('the batch could not be re-offered');
  }

  return {
    previousBatchId: input.batchId,
    batchId,
    riderUid: input.nextRiderUid,
    expiresAt: new Date(input.now + ttl * 1000).toISOString(),
    offersRemaining: Math.max(MAX_OFFERS_PER_ORDER - (attempts + 1), 0),
  };
}

/**
 * How many times this batch's first order has been offered.
 *
 * Counting the batch's *first* order rather than the batch is what makes the cap survive a
 * re-plan: a batch re-offered with the same two bags keeps its history, and a genuinely new
 * plan over different orders starts at zero.
 */
export async function offersSoFar(db: SupabaseClient, batchId: string): Promise<number> {
  const { data: items } = await db.select<Array<{ order_id: string; position: number }>>(
    'undal_batch_offer_items',
    {
      columns: 'order_id,position',
      filter: { batch_id: `eq.${batchId}` },
      order: 'position.asc',
      limit: 1,
    },
  );
  const first = (items ?? [])[0];
  if (!first) throw notFound('that batch has no orders');

  const { data: rows } = await db.select<Array<{ batch_id: string }>>('undal_batch_offer_items', {
    columns: 'batch_id',
    filter: { order_id: `eq.${first.order_id}` },
    limit: 50,
  });
  return (rows ?? []).length;
}

/** Give the orders back to the board. Returns how many offers were retired (0 or 1). */
export async function rewind(
  db: SupabaseClient,
  batchId: string,
  reason: string,
): Promise<{ retired: number; line: string }> {
  const retired = await db
    .rpc<number>('rewind_batch', { p_batch_id: batchId, p_reason: String(reason ?? '').slice(0, 500) })
    .catch((error) => translate(error));
  const count = Number(retired ?? 0);
  return {
    retired: count,
    line:
      count === 0
        ? 'That batch was no longer live, so nothing changed.'
        : 'The orders are back on the board and can be offered singly.',
  };
}

function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such batch');
  if (/42501|permission denied/i.test(haystack)) throw conflict(message ?? 'that is not yours');
  throw conflict(message ?? 'that batch cannot be re-offered');
}
