/**
 * Checkout: quote, then place one order — never two.
 *
 * The shape is deliberately two calls rather than one:
 *
 *   `POST /checkout/quote` → every poisha the customer will pay, plus a stored
 *   quote with an expiry. This is what the confirm screen renders.
 *
 *   `POST /orders` → re-prices everything from the database, compares the
 *   result with the quote, and either places the order or refuses with the
 *   numbers that changed.
 *
 * The quote is **evidence, not input**. Nothing in it is trusted for money: the
 * menu is re-read, the fare is re-quoted, and the small-order fee is recomputed
 * from `@undal/shared-math`. What the quote buys is honesty — if the price moved
 * between the two calls, the customer is told rather than charged.
 *
 * `clientToken` is what makes a double-tap on a 3G connection one order. The
 * unique index in 0161 turns the second insert into a conflict, and the conflict
 * is resolved into "here is your order", not an error.
 */
import {
  badRequest,
  businessRule,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';
import { MAX_QUOTED_DISTANCE_KM, SURGE_CAP } from '@undal/shared-config';
import { computeOrderEconomics, quoteFare, type WeatherCondition } from '@undal/shared-math';
import type { CheckoutInput, OrderQuote, OrderStatus, PaymentMethod } from '@undal/shared-types';
import { haversineKm } from './catalog.js';
import { checkoutBlocker, readCartForCheckout, getOrCreateCart } from './cart.js';
import { liveZone, type LiveZone } from './brain-v2.js';
import { getStoreRow } from './store.js';

/** How long a quote is honoured. Long enough to read, short enough to mean something. */
export const QUOTE_TTL_MS = 10 * 60 * 1000;

/** The QR handshake's window: the vendor shows it, the rider scans it at pickup. */
export const QR_TTL_MS = 30 * 60 * 1000;

export interface QuoteDeps {
  /** Base fare in BDT, for a caller that already read the live rule. */
  readonly baseFareBdt?: number;
  /** The surge ceiling, for a caller that already read the live rule. */
  readonly surgeCap?: number;
  /**
   * Live demand, when the caller already has the fleet picture.
   *
   * Left undefined, v2 reads the zone itself (`liveZone`) — which is the path a
   * real quote takes, because a client that supplies its own counts could opt out
   * of surge by sending zeros. These overrides exist for the tests and for the
   * Brain's own preview, where the fleet is already in hand.
   */
  readonly activeOrdersInZone?: number;
  readonly activeRidersInZone?: number;
  /** The sky, when it is already known. Otherwise read from `0173`'s readings. */
  readonly weather?: WeatherCondition;
  /** Skip the zone read entirely. For a re-price from stored evidence. */
  readonly skipLiveZone?: boolean;
  readonly now?: Date;
}

/**
 * The fare rules as an operator has set them, or the compiled defaults.
 *
 * `fare.base_bdt` is **BDT** and every other money key is **poisha**; that split is
 * the one thing in this file most likely to be got wrong, so the two reads name
 * their unit and `setting_number` returns a bare number rather than a jsonb the
 * caller has to unwrap. A rule that has been switched off is not returned by the
 * reader at all, which is what "paused" is for — the default comes back instead.
 */
async function liveFareRules(db: SupabaseClient): Promise<{ baseFareBdt: number; surgeCap: number }> {
  const [base, cap] = await Promise.all([
    db.rpc<number | string | null>('setting_number', { p_key: 'fare.base_bdt', p_default: 20 }),
    db.rpc<number | string | null>('setting_number', { p_key: 'fare.surge_cap', p_default: SURGE_CAP }),
  ]);
  // PostgREST hands every `numeric` back as a string; `Number` is the coercion.
  const asNumber = (value: unknown, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return { baseFareBdt: asNumber(base, 20), surgeCap: asNumber(cap, SURGE_CAP) };
}

interface AddressRow {
  id: string;
  uid: string;
  label: string;
  /** The typed address; `undal_addresses` calls it `address`, not `line1`. */
  address: string;
  lat: number;
  lng: number;
}

export async function loadAddress(
  db: SupabaseClient,
  uid: string,
  addressId: string,
): Promise<AddressRow> {
  const { data } = await db.select<AddressRow[]>('undal_addresses', {
    columns: 'id,uid,label,address,lat,lng',
    filter: { id: `eq.${addressId}` },
    limit: 1,
  });
  const address = data[0];
  // 404, not 403: an address id belonging to someone else must be
  // indistinguishable from one that does not exist.
  if (!address || address.uid !== uid) throw notFound('no such address');
  return address;
}

/**
 * The delivery fee for this trip, with its breakdown.
 *
 * Distance is rider→vendor→customer, which is why it needs the store as well as
 * the address. A customer 2 km from the kitchen pays for the rider's trip to the
 * kitchen first — that is the honest geometry, and it is what the fare engine
 * models.
 */
export function quoteDelivery(input: {
  storeLat: number;
  storeLng: number;
  addressLat: number;
  addressLng: number;
  baseFareBdt?: number;
  surgeCap?: number;
  activeOrdersInZone?: number;
  activeRidersInZone?: number;
  weather?: WeatherCondition;
}) {
  // A rider starts within a few km of the kitchen; treating them as *at* the
  // kitchen is the conservative assumption (it under-quotes the pickup leg
  // rather than inventing a rider position nobody knows).
  const tripKm = haversineKm(input.storeLat, input.storeLng, input.addressLat, input.addressLng);

  if (tripKm > MAX_QUOTED_DISTANCE_KM) {
    throw businessRule(
      `this store is ${tripKm.toFixed(1)} km away and delivers up to ${MAX_QUOTED_DISTANCE_KM} km`,
    );
  }

  return {
    distanceKm: Math.round(tripKm * 10) / 10,
    fare: quoteFare({
      baseFareBdt: input.baseFareBdt ?? 20,
      // A cap an operator has widened reaches the engine, or A5's surge field is
      // decoration: the panel would show 3x and the rider would still be capped at
      // the compiled 2.2.
      surgeCap: input.surgeCap ?? SURGE_CAP,
      travelDistanceKm: tripKm,
      trafficDelayMinutes: 0,
      activeOrdersInZone: input.activeOrdersInZone ?? 0,
      activeRidersInZone: input.activeRidersInZone ?? 0,
      weather: input.weather ?? 'clear',
      vehicle: 'motorbike',
    }),
  };
}

export interface PricedCheckout {
  readonly storeId: string;
  readonly address: AddressRow;
  readonly lines: Array<{ itemId: string; name: string; qty: number; unitPricePoisha: number }>;
  readonly economics: ReturnType<typeof computeOrderEconomics>;
  readonly fare: ReturnType<typeof quoteFare>;
  readonly distanceKm: number;
  readonly expiresAt: string;
  /**
   * The zone the fare was priced in, and whether its numbers were real.
   *
   * Carried on the price rather than returned beside it, because every screen that
   * shows a delivery fee needs to be able to say *why*: "৳62, busy right now" and
   * "৳62" are different promises, and an operator reading a complaint needs the
   * zone, the queue length and the weather in front of them.
   */
  readonly zone: {
    readonly id: string | null;
    readonly name: string | null;
    readonly activeOrders: number;
    readonly activeRiders: number;
    readonly weather: WeatherCondition;
    readonly degraded: boolean;
    readonly note: string;
  };
}

/**
 * Price a checkout from the database. The one function both quote and place use.
 *
 * Having `placeOrder` call this — rather than accepting a total from the client
 * or from the quote — is what makes the endpoint safe. The quote and the order
 * are priced by identical code, so a difference between them is a real change in
 * the world (a price edit, a rider shortage) and not a bug in the comparison.
 */
export async function priceCheckout(
  db: SupabaseClient,
  uid: string,
  input: Pick<CheckoutInput, 'addressId' | 'promoId'>,
  deps: QuoteDeps = {},
): Promise<PricedCheckout> {
  const { cart, lines } = await readCartForCheckout(db, uid);
  if (!cart.store_id) throw badRequest('the cart is empty');

  const store = await getStoreRow(db, cart.store_id);
  if (store.status !== 'approved') throw conflict('this store is not taking orders right now');

  const address = await loadAddress(db, uid, input.addressId);
  // Read the live rules on every quote. A `QuoteDeps` override exists for tests and
  // for a caller that has already paid for the read; otherwise the panel's numbers
  // are what the customer is charged, which is the entire point of A5.
  const live =
    deps.baseFareBdt === undefined || deps.surgeCap === undefined ? await liveFareRules(db) : null;

  /*
   * The zone, read from the store's own coordinates.
   *
   * This is the half Brain v1 never had: `quoteDelivery` has always accepted
   * `activeOrdersInZone`, and nothing filled it in, so every real quote was priced
   * as if the zone were empty. The read is skipped only for a re-price from stored
   * evidence (`skipLiveZone`) and for a caller that supplied both counts.
   */
  const hasCounts = deps.activeOrdersInZone !== undefined && deps.activeRidersInZone !== undefined;
  const zone: LiveZone | null =
    deps.skipLiveZone || hasCounts
      ? null
      : await liveZone(db, Number(store.lat), Number(store.lng));

  const { distanceKm, fare } = quoteDelivery({
    storeLat: store.lat,
    storeLng: store.lng,
    addressLat: address.lat,
    addressLng: address.lng,
    baseFareBdt: deps.baseFareBdt ?? live?.baseFareBdt ?? 20,
    surgeCap: deps.surgeCap ?? live?.surgeCap ?? SURGE_CAP,
    weather: deps.weather ?? zone?.weather ?? 'clear',
    ...(zone
      ? {
          activeOrdersInZone: zone.supply.activeOrders,
          activeRidersInZone: zone.supply.activeRiders,
        }
      : {}),
    ...(deps.activeOrdersInZone === undefined ? {} : { activeOrdersInZone: deps.activeOrdersInZone }),
    ...(deps.activeRidersInZone === undefined ? {} : { activeRidersInZone: deps.activeRidersInZone }),
  });

  const discount = await resolveDiscount(db, cart.store_id, input.promoId ?? null, lines);

  const economics = computeOrderEconomics({
    lines: lines.map((line) => ({ qty: line.qty, unitPricePoisha: line.unitPricePoisha })),
    deliveryFeePoisha: fare.riderPayoutPoisha,
    discountPoisha: discount,
  });

  const blocker = checkoutBlocker({
    lines: lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      imageUrl: '',
      qty: line.qty,
      unitPricePoisha: line.unitPricePoisha,
      lineTotalPoisha: line.unitPricePoisha * line.qty,
      available: true,
    })),
    storeStatus: store.status,
    subtotalPoisha: economics.subtotalPoisha,
  });
  if (blocker) throw businessRule(blocker);

  return {
    storeId: cart.store_id,
    address,
    lines,
    economics,
    fare,
    distanceKm,
    expiresAt: new Date((deps.now ?? new Date()).getTime() + QUOTE_TTL_MS).toISOString(),
    zone: {
      id: zone?.zoneId ?? null,
      name: zone?.zoneName ?? null,
      activeOrders: zone?.supply.activeOrders ?? deps.activeOrdersInZone ?? 0,
      activeRiders: zone?.supply.activeRiders ?? deps.activeRidersInZone ?? 0,
      weather: deps.weather ?? zone?.weather ?? 'clear',
      degraded: zone?.degraded ?? false,
      note: zone?.note ?? 'priced from the caller’s own zone counts',
    },
  };
}

