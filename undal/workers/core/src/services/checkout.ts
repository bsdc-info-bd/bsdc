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
import {
  MAX_QUOTED_DISTANCE_KM,
  MOTORBIKE_RATE_POISHA_PER_KM,
  RAIN_PREMIUM_RATE,
  STORM_PREMIUM_RATE,
  SURGE_CAP,
  TRAFFIC_PER_BLOCK_POISHA,
} from '@undal/shared-config';
import { computeOrderEconomics, quoteFare, type WeatherCondition } from '@undal/shared-math';
import type { CheckoutInput, OrderQuote, OrderStatus, PaymentMethod } from '@undal/shared-types';
import { haversineKm } from './catalog.js';
import { checkoutBlocker, readCartForCheckout, type CheckoutLine } from './cart.js';
import { sha256 } from './tokens.js';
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
  /**
   * The zone to read the fare matrix for, when the caller already resolved one.
   *
   * `null` is a real value (a store outside every fence) and means "the platform default",
   * which is why the field is optional-in-both-directions: absent reads the store's zone,
   * present-and-null skips the geofence lookup.
   */
  readonly zoneId?: string | null;
  readonly poishaPerKm?: number;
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
async function liveFareRules(
  db: SupabaseClient,
  zoneId: string | null,
): Promise<{
  baseFareBdt: number;
  surgeCap: number;
  poishaPerKm: number;
  rainPremiumRate: number;
  stormPremiumRate: number;
  trafficBlockPoisha: number;
  source: string;
}> {
  // R36: one read of the matrix cell for this zone and vehicle, not six separate settings.
  // `fare_rules` always answers exactly one row — the zone cell, the platform default, or
  // the compiled constants — so there is no "is there a rule" branch here and no way for
  // two sources to disagree about a number.
  const rows = await db.rpc<FareRuleRow[]>('fare_rules', {
    p_zone: zoneId,
    p_vehicle: 'motorbike',
  });
  const row = Array.isArray(rows) ? rows[0] : (rows as FareRuleRow | undefined);
  // PostgREST hands every `numeric` back as a string; `Number` is the coercion.
  const asNumber = (value: unknown, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    baseFareBdt: asNumber(row?.base_fare_bdt, 20),
    // A cap of exactly 1.0 is legitimate (surge switched off in this zone), so the
    // `> 0` above is not enough for it; 0 and null mean "unset", everything else stands.
    surgeCap: capOf(row?.surge_cap),
    poishaPerKm: Math.round(asNumber(row?.poisha_per_km, MOTORBIKE_RATE_POISHA_PER_KM)),
    rainPremiumRate: asNumber(row?.rain_premium_rate, 0.2),
    stormPremiumRate: asNumber(row?.storm_premium_rate, 0.4),
    trafficBlockPoisha: Math.round(asNumber(row?.traffic_block_poisha, 800)),
    source: row?.source ?? 'constant',
  };
}

interface FareRuleRow {
  base_fare_bdt: number | string;
  poisha_per_km: number | string;
  rain_premium_rate: number | string;
  storm_premium_rate: number | string;
  traffic_block_poisha: number | string;
  surge_cap: number | string;
  source: string;
}

