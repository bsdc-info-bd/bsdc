import { describe, expect, it } from 'vitest';
import {
  DISCONNECT_AFTER_MS,
  OFFER_TTL_MS,
  OFFLINE_AFTER_MS,
  PREP_MAX_MINUTES,
  VENDOR_UNREACHABLE_MS,
  adjustPrepMinutes,
  advancePresence,
  canRejectOffer,
  defaultPrepMinutes,
  expireOffer,
  explicitOffline,
  transitionOrder,
  watchVendor,
} from '../src/lifecycle.js';

describe('order transitions', () => {
  it('walks the happy path with the right actor at each step', () => {
    const steps = [
      ['placed', 'confirmed', 'vendor'],
      ['confirmed', 'preparing', 'vendor'],
      ['preparing', 'ready', 'vendor'],
      ['ready', 'rider_assigned', 'system'],
      ['rider_assigned', 'picked_up', 'rider'],
      ['picked_up', 'on_the_way', 'rider'],
      ['on_the_way', 'delivered', 'rider'],
    ] as const;
    for (const [from, to, actor] of steps) {
      expect(transitionOrder({ from, to, actor })).toEqual({ allowed: true, next: to });
    }
  });

  it('refuses to skip a stage', () => {
    expect(transitionOrder({ from: 'confirmed', to: 'delivered', actor: 'vendor' })).toMatchObject({
      allowed: false,
      code: 'STATE_CONFLICT',
    });
  });

  it('refuses the wrong actor even for a legal move', () => {
    // A customer confirming their own order would let them fake vendor consent.
    expect(transitionOrder({ from: 'placed', to: 'confirmed', actor: 'customer' })).toMatchObject({
      allowed: false,
    });
    // A vendor marking an order delivered would bypass the QR pickup and the ledger.
    expect(transitionOrder({ from: 'on_the_way', to: 'delivered', actor: 'vendor' })).toMatchObject({
      allowed: false,
    });
  });

  it('requires a cancellation reason', () => {
    expect(transitionOrder({ from: 'preparing', to: 'cancelled', actor: 'vendor' })).toMatchObject({
      allowed: false,
      code: 'BUSINESS_RULE',
    });
    expect(
      transitionOrder({ from: 'preparing', to: 'cancelled', actor: 'vendor', cancelReason: 'vendor' }),
    ).toEqual({ allowed: true, next: 'cancelled' });
  });

  it('stops cancelling once the food is with the customer', () => {
    expect(
      transitionOrder({ from: 'delivered', to: 'cancelled', actor: 'admin', cancelReason: 'admin' }),
    ).toMatchObject({ allowed: false });
  });

  it('only an admin refunds, and only after delivery', () => {
    expect(transitionOrder({ from: 'delivered', to: 'refunded', actor: 'admin' })).toEqual({
      allowed: true,
      next: 'refunded',
    });
    expect(transitionOrder({ from: 'delivered', to: 'refunded', actor: 'customer' })).toMatchObject({
      allowed: false,
    });
    expect(transitionOrder({ from: 'on_the_way', to: 'refunded', actor: 'admin' })).toMatchObject({
      allowed: false,
    });
  });

  it('lets the platform cancel only for unreachable devices or a timeout', () => {
    expect(
      transitionOrder({
        from: 'confirmed',
        to: 'cancelled',
        actor: 'system',
        cancelReason: 'vendor_device_unreachable',
      }),
    ).toEqual({ allowed: true, next: 'cancelled' });
    expect(
      transitionOrder({ from: 'confirmed', to: 'cancelled', actor: 'system', cancelReason: 'customer' }),
    ).toMatchObject({ allowed: false });
  });

  it('a rider cancels as unavailable, nothing else', () => {
    expect(
      transitionOrder({ from: 'rider_assigned', to: 'cancelled', actor: 'rider', cancelReason: 'rider_unavailable' }),
    ).toEqual({ allowed: true, next: 'cancelled' });
    expect(
      transitionOrder({ from: 'rider_assigned', to: 'cancelled', actor: 'rider', cancelReason: 'admin' }),
    ).toMatchObject({ allowed: false });
  });
});