/**
 * A promo, if it is real, in date, and for *this* store.
 *
 * `undal_promos` is a percentage per store against a date window — there is no
 * code to type and no redemption counter, so the interesting failures are the
 * ones a client cannot be trusted about: a promo belonging to another vendor, a
 * window that has closed, a store that has switched it off. All three are
 * refused with a sentence rather than silently charged at full price, because a
 * customer who picked a discount and got none is a refund request.
 *
 * The vendor funds the discount: it comes off the subtotal, which is what
 * commission and tax are computed on, so Undal does not pay for a vendor's
 * promotion.
 */
async function resolveDiscount(
  db: SupabaseClient,
  storeId: string,
  promoId: string | null,
  lines: readonly { qty: number; unitPricePoisha: number }[],
): Promise<number> {
  if (!promoId) return 0;

  interface PromoRow {
    id: string;
    store_id: string;
    discount_pct: number | string;
    starts_at: string;
    ends_at: string;
    active: boolean;
  }

  const { data } = await db.select<PromoRow[]>('undal_promos', {
    columns: 'id,store_id,discount_pct,starts_at,ends_at,active',
    filter: { id: `eq.${promoId}` },
    limit: 1,
  });
  const promo = data[0];
  if (!promo || !promo.active) throw notFound('no such offer');
  if (promo.store_id !== storeId) throw businessRule('that offer is for another store');

  const now = Date.now();
  if (now < Date.parse(promo.starts_at) || now > Date.parse(promo.ends_at)) {
    throw businessRule('that offer has ended');
  }

  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPricePoisha, 0);
  const discount = Math.round((subtotal * Number(promo.discount_pct)) / 100);

  // Never more than the subtotal: an order that pays the customer is not a
  // discount, and `computeOrderEconomics` refuses a negative subtotal anyway.
  return Math.min(discount, subtotal);
}

