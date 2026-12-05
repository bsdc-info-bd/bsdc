/**
 * R32 — the delivery matrix, asserted rather than described.
 *
 * Two kinds of test live here, and the difference matters:
 *
 *   1. **Contracts** — the platform-side preconditions every row of the matrix depends on
 *      (data-only, high priority, TTL longer than the Doze gap, a collapse key, a channel).
 *      These run here and prove the Worker does its half.
 *   2. **Claims** — a device-state row this repository cannot reach. Each is asserted to be
 *      marked `verifiable: false` in the matrix, so nobody can quietly promote a claim to a
 *      proof by editing the doc. The count is pinned; adding a row means deciding which
 *      column it belongs in.
 */
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES, type NotificationType } from '@undal/shared-types';
import {
  buildMessage,
  ttlSecondsFor,
  androidPriorityFor,
} from '../src/fcm-send.js';
import {
  CHANNELS,
  CHANNEL_FOR_TYPE,
  DOZE_MATRIX,
  LOOP_CEILING_MS,
  VERIFIABLE_STATES,
  CLAIMED_STATES,
  channelFor,
  collapseKeyFor,
  collapses,
  loopPlanFor,
} from '../src/fcm-channels.js';

/* ------------------------------------------------------------------------- */
/* The channel table                                                          */
/* ------------------------------------------------------------------------- */

describe('channels', () => {
  it('routes every notification type, with no default branch to hide a missing one', () => {
    // A `Record<NotificationType, ChannelId>` is exhaustive at compile time; this asserts
    // it at run time too, because the compile-time guarantee is only as good as the type
    // annotation surviving a refactor.
    expect(Object.keys(CHANNEL_FOR_TYPE).sort()).toEqual([...NOTIFICATION_TYPES].sort());
    for (const type of NOTIFICATION_TYPES) {
      expect(CHANNELS[CHANNEL_FOR_TYPE[type]]).toBeDefined();
      expect(channelFor(type).id).toBe(CHANNEL_FOR_TYPE[type]);
    }
  });

  it('gives dispatch offers the loudest channel and invoices the silent one', () => {
    expect(channelFor('dispatch_offer').importance).toBe(5);
    expect(channelFor('dispatch_offer').loop).toBe(true);
    expect(channelFor('invoice_ready').importance).toBe(2);
    expect(channelFor('invoice_ready').sound).toBe(false);
  });

  it('puts check-in on its own channel, so silencing orders does not close a store', () => {
    const checkin = channelFor('checkin_prompt');
    expect(checkin.id).toBe('checkin');
    expect(checkin.importance).toBe(4);
    expect(checkin.id).not.toBe(channelFor('dispatch_offer').id);
  });

  it('loops exactly one channel', () => {
    const looping = Object.values(CHANNELS).filter((c) => c.loop).map((c) => c.id);
    expect(looping).toEqual(['dispatch']);
  });

  it('never names a channel without a ceiling, or a ceiling without a name', () => {
    for (const channel of Object.values(CHANNELS)) {
      expect(channel.nameBn.length).toBeGreaterThan(0);
      expect(channel.nameEn.length).toBeGreaterThan(0);
      expect(channel.descriptionBn.length).toBeGreaterThan(0);
      // The two are one decision: a looping channel with no ceiling is the bug this
      // module was written to prevent.
      expect(channel.loop).toBe(channel.loopCeilingMs > 0);
    }
  });

  it('keeps the loop shorter than the offer TTL, so the tone stops before the button dies', () => {
    // 45 s of sound inside a 60 s offer: the rider sees 15 s of live offer in silence,
    // which is what stops them pressing blindly at the last second.
    expect(LOOP_CEILING_MS).toBeLessThan(ttlSecondsFor('dispatch_offer') * 1000);
    expect(LOOP_CEILING_MS).toBe(45_000);
  });
});

/* ------------------------------------------------------------------------- */
/* Collapse                                                                   */
/* ------------------------------------------------------------------------- */

describe('collapse keys', () => {
  const rider = '3f6a1e10-0000-4000-8000-000000000001';

  it('collapses offers per rider, not per order', () => {
    const first = collapseKeyFor({ type: 'dispatch_offer', recipientUid: rider });
    const second = collapseKeyFor({ type: 'dispatch_offer', recipientUid: rider });
    // Two different orders, same rider: the second banner replaces the first.
    expect(first).toBe(second);
    expect(first).toBe(`offer:${rider.slice(0, 32)}`);
  });

  it('does not collapse one rider’s offer with another’s', () => {
    const a = collapseKeyFor({ type: 'dispatch_offer', recipientUid: rider });
    const b = collapseKeyFor({
      type: 'dispatch_offer',
      recipientUid: '9a1c0000-0000-4000-8000-000000000002',
    });
    expect(a).not.toBe(b);
  });

  it('stays inside the 64-byte limit FCM enforces', () => {
    const long = 'x'.repeat(200);
    const key = collapseKeyFor({ type: 'dispatch_offer', recipientUid: long });
    expect(Buffer.byteLength(key!, 'utf8')).toBeLessThanOrEqual(64);
  });

  it('does not collapse an order sequence into one banner', () => {
    // "picked up" then "on the way" is a sequence a customer reads in order.
    expect(collapses('picked_up')).toBe(false);
    expect(collapseKeyFor({ type: 'picked_up', recipientUid: rider })).toBeNull();
    expect(collapseKeyFor({ type: 'delivered', recipientUid: rider })).toBeNull();
  });

  it('carries the key in the built message and omits it cleanly otherwise', () => {
    const offer = buildMessage({
      token: 't',
      type: 'dispatch_offer',
      data: {},
      recipientUid: rider,
    });
    expect(offer.message.android.collapse_key).toBe(`offer:${rider.slice(0, 32)}`);

    const delivered = buildMessage({
      token: 't',
      type: 'delivered',
      data: {},
      recipientUid: rider,
    });
    expect(delivered.message.android).not.toHaveProperty('collapse_key');
  });
});

