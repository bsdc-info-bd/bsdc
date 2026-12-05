/**
 * Cart and order contracts.
 *
 * The critical rule lives here as much as in the database: a client sends
 * `itemId` and `qty` — never a price. Every poisha on an order is computed
 * server-side from the menu, by `@undal/shared-math`, so a tampered cart cannot
 * buy a 250 BDT meal for 1 BDT.
 */
import { z } from 'zod';
import { CoordinateSchema, OrderNumberSchema, PoishaSchema, TimestampSchema, UuidSchema } from './primitives.js';

export const OrderStatusSchema = z.enum([
  'placed',
  'confirmed',
  'preparing',
  'ready',
  'rider_assigned',
  'picked_up',
  'on_the_way',
  'delivered',
  'cancelled',
  'refunded',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const CancelReasonSchema = z.enum([
  'customer',
  'vendor',
  'rider',
  'vendor_device_unreachable',
  'rider_unavailable',
  'payment_failed',
  'admin',
  'timeout',
]);
export type CancelReason = z.infer<typeof CancelReasonSchema>;

export const PaymentMethodSchema = z.enum(['cod', 'bkash', 'nagad', 'bank']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

/* ---------------------------------- cart ---------------------------------- */

/** One chosen option on a cart line: which group, which option, and what it added. */
export const CartSelectionSchema = z.object({
  groupId: UuidSchema,
  groupName: z.string(),
  variantId: UuidSchema,
  variantName: z.string(),
  /** The delta the line was priced with; frozen at selection time in 0178. */
  priceDeltaPoisha: PoishaSchema,
});
export type CartSelection = z.infer<typeof CartSelectionSchema>;

export const CartLineSchema = z.object({
  itemId: UuidSchema,
  name: z.string(),
  imageUrl: z.string().url().or(z.literal('')),
  qty: z.number().int().min(1).max(99),
  /** The price when it was added; the cart re-checks it against the menu. */
  unitPricePoisha: PoishaSchema,
  lineTotalPoisha: PoishaSchema,
  available: z.boolean(),
  /**
   * The *headline* option: the one shown beside the dish name (R34, derived by the
   * database in 0178 from the line's selections, lowest group position first).
   *
   * It is a label, not the whole choice — see `selections`.
   */
  variantId: UuidSchema.optional(),
  variantName: z.string().optional(),
  /**
   * Every option the customer chose on this line, when the dish has groups (R35).
   *
   * A line's price is the item's base plus the sum of these deltas, so this is the
   * authoritative record of "what did I order". Empty for a single-price item, which
   * is why it defaults rather than being required — an older Worker's response, and
   * the vast majority of lines, do not need it.
   */
  selections: z.array(CartSelectionSchema).default([]),
  /** The customer's note to the kitchen for *this* line, or null (0178, max 280). */
  note: z.string().nullable().default(null),
  /** Line identity: two sizes of one dish are two lines (R35). */
  lineId: UuidSchema.optional(),
});
export type CartLine = z.infer<typeof CartLineSchema>;

export const CartSchema = z.object({
  storeId: UuidSchema.nullable(),
  storeName: z.string().default(''),
  lines: z.array(CartLineSchema),
  subtotalPoisha: PoishaSchema,
  /** Recomputed on every read so the customer never sees a stale total. */
  smallOrderFeePoisha: PoishaSchema,
  /** Null until the address is known: a delivery fee needs a destination. */
  deliveryFeePoisha: PoishaSchema.nullable(),
  totalPoisha: PoishaSchema.nullable(),
  /** True when the menu changed under the cart since it was filled. */
  stale: z.boolean().default(false),
  /**
   * Whether the cart can be checked out *now*, and why not if it cannot.
   *
   * Computed by the same function checkout calls, so the disabled button and the
   * refused request always agree. Returning a reason rather than throwing is
   * what lets the checkout screen render a state instead of an error.
   */
  canCheckout: z.boolean().default(false),
  blockedReason: z.string().nullable().default(null),
});
export type Cart = z.infer<typeof CartSchema>;

/**
 * One chosen option, as a client sends it.
 *
 * `groupId` is carried even though `variantId` implies it: the service uses it to
 * find two options of one group without a lookup per line, and a mismatched pair is
 * a client bug worth refusing as one rather than silently trusting the variant.
 *
 * Declared before `CartItemInputSchema` because that schema reads it while the module
 * initialises — a `const` used above its declaration is a temporal-dead-zone crash,
 * not a hoisted function.
 */
export const CartItemSelectionInputSchema = z.object({
  groupId: UuidSchema,
  variantId: UuidSchema,
});
export type CartItemSelectionInput = z.infer<typeof CartItemSelectionInputSchema>;

export const CartItemInputSchema = z.object({
  itemId: UuidSchema,
  qty: z.number().int().min(1).max(99),
  /**
   * The chosen option for this line, when the item has groups (R34).
   *
   * Optional because most items are a single price. When it is present the database prices
   * the line as the item plus the option's delta; when it is absent from an item that has a
   * *required* group, checkout refuses until the cart is complete — see
   * `undal.cart_missing_choices`.
   */
  variantId: UuidSchema.optional(),
  /**
   * The full choice, when the item has more than one group (R35).
   *
   * `variantId` alone cannot describe a portion *and* a drink, and R35's picker sends
   * both. When this is present the service replaces the line's selections wholesale —
   * a customer editing a dish from the cart is stating the whole configuration, not
   * patching one field — and `variantId` is ignored for pricing.
   *
   * Each entry names its group so the service can refuse two options of one group
   * before the database's unique constraint does, with a message a screen can show.
   */
  selections: z.array(CartItemSelectionInputSchema).max(12).optional(),
  /** Note to the kitchen for this line, trimmed by the server. */
  note: z.string().trim().max(280).nullable().optional(),
});
export type CartItemInput = z.infer<typeof CartItemInputSchema>;

/* -------------------------------- checkout -------------------------------- */

export const CheckoutInputSchema = z.object({
  storeId: UuidSchema,
  items: z.array(CartItemInputSchema).min(1, 'an order needs at least one item'),
  /** Only the id: the address book is the source of truth for the text. */
  addressId: UuidSchema,
  paymentMethod: PaymentMethodSchema.default('cod'),
  promoId: UuidSchema.nullable().default(null),
  /** Optional note to the vendor; never interpreted as an instruction by code. */
  note: z.string().trim().max(300).default(''),
});
export type CheckoutInput = z.infer<typeof CheckoutInputSchema>;

/** The full money breakdown the customer confirms before paying. */
export const OrderQuoteSchema = z.object({
  subtotalPoisha: PoishaSchema,
  discountPoisha: PoishaSchema,
  smallOrderFeePoisha: PoishaSchema,
  deliveryFeePoisha: PoishaSchema,
  totalPoisha: PoishaSchema,
  /**
   * Line-by-line fare, so the customer can see why delivery costs what it does.
   *
   * Response 36 added `surge`: the multiplier alone told a customer they were paying 1.6×
   * without telling them 1.6× of what, and a support agent answering "why is delivery 70
   * taka" had to reconstruct the arithmetic from the Worker's source. `appliedPoisha` is
   * the exact difference between `preSurgePoisha` and the surcharged amount, so the lines
   * add up to the fee with no second rounding.
   */
  fare: z.object({
    baseFarePoisha: PoishaSchema,
    distanceFarePoisha: PoishaSchema,
    surgeMultiplier: z.number().min(1),
    surge: z
      .object({
        multiplier: z.number().min(1).max(3),
        band: z.enum(['severe_shortage', 'moderate_demand', 'sufficient_supply']),
        /** Orders per rider in the zone when the fare was computed. */
        sdr: z.number().min(0),
        cap: z.number().min(1).max(3),
        preSurgePoisha: PoishaSchema,
        appliedPoisha: PoishaSchema,
        /** One sentence, in the shape support can paste into a reply. */
        reason: z.string().min(1).max(200),
      })
      .optional(),
    weatherPremiumPoisha: PoishaSchema,
    trafficCompensationPoisha: PoishaSchema,
  }),
  /** Quotes expire: a fare computed for a stale rider count is not a promise. */
  expiresAt: TimestampSchema,
});
export type OrderQuote = z.infer<typeof OrderQuoteSchema>;

/* --------------------------------- orders --------------------------------- */

export const OrderItemSchema = z.object({
  itemId: UuidSchema.nullable(),
  name: z.string(),
  qty: z.number().int().min(1),
  unitPricePoisha: PoishaSchema,
  lineTotalPoisha: PoishaSchema,
});
export type OrderItem = z.infer<typeof OrderItemSchema>;

export const OrderCardSchema = z.object({
  id: UuidSchema,
  number: OrderNumberSchema,
  status: OrderStatusSchema,
  storeName: z.string(),
  storeLogoUrl: z.string().url().or(z.literal('')),
  itemCount: z.number().int().min(0),
  totalPoisha: PoishaSchema,
  createdAt: TimestampSchema,
  /** Present only once a rider is assigned. */
  riderName: z.string().nullable(),
  etaMinutes: z.number().int().min(0).nullable(),
});
export type OrderCard = z.infer<typeof OrderCardSchema>;

export const OrderTimelineEntrySchema = z.object({
  status: OrderStatusSchema,
  at: TimestampSchema,
  /** A sentence for the customer, already localised server-side. */
  note: z.string().default(''),
});
export type OrderTimelineEntry = z.infer<typeof OrderTimelineEntrySchema>;

export const OrderDetailSchema = OrderCardSchema.extend({
  items: z.array(OrderItemSchema),
  subtotalPoisha: PoishaSchema,
  discountPoisha: PoishaSchema,
  smallOrderFeePoisha: PoishaSchema,
  deliveryFeePoisha: PoishaSchema,
  paymentMethod: PaymentMethodSchema,
  deliveryAddress: z.string(),
  deliveryCoordinate: CoordinateSchema.nullable(),
  storeCoordinate: CoordinateSchema,
  prepMinutes: z.number().int().min(0).max(200).nullable(),
  timeline: z.array(OrderTimelineEntrySchema),
  cancelReason: CancelReasonSchema.nullable(),
  /** Masked until pickup: a customer cannot call a rider before there is one. */
  riderPhone: z.string().nullable(),
  vendorPhone: z.string().nullable(),
});
export type OrderDetail = z.infer<typeof OrderDetailSchema>;

export const TransitionInputSchema = z.object({
  toStatus: OrderStatusSchema,
  /** Required for a cancellation; ignored for other moves. */
  reason: CancelReasonSchema.optional(),
  /** Only when moving to `preparing`: the vendor's confirmed prep time. */
  prepMinutes: z.number().int().min(5).max(200).optional(),
  /** Only for `picked_up`: the scanned QR token. */
  qrToken: z.string().min(16).optional(),
});
export type TransitionInput = z.infer<typeof TransitionInputSchema>;