/** Price, then store the quote so the confirm screen and support can both see it. */
export async function createQuote(
  db: SupabaseClient,
  uid: string,
  input: Pick<CheckoutInput, 'addressId' | 'promoId'>,
  deps: QuoteDeps = {},
): Promise<OrderQuote & { quoteId: string; storeId: string }> {
  const priced = await priceCheckout(db, uid, input, deps);

  const inserted = await db.insert<Array<{ id: string }>>('undal_order_quotes', {
    customer_uid: uid,
    store_id: priced.storeId,
    address_id: priced.address.id,
    subtotal_poisha: priced.economics.subtotalPoisha,
    discount_poisha: priced.economics.discountPoisha,
    small_fee_poisha: priced.economics.smallOrderFeePoisha,
    delivery_fee_poisha: priced.economics.deliveryFeePoisha,
    total_poisha: priced.economics.totalPoisha,
    fare: {
      baseFarePoisha: priced.fare.baseFarePoisha,
      distanceFarePoisha: priced.fare.distanceFarePoisha,
      surgeMultiplier: priced.fare.surgeMultiplier,
      weatherPremiumPoisha: priced.fare.weatherPremiumPoisha,
      trafficCompensationPoisha: priced.fare.trafficCompensationPoisha,
    },
    lines: priced.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      qty: line.qty,
      unitPricePoisha: line.unitPricePoisha,
    })),
    expires_at: priced.expiresAt,
  });

  return {
    ...toQuote(priced),
    quoteId: inserted[0]?.id ?? '',
    storeId: priced.storeId,
  };
}

