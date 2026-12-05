/**
 * Channel policy: which Android channel a notification lands in, whether it loops, and
 * for how long.
 *
 * This module exists because of a specific complaint that is entirely our own fault if it
 * happens: **a rider's phone buzzes forever from a loop that never got a stop message.**
 *
 * A data-only FCM message wakes the client. The client starts a looping sound for the
 * offer, because an offer the rider does not hear is an order that goes cold. The loop is
 * stopped by whichever of these happens first:
 *
 *   1. the app receives the terminal message for that order (`delivered`, `cancelled`, or
 *      an offer that was claimed by someone else);
 *   2. the offer's TTL elapses;
 *   3. `MAX_LOOP_MS` elapses — a hard ceiling that does not depend on the network,
 *      because the network is the thing that failed.
 *
 * Rule 3 is the one this file exists for. Rules 1 and 2 are messages; a message that is
 * never delivered cannot stop a sound. Without a local ceiling, a phone in a Doze window
 * with no connectivity loops until the battery is flat, and the rider uninstalls the app.
 *
 * ### The collapse key
 *
 * Android's `collapse_key` (FCM) / `tag` (NotificationManager) replaces an earlier message
 * with the same key on the device. Offers use a per-rider key, not a per-order key, because
 * **a rider may only hold one live offer** — the dispatch rule that makes batching fair. So
 * a second offer arriving before the first is answered must not stack a second banner or a
 * second tone; it must replace. `collapseKeyFor` encodes that, and the test asserts the
 * distinct-key count stays at one however many offers arrive.
 *
 * Everything here is pure data and pure functions: it runs in the Worker, in a test, and
 * (via generated Kotlin constants) on the phone. The device behaviour itself is a claim,
 * not a verification — see `docs/undal/17-fcm-doze-matrix.md` §5.
 */
import type { NotificationType } from '@undal/shared-types';

/**
 * The four channels the apps create at first launch.
 *
 * A channel is the only place Android lets an app choose a sound, an importance, and a
 * vibration pattern — and the only place a user can turn them off individually. Putting
 * every notification in one channel is how an app gets muted entirely because an invoice
 * arrived with the same urgency as a dispatch offer.
 */
export type ChannelId = 'dispatch' | 'order_updates' | 'account' | 'checkin';

export interface ChannelSpec {
  readonly id: ChannelId;
  /** Shown in Android Settings. Bengali first: this is what the rider reads. */
  readonly nameBn: string;
  readonly nameEn: string;
  readonly descriptionBn: string;
  /** Android importance 2..5. 5 shows a head-up banner; 3 makes a sound; 2 is silent. */
  readonly importance: 2 | 3 | 4 | 5;
  /** Whether this channel's notifications are allowed to make sound at all. */
  readonly sound: boolean;
  /** Whether the app loops the tone until the notification is dismissed or superseded. */
  readonly loop: boolean;
  /** Milliseconds the client keeps looping before it stops itself. 0 = never loops. */
  readonly loopCeilingMs: number;
  readonly vibrationPatternMs: readonly number[];
}

/**
 * The loop ceiling is 45 seconds.
 *
 * It is not arbitrary. `ttlSecondsFor('dispatch_offer')` is 60 s, and the assignment engine
 * re-offers at 20 s. A rider therefore has at most 60 s from send to the offer expiring,
 * and the sound should stop while the offer is still on screen rather than at the moment it
 * becomes invalid — a tone that stops exactly when the button goes dead trains riders to
 * press blindly. 45 s leaves 15 s of visible-but-silent offer.
 */
export const LOOP_CEILING_MS = 45_000;