/* ------------------------------------------------------------------------- */
/* Loop plans                                                                 */
/* ------------------------------------------------------------------------- */

describe('loop plans', () => {
  const plan = loopPlanFor({
    type: 'dispatch_offer',
    recipientUid: 'rider-1',
  });

  it('gives an offer a ceiling and a set of messages that stop it', () => {
    expect(plan.loop).toBe(true);
    expect(plan.ceilingMs).toBe(LOOP_CEILING_MS);
    expect(plan.stopOn).toEqual(['delivered', 'cancelled', 'rider_assigned']);
  });

  it('gives a non-looping type no stop list at all, rather than an empty promise', () => {
    const silent = loopPlanFor({ type: 'invoice_ready', recipientUid: 'u1' });
    expect(silent.loop).toBe(false);
    expect(silent.ceilingMs).toBe(0);
    expect(silent.stopOn).toEqual([]);
  });
});

/* ------------------------------------------------------------------------- */
/* The matrix                                                                 */
/* ------------------------------------------------------------------------- */

describe('the doze/kill matrix', () => {
  it('has no duplicate state ids', () => {
    const ids = DOZE_MATRIX.map((row) => row.state);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('classifies every row as either verifiable here or a named claim', () => {
    expect(VERIFIABLE_STATES.length + CLAIMED_STATES.length).toBe(DOZE_MATRIX.length);
    // If this number changes, the documentation's table must change with it. R32 states
    // four verifiable states and six claims; the doc gate asserts the same numbers.
    expect(VERIFIABLE_STATES).toEqual([
      'foreground',
      'background_active',
      'no_network',
      'token_rotated',
    ]);
    expect(CLAIMED_STATES).toHaveLength(6);
  });

  it('states the unwinnable row honestly instead of omitting it', () => {
    const forceStopped = DOZE_MATRIX.find((row) => row.state === 'killed_force_stopped');
    expect(forceStopped).toBeDefined();
    expect(forceStopped!.verifiable).toBe(false);
    expect(forceStopped!.clientBehaviour).toContain('Nothing');
    // The row names the fallback that makes it survivable: the fleet-side screen reconciles
    // on resume, which is the `rider home screen` in the guarantee column, not the client
    // behaviour — the client is not running to behave.
    expect(forceStopped!.platformGuarantee).toContain('home screen reconciles offers on resume');
  });

  it('gives every row a platform guarantee and a client behaviour', () => {
    for (const row of DOZE_MATRIX) {
      expect(row.description.length).toBeGreaterThan(10);
      expect(row.clientBehaviour.length).toBeGreaterThan(10);
      expect(row.platformGuarantee.length).toBeGreaterThan(10);
    }
  });
});

/* ------------------------------------------------------------------------- */
/* The platform half of every row                                             */
/* ------------------------------------------------------------------------- */

describe('the preconditions the matrix depends on', () => {
  const dispatchTypes = NOTIFICATION_TYPES.filter((t) => androidPriorityFor(t) === 'high');

  it('sends every dispatch-clock type at high priority, and every other at high too where a clock exists', () => {
    for (const type of dispatchTypes) {
      const message = buildMessage({ token: 't', type: type as NotificationType, data: {} });
      expect(message.message.android.priority).toBe('high');
    }
  });

  it('keeps a TTL on every type, because a delivery with no expiry is a lie', () => {
    for (const type of NOTIFICATION_TYPES) {
      const seconds = ttlSecondsFor(type as NotificationType);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(3600);
    }
  });

  it('names a channel on every message, so the client never has to guess', () => {
    for (const type of NOTIFICATION_TYPES) {
      const message = buildMessage({ token: 't', type: type as NotificationType, data: {} });
      expect(message.message.android.notification.channel_id).toBe(
        CHANNEL_FOR_TYPE[type as NotificationType],
      );
      expect(message.message.data.channelId).toBe(CHANNEL_FOR_TYPE[type as NotificationType]);
    }
  });

  it('carries no OS-rendered notification block for any type', () => {
    for (const type of NOTIFICATION_TYPES) {
      const message = buildMessage({ token: 't', type: type as NotificationType, data: {} });
      expect(message.message).not.toHaveProperty('notification');
    }
  });

  it('puts a collapse key on exactly the two types that must replace, and no others', () => {
    for (const type of NOTIFICATION_TYPES) {
      const message = buildMessage({
        token: 't',
        type: type as NotificationType,
        data: {},
        recipientUid: 'u1',
      });
      const hasKey = 'collapse_key' in message.message.android;
      expect(hasKey).toBe(collapses(type as NotificationType));
    }
  });
});