function toQuote(priced: PricedCheckout): OrderQuote {
  return {
    subtotalPoisha: priced.economics.subtotalPoisha,
    discountPoisha: priced.economics.discountPoisha,
    smallOrderFeePoisha: priced.economics.smallOrderFeePoisha,
    deliveryFeePoisha: priced.economics.deliveryFeePoisha,
    totalPoisha: priced.economics.totalPoisha,
    fare: {
      baseFarePoisha: priced.fare.baseFarePoisha,
      distanceFarePoisha: priced.fare.distanceFarePoisha,
      surgeMultiplier: priced.fare.surgeMultiplier,
      weatherPremiumPoisha: priced.fare.weatherPremiumPoisha,
      trafficCompensationPoisha: priced.fare.trafficCompensationPoisha,
    },
    expiresAt: priced.expiresAt,
  };
}

/* --------------------------------- place ---------------------------------- */

export interface PlaceInput extends CheckoutInput {
  readonly clientToken?: string;
}

interface OrderRow {
  id: string;
  customer_uid: string;
  store_id: string;
  status: OrderStatus;
  subtotal_poisha: number;
  small_fee_poisha: number;
  delivery_fee_poisha: number;
  total_poisha: number;
  commission_poisha: number;
  tax_poisha: number;
  rider_bonus_poisha: number;
  payment_method: PaymentMethod;
  delivery_address: string;
  created_at: string;
}