export const CHANNELS: Readonly<Record<ChannelId, ChannelSpec>> = {
  dispatch: {
    id: 'dispatch',
    nameBn: 'নতুন অর্ডার',
    nameEn: 'New orders',
    descriptionBn: 'অর্ডারের প্রস্তাব ও পিকআপের রিমাইন্ডার',
    importance: 5,
    sound: true,
    loop: true,
    loopCeilingMs: LOOP_CEILING_MS,
    // Two short pulses, then a pause: distinguishable from a phone call through a
    // jacket, and short enough not to mask the next alert.
    vibrationPatternMs: [0, 400, 200, 400],
  },
  order_updates: {
    id: 'order_updates',
    nameBn: 'অর্ডার আপডেট',
    nameEn: 'Order updates',
    descriptionBn: 'অর্ডার নিশ্চিত, পিকআপ, পথে আছে ও ডেলিভারি',
    importance: 3,
    sound: true,
    loop: false,
    loopCeilingMs: 0,
    vibrationPatternMs: [0, 200],
  },
  account: {
    id: 'account',
    nameBn: 'অ্যাকাউন্ট ও পেমেন্ট',
    nameEn: 'Account & payments',
    descriptionBn: 'ইনভয়েস, KYC এবং পেমেন্ট সংক্রান্ত',
    importance: 2,
    sound: false,
    loop: false,
    loopCeilingMs: 0,
    vibrationPatternMs: [],
  },
  // Check-in is its own channel because it is the one notification a vendor must not
  // silence when they silence order sounds: a missed check-in closes the store.
  checkin: {
    id: 'checkin',
    nameBn: 'দোকান চেক-ইন',
    nameEn: 'Store check-in',
    descriptionBn: 'দোকান খোলা ও বন্ধের রিমাইন্ডার',
    importance: 4,
    sound: true,
    loop: false,
    loopCeilingMs: 0,
    vibrationPatternMs: [0, 300, 150, 300],
  },
};

/**
 * Type → channel.
 *
 * Exhaustive by construction: the `Record<NotificationType, …>` type means a fourteenth
 * notification type in `shared-types` fails to compile here until it is given a channel.
 * That is the whole reason this is a record and not a switch with a `default`.
 */
export const CHANNEL_FOR_TYPE: Readonly<Record<NotificationType, ChannelId>> = {
  order_placed: 'order_updates',
  order_confirmed: 'order_updates',
  dispatch_offer: 'dispatch',
  rider_assigned: 'order_updates',
  picked_up: 'order_updates',
  on_the_way: 'order_updates',
  delivered: 'order_updates',
  cancelled: 'order_updates',
  cod_lock_required: 'dispatch',
  invoice_ready: 'account',
  kyc_decision: 'account',
  dispute_update: 'account',
  checkin_prompt: 'checkin',
};

export function channelFor(type: NotificationType): ChannelSpec {
  return CHANNELS[CHANNEL_FOR_TYPE[type]];
}

/**
 * Whether a second message of this type replaces the first on the device.
 *
 * `true` means the client sets a collapse key, and the OS replaces rather than stacks.
 * Only offers collapse: an order update must stack, because "picked up" followed by
 * "on the way" is a sequence a customer reads in order, and collapsing them loses one.
 */
export function collapses(type: NotificationType): boolean {
  return type === 'dispatch_offer' || type === 'cod_lock_required';
}

/**
 * The collapse key for a message.
 *
 * Offers collapse **per rider**, not per order, because one rider may hold only one live
 * offer. Returning `null` for a non-collapsing type rather than a unique key is deliberate:
 * `null` means "do not set the header at all", and a unique key would be a slow memory leak
 * in FCM's store-and-forward queue.
 */
export function collapseKeyFor(input: {
  readonly type: NotificationType;
  readonly recipientUid: string;
}): string | null {
  if (!collapses(input.type)) return null;
  // Truncated to 32 characters: FCM rejects collapse keys over 64 bytes, and our uids are
  // UUIDv4 so 32 is plenty and safe. The prefix names the recipient class so a key from a
  // customer device can never collide with a rider's.
  const prefix = input.type === 'dispatch_offer' ? 'offer' : 'cod';
  return `${prefix}:${input.recipientUid.slice(0, 32)}`;
}

/**
 * The stop conditions for a loop, as data.
 *
 * The client consumes this to build its loop controller; the Worker consumes it to decide
 * whether to send an explicit stop message. `ceilingMs` is the only condition that holds
 * when every message is lost, which is why it is never zero for a looping channel.
 */
export interface LoopPlan {
  readonly loop: boolean;
  readonly ceilingMs: number;
  /** Messages of these types, for the same key, stop the loop. */
  readonly stopOn: readonly NotificationType[];
  readonly collapseKey: string | null;
}

export function loopPlanFor(input: {
  readonly type: NotificationType;
  readonly recipientUid: string;
}): LoopPlan {
  const channel = channelFor(input.type);
  return {
    loop: channel.loop,
    ceilingMs: channel.loopCeilingMs,
    stopOn: channel.loop
      ? ['delivered', 'cancelled', 'rider_assigned']
      : [],
    collapseKey: collapseKeyFor(input),
  };
}

/* ------------------------------------------------------------------------- */
/* The matrix                                                                 */
/* ------------------------------------------------------------------------- */

