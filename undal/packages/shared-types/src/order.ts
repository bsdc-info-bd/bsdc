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

export const CartLineSchema = z.object({
  itemId: UuidSchema,
  name: z.string(),
  imageUrl: z.string().url().or(z.literal('')),
  qty: z.number().int().min(1).max(99),
  /** The price when it was added; the cart re-checks it against the menu. */
  unitPricePoisha: PoishaSchema,
  lineTotalPoisha: PoishaSchema,
  available: z.boolean(),
  /** The chosen option, when this line is one (R34). Absent for a single-price item. */
  variantId: UuidSchema.optional(),
  variantName: z.string().optional(),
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
  /** Line-by-line fare, so the customer can see why delivery costs what it does. */
  fare: z.object({
    baseFarePoisha: PoishaSchema,
    distanceFarePoisha: PoishaSchema,
    surgeMultiplier: z.number().min(1),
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
