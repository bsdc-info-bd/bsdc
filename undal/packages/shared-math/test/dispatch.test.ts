/**
 * Rider scoring and batch planning.
 *
 * These are the two decisions in dispatch that a rider will argue with, so they
 * are pinned here rather than in the Worker: "why did they get that order" and
 * "why was my order not batched with the one next door" both have numeric answers
 * and this file is the proof that the numbers are what the docs say.
 */
import { describe, expect, it } from 'vitest';
import {
  BUSY_RIDER_PENALTY_MINUTES_PER_ORDER,
  MAX_DETOUR_FRACTION,
  MAX_PREP_SPREAD_MINUTES,
  MIN_RATINGS_FOR_QUALITY,
  NEW_RIDER_RATING,
  RIDER_STAGE_WEIGHTS,
  STOP_OVERHEAD_MINUTES,
  TOWN_MINUTES_PER_KM,
  hasAlternativeRider,
  haversineKm,
  marginalDetourFraction,
  nextOfferCandidate,
  pairKm,
  pickupEtaMinutes,
  planBatches,
  rankRiders,
  scoreRider,
  type BatchOrder,
  type RiderCandidate,
} from '../src/dispatch.js';

const rider = (overrides: Partial<RiderCandidate> = {}): RiderCandidate => ({
  riderUid: 'r1',
  distanceToStoreKm: 1,
  activeOrders: 0,
  completedOrders: 50,
  rating: 4.5,
  ratingCount: 20,
  minutesSinceLastDelivery: 10,
  recentlyRejected: false,
  vehicle: 'motorbike',
  ...overrides,
});