/**
 * The delivery matrix.
 *
 * Written as data so it can be asserted rather than described, and so the CI job that
 * prints it and the documentation that explains it cannot drift. Each row is a device
 * state the app can be in when a message arrives, and what the *client* must do.
 *
 * `verifiable` is the honest column. `true` means a JVM or Node test in this repository can
 * reach the behaviour; `false` means it needs a real handset, and the row is a **claim**
 * backed by a contract test that asserts the platform-side preconditions hold (priority,
 * TTL, collapse key, data-only) — not by a device run. R32 does not own a phone.
 */
export interface MatrixRow {
  /** Short, stable id — used in test names and log annotations. */
  readonly state: string;
  readonly description: string;
  /** What the client must do when the message arrives in this state. */
  readonly clientBehaviour: string;
  /** What the platform must guarantee for the client to be able to do it. */
  readonly platformGuarantee: string;
  readonly verifiable: boolean;
}

export const DOZE_MATRIX: readonly MatrixRow[] = [
  {
    state: 'foreground',
    description: 'App open and focused.',
    clientBehaviour: 'Decode, update state, show an in-app banner; do not post a system notification.',
    platformGuarantee: 'Data-only payload is delivered to the running connection.',
    verifiable: true,
  },
  {
    state: 'background_active',
    description: 'App alive in the background, not restricted.',
    clientBehaviour: 'Start the loop if the channel loops; post the notification with the collapse key.',
    platformGuarantee: '`priority: high` is set for dispatch types.',
    verifiable: true,
  },
  {
    state: 'doze_light',
    description: 'Screen off, device stationary, first ~15 minutes of Doze.',
    clientBehaviour: 'A high-priority message overrides the window; the service gets a short execution slice.',
    platformGuarantee: '`priority: high` and TTL ≥ the offer window, so the message is not dropped for staleness.',
    verifiable: false,
  },
  {
    state: 'doze_deep',
    description: 'Deep Doze: maintenance windows are minutes apart, sometimes hours.',
    clientBehaviour: 'Same as light Doze when the message arrives; the loop ceiling is what bounds the sound.',
    platformGuarantee: 'High priority is exempt from the deferral; the OS may still batch, so TTL must exceed the gap.',
    verifiable: false,
  },
  {
    state: 'app_standby',
    description: 'App in the rare bucket under App Standby.',
    clientBehaviour: 'Nothing the client can do; the loop ceiling and the TTL bound the damage.',
    platformGuarantee: 'A high-priority message may lift the app out of the bucket; this is best-effort.',
    verifiable: false,
  },
  {
    state: 'killed_swiped',
    description: 'App swiped away from recents.',
    clientBehaviour: '`onMessageReceived` still runs for data messages; the service starts and posts.',
    platformGuarantee: 'Data-only, no `notification` block — a notification payload would be rendered by the OS with no action behind it.',
    verifiable: false,
  },
  {
    state: 'killed_force_stopped',
    description: 'Force-stopped from Settings (or by the OEM cleaner).',
    clientBehaviour: '**Nothing. The app is not running and cannot be started by FCM.**',
    platformGuarantee: 'None exists. This row is unwinnable and must be stated as such: the rider sees nothing until they open the app, which is why the rider home screen reconciles offers on resume.',
    verifiable: false,
  },
  {
    state: 'no_network',
    description: 'Airplane mode, dead zone, or a lift.',
    clientBehaviour: 'Nothing arrives. On reconnect, the outbox drains and the client reconciles.',
    platformGuarantee: 'TTL bounds the message: an offer past 60 s is never delivered late.',
    verifiable: true,
  },
  {
    state: 'token_rotated',
    description: 'FCM rotated the registration token (reinstall, restore, 270-day idle).',
    clientBehaviour: 'Uploads the new token on next launch and on `onNewToken`.',
    platformGuarantee: '`UNREGISTERED` from FCM deletes the row rather than retrying it.',
    verifiable: true,
  },
  {
    state: 'battery_saver',
    description: 'User-enabled battery saver.',
    clientBehaviour: 'High-priority messages still arrive; the loop may be suppressed by the OS.',
    platformGuarantee: 'None. Stated as a known degradation, and the in-app offer screen is the fallback.',
    verifiable: false,
  },
];

/** Rows this repository can actually prove. Used by the doc gate. */
export const VERIFIABLE_STATES = DOZE_MATRIX.filter((row) => row.verifiable).map(
  (row) => row.state,
);

/** Rows that need a physical handset on a Bangladeshi network, at 3 AM, with the screen off. */
export const CLAIMED_STATES = DOZE_MATRIX.filter((row) => !row.verifiable).map(
  (row) => row.state,
);
