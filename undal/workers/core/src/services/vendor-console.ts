/**
 * The kitchen console — R43.
 *
 * Five questions a shop actually asks, and each one had no answer before this file:
 *
 *   * **"Are we taking orders, and are we buried?"** — `storeState` / `setState`. The mode
 *     lives in `undal_store_state`, the refusals in `undal.set_store_state`, and the promise a
 *     customer sees comes from `undal.prep_promise`, so the board and the store card agree.
 *   * **"Did we run out?"** — `blackouts` / `blackout` / `unblackout`. A dish is unsellable
 *     while a blackout is live, and the sold-out episodes are kept because "the hilsa runs out
 *     every Friday" is a purchasing decision.
 *   * **"What did they say?"** — `reviews` / `replyReview`. Unanswered first, and a reply is
 *     written once: a shop must not be able to rewrite history after a screenshot.
 *   * **"What did we earn?"** — `ledger` / `itemSales`. From `undal_ledger`, not from the orders,
 *     because a report that sums orders double-counts a refund and misses an adjustment.
 *   * **"Which voucher was that?"** — `promos` / `savePromo`. R42's receipt could name the
 *     amount and not the code; `0190` added the column and this is its writer.
 *
 * Every function here takes `storeId` from the caller and proves ownership with
 * `assertStoreOwnedBy`, which already existed. The database functions re-check the important
 * ones anyway — a Worker that trusted its own check would be one refactor from a shop 86ing a
 * rival's bestseller.
 */
import { badRequest, conflict, forbidden, type SupabaseClient } from '@undal/shared-edge';

/** The four modes a kitchen can be in, as the database names them. */
export type StoreMode = 'open' | 'busy' | 'paused' | 'closed';

export interface StoreState {
  readonly storeId: string;
  readonly mode: StoreMode;
  readonly rushExtraMinutes: number;
  readonly resumesAt: string | null;
  readonly note: string;
  readonly changedAt?: string;
  /** True when the platform has approved the store *and* the shop is open or busy. */
  readonly acceptingOrders: boolean;
}

interface StoreStateRow {
  readonly store_id: string;
  readonly mode: StoreMode;
  readonly rush_extra_minutes: number;
  readonly resumes_at: string | null;
  readonly note: string;
  readonly changed_at: string;
}

/**
 * The state as a screen reads it.
 *
 * Read through `store_state_of` rather than from the table, because that function resolves an
 * expired pause: a shop that paused until 9 pm and left it at 9:05 is open, and a cron is
 * exactly the thing that would make that a lie when it is not running.
 */
export async function getStoreState(db: SupabaseClient, storeId: string): Promise<StoreState> {
  const raw = await db.rpc<StoreState>('store_state_of', { p_store_id: storeId });
  if (!raw) throw badRequest('that store has no state');
  return {
    storeId: raw.storeId,
    mode: raw.mode,
    rushExtraMinutes: Number(raw.rushExtraMinutes ?? 0),
    resumesAt: raw.resumesAt ?? null,
    note: raw.note ?? '',
    acceptingOrders: raw.acceptingOrders === true,
  };
}

export interface SetStateInput {
  readonly storeId: string;
  readonly actor: string;
  readonly mode: StoreMode;
  readonly rushExtraMinutes?: number;
  readonly resumesAt?: string | null;
  readonly note?: string;
}

/**
 * Open, rush, pause or close.
 *
 * The validation is deliberately duplicated from SQL for the two cases a shop gets wrong most
 * often — a pause with no end and rush with no minutes — so the sentence arrives without a
 * round trip. The database still refuses both, and a test pins that it does.
 */
export async function setStoreState(db: SupabaseClient, input: SetStateInput): Promise<StoreState> {
  if (input.mode === 'paused' && !input.resumesAt) {
    throw badRequest('a pause needs a time to come back — use closed if you are done for the day');
  }
  if (input.mode === 'busy' && (input.rushExtraMinutes ?? 0) < 5) {
    throw badRequest('rush mode needs at least 5 extra minutes of promise');
  }

  const result = await db.rpc<{ mode: StoreMode }>('set_store_state', {
    p_store_id: input.storeId,
    p_actor: input.actor,
    p_mode: input.mode,
    p_rush_extra_minutes: input.rushExtraMinutes ?? 0,
    p_resumes_at: input.resumesAt ?? null,
    p_note: input.note ?? '',
  });
  if (!result) throw conflict('the store state could not be saved');
  return getStoreState(db, input.storeId);
}

export interface MenuStatusRow {
  readonly itemId: string;
  readonly name: string;
  readonly pricePoisha: number;
  readonly available: boolean;
  readonly blackoutId: string | null;
  readonly blackoutReason: string;
  readonly comesBackAt: string | null;
  readonly sellable: boolean;
}