describe('rider scoring', () => {
  it('has stage weights that sum to 1.0', () => {
    const sum = Object.values(RIDER_STAGE_WEIGHTS).reduce((total, value) => total + value, 0);
    expect(Math.round(sum * 1000) / 1000).toBe(1);
  });

  it('computes pickup ETA as travel plus the queue already on the bike', () => {
    // 2 km at 3 min/km = 6; one order carried = 12 min of queue + 3 min of stops.
    expect(
      pickupEtaMinutes(rider({ distanceToStoreKm: 2, activeOrders: 1 })),
    ).toBe(2 * TOWN_MINUTES_PER_KM + BUSY_RIDER_PENALTY_MINUTES_PER_ORDER + STOP_OVERHEAD_MINUTES);
  });

  it('charges no stop overhead to a rider carrying nothing', () => {
    expect(pickupEtaMinutes(rider({ distanceToStoreKm: 1, activeOrders: 0 }))).toBe(
      TOWN_MINUTES_PER_KM,
    );
  });

  it('excludes a rider outside their vehicle radius rather than scoring them low', () => {
    // A bicycle 9 km away is not a worse option, it is not an option.
    expect(scoreRider(rider({ vehicle: 'bicycle', distanceToStoreKm: 9 }))).toBeNull();
    expect(scoreRider(rider({ vehicle: 'bicycle', distanceToStoreKm: 3.5 }))).not.toBeNull();
  });

  it('prefers the rider who arrives soonest over the one who is nearest the kitchen', () => {
    const nearBusy = rider({ riderUid: 'near', distanceToStoreKm: 0.5, activeOrders: 2 });
    const farFree = rider({ riderUid: 'far', distanceToStoreKm: 2.5, activeOrders: 0 });

    const ranked = rankRiders([nearBusy, farFree]);

    // near: 1.5 travel + 24 queue + 3 stops = 28.5 min
    // far:  7.5 travel + 0 + 0        =  7.5 min
    expect(ranked[0]?.riderUid).toBe('far');
    expect(ranked[0]?.pickupEtaMinutes).toBeLessThan(ranked[1]?.pickupEtaMinutes as number);
  });

  it('does not punish a rider for having no ratings yet', () => {
    const fresh = scoreRider(rider({ rating: 0, ratingCount: 0 }));
    expect(fresh?.stages.quality).toBe(NEW_RIDER_RATING / 5);
    // …and a rider with a bad record *is* scored below the neutral new rider.
    const poor = scoreRider(rider({ rating: 2, ratingCount: 50 }));
    expect(poor?.stages.quality).toBeLessThan(fresh?.stages.quality as number);
  });

  it('treats four ratings as no evidence, five as evidence', () => {
    const four = scoreRider(rider({ rating: 5, ratingCount: MIN_RATINGS_FOR_QUALITY - 1 }));
    const five = scoreRider(rider({ rating: 5, ratingCount: MIN_RATINGS_FOR_QUALITY }));
    expect(four?.stages.quality).toBe(NEW_RIDER_RATING / 5);
    expect(five?.stages.quality).toBe(1);
  });

  it('saturates experience at 100 deliveries', () => {
    expect(scoreRider(rider({ completedOrders: 50 }))?.stages.experience).toBe(0.5);
    expect(scoreRider(rider({ completedOrders: 400 }))?.stages.experience).toBe(1);
  });

  it('lets a rider at capacity still compete on proximity', () => {
    // At motor-cycle capacity (3) availability is 0, but a rider next door to a
    // kitchen that is about to hand over is still the right person.
    const atCapacity = rider({ distanceToStoreKm: 0.1, activeOrders: 3 });
    const score = scoreRider(atCapacity);
    expect(score?.stages.availability).toBe(0);
    expect(score?.score).toBeGreaterThan(0.4);
  });

  it('offers a rider who just declined last, not never', () => {
    const plain = rider({ riderUid: 'a', distanceToStoreKm: 1 });
    const declined = rider({ riderUid: 'b', distanceToStoreKm: 1, recentlyRejected: true });
    const ranked = rankRiders([declined, plain]);
    expect(ranked[0]?.riderUid).toBe('a');
    expect(ranked[0]!.score - ranked[1]!.score).toBeCloseTo(0.05, 4);
    expect(ranked).toHaveLength(2);
  });

  it('breaks a tie by pickup time then by uid, so two calls agree', () => {
    const first = rankRiders([
      rider({ riderUid: 'zeta', distanceToStoreKm: 1 }),
      rider({ riderUid: 'alpha', distanceToStoreKm: 1 }),
    ]);
    const second = rankRiders([
      rider({ riderUid: 'alpha', distanceToStoreKm: 1 }),
      rider({ riderUid: 'zeta', distanceToStoreKm: 1 }),
    ]);
    expect(first.map((score) => score.riderUid)).toEqual(second.map((score) => score.riderUid));
    expect(first[0]?.riderUid).toBe('alpha');
  });

  it('refuses a negative distance rather than scoring it', () => {
    expect(() => scoreRider(rider({ distanceToStoreKm: -1 }))).toThrow(/invalid distance/);
  });

  it('honours a pickup ceiling', () => {
    expect(scoreRider(rider({ distanceToStoreKm: 9, vehicle: 'motorbike' }), { maxPickupMinutes: 10 })).toBeNull();
  });
});

describe('the reject guard', () => {
  it('allows a decline when two riders are available in the zone', () => {
    expect(hasAlternativeRider([], 'r1', 2)).toBe(true);
  });

  it('allows a decline when another rider scores at least 0.5', () => {
    const other = rider({ riderUid: 'r2', distanceToStoreKm: 1.5, completedOrders: 90 });
    const score = scoreRider(other);
    expect(score!.score).toBeGreaterThanOrEqual(0.5);
    expect(hasAlternativeRider([other], 'r1', 1)).toBe(true);
  });

  it('refuses a decline when the declining rider is the only one', () => {
    expect(hasAlternativeRider([], 'r1', 1)).toBe(false);
  });

  it('does not count the declining rider as the alternative', () => {
    const only = rider({ riderUid: 'r1', distanceToStoreKm: 0.2 });
    expect(hasAlternativeRider([only], 'r1', 1)).toBe(false);
  });

  it('refuses a decline when the only alternative scores below 0.5', () => {
    const weak = rider({
      riderUid: 'r2',
      distanceToStoreKm: 6,
      activeOrders: 3,
      rating: 1,
      ratingCount: 40,
      completedOrders: 0,
    });
    expect(scoreRider(weak)!.score).toBeLessThan(0.5);
    expect(hasAlternativeRider([weak], 'r1', 1)).toBe(false);
  });
});

