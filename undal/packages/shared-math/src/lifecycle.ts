/**
 * Undal state machines — docs/undal/04-ai-math-statemachines.md §4.
 *
 * These are pure transition functions: given a current state, a clock reading
 * and the relevant evidence, they say what the next state is. The Workers call
 * them; the database enforces the same rules independently (see
 * `undal.transition_order` in 0155), because a rule that only exists in
 * TypeScript is a rule an admin script can bypass.
 */

/* ------------------------------------------------------------------------- */
/* Order                                                                      */
/* ------------------------------------------------------------------------- */

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'rider_assigned'
  | 'picked_up'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export type CancelReason =
  | 'customer'
  | 'vendor'
  | 'rider'
  | 'vendor_device_unreachable'
  | 'rider_unavailable'
  | 'payment_failed'
  | 'admin'
  | 'timeout';

/** Legal forward moves, excluding cancellation and refund (handled separately). */
const FORWARD: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  placed: ['confirmed'],
  confirmed: ['preparing'],
  preparing: ['ready'],
  ready: ['rider_assigned'],
  rider_assigned: ['picked_up'],
  picked_up: ['on_the_way'],
  on_the_way: ['delivered'],
  delivered: [],
  cancelled: [],
  refunded: [],
};

/** Statuses from which a cancellation is still possible. */
const CANCELLABLE: readonly OrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'ready',
  'rider_assigned',
  'picked_up',
  'on_the_way',
];

export type Actor = 'customer' | 'vendor' | 'rider' | 'admin' | 'system';

export interface TransitionRequest {
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly actor: Actor;
  /** Required when cancelling; the reason the customer will read. */
  readonly cancelReason?: CancelReason;
}

export type TransitionResult =
  | { readonly allowed: true; readonly next: OrderStatus }
  | { readonly allowed: false; readonly code: 'STATE_CONFLICT' | 'BUSINESS_RULE'; readonly message: string };

export function isCancellable(status: OrderStatus): boolean {
  return CANCELLABLE.includes(status);
}

export function isTerminal(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'cancelled' || status === 'refunded';
}

/**
 * Validate one order transition.
 *
 * Deliberately strict about who may do what: a customer cannot confirm an
 * order, a vendor cannot mark it delivered, a rider cannot cancel the morning
 * after, and only an admin can refund. Every rejection carries a sentence a
 * screen can show.
 */
export function transitionOrder(request: TransitionRequest): TransitionResult {
  const { from, to, actor, cancelReason } = request;

  if (from === to) {
    return { allowed: false, code: 'STATE_CONFLICT', message: `the order is already ${from}` };
  }

  if (to === 'refunded') {
    if (from !== 'delivered') {
      return {
        allowed: false,
        code: 'STATE_CONFLICT',
        message: 'only a delivered order can be refunded',
      };
    }
    if (actor !== 'admin') {
      return { allowed: false, code: 'STATE_CONFLICT', message: 'only an admin can refund an order' };
    }
    return { allowed: true, next: 'refunded' };
  }

  if (to === 'cancelled') {
    if (!isCancellable(from)) {
      return {
        allowed: false,
        code: 'STATE_CONFLICT',
        message: `a ${from} order can no longer be cancelled`,
      };
    }
    if (!cancelReason) {
      return {
        allowed: false,
        code: 'BUSINESS_RULE',
        message: 'a cancellation needs a reason',
      };
    }
    if (actor === 'system' && cancelReason !== 'vendor_device_unreachable' && cancelReason !== 'timeout') {
      return {
        allowed: false,
        code: 'BUSINESS_RULE',
        message: 'the platform may only cancel for unreachable devices or a timeout',
      };
    }
    if (actor === 'rider' && cancelReason !== 'rider_unavailable') {
      return {
        allowed: false,
        code: 'BUSINESS_RULE',
        message: 'a rider cancels as unavailable',
      };
    }
    return { allowed: true, next: 'cancelled' };
  }

  const legal = FORWARD[from] ?? [];
  if (!legal.includes(to)) {
    return {
      allowed: false,
      code: 'STATE_CONFLICT',
      message: `an order cannot move from ${from} to ${to}`,
    };
  }

  const requiredActor: Readonly<Record<string, readonly Actor[]>> = {
    'placed>confirmed': ['vendor', 'admin'],
    'confirmed>preparing': ['vendor', 'admin'],
    'preparing>ready': ['vendor', 'admin'],
    'ready>rider_assigned': ['system', 'admin'],
    'rider_assigned>picked_up': ['rider', 'admin'],
    'picked_up>on_the_way': ['rider', 'admin'],
    'on_the_way>delivered': ['rider', 'admin'],
  };
  const allowedActors = requiredActor[`${from}>${to}`] ?? [];
  if (!allowedActors.includes(actor)) {
    return {
      allowed: false,
      code: 'STATE_CONFLICT',
      message: `a ${actor} cannot move an order from ${from} to ${to}`,
    };
  }

  return { allowed: true, next: to };
}