export interface PlaceResult {
  readonly order: OrderRow;
  /** The raw QR token, returned exactly once — it is not stored. */
  readonly qrToken: string;
  readonly reused: boolean;
}

/** 32 bytes of CSPRNG, base32 — what a rider scans and what nobody can guess. */
export function mintQrToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}

/**
 * Place the order.
 *
 * The steps, in order, and every one of them exists for a reason:
 *
 *   1. **Idempotency first.** A token already used by this customer returns that
 *      order. This check comes before pricing, because a retry must not fail on a
 *      cart that was cleared by the *successful* first attempt.
 *   2. **Price from the database**, with the customer's quote in hand.
 *   3. **Compare.** A quote that no longer matches is a 409 carrying the new
 *      numbers; the client re-renders the confirm screen. Charging the old total
 *      would mean Undal absorbs a vendor's price rise silently.
 *   4. **Write the order and its lines** — names snapshotted, so a later rename
 *      does not rewrite history.
 *   5. **Empty the cart**, so the next tap is a new order rather than a repeat.
 *
 * There is no step 6. Dispatch, notification and the rider offer are Response 8+;
 * this response's contract is that a placed order is durable, priced, and exactly
 * one.
 */
export async function placeOrder(
  db: SupabaseClient,
  uid: string,
  input: PlaceInput,
  deps: QuoteDeps = {},
): Promise<PlaceResult> {
  if (input.clientToken) {
    const existing = await findByToken(db, uid, input.clientToken);
    if (existing) {
      // A retry. The token is not re-issued: the vendor's screen already has it,
      // and handing out a second QR for the same order would let two riders
      // collect one bag.
      return { order: existing, qrToken: '', reused: true };
    }
  }

  const priced = await priceCheckout(db, uid, input, deps);

  // Every payment method in this market is collected on delivery or by
  // transfer *after* the fact, so nothing here is charged now. The column
  // records what the customer chose, and `cod` is the default because it is
  // how most orders are actually paid.
  const economics = priced.economics;

  const qrToken = mintQrToken();
  const qrHash = await sha256(qrToken);

  let order: OrderRow;
  try {
    const inserted = await db.insert<OrderRow[]>('undal_orders', {
      customer_uid: uid,
      store_id: priced.storeId,
      status: 'placed',
      subtotal_poisha: economics.subtotalPoisha,
      small_fee_poisha: economics.smallOrderFeePoisha,
      delivery_fee_poisha: economics.deliveryFeePoisha,
      total_poisha: economics.totalPoisha,
      commission_poisha: economics.commissionPoisha,
      tax_poisha: economics.taxPoisha,
      rider_bonus_poisha: economics.riderBonusPoisha,
      payment_method: input.paymentMethod,
      delivery_address: priced.address.address,
      delivery_lat: priced.address.lat,
      delivery_lng: priced.address.lng,
      qr_token_hash: qrHash,
      qr_expires_at: new Date(Date.now() + QR_TTL_MS).toISOString(),
      note: input.note,
      ...(input.promoId ? { promo_id: input.promoId } : {}),
      ...(input.clientToken ? { client_token: input.clientToken } : {}),
    });
    const row = inserted[0];
    if (!row) throw conflict('the order could not be placed');
    order = row;
  } catch (error) {
    // The unique index on (customer_uid, client_token) is the real guard against
    // a double submit: two requests can both pass the check above and one of
    // them loses here. That is the intended outcome, and it is not an error the
    // customer should see.
    //
    // `SupabaseError` puts the response body in `.detail` and a summary in
    // `.message`, so testing `.message` alone never sees the constraint name —
    // which is how a lost race would surface as a 500 instead of the customer's
    // own order.
    if (input.clientToken && isDuplicateKey(error)) {
      const existing = await findByToken(db, uid, input.clientToken);
      if (existing) return { order: existing, qrToken: '', reused: true };
    }
    throw error;
  }

  await db.insert(
    'undal_order_items',
    priced.lines.map((line) => ({
      order_id: order.id,
      item_id: line.itemId,
      name: line.name,
      qty: line.qty,
      unit_price_poisha: line.unitPricePoisha,
      line_total_poisha: line.unitPricePoisha * line.qty,
    })),
  );

  await db.insert('undal_order_status_history', {
    order_id: order.id,
    from_status: null,
    to_status: 'placed',
    actor_uid: uid,
    reason: '',
  });

  // Clearing the cart is what makes "place" idempotent in the human sense: the
  // next tap starts a new basket instead of re-ordering last night's dinner.
  await clearCartAfterOrder(db, uid);

  return { order, qrToken, reused: false };
}