/** A surge ceiling: `>= 1` stands, anything below is unset and falls back to the constant. */
function capOf(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : SURGE_CAP;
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
  /**
   * R36: the rest of the matrix cell. Every one is optional and every one defaults to the
   * compiled constant, so a caller that only knows the base still gets a correct fare —
   * and a zone that changes one number does not have to restate the other four.
   */
  poishaPerKm?: number;
  rainPremiumRate?: number;
  stormPremiumRate?: number;
  trafficBlockPoisha?: number;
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
      poishaPerKm: input.poishaPerKm,
      rainPremiumRate: input.rainPremiumRate,
      stormPremiumRate: input.stormPremiumRate,
      trafficPerBlockPoisha: input.trafficBlockPoisha,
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
  /**
   * The lines as `readCartForCheckout` produced them: money, choices and note.
   *
   * `CheckoutLine` rather than a hand-written shape, so the quote and the placement
   * cannot disagree about what a line carries — the R35 bug that this field existing
   * at all prevents.
   */
  readonly lines: CheckoutLine[];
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
    deps.baseFareBdt === undefined || deps.surgeCap === undefined
      ? await liveFareRules(db, deps.zoneId ?? null)
      : null;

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
    // R36: the per-km rate and the premiums come from the same matrix cell as the base, so
    // a zone can be expensive per kilometre without a second setting to keep in step.
    poishaPerKm: deps.poishaPerKm ?? live?.poishaPerKm ?? MOTORBIKE_RATE_POISHA_PER_KM,
    rainPremiumRate: live?.rainPremiumRate ?? RAIN_PREMIUM_RATE,
    stormPremiumRate: live?.stormPremiumRate ?? STORM_PREMIUM_RATE,
    trafficBlockPoisha: live?.trafficBlockPoisha ?? TRAFFIC_PER_BLOCK_POISHA,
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
      selections: [...line.selections],
      note: line.note,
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
    fare: fareLines(priced.fare),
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

/**
 * The fare lines a quote stores, and a customer reads.
 *
 * One function for both the insert and the response, so the breakdown cannot drift between
 * what is written to `undal_order_quotes` and what the screen shows — the two used to be
 * written out separately, which is how a field ends up in one and not the other.
 */
export function fareLines(fare: ReturnType<typeof quoteFare>): OrderQuote['fare'] {
  return {
    baseFarePoisha: fare.baseFarePoisha,
    distanceFarePoisha: fare.distanceFarePoisha,
    surgeMultiplier: fare.surgeMultiplier,
    // R36: the surge spelled out. Kept even at 1.0×, because a customer who was *not*
    // surcharged is also owed the sentence.
    surge: {
      multiplier: fare.surge.multiplier,
      band: fare.surge.band,
      sdr: Number(fare.surge.sdr.toFixed(2)),
      cap: fare.surge.cap,
      preSurgePoisha: fare.surge.preSurgePoisha,
      appliedPoisha: fare.surge.appliedPoisha,
      reason: fare.surge.reason,
    },
    weatherPremiumPoisha: fare.weatherPremiumPoisha,
    trafficCompensationPoisha: fare.trafficCompensationPoisha,
  };
}

function toQuote(priced: PricedCheckout): OrderQuote {
  return {
    subtotalPoisha: priced.economics.subtotalPoisha,
    discountPoisha: priced.economics.discountPoisha,
    smallOrderFeePoisha: priced.economics.smallOrderFeePoisha,
    deliveryFeePoisha: priced.economics.deliveryFeePoisha,
    totalPoisha: priced.economics.totalPoisha,
    fare: fareLines(priced.fare),
    expiresAt: priced.expiresAt,
  };
}

/* --------------------------------- place ---------------------------------- */

/**
 * An order row as the order screens read it.
 *
 * Declared here, not in `order-place.ts`, because the readers (`listOrders`, `getOrder`)
 * live here and a shared shape must have one home. `order-place.ts` imports it — a
 * dependency in one direction only, which is what keeps the module split from becoming a
 * cycle the bundler has to untangle at runtime.
 */
export interface OrderRow {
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

export const ORDER_COLUMNS =
  'id,customer_uid,store_id,status,subtotal_poisha,small_fee_poisha,delivery_fee_poisha,' +
  'total_poisha,commission_poisha,tax_poisha,rider_bonus_poisha,payment_method,' +
  'delivery_address,created_at';

/**
 * What a placement request carries on top of a checkout.
 *
 * Declared here because `priceCheckout` and `placeOrder` both take it, and a second copy of
 * the shape is how the quote and the placement would start disagreeing about the body.
 */
export interface PlaceInput extends CheckoutInput {
  readonly clientToken?: string;
}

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