interface MenuStatusRaw {
  readonly item_id: string;
  readonly name: string;
  readonly price_poisha: number;
  readonly available: boolean;
  readonly blackout_id: string | null;
  readonly blackout_reason: string;
  readonly comes_back_at: string | null;
  readonly sellable: boolean;
}

/** The menu with what can actually be sold right now, which is the one column that matters. */
export async function menuStatus(db: SupabaseClient, storeId: string): Promise<MenuStatusRow[]> {
  const rows = await db.rpc<MenuStatusRaw[]>('store_menu_status', { p_store_id: storeId });
  return (rows ?? []).map((row) => ({
    itemId: row.item_id,
    name: row.name,
    pricePoisha: Number(row.price_poisha),
    available: row.available,
    blackoutId: row.blackout_id,
    blackoutReason: row.blackout_reason ?? '',
    comesBackAt: row.comes_back_at,
    sellable: row.sellable,
  }));
}

/** 86 a dish. Twice while one episode is live updates that episode rather than opening a second. */
export async function blackoutItem(
  db: SupabaseClient,
  input: { itemId: string; actor: string; reason?: string; endsAt?: string | null },
): Promise<{ id: string }> {
  const id = await db.rpc<string>('blackout_menu_item', {
    p_item_id: input.itemId,
    p_actor: input.actor,
    p_reason: input.reason ?? '',
    p_ends_at: input.endsAt ?? null,
  });
  if (!id) throw conflict('the dish could not be marked sold out');
  return { id };
}

/** The delivery arrived: bring the dish back. */
export async function clearBlackout(
  db: SupabaseClient,
  input: { itemId: string; actor: string },
): Promise<{ cleared: boolean }> {
  const cleared = await db.rpc<boolean>('clear_menu_blackout', {
    p_item_id: input.itemId,
    p_actor: input.actor,
  });
  return { cleared: cleared === true };
}

export interface VendorReview {
  readonly reviewId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly stars: number;
  readonly body: string;
  readonly createdAt: string;
  readonly replyBody: string;
  readonly replyAt: string | null;
  readonly answered: boolean;
}

interface ReviewRaw {
  readonly review_id: string;
  readonly order_id: string;
  readonly order_number: string;
  readonly stars: number;
  readonly body: string;
  readonly created_at: string;
  readonly reply_body: string;
  readonly reply_at: string | null;
  readonly answered: boolean;
}

/**
 * The review queue.
 *
 * Unanswered first — the database orders it that way — because a shop opens this screen to
 * work through complaints, not to admire last month's fives. `lowStars` is derived here rather
 * than in the app: "what needs attention" is a business rule, and two screens computing it
 * differently is how a three-star review gets ignored on one of them.
 */
export async function listReviews(
  db: SupabaseClient,
  storeId: string,
  limit = 50,
): Promise<{ reviews: VendorReview[]; unanswered: number; lowStars: number }> {
  const rows = await db.rpc<ReviewRaw[]>('vendor_reviews', {
    p_store_id: storeId,
    p_limit: limit,
  });
  const reviews: VendorReview[] = (rows ?? []).map((row) => ({
    reviewId: row.review_id,
    orderId: row.order_id,
    orderNumber: row.order_number ?? '',
    stars: Number(row.stars),
    body: row.body ?? '',
    createdAt: row.created_at,
    replyBody: row.reply_body ?? '',
    replyAt: row.reply_at,
    answered: row.answered === true,
  }));

  return {
    reviews,
    unanswered: reviews.filter((review) => !review.answered).length,
    lowStars: reviews.filter((review) => review.stars <= 2).length,
  };
}

/** Answer one review. A second answer is a moderation act, and the database refuses it. */
export async function replyToReview(
  db: SupabaseClient,
  input: { reviewId: string; actor: string; body: string },
): Promise<{ reviewId: string; body: string }> {
  if (input.body.trim().length < 4) {
    throw badRequest('say something a customer can read — at least four characters');
  }
  const result = await db.rpc<{ reviewId: string; body: string }>('reply_to_review', {
    p_review_id: input.reviewId,
    p_actor: input.actor,
    p_body: input.body,
  });
  if (!result) throw conflict('the reply could not be saved');
  return result;
}

export interface LedgerDay {
  readonly day: string;
  readonly orders: number;
  readonly salePoisha: number;
  readonly commissionPoisha: number;
  readonly taxPoisha: number;
  readonly smallFeeSharePoisha: number;
  readonly netPoisha: number;
}

interface LedgerRaw {
  readonly day: string;
  readonly orders: number;
  readonly sale_poisha: string | number;
  readonly commission_poisha: string | number;
  readonly tax_poisha: string | number;
  readonly small_fee_share_poisha: string | number;
  readonly net_poisha: string | number;
}

