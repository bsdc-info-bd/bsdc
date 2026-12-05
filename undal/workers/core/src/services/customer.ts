/**
 * The customer surface — R40.
 *
 * What a customer does between "I am hungry" and "that was good", in one service:
 * search, the home screen, favourites, the wallet, the tier, a tip, a reorder and an
 * invitation. Each of them is a thin wrapper over a database function that already
 * holds the rule, and the wrapper's job is the part SQL cannot do: turn a refusal
 * into the sentence a screen shows.
 *
 * ### Three rules
 *
 *   1. **The uid is the session's.** No function here accepts a customer id. The router
 *      passes `auth.uid`, and a query that took an id from a body would let a crafted
 *      request read a stranger's orders or spend a stranger's credit.
 *   2. **Money is never computed here.** A tier, a discount, a tip: `shared-math`
 *      (`customer.ts`) decides the arithmetic and Postgres decides whether the write is
 *      allowed. This file moves numbers between the two.
 *   3. **A refusal is a sentence.** `translated()` reads the RPC's error and picks the
 *      HTTP answer — 403 for "not yours", 404 for "no such row", 422 for "not now" —
 *      because "supabase request failed (400)" is not something a customer can act on.
 */
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';
import {
  checkTip,
  creditAllowance,
  normaliseReferralCode,
  searchIsWorthRunning,
  splitSearch,
  summariseWallet,
  tierState,
  type CreditEntry,
  type SearchHit,
  type SearchSections,
  type TierState,
  type WalletSummary,
} from '@undal/shared-math';

/* ------------------------------------------------------------------------- */
/* Error translation                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Postgres's refusal as the HTTP answer the caller deserves.
 *
 * PostgREST reports a raised exception with the SQLSTATE buried in a JSON body, so the
 * distinctions that matter to a screen — not yours / not there / not now — are recovered
 * from the code rather than guessed from prose.
 */
export function translated(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) {
    throw notFound(message ?? 'no such row');
  }
  if (/22023|invalid_parameter_value/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  throw error as Error;
}

/* ------------------------------------------------------------------------- */
/* Search                                                                     */
/* ------------------------------------------------------------------------- */

interface SearchRow {
  kind: string;
  store_id: string;
  store_name: string;
  store_type: string;
  logo_url: string;
  cover_url: string;
  avg_rating: number | string;
  rating_count: number | string;
  prep_base_min: number | string;
  distance_km: number | string | null;
  item_id: string | null;
  item_name: string | null;
  item_price_poisha: number | string | null;
  rank_score: number | string;
}

const num = (value: number | string | null | undefined, fallback = 0): number => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Search, or an empty answer because the query was too short to be worth running.
 *
 * The short-query case is answered **without a round trip**. `searchIsWorthRunning` is the
 * same rule the screen uses to decide whether to draw a spinner, so the two cannot disagree
 * about whether a query happened.
 */
export async function search(
  db: SupabaseClient,
  input: { query: string; lat?: number; lng?: number; limit?: number },
): Promise<SearchSections & { ran: boolean }> {
  const term = input.query.trim();
  if (!searchIsWorthRunning(term)) {
    return { stores: [], items: [], total: 0, term, ran: false };
  }

  const rows = await db
    .rpc<SearchRow[]>('store_search', {
      p_query: term,
      p_lat: input.lat ?? null,
      p_lng: input.lng ?? null,
      p_limit: Math.min(Math.max(input.limit ?? 20, 1), 50),
    })
    .catch((error) => translated(error));

  const hits: SearchHit[] = (rows ?? []).map((row) => ({
    kind: row.kind === 'item' ? 'item' : 'store',
    storeId: row.store_id,
    storeName: row.store_name,
    storeType: row.store_type,
    logoUrl: row.logo_url,
    coverUrl: row.cover_url,
    avgRating: num(row.avg_rating),
    ratingCount: num(row.rating_count),
    prepBaseMin: num(row.prep_base_min),
    distanceKm: row.distance_km === null ? null : num(row.distance_km),
    itemId: row.item_id,
    itemName: row.item_name,
    itemPricePoisha: row.item_price_poisha === null ? null : num(row.item_price_poisha),
    rankScore: num(row.rank_score),
  }));

  return { ...splitSearch(hits, term), ran: true };
}