/* ------------------------------------------------------------------------- */
/* Presence — the 2-second detector                                           */
/* ------------------------------------------------------------------------- */

export type PresenceState = 'online' | 'disconnected' | 'offline';

/** No heartbeat for this long ⇒ disconnected. The brief's 2 seconds. */
export const DISCONNECT_AFTER_MS = 2000;
/** Disconnected for this long ⇒ offline, and the D1 row is purged. */
export const OFFLINE_AFTER_MS = 5 * 60 * 1000;
/** Heartbeat interval a client is expected to keep. */
export const HEARTBEAT_INTERVAL_MS = 1000;

export interface PresenceInput {
  readonly state: PresenceState;
  readonly lastHeartbeatAt: number; // epoch ms
  readonly now: number; // epoch ms
}

export interface PresenceResult {
  readonly next: PresenceState;
  /** True when the rider's D1 row must be deleted. */
  readonly purgeLocation: boolean;
  /** True when the client should be asked to check in again. */
  readonly promptCheckIn: boolean;
}

/**
 * Advance a presence state from clock evidence.
 *
 * Monotonic: a heartbeat can only move a state *towards* online, and elapsed
 * time can only move it away. Calling this twice with the same clock changes
 * nothing, which is what makes it safe for a 1/minute cron sweep.
 */
export function advancePresence(input: PresenceInput): PresenceResult {
  const { state, lastHeartbeatAt, now } = input;
  if (!Number.isFinite(lastHeartbeatAt) || !Number.isFinite(now)) {
    throw new Error('presence timestamps must be finite numbers');
  }
  const elapsed = Math.max(0, now - lastHeartbeatAt);

  if (state === 'offline') {
    return { next: 'offline', purgeLocation: false, promptCheckIn: false };
  }
  if (elapsed >= OFFLINE_AFTER_MS) {
    return { next: 'offline', purgeLocation: true, promptCheckIn: false };
  }
  if (elapsed >= DISCONNECT_AFTER_MS) {
    return {
      next: 'disconnected',
      purgeLocation: false,
      promptCheckIn: state === 'online',
    };
  }
  return { next: 'online', purgeLocation: false, promptCheckIn: false };
}

/** An explicit tap on Offline or End Shift always purges, immediately. */
export function explicitOffline(): PresenceResult {
  return { next: 'offline', purgeLocation: true, promptCheckIn: false };
}

/* ------------------------------------------------------------------------- */
/* Vendor unreachability — the 2-minute auto-cancel                           */
/* ------------------------------------------------------------------------- */

/** Vendor silent for this long after dispatch ⇒ the order auto-cancels. */
export const VENDOR_UNREACHABLE_MS = 120_000;
/** How often the watchdog pings the vendor while waiting. */
export const VENDOR_PING_INTERVAL_MS = 15_000;

export interface VendorWatchInput {
  readonly orderStatus: OrderStatus;
  readonly vendorPresence: PresenceState;
  /** When the order was dispatched to the vendor, epoch ms. */
  readonly dispatchedAt: number;
  readonly now: number;
}

export type VendorWatchResult =
  | { readonly action: 'none' }
  | { readonly action: 'ping'; readonly remainingMs: number }
  | { readonly action: 'cancel'; readonly reason: 'vendor_device_unreachable' };

