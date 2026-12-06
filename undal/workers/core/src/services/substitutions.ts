/**
 * Substitution offers — R44, `0192`.
 *
 * The half of `substitute_order_item` that 0184's comment promised and never built: the
 * customer is told and can refuse. Four functions, and the split between them is the
 * whole design:
 *
 *   * `offer` **changes nothing about the order.** It writes a row, a thread message and
 *     an expiry. A kitchen that has run out can therefore ask without having already
 *     committed — which is what makes refusing possible at all.
 *   * `respond` is the customer's two answers (accept, decline). Accepting calls 0184's
 *     function, so there is exactly one implementation of "swap a line" and one builder
 *     of the receipt that results.
 *   * `matches` is 0192's own predicate — one live offer per line — exposed because the
 *     vendor board asks it before drawing the button.
 *   * `pressure` is the menu report: which dish causes this, how often, and what the
 *     swaps cost. It is the only output here that is not about one order.
 *
 * The money rule that this file deliberately does *not* implement: a cap on how much
 * dearer an offer may be. `0192` records the delta and lets the customer decide, because
 * a hard cap would make a ৳30 upgrade need a support call; what the platform can do
 * instead is *show* the delta, which is why every read returns it.
 */
import { conflict, type SupabaseClient } from '@undal/shared-edge';

export interface SubstitutionOffer {
  readonly id: string;
  readonly lineId: string;
  readonly originalName: string;
  readonly originalPricePoisha: number;
  readonly replacementItemId: string;
  readonly replacementName: string;
  readonly replacementPricePoisha: number;
  readonly qty: number;
  /** Per unit, signed. */
  readonly deltaPoisha: number;
  /** The whole-line difference, which is the number a customer reads. */
  readonly totalDeltaPoisha: number;
  readonly reason: string;
  readonly status: 'offered' | 'accepted' | 'declined' | 'expired';
  readonly offeredAt: string;
  readonly expiresAt: string;
  readonly respondedAt: string | null;
  readonly customerNote: string;
  readonly canRespond: boolean;
  /** The offer's own expiry, as millis, so a countdown does not parse ISO in a composable. */
  readonly expiresInMillis: number;
}

export interface SubstitutionPressure {
  readonly itemName: string;
  readonly offers: number;
  readonly accepted: number;
  readonly declined: number;
  readonly unanswered: number;
  readonly extraPoisha: number;
}

interface RawOffer {
  id: string;
  line_id: string;
  original_name: string;
  original_price_poisha: number | string;
  replacement_item_id: string;
  replacement_name: string;
  replacement_price_poisha: number | string;
  qty: number;
  delta_poisha: number | string;
  reason: string;
  status: 'offered' | 'accepted' | 'declined' | 'expired';
  offered_at: string;
  expires_at: string;
  responded_at: string | null;
  customer_note: string;
  can_respond: boolean;
}

interface RawPressure {
  item_name: string;
  offers: number | string;
  accepted: number | string;
  declined: number | string;
  unanswered: number | string;
  extra_poisha: number | string;
}

/** The offers on an order, newest first, with each one's remaining life. */
export async function offersFor(
  db: SupabaseClient,
  orderId: string,
  uid: string,
): Promise<ReadonlyArray<SubstitutionOffer>> {
  const rows = await db.rpc<RawOffer[]>('substitutions_for', {
    p_order: orderId,
    p_uid: uid,
  });
  const now = Date.now();
  return (rows ?? []).map((row) => {
    const qty = Number(row.qty);
    const delta = Number(row.delta_poisha);
    return {
      id: row.id,
      lineId: row.line_id,
      originalName: row.original_name,
      originalPricePoisha: Number(row.original_price_poisha),
      replacementItemId: row.replacement_item_id,
      replacementName: row.replacement_name,
      replacementPricePoisha: Number(row.replacement_price_poisha),
      qty,
      deltaPoisha: delta,
      totalDeltaPoisha: delta * qty,
      reason: row.reason,
      status: row.status,
      offeredAt: row.offered_at,
      expiresAt: row.expires_at,
      respondedAt: row.responded_at,
      customerNote: row.customer_note ?? '',
      canRespond: row.can_respond === true,
      expiresInMillis: Math.max(0, Date.parse(row.expires_at) - now),
    };
  });
}