/* ------------------------------------------------------------------------- */
/* Home                                                                       */
/* ------------------------------------------------------------------------- */

interface HomePayload {
  signedIn?: boolean;
  creditPoisha?: number;
  tier?: {
    tier?: string;
    delivered_orders?: number;
    lifetime_poisha?: number;
    orders_to_next?: number;
    next_tier?: string | null;
    discount_pct?: number | string;
  } | null;
  orderAgain?: Array<{ id: string; name: string; logo_url?: string; cover_url?: string }>;
  favourites?: Array<{ id: string; name: string; logo_url?: string; cover_url?: string }>;
  promos?: Array<Record<string, unknown>>;
  nearby?: Array<Record<string, unknown>>;
}

export interface HomeScreen {
  readonly signedIn: boolean;
  readonly creditPoisha: number;
  readonly tier: TierState | null;
  readonly orderAgain: HomePayload['orderAgain'];
  readonly favourites: HomePayload['favourites'];
  readonly promos: HomePayload['promos'];
  readonly nearby: HomePayload['nearby'];
}

/**
 * The home screen, in one request.
 *
 * The tier is re-derived in TypeScript from the numbers the function returned rather than
 * trusting its `tier` string: the database's tier and `shared-math`'s tier must be the same
 * answer, and if a future threshold change lands in one place only, the badge the customer
 * sees is the one this workspace can test.
 */
export async function home(
  db: SupabaseClient,
  uid: string | null,
  coords: { lat?: number; lng?: number } = {},
): Promise<HomeScreen> {
  const payload = await db
    .rpc<HomePayload>('customer_home', {
      p_uid: uid,
      p_lat: coords.lat ?? null,
      p_lng: coords.lng ?? null,
    })
    .catch((error) => translated(error));

  const data = payload ?? {};
  const facts = {
    deliveredOrders: num(data.tier?.delivered_orders),
    lifetimePoisha: num(data.tier?.lifetime_poisha),
  };

  return {
    signedIn: Boolean(data.signedIn),
    creditPoisha: num(data.creditPoisha),
    tier: data.tier ? tierState(facts) : null,
    orderAgain: data.orderAgain ?? [],
    favourites: data.favourites ?? [],
    promos: data.promos ?? [],
    nearby: data.nearby ?? [],
  };
}

/* ------------------------------------------------------------------------- */
/* Favourites                                                                 */
/* ------------------------------------------------------------------------- */

export async function toggleFavourite(db: SupabaseClient, storeId: string): Promise<boolean> {
  return Boolean(
    await db
      .rpc<boolean>('toggle_favourite', { p_store: storeId })
      .catch((error) => translated(error)),
  );
}

/**
 * The customer's favourites, as store cards.
 *
 * Read through the table rather than through `customer_home`, because a favourites *screen*
 * needs all of them and the home screen deliberately shows six. The join is one query with
 * `select=undal_stores(...)`, which is how PostgREST embeds a related table without a second
 * round trip.
 */