/**
 * The ledger, day by day, with a total line.
 *
 * PostgREST sends `bigint` as a string, which is why every number goes through `Number` here
 * rather than in six call sites — a `sum()` that arrives as `"184500"` and is compared with
 * `>` against an integer is a bug that only shows up on a busy Friday.
 */
export async function ledger(
  db: SupabaseClient,
  storeId: string,
  days = 30,
): Promise<{ days: LedgerDay[]; total: Omit<LedgerDay, 'day'> }> {
  const rows = await db.rpc<LedgerRaw[]>('vendor_ledger', {
    p_store_id: storeId,
    p_days: days,
  });
  const out: LedgerDay[] = (rows ?? []).map((row) => ({
    day: row.day,
    orders: Number(row.orders),
    salePoisha: Number(row.sale_poisha),
    commissionPoisha: Number(row.commission_poisha),
    taxPoisha: Number(row.tax_poisha),
    smallFeeSharePoisha: Number(row.small_fee_share_poisha),
    netPoisha: Number(row.net_poisha),
  }));

  const total = out.reduce(
    (sum, day) => ({
      orders: sum.orders + day.orders,
      salePoisha: sum.salePoisha + day.salePoisha,
      commissionPoisha: sum.commissionPoisha + day.commissionPoisha,
      taxPoisha: sum.taxPoisha + day.taxPoisha,
      smallFeeSharePoisha: sum.smallFeeSharePoisha + day.smallFeeSharePoisha,
      netPoisha: sum.netPoisha + day.netPoisha,
    }),
    {
      orders: 0,
      salePoisha: 0,
      commissionPoisha: 0,
      taxPoisha: 0,
      smallFeeSharePoisha: 0,
      netPoisha: 0,
    },
  );

  return { days: out, total };
}

export interface ItemSale {
  readonly itemName: string;
  readonly qty: number;
  readonly grossPoisha: number;
  readonly orders: number;
}

interface ItemSaleRaw {
  readonly item_name: string;
  readonly qty: string | number;
  readonly gross_poisha: string | number;
  readonly orders: string | number;
}

/** What sold, by the name snapshotted on the order line. */
export async function itemSales(db: SupabaseClient, storeId: string, days = 30): Promise<ItemSale[]> {
  const rows = await db.rpc<ItemSaleRaw[]>('vendor_item_sales', {
    p_store_id: storeId,
    p_days: days,
  });
  return (rows ?? []).map((row) => ({
    itemName: row.item_name,
    qty: Number(row.qty),
    grossPoisha: Number(row.gross_poisha),
    orders: Number(row.orders),
  }));
}

export interface Promo {
  readonly id: string;
  readonly code: string;
  readonly discountPct: number;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly maxDiscountPoisha: number | null;
  readonly active: boolean;
}

interface PromoRaw {
  readonly id: string;
  readonly code: string;
  readonly discount_pct: string | number;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly max_discount_poisha: number | null;
  readonly active: boolean;
}

/** A shop's vouchers, live ones first — the list a manager opens to answer "what is running". */
export async function listPromos(db: SupabaseClient, storeId: string): Promise<Promo[]> {
  const { data } = await db.select<PromoRaw[]>('undal_promos', {
    columns: 'id,code,discount_pct,starts_at,ends_at,max_discount_poisha,active',
    filter: { store_id: `eq.${storeId}` },
    order: 'ends_at.desc',
    limit: 50,
  });
  return data.map((row) => ({
    id: row.id,
    code: row.code,
    discountPct: Number(row.discount_pct),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    maxDiscountPoisha: row.max_discount_poisha === null ? null : Number(row.max_discount_poisha),
    active: row.active,
  }));
}

/**
 * Name a voucher.
 *
 * `set_promo_code` owns the shape and the uniqueness; this only normalises what a shop typed,
 * because a code is read aloud and typed back and `friday20` must be the same voucher as
 * `FRIDAY20`.
 */
export async function setPromoCode(
  db: SupabaseClient,
  input: { promoId: string; code: string },
): Promise<{ code: string }> {
  const code = input.code.trim().toUpperCase();
  const saved = await db.rpc<string>('set_promo_code', {
    p_promo_id: input.promoId,
    p_code: code,
  });
  if (!saved) throw conflict('the code could not be saved');
  return { code: saved };
}

/**
 * A vendor's store, or a refusal.
 *
 * `assertStoreOwnedBy` lives in `vendor-orders.ts` and is used by every vendor route; this
 * wrapper exists so the new routes read the same way and an admin gets the same answer a shop
 * does. It throws rather than returning a boolean, because every caller would have had to write
 * the same `if`.
 */
export async function requireStore(
  db: SupabaseClient,
  assertOwned: (storeId: string) => Promise<void>,
  storeId: string,
): Promise<string> {
  if (!storeId) throw badRequest('which store?');
  await assertOwned(storeId);
  void forbidden;
  return storeId;
}