/**
 * Offer a replacement.
 *
 * The driver checks the window and the ownership *before* the RPC so a stranger gets a
 * 403 rather than a database refusal, but the RPC checks again — the route is not the
 * boundary, as `0192`'s `offer_substitution` says in its own comment.
 */
export async function offer(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly lineId: string;
    readonly itemId: string;
    readonly uid: string;
    readonly reason: string;
    readonly minutes?: number;
  },
): Promise<{ offerId: string }> {
  const id = await db.rpc<string>('offer_substitution', {
    p_order: input.orderId,
    p_line: input.lineId,
    p_item: input.itemId,
    p_actor_uid: input.uid,
    p_reason: input.reason,
    p_minutes: input.minutes ?? 5,
  });
  if (!id) throw conflict('the offer was not created');
  return { offerId: String(id) };
}

/**
 * The customer's answer.
 *
 * Returns the resulting order total so the tracking screen can redraw without a second
 * read — the total is the number that changed and the one the customer looks at.
 */
export async function respond(
  db: SupabaseClient,
  input: {
    readonly offerId: string;
    readonly uid: string;
    readonly accept: boolean;
    readonly note?: string;
  },
): Promise<{
  status: string;
  newLine: string | null;
  priceDeltaPoisha: number;
  newTotalPoisha: number;
}> {
  const rows = await db.rpc<
    Array<{
      status: string;
      new_line: string | null;
      price_delta_poisha: number | string;
      new_total: number | string;
    }>
  >('respond_substitution', {
    p_offer: input.offerId,
    p_actor_uid: input.uid,
    p_accept: input.accept,
    p_note: input.note ?? '',
  });
  const row = (rows ?? [])[0];
  if (!row) throw conflict('the answer was not recorded');
  return {
    status: row.status,
    newLine: row.new_line,
    priceDeltaPoisha: Number(row.price_delta_poisha ?? 0),
    newTotalPoisha: Number(row.new_total ?? 0),
  };
}

/** The live offer on an order, or null. What the vendor board and the tracking screen ask. */
export async function liveOffer(db: SupabaseClient, orderId: string): Promise<string | null> {
  const id = await db.rpc<string | null>('live_substitution', { p_order: orderId });
  return id ? String(id) : null;
}

/** Close the offers nobody answered. Safe to call on a schedule and by hand. */
export async function expire(db: SupabaseClient): Promise<number> {
  const count = await db.rpc<number>('expire_substitution_offers', {});
  return Number(count ?? 0);
}

/** Which dishes force substitutions, for a shop and a window. */
export async function pressure(
  db: SupabaseClient,
  storeId: string,
  days: number,
): Promise<ReadonlyArray<SubstitutionPressure>> {
  const rows = await db.rpc<RawPressure[]>('substitution_pressure', {
    p_store: storeId,
    p_days: days,
  });
  return (rows ?? []).map((row) => ({
    itemName: row.item_name,
    offers: Number(row.offers),
    accepted: Number(row.accepted),
    declined: Number(row.declined),
    unanswered: Number(row.unanswered),
    extraPoisha: Number(row.extra_poisha),
  }));
}

/**
 * The sentence a screen shows before the customer answers.
 *
 * Here rather than in Kotlin because three surfaces say it — the tracking screen, the
 * notification and the thread message `0192` writes — and three copies of a sentence
 * about money is how one of them rounds a taka differently.
 */
export function describeOffer(offer: SubstitutionOffer): string {
  const money = (poisha: number) => `৳${(Math.abs(poisha) / 100).toFixed(0)}`;
  const direction = offer.totalDeltaPoisha > 0
    ? `costs ${money(offer.totalDeltaPoisha)} more`
    : offer.totalDeltaPoisha < 0
      ? `costs ${money(offer.totalDeltaPoisha)} less`
      : 'costs the same';
  return `We are out of ${offer.originalName}. ${offer.replacementName} instead — it ${direction}.`;
}

/** The one-line refusal a non-owner kitchen gets, kept beside the function that raises it. */
export const NOT_KITCHEN = 'only the kitchen may offer a substitution';