export async function listFavourites(db: SupabaseClient, uid: string): Promise<unknown[]> {
  const { data } = await db.select<Array<{ store_id: string }>>('undal_favourites', {
    columns: 'store_id,created_at',
    filter: { customer_uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: 100,
  });

  const ids = data.map((row) => row.store_id);
  if (ids.length === 0) return [];

  const { data: stores } = await db.select<
    Array<{ id: string; name: string; logo_url: string; cover_url: string; avg_rating: string | number; prep_base_min: number; type: string }>
  >('undal_stores', {
    columns: 'id,name,logo_url,cover_url,avg_rating,prep_base_min,type',
    filter: { id: `in.(${ids.join(',')})`, status: 'eq.approved' },
    limit: 100,
  });

  // The favourites' order, not the stores' — a customer's list is in the order they built it.
  const byId = new Map(stores.map((store) => [store.id, store]));
  return ids
    .map((id) => byId.get(id))
    .filter((store): store is NonNullable<typeof store> => Boolean(store))
    .map((store) => ({
      id: store.id,
      name: store.name,
      type: store.type,
      logoUrl: store.logo_url,
      coverUrl: store.cover_url,
      rating: num(store.avg_rating),
      prepMinutes: store.prep_base_min,
    }));
}

/* ------------------------------------------------------------------------- */
/* Wallet, tier, referral                                                     */
/* ------------------------------------------------------------------------- */

export async function wallet(
  db: SupabaseClient,
  uid: string,
): Promise<WalletSummary & { entries: Array<CreditEntry & { memo: string; at: string }> }> {
  const { data } = await db.select<
    Array<{ kind: string; amount_poisha: number | string; memo: string; created_at: string }>
  >('undal_credit_entries', {
    columns: 'kind,amount_poisha,memo,created_at',
    filter: { customer_uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: 200,
  });

  const entries = data.map((row) => ({
    kind: row.kind as CreditEntry['kind'],
    amountPoisha: num(row.amount_poisha),
    memo: row.memo,
    at: row.created_at,
  }));

  return { ...summariseWallet(entries), entries };
}

export async function tier(db: SupabaseClient, uid: string): Promise<TierState> {
  const { data } = await db.select<Array<{ subtotal_poisha: number | string }>>('undal_orders', {
    columns: 'subtotal_poisha',
    filter: { customer_uid: `eq.${uid}`, status: 'eq.delivered' },
    limit: 1000,
  });
  const lifetimePoisha = data.reduce((sum, row) => sum + num(row.subtotal_poisha), 0);
  return tierState({ deliveredOrders: data.length, lifetimePoisha });
}

export async function myReferralCode(db: SupabaseClient, uid: string): Promise<string> {
  return String(await db.rpc<string>('referral_code', { p_uid: uid }));
}

export async function redeemReferral(
  db: SupabaseClient,
  rawCode: string,
): Promise<{ status: string; inviteeCreditPoisha: number; message: string }> {
  const code = normaliseReferralCode(rawCode);
  // A mistyped code is refused here, not after a round trip: the twelve characters are the
  // whole input, and a client that sends "undal-abc" is a client that will get a 404 anyway.
  if (!code) throw badRequest('an invitation code is 12 letters and numbers');

  return db
    .rpc<{ status: string; inviteeCreditPoisha: number; message: string }>('redeem_referral', {
      p_code: code,
    })
    .catch((error) => translated(error));
}

/* ------------------------------------------------------------------------- */
/* Tips and reorder                                                           */
/* ------------------------------------------------------------------------- */

/**
 * Tip a delivered order.
 *
 * The bounds are `shared-math`'s (`checkTip`) so the screen and the database refuse the same
 * amounts with the same sentence; `delivered` is read from the order rather than trusted from
 * the body, because "is this delivered" is not a client's to assert.
 */
export async function tip(
  db: SupabaseClient,
  uid: string,
  orderId: string,
  amountPoisha: number,
): Promise<{ amountPoisha: number }> {
  const { data } = await db.select<Array<{ id: string; status: string }>>('undal_orders', {
    columns: 'id,status',
    filter: { id: `eq.${orderId}`, customer_uid: `eq.${uid}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');

  const verdict = checkTip(amountPoisha, order.status === 'delivered');
  if (!verdict.ok) throw conflict(verdict.reason);

  const saved = await db
    .rpc<number>('tip_rider', { p_order: orderId, p_amount: verdict.amountPoisha })
    .catch((error) => translated(error));

  return { amountPoisha: num(saved, verdict.amountPoisha) };
}

export async function reorder(
  db: SupabaseClient,
  orderId: string,
): Promise<{ added: number; skipped: Array<{ name: string; reason: string }> }> {
  const result = await db
    .rpc<{ added?: number; skipped?: Array<{ name: string; reason: string }> }>('reorder', {
      p_order: orderId,
    })
    .catch((error) => translated(error));

  return { added: num(result?.added), skipped: result?.skipped ?? [] };
}

/**
 * How much of a wallet an order may use, for the checkout screen's "use credit" toggle.
 *
 * Deliberately a pure call into `shared-math`: the toggle's maximum, the number the customer
 * sees deducted, and the number `spend_credit` is asked for must be the same number, and the
 * only way to guarantee that is to compute it once.
 */
export function allowance(orderTotalPoisha: number, balancePoisha: number): number {
  return creditAllowance(orderTotalPoisha, balancePoisha);
}