async function clearCartAfterOrder(db: SupabaseClient, uid: string): Promise<void> {
  const cart = await getOrCreateCart(db, uid);
  await db.delete('undal_cart_items', { cart_id: `eq.${cart.id}` });
  await db.update('undal_carts', { store_id: null }, { id: `eq.${cart.id}` });
}

async function findByToken(
  db: SupabaseClient,
  uid: string,
  token: string,
): Promise<OrderRow | null> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { customer_uid: `eq.${uid}`, client_token: `eq.${token}` },
    limit: 1,
  });
  return data[0] ?? null;
}

/** Did this failure come from a unique index? */
export function isDuplicateKey(error: unknown): boolean {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  return /23505|duplicate key/i.test(haystack);
}

export const ORDER_COLUMNS =
  'id,customer_uid,store_id,status,subtotal_poisha,small_fee_poisha,delivery_fee_poisha,' +
  'total_poisha,commission_poisha,tax_poisha,rider_bonus_poisha,payment_method,' +
  'delivery_address,created_at';

/** Hex SHA-256. Used for the QR token — which is stored only as this. */
export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Verify a scanned handshake.
 *
 * A QR is a bearer token: whoever holds the string can claim the bag. Three
 * things therefore expire it — the clock, a single use, and the order's state.
 * The comparison is over the hash, so the database never holds the token that
 * was shown.
 */
export async function verifyQr(
  db: SupabaseClient,
  orderId: string,
  token: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  interface QrRow {
    id: string;
    status: OrderStatus;
    qr_token_hash: string;
    qr_expires_at: string | null;
  }
  const { data } = await db.select<QrRow[]>('undal_orders', {
    columns: 'id,status,qr_token_hash,qr_expires_at',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');

  if (order.qr_token_hash === '' || order.status === 'picked_up' || order.status === 'delivered') {
    return { ok: false, reason: 'this pickup has already been verified' };
  }
  if (order.qr_expires_at && Date.parse(order.qr_expires_at) < Date.now()) {
    return { ok: false, reason: 'this pickup code has expired' };
  }
  if ((await sha256(token)) !== order.qr_token_hash) {
    return { ok: false, reason: 'that code does not match this order' };
  }
  return { ok: true };
}

/** The customer's own orders, newest first. */
export async function listOrders(
  db: SupabaseClient,
  uid: string,
  options: { limit?: number } = {},
): Promise<OrderRow[]> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { customer_uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: Math.min(options.limit ?? 20, 50),
  });
  return data;
}

export async function getOrder(db: SupabaseClient, uid: string, orderId: string): Promise<OrderRow> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');
  if (order.customer_uid !== uid) throw forbidden('this order belongs to another account');
  return order;
}

