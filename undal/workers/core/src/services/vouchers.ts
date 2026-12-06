/**
 * Vouchers — R44e, `0197`.
 *
 * `0190` gave a promotion a code and `set_promo_code` a writer, and R42's receipt was going to
 * name it. Nothing accepted the code. Checkout takes a `promoId`, a uuid the client is not
 * supposed to know, so the only vouchers that ever applied were the ones a screen had already
 * been told about — which in practice means none. This module is the half that makes a code
 * worth printing: a customer types `EID25`, and something answers.
 *
 * ### Five decisions
 *
 *   1. **The database decides, this file translates.** Which code exists, whether it is in
 *      its window, whether the basket is big enough, whether this customer has any use left:
 *      all of that is `resolve_promo_code`. A second implementation in TypeScript would be
 *      the one that disagrees, and the disagreement would surface as a customer seeing 25%
 *      off and being charged full price.
 *   2. **Lookup is scoped to a store.** Two shops may run `EID25` and they are different
 *      offers. The service never searches globally, because "the cheapest matching voucher
 *      anywhere" is how a discount leaks across vendors.
 *   3. **The refusal is a sentence, not `invalid code`.** A typo, an expired offer, a voucher
 *      for another shop, one already spent and a paused campaign are five different
 *      situations with five different next actions, and collapsing them is how support gets
 *      a ticket that says "it doesn't work".
 *   4. **A reservation is held, not spent.** `reserve` writes a `reserved` row; `settle`
 *      turns it into a spend once the order exists; `release` gives it back. Without the
 *      first step a customer who closes the app at the payment screen has burned their only
 *      use of a one-per-customer voucher.
 *   5. **Caps are enforced by the SQL that counts.** `per_customer_limit` and `total_limit`
 *      are counted from the redemption table inside the same function that decides, so two
 *      requests in the same second cannot both pass.
 *
 * Nothing here takes a customer uid from a request. Every function is given the uid the
 * router read from the session, and the `p_customer` parameter exists only because Postgres
 * functions cannot see a session.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

/** The code shape `0197` enforces; stated once so the offer sheet and the SQL agree. */
export const CODE_SHAPE = /^[A-Z0-9-]{3,24}$/;

export interface ResolvedPromo {
  readonly promoId: string;
  readonly code: string;
  readonly discountPct: number;
  readonly discountPoisha: number;
  readonly minSubtotalPoisha: number;
  readonly usedByYou: number;
  readonly perCustomerLimit: number;
  readonly line: string;
}

interface RawResolved {
  promoId: string;
  code: string;
  discountPct: number | string;
  discountPoisha: number | string;
  minSubtotalPoisha: number | string;
  usedByYou: number | string;
  perCustomerLimit: number | string;
  line: string;
}

export interface PromoChoice {
  readonly promoId: string;
  readonly code: string;
  readonly discountPct: number;
  readonly discountPoisha: number;
  readonly minSubtotalPoisha: number;
  readonly endsAt: string;
  readonly usedByYou: boolean;
  readonly canUse: boolean;
  readonly whyNot: string;
  readonly line: string;
}

interface RawChoice {
  promo_id: string;
  code: string;
  discount_pct: number | string;
  discount_poisha: number | string;
  min_subtotal_poisha: number | string;
  ends_at: string;
  used_by_you: boolean;
  can_use: boolean;
  why_not: string;
}

export interface Reservation {
  readonly redemptionId: string;
  readonly promoId: string;
  readonly discountPoisha: number;
}

interface RawReservation {
  redemptionId: string;
  promoId: string;
  discountPoisha: number | string;
}