describe('the 2-second presence detector', () => {
  const t0 = 1_700_000_000_000;

  it('stays online while heartbeats are 1 s apart', () => {
    for (let beat = 0; beat <= 10; beat += 1) {
      expect(advancePresence({ state: 'online', lastHeartbeatAt: t0 + beat * 1000, now: t0 + beat * 1000 + 999 }).next).toBe(
        'online',
      );
    }
  });

  it('flips to disconnected at exactly 2 s and asks the client to check in', () => {
    const atBoundary = advancePresence({ state: 'online', lastHeartbeatAt: t0, now: t0 + DISCONNECT_AFTER_MS });
    expect(atBoundary.next).toBe('disconnected');
    expect(atBoundary.promptCheckIn).toBe(true);
    expect(atBoundary.purgeLocation).toBe(false);
  });

  it('does not purge a transient drop, but purges after 5 minutes', () => {
    expect(advancePresence({ state: 'disconnected', lastHeartbeatAt: t0, now: t0 + 30_000 }).purgeLocation).toBe(false);
    const stale = advancePresence({ state: 'disconnected', lastHeartbeatAt: t0, now: t0 + OFFLINE_AFTER_MS });
    expect(stale.next).toBe('offline');
    expect(stale.purgeLocation).toBe(true);
  });

  it('is monotonic: a heartbeat moves towards online, time away from it', () => {
    const quiet = advancePresence({ state: 'disconnected', lastHeartbeatAt: t0, now: t0 + 10_000 });
    expect(quiet.next).toBe('disconnected');
    const alive = advancePresence({ state: 'disconnected', lastHeartbeatAt: t0 + 10_000, now: t0 + 10_500 });
    expect(alive.next).toBe('online');
  });

  it('explicit Offline purges immediately and does not prompt', () => {
    expect(explicitOffline()).toEqual({ next: 'offline', purgeLocation: true, promptCheckIn: false });
  });
});

describe('the 2-minute vendor-unreachable cancel', () => {
  const dispatchedAt = 1_700_000_000_000;

  it('pings while waiting and cancels at exactly 120 s', () => {
    const early = watchVendor({
      orderStatus: 'confirmed',
      vendorPresence: 'disconnected',
      dispatchedAt,
      now: dispatchedAt + 30_000,
    });
    expect(early).toEqual({ action: 'ping', remainingMs: 90_000 });

    const atBoundary = watchVendor({
      orderStatus: 'confirmed',
      vendorPresence: 'disconnected',
      dispatchedAt,
      now: dispatchedAt + VENDOR_UNREACHABLE_MS,
    });
    expect(atBoundary).toEqual({ action: 'cancel', reason: 'vendor_device_unreachable' });
  });

  it('a check-in at 1:59 saves the order — the timer is evidence, not a schedule', () => {
    expect(
      watchVendor({
        orderStatus: 'confirmed',
        vendorPresence: 'online',
        dispatchedAt,
        now: dispatchedAt + 119_000,
      }),
    ).toEqual({ action: 'none' });
  });

  it('ignores orders that are past the vendor', () => {
    for (const orderStatus of ['ready', 'rider_assigned', 'picked_up', 'on_the_way', 'delivered'] as const) {
      expect(
        watchVendor({ orderStatus, vendorPresence: 'offline', dispatchedAt, now: dispatchedAt + 600_000 }),
      ).toEqual({ action: 'none' });
    }
  });
});

describe('dispatch offers', () => {
  it('requires a reason and an alternative rider', () => {
    expect(canRejectOffer({ reason: '', availableRidersInZone: 5 })).toMatchObject({ allowed: false });
    expect(canRejectOffer({ reason: 'too far', availableRidersInZone: 1 })).toMatchObject({
      allowed: false,
      message: 'another rider must be available before you can decline',
    });
    expect(canRejectOffer({ reason: 'too far', availableRidersInZone: 2 })).toEqual({ allowed: true });
  });

  it('expires an unanswered offer after 60 s', () => {
    expect(expireOffer('offered', 0, OFFER_TTL_MS - 1)).toBe('offered');
    expect(expireOffer('offered', 0, OFFER_TTL_MS)).toBe('expired');
    expect(expireOffer('accepted', 0, OFFER_TTL_MS + 1)).toBe('accepted');
  });
});

describe('prep time controls', () => {
  it('inflates the store average for a big basket and for rain', () => {
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 2, weather: 'clear' })).toBe(20);
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 8, weather: 'clear' })).toBe(30);
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 2, weather: 'rain' })).toBe(23);
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 2, weather: 'storm' })).toBe(26);
  });

  it('never exceeds 200 minutes, however extreme the inputs', () => {
    expect(defaultPrepMinutes({ storeBaseMinutes: 600, itemCount: 40, weather: 'storm' })).toBe(
      PREP_MAX_MINUTES,
    );
    expect(adjustPrepMinutes(199, 5)).toBe(PREP_MAX_MINUTES);
    expect(adjustPrepMinutes(6, -5)).toBe(5);
  });

  it('adjusts one minute at a time', () => {
    expect(adjustPrepMinutes(20, 1)).toBe(21);
    expect(adjustPrepMinutes(20, -1)).toBe(19);
    expect(() => adjustPrepMinutes(20, 0.5)).toThrow();
  });
});