/**
 * Decide what to do about an order whose vendor has gone quiet.
 *
 * The timer only runs while the order is waiting on the vendor and the vendor
 * is not reachable. The moment the vendor checks in, `vendorPresence` becomes
 * `online` and this returns `none` — the cancellation is not "scheduled", it is
 * recomputed from evidence, so a check-in at 1:59 saves the order.
 */
export function watchVendor(input: VendorWatchInput): VendorWatchResult {
  const { orderStatus, vendorPresence, dispatchedAt, now } = input;

  const awaitingVendor = orderStatus === 'placed' || orderStatus === 'confirmed' || orderStatus === 'preparing';
  if (!awaitingVendor) return { action: 'none' };
  if (vendorPresence === 'online') return { action: 'none' };

  const elapsed = now - dispatchedAt;
  if (elapsed >= VENDOR_UNREACHABLE_MS) {
    return { action: 'cancel', reason: 'vendor_device_unreachable' };
  }
  if (elapsed < 0) return { action: 'none' };
  return { action: 'ping', remainingMs: VENDOR_UNREACHABLE_MS - elapsed };
}

/* ------------------------------------------------------------------------- */
/* Dispatch offers                                                            */
/* ------------------------------------------------------------------------- */

export const OFFER_TTL_MS = 60_000;
/** A rider may only decline if at least this many riders are available. */
export const REJECT_ALTERNATIVE_MIN_RIDERS = 2;

export type OfferState = 'offered' | 'accepted' | 'rejected' | 'expired';

export interface RejectRequest {
  readonly reason: string;
  readonly availableRidersInZone: number;
}

export type RejectResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: 'BUSINESS_RULE'; readonly message: string };

/** The rejection guard: a reason is mandatory, and a replacement must exist. */
export function canRejectOffer(request: RejectRequest): RejectResult {
  const reason = request.reason?.trim() ?? '';
  if (reason.length < 3) {
    return { allowed: false, code: 'BUSINESS_RULE', message: 'give a reason for declining' };
  }
  if (request.availableRidersInZone < REJECT_ALTERNATIVE_MIN_RIDERS) {
    return {
      allowed: false,
      code: 'BUSINESS_RULE',
      message: 'another rider must be available before you can decline',
    };
  }
  return { allowed: true };
}

/** Advance an offer's state from the clock alone. */
export function expireOffer(state: OfferState, offeredAt: number, now: number): OfferState {
  if (state !== 'offered') return state;
  return now - offeredAt >= OFFER_TTL_MS ? 'expired' : 'offered';
}

/* ------------------------------------------------------------------------- */
/* Prep time                                                                  */
/* ------------------------------------------------------------------------- */

export const PREP_MIN_MINUTES = 5;
export const PREP_MAX_MINUTES = 200;

export interface PrepDefaultInput {
  readonly storeBaseMinutes: number;
  readonly itemCount: number;
  readonly weather: 'clear' | 'rain' | 'storm' | 'extreme_heat';
}

/**
 * Smart default prep time: the store's own average, inflated for a large basket
 * and for weather. Clamped to 5..200 — the brief's adjustable ceiling.
 */
export function defaultPrepMinutes(input: PrepDefaultInput): number {
  const sizeFactor = input.itemCount > 3 ? 1 + 0.1 * (input.itemCount - 3) : 1;
  const weatherFactor =
    input.weather === 'rain' ? 1.15 : input.weather === 'storm' ? 1.3 : 1;
  const raw = input.storeBaseMinutes * sizeFactor * weatherFactor;
  return clamp(Math.round(raw), PREP_MIN_MINUTES, PREP_MAX_MINUTES);
}

/** The `+`/`−` control: one minute at a time, never past the ceiling. */
export function adjustPrepMinutes(current: number, delta: number): number {
  if (!Number.isInteger(delta)) throw new Error('prep adjustment must be whole minutes');
  return clamp(Math.round(current) + delta, PREP_MIN_MINUTES, PREP_MAX_MINUTES);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