function int(value: number | string | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/**
 * A typed code, resolved at the store the cart belongs to.
 *
 * `subtotalPoisha` is passed because two of the refusals are about size — a minimum spend
 * and a discount that rounds to nothing — and a lookup that did not know the basket would
 * have to answer "yes" to a voucher the customer cannot use.
 */
export async function resolveCode(
  db: SupabaseClient,
  input: { storeId: string; code: string; uid: string; subtotalPoisha: number },
): Promise<ResolvedPromo> {
  const code = input.code.trim().toUpperCase();
  if (!CODE_SHAPE.test(code)) {
    // Before the round trip: an eight-character sentence is cheaper than a 400 from Postgres
    // and says the same thing.
    throw badRequest('a voucher code is 3 to 24 characters: letters, digits and dashes');
  }
  if (!input.storeId) throw badRequest('which shop is this voucher for?');

  let raw: RawResolved;
  try {
    raw = await db.rpc<RawResolved>('resolve_promo_code', {
      p_store: input.storeId,
      p_code: code,
      p_customer: input.uid,
      p_subtotal: Math.max(0, Math.trunc(input.subtotalPoisha)),
    });
  } catch (error) {
    translate(error);
  }
  if (!raw) throw notFound('that code is not valid here');

  return {
    promoId: raw.promoId,
    code: raw.code,
    discountPct: Number(raw.discountPct),
    discountPoisha: int(raw.discountPoisha),
    minSubtotalPoisha: int(raw.minSubtotalPoisha),
    usedByYou: int(raw.usedByYou),
    perCustomerLimit: int(raw.perCustomerLimit),
    line: raw.line,
  };
}

/**
 * The vouchers a customer can see at a shop.
 *
 * A spent voucher is shown, marked, rather than hidden: a customer who used their welcome
 * offer last week and now sees an empty list concludes the shop stopped running offers.
 * Everything else the function returns with `canUse: false` and a `whyNot` the screen can
 * print beside a greyed-out row.
 */
export async function listVouchers(
  db: SupabaseClient,
  input: { storeId: string; uid: string; subtotalPoisha: number },
): Promise<{ vouchers: PromoChoice[]; usable: number; line: string }> {
  const rows = await db.rpc<RawChoice[]>('promos_for', {
    p_store: input.storeId,
    p_customer: input.uid,
    p_subtotal: Math.max(0, Math.trunc(input.subtotalPoisha)),
  });

  const vouchers = (rows ?? []).map((row) => {
    const discountPoisha = int(row.discount_poisha);
    return {
      promoId: row.promo_id,
      code: row.code,
      discountPct: Number(row.discount_pct),
      discountPoisha,
      minSubtotalPoisha: int(row.min_subtotal_poisha),
      endsAt: row.ends_at,
      usedByYou: Boolean(row.used_by_you),
      canUse: Boolean(row.can_use),
      whyNot: row.why_not ?? '',
      // The row's own sentence, built here so the list and the applied voucher read the same
      // way: "৳25 off" on the row, "৳25 off" above the total.
      line: row.can_use
        ? `${row.code} — ৳${Math.floor(discountPoisha / 100)} off`
        : `${row.code} — ${row.why_not || 'not available'}`,
    };
  });

  const usable = vouchers.filter((voucher) => voucher.canUse).length;
  return {
    vouchers,
    usable,
    line:
      usable === 0
        ? 'No voucher applies to this basket right now.'
        : `${usable} voucher${usable === 1 ? '' : 's'} you can use on this order.`,
  };
}

/**
 * Hold a voucher against the current quote.
 *
 * Idempotent in the way that matters: re-quoting updates the one live reservation rather
 * than consuming a second. The SQL owns that, because two requests can arrive together and
 * only a single writer can decide which one creates the row.
 */
export async function reserveVoucher(
  db: SupabaseClient,
  input: { promoId: string; storeId: string; uid: string; subtotalPoisha: number },
): Promise<Reservation> {
  if (!input.promoId) throw badRequest('which voucher?');
  let raw: RawReservation;
  try {
    raw = await db.rpc<RawReservation>('reserve_promo', {
      p_promo: input.promoId,
      p_store: input.storeId,
      p_customer: input.uid,
      p_subtotal: Math.max(0, Math.trunc(input.subtotalPoisha)),
    });
  } catch (error) {
    translate(error);
  }
  if (!raw) throw conflict('the voucher could not be held');
  return {
    redemptionId: raw.redemptionId,
    promoId: raw.promoId,
    discountPoisha: int(raw.discountPoisha),
  };
}

/**
 * Turn the live reservation into a spend, once the order exists.
 *
 * A placement that fails after this is the case to think about, and the answer is
 * `release`: a cancellation calls it, and so does the sweep when a reservation outlives an
 * hour. `settle` is called *after* the order row is inserted, so a failure before that point
 * never consumes anything.
 */
export async function settleVoucher(
  db: SupabaseClient,
  input: { uid: string; orderId: string },
): Promise<{ spent: number }> {
  const spent = await db.rpc<number>('settle_promo', {
    p_customer: input.uid,
    p_order: input.orderId,
  });
  return { spent: int(spent) };
}

export async function releaseVoucher(
  db: SupabaseClient,
  orderId: string,
): Promise<{ released: number }> {
  const released = await db.rpc<number>('release_promo', { p_order: orderId });
  return { released: int(released) };
}

/** The cron sweeper. Service-token only at the route; the SQL is the authority. */
export async function sweepReservations(
  db: SupabaseClient,
): Promise<{ released: number }> {
  const released = await db.rpc<number>('sweep_promo_reservations', {});
  return { released: int(released) };
}

/**
 * What a manager can now say about a voucher, beyond the code.
 *
 * `0190`'s list answers "what is running". This answers "what is it doing": how many times
 * it has been used, how many times it may be, and whether it is one per customer. Those
 * three are the questions a shop asks after a promotion, and they live on the redemption
 * table rather than on the promotion, so they are counted here.
 */
export interface VoucherLife {
  readonly code: string;
  readonly spent: number;
  readonly reserved: number;
  readonly released: number;
  readonly customers: number;
  readonly totalLimit: number;
  readonly perCustomerLimit: number;
  readonly line: string;
}

export async function voucherLife(
  db: SupabaseClient,
  storeId: string,
): Promise<VoucherLife[]> {
  const { data: promos } = await db.select<
    Array<{
      id: string;
      code: string;
      total_limit: number;
      per_customer_limit: number;
      active: boolean;
    }>
  >('undal_promos', {
    columns: 'id,code,total_limit,per_customer_limit,active',
    filter: { store_id: `eq.${storeId}` },
    order: 'ends_at.desc',
    limit: 50,
  });

  if (!promos || promos.length === 0) return [];

  // One read for every redemption of every voucher at this shop, then counted in memory.
  // A per-promo count would be fifty round trips on a shop with fifty campaigns, and the
  // rows involved are one per order — small enough that the single read is the cheaper one.
  const ids = promos.map((promo) => promo.id).join(',');
  const { data: rows } = await db.select<
    Array<{ promo_id: string; status: string; customer_uid: string }>
  >('undal_promo_redemptions', {
    columns: 'promo_id,status,customer_uid',
    filter: { promo_id: `in.(${ids})` },
    limit: 5000,
  });

  const byPromo = new Map<
    string,
    { spent: number; reserved: number; released: number; customers: Set<string> }
  >();
  for (const row of rows ?? []) {
    const entry =
      byPromo.get(row.promo_id) ??
      { spent: 0, reserved: 0, released: 0, customers: new Set<string>() };
    if (row.status === 'spent') {
      entry.spent += 1;
      entry.customers.add(row.customer_uid);
    } else if (row.status === 'reserved') {
      entry.reserved += 1;
    } else {
      entry.released += 1;
    }
    byPromo.set(row.promo_id, entry);
  }

  return promos.map((promo) => {
    const entry = byPromo.get(promo.id);
    const spent = entry?.spent ?? 0;
    const totalLimit = int(promo.total_limit);
    const perCustomerLimit = int(promo.per_customer_limit);
    return {
      code: promo.code,
      spent,
      reserved: entry?.reserved ?? 0,
      released: entry?.released ?? 0,
      customers: entry?.customers.size ?? 0,
      totalLimit,
      perCustomerLimit,
      line:
        totalLimit > 0
          ? `${spent} of ${totalLimit} used by ${entry?.customers.size ?? 0} customer(s).`
          : `${spent} use(s) by ${entry?.customers.size ?? 0} customer(s); no overall limit.`,
    };
  });
}

/** Postgres error → the sentence a screen shows. Same table as `referrals.ts`, kept local. */
function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such code');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  throw error as Error;
}