describe('offer hand-off', () => {
  it('moves to the next candidate rather than back to the top', () => {
    const ranked = rankRiders([
      rider({ riderUid: 'a', distanceToStoreKm: 0.5 }),
      rider({ riderUid: 'b', distanceToStoreKm: 1 }),
      rider({ riderUid: 'c', distanceToStoreKm: 2 }),
    ]);
    const next = nextOfferCandidate(ranked, ['a']);
    expect(next?.riderUid).toBe('b');
  });

  it('returns null when everyone has been offered', () => {
    const ranked = rankRiders([rider({ riderUid: 'a' })]);
    expect(nextOfferCandidate(ranked, ['a'])).toBeNull();
  });
});

/* ------------------------------------------------------------------------- */
/* Batching                                                                   */
/* ------------------------------------------------------------------------- */

const order = (overrides: Partial<BatchOrder> = {}): BatchOrder => ({
  orderId: 'o1',
  storeId: 's1',
  zoneId: 'z1',
  prepMinutesRemaining: 10,
  storeLat: 24.8949,
  storeLng: 91.8687,
  dropoffLat: 24.9000,
  dropoffLng: 91.8700,
  ...overrides,
});

describe('batch planning', () => {
  it('batches two orders from one kitchen in one zone with close prep times', () => {
    const { batches, rejected } = planBatches(
      [
        order({ orderId: 'o1', prepMinutesRemaining: 10 }),
        order({ orderId: 'o2', prepMinutesRemaining: 14, dropoffLat: 24.9010 }),
      ],
      'motorbike',
    );
    expect(rejected).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.orders).toEqual(['o1', 'o2']);
    // The shared kitchen is visited once, not once per order.
    expect(batches[0]?.stops.filter((stop) => stop.kind === 'pickup')).toHaveLength(1);
    expect(batches[0]!.totalKm).toBeLessThan(
      pairKm(order({ orderId: 'o1' })) + pairKm(order({ orderId: 'o2' })),
    );
  });

  it('refuses two kitchens: two counters means cold food', () => {
    const { rejected } = planBatches(
      [order({ orderId: 'o1' }), order({ orderId: 'o2', storeId: 's2' })],
      'motorbike',
    );
    expect(rejected).toEqual([{ orderId: 'o2', reason: 'different_store' }]);
  });

  it('refuses a prep spread wider than the spec allows', () => {
    const { rejected } = planBatches(
      [
        order({ orderId: 'o1', prepMinutesRemaining: 10 }),
        order({ orderId: 'o2', prepMinutesRemaining: 10 + MAX_PREP_SPREAD_MINUTES + 1 }),
      ],
      'motorbike',
    );
    expect(rejected).toEqual([{ orderId: 'o2', reason: 'prep_mismatch' }]);
  });

  it('accepts a prep spread exactly at the limit', () => {
    const { batches, rejected } = planBatches(
      [
        order({ orderId: 'o1', prepMinutesRemaining: 10 }),
        order({ orderId: 'o2', prepMinutesRemaining: 10 + MAX_PREP_SPREAD_MINUTES }),
      ],
      'motorbike',
    );
    expect(rejected).toHaveLength(0);
    expect(batches[0]?.orders).toHaveLength(2);
  });

  it('refuses a different zone', () => {
    const { rejected } = planBatches(
      [order({ orderId: 'o1' }), order({ orderId: 'o2', zoneId: 'z2' })],
      'motorbike',
    );
    expect(rejected).toEqual([{ orderId: 'o2', reason: 'different_zone' }]);
  });

  it('honours the vehicle capacity by planning a second batch, not by refusing', () => {
    // A full bicycle is not a rejection — the next order is simply the next batch.
    // Calling it rejected would tell a dispatcher an order was refused when it is
    // waiting its turn.
    const orders = ['o1', 'o2', 'o3', 'o4'].map((orderId) =>
      order({ orderId, dropoffLat: 24.8970 + ['o1', 'o2', 'o3', 'o4'].indexOf(orderId) * 0.0002 }),
    );
    const { batches, rejected } = planBatches(orders, 'bicycle');
    expect(batches[0]?.orders).toHaveLength(2);
    expect(batches).toHaveLength(2);
    expect(rejected.filter((entry) => entry.reason === 'capacity')).toHaveLength(0);
  });

  it('rejects a detour that would cost somebody more than the allowed fraction', () => {
    // Two drop-offs in *opposite* directions from one kitchen: serving the near
    // one first means doubling back for the far one.
    const near = order({ orderId: 'o1', dropoffLat: 24.8600, dropoffLng: 91.8300 });
    const far = order({ orderId: 'o2', dropoffLat: 24.9300, dropoffLng: 91.9400 });
    expect(marginalDetourFraction([near], far)).toBeGreaterThan(MAX_DETOUR_FRACTION);
    const { rejected } = planBatches([near, far], 'motorbike');
    expect(rejected).toEqual([{ orderId: 'o2', reason: 'detour_too_far' }]);
  });

  it('accepts a second drop-off that lies on the way', () => {
    // Same road, slightly further: joining the batch costs the first customer
    // almost nothing, so refusing it would be pure waste.
    const first = order({ orderId: 'o1', dropoffLat: 24.8970, dropoffLng: 91.8700 });
    const second = order({ orderId: 'o2', dropoffLat: 24.8975, dropoffLng: 91.8702 });
    expect(marginalDetourFraction([first], second)).toBeLessThan(0.5);
    const { batches } = planBatches([first, second], 'motorbike');
    expect(batches[0]?.orders).toHaveLength(2);
  });

  it('counts a the shared leg to the kitchen once', () => {
    const group = [order({ orderId: 'o1' }), order({ orderId: 'o2', dropoffLat: 24.9005 })];
    const plan = planBatches(group, 'motorbike').batches[0]!;
    const separate = pairKm(group[0]!) + pairKm(group[1]!);
    expect(plan.totalKm).toBeLessThan(separate);
    expect(plan.savedKm).toBeGreaterThan(0);
  });

  it('serves the nearest drop-off first', () => {
    const nearer = order({ orderId: 'near', dropoffLat: 24.8970, dropoffLng: 91.8690 });
    const farther = order({ orderId: 'far', dropoffLat: 24.9050, dropoffLng: 91.8720 });
    const plan = planBatches([farther, nearer], 'motorbike').batches[0]!;
    const dropoffs = plan.stops.filter((stop) => stop.kind === 'dropoff').map((stop) => stop.orderId);
    expect(dropoffs[0]).toBe('near');
  });

  it('plans a single order as a single batch with no detour', () => {
    const { batches, rejected } = planBatches([order({ orderId: 'solo' })], 'motorbike');
    expect(rejected).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.orders).toEqual(['solo']);
    expect(batches[0]?.savedKm).toBe(0);
  });

  it('plans nothing for no orders', () => {
    expect(planBatches([], 'motorbike')).toEqual({ batches: [], rejected: [] });
  });

  it('is deterministic for the same input in a different order', () => {
    const a = order({ orderId: 'o1', prepMinutesRemaining: 12 });
    const b = order({ orderId: 'o2', prepMinutesRemaining: 10 });
    const first = planBatches([a, b], 'motorbike');
    const second = planBatches([b, a], 'motorbike');
    expect(first.batches.map((batch) => batch.orders)).toEqual(
      second.batches.map((batch) => batch.orders),
    );
  });
});

describe('haversine', () => {
  it('measures Sylhet to Dhaka as roughly 190 km', () => {
    const km = haversineKm(24.8949, 91.8687, 23.8103, 90.4125);
    expect(km).toBeGreaterThan(180);
    expect(km).toBeLessThan(200);
  });

  it('matches undal.km_between in Postgres for the dispatch fixture pair', () => {
    // prove-dispatch.sql §9 asserts the same number from SQL. If these drift, a
    // rider is inside the radius in one place and outside in the other.
    expect(Math.round(haversineKm(24.8949, 91.8687, 24.9, 91.87) * 10_000) / 10_000).toBe(0.5821);
  });

  it('is zero for the same point', () => {
    expect(haversineKm(24.9, 91.8, 24.9, 91.8)).toBe(0);
  });
});
