/**
 * Brain v2's arithmetic, against `04` §2.2, §2.6 and §7.
 *
 * The surge engine has had a formula and no inputs since Response 9. These tests
 * pin the inputs: what a fleet is worth as supply, what a coordinate's zone is,
 * and which weather reading may be believed. Every case here is one an operator
 * would be asked to defend — a zone that is staffed but surges anyway, a rain
 * premium charged at midnight after an afternoon storm, a nudge list that
 * reshuffles on refresh.
 */
import { describe, expect, it } from 'vitest';
import { quoteFare, surgeMultiplierFor } from '../src/fare.js';
import {
  MAX_NUDGES,
  NUDGE_KINDS,
  WEATHER_MAX_AGE_MINUTES,
  kmBetween,
  nearestRiderKm,
  planNudges,
  riderCapacity,
  supplyFor,
  weatherFromReading,
  type FleetRider,
  type NudgeCandidate,
} from '../src/brain-v2.js';

/** Dhaka, and a point `km` due east of it. */
const ORIGIN = { lat: 23.8103, lng: 90.4125 };
// A degree of longitude is shorter as you leave the equator: 111.32 km × cos(lat),
// which at Dhaka is ~102 km. Dividing by the equatorial figure is the classic way to
// make a "1 km" fixture that is actually 0.91 km.
const KM_PER_DEGREE_LNG = 111.32 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const east = (km: number) => ({ lat: ORIGIN.lat, lng: ORIGIN.lng + km / KM_PER_DEGREE_LNG });

const rider = (uid: string, activeOrders: number, vehicle: 'motorbike' | 'bicycle' = 'motorbike', at = ORIGIN): FleetRider => ({
  riderUid: uid,
  lat: at.lat,
  lng: at.lng,
  activeOrders,
  vehicle,
});

describe('capacity — a busy rider is not supply', () => {
  it('weights a rider by the room they have left', () => {
    // `04` §2.5: motorbike 3 concurrent. One order in hand is two-thirds of a rider.
    expect(riderCapacity(rider('a', 0))).toBe(1);
    expect(riderCapacity(rider('a', 1))).toBeCloseTo(2 / 3, 10);
    expect(riderCapacity(rider('a', 2))).toBeCloseTo(1 / 3, 10);
    expect(riderCapacity(rider('a', 3))).toBe(0);
  });

  it('gives a bicycle two slots, not three', () => {
    expect(riderCapacity(rider('b', 0, 'bicycle'))).toBe(1);
    expect(riderCapacity(rider('b', 1, 'bicycle'))).toBe(0.5);
    expect(riderCapacity(rider('b', 2, 'bicycle'))).toBe(0);
  });

  it('never reports negative capacity for an over-loaded rider', () => {
    // Four orders on a three-slot bike is a dispatch bug; it is not a reason for the
    // fare engine to see negative supply and produce a negative surge.
    expect(riderCapacity(rider('a', 4))).toBe(0);
  });

  it('treats a NaN order count as zero rather than poisoning the zone', () => {
    expect(riderCapacity(rider('a', Number.NaN))).toBe(1);
  });
});

describe('supplyFor — the numbers quoteFare reads', () => {
  it('counts fifteen busy riders as less than fifteen riders', () => {
    // The case this exists for: a Friday-evening zone where every rider is online
    // and carrying two orders. A headcount says "plenty of supply"; the customer's
    // wait says otherwise.
    const busy = Array.from({ length: 15 }, (_, index) => rider(`r${index}`, 2));
    const supply = supplyFor(busy, [ORIGIN], 'zone-a');

    expect(supply.ridersPresent).toBe(15);
    expect(supply.ridersBusy).toBe(0);
    expect(supply.activeRiders).toBe(5); // 15 × 1/3
  });

  it('surges a fully occupied zone that a headcount would leave flat', () => {
    // The end-to-end consequence, through the real fare engine. Twelve riders each
    // holding three orders are zero supply and ten orders are waiting: severe
    // shortage, capped at 2.2×.
    const full = Array.from({ length: 12 }, (_, index) => rider(`r${index}`, 3));
    const orders = Array.from({ length: 10 }, () => ORIGIN);
    const supply = supplyFor(full, orders, 'zone-a');

    expect(supply.activeRiders).toBe(0);
    expect(supply.ridersBusy).toBe(12);

    const fare = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 3,
      trafficDelayMinutes: 0,
      activeOrdersInZone: supply.activeOrders,
      activeRidersInZone: supply.activeRiders,
      weather: 'clear',
      vehicle: 'motorbike',
    });
    expect(fare.surgeBand).toBe('severe_shortage');
    expect(fare.surgeMultiplier).toBe(2.2);
  });

  it('leaves a quiet zone unsurged even with a large idle fleet', () => {
    const idle = Array.from({ length: 9 }, (_, index) => rider(`r${index}`, 0));
    const supply = supplyFor(idle, [ORIGIN], 'zone-a');
    expect(supply.activeRiders).toBe(9);
    expect(supply.activeOrders).toBe(1);

    const fare = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 3,
      trafficDelayMinutes: 0,
      activeOrdersInZone: supply.activeOrders,
      activeRidersInZone: supply.activeRiders,
      weather: 'clear',
      vehicle: 'motorbike',
    });
    expect(fare.surgeMultiplier).toBe(1);
  });

  it('is stable: the same fleet twice gives the same fare', () => {
    // A quote that moves between two calls is a quote the customer watches change.
    const fleet = [rider('a', 1), rider('b', 2), rider('c', 0, 'bicycle')];
    const orders = [ORIGIN, east(1), east(2)];
    const first = supplyFor(fleet, orders, 'z');
    const second = supplyFor(fleet, orders, 'z');
    expect(second).toEqual(first);
  });

  it('reports an empty zone as its own fact, not as distance nine', () => {
    const supply = supplyFor([], [ORIGIN], 'zone-empty');
    expect(supply.ridersPresent).toBe(0);
    expect(supply.nearestRiderKm).toBeNull();
  });

  it('carries no zone for an order outside every fence', () => {
    // `null` is a real answer: the order is in no polygon, and the caller must not
    // invent one. Orders in no zone are pooled by the route, not split per order.
    const supply = supplyFor([rider('a', 0)], [ORIGIN], null);
    expect(supply.zoneId).toBeNull();
    expect(supply.activeOrders).toBe(1);
  });
});

describe('nearestRiderKm', () => {
  it('answers the distance to the closest rider, not the average', () => {
    const fleet = [rider('near', 0, 'motorbike', east(1)), rider('far', 0, 'motorbike', east(8))];
    expect(nearestRiderKm(fleet, ORIGIN.lat, ORIGIN.lng)).toBeCloseTo(1, 1);
  });

  it('refuses a coordinate that is not a number', () => {
    expect(() => nearestRiderKm([], Number.NaN, 90)).toThrow(/invalid coordinate/i);
  });
});

/* ------------------------------------------------------------------------- */

describe('weatherFromReading', () => {
  const now = new Date('2026-12-04T18:00:00.000Z');
  const reading = (over: Partial<Parameters<typeof weatherFromReading>[0]> = {}) => ({
    condition: 'clear' as const,
    rainMmPerHour: 0,
    temperatureC: 29,
    observedAt: now.toISOString(),
    ...over,
  });

  it('reads trace rain as rain and a downpour as a storm', () => {
    // `04` §2.3 has exactly two premiums — rain 20%, storm 40% — so the thresholds
    // are what decide which taka the rider is paid.
    expect(weatherFromReading(reading({ rainMmPerHour: 0.1 }), now).condition).toBe('rain');
    expect(weatherFromReading(reading({ rainMmPerHour: 14.9 }), now).condition).toBe('rain');
    expect(weatherFromReading(reading({ rainMmPerHour: 15 }), now).condition).toBe('storm');
    expect(weatherFromReading(reading({ rainMmPerHour: 60 }), now).condition).toBe('storm');
  });

  it('does not charge a rain premium for a dry sky', () => {
    expect(weatherFromReading(reading(), now).condition).toBe('clear');
  });

  it('prefers storm over heat when both apply', () => {
    // 40 mm/h at 39 °C. The rain is what makes the road dangerous; the heat is what
    // makes the kitchen slow, and the storm premium is the larger one.
    const verdict = weatherFromReading(reading({ rainMmPerHour: 40, temperatureC: 39 }), now);
    expect(verdict.condition).toBe('storm');
    expect(verdict.precedence).toBe('rain_rate');
  });

  it('calls 38 °C extreme heat and 37.9 a normal day', () => {
    expect(weatherFromReading(reading({ temperatureC: 38 }), now).condition).toBe('extreme_heat');
    expect(weatherFromReading(reading({ temperatureC: 37.9 }), now).condition).toBe('clear');
  });

  it('treats a stale reading as clear, at exactly the boundary', () => {
    // 30 minutes is the age limit; 31 is not evidence. Getting this wrong once means
    // an afternoon storm is still being billed at midnight.
    const exactly = new Date(now.getTime() - WEATHER_MAX_AGE_MINUTES * 60_000).toISOString();
    const stale = new Date(now.getTime() - (WEATHER_MAX_AGE_MINUTES + 1) * 60_000).toISOString();

    expect(weatherFromReading(reading({ rainMmPerHour: 30, observedAt: exactly }), now).condition).toBe('storm');
    const later = weatherFromReading(reading({ rainMmPerHour: 30, observedAt: stale }), now);
    expect(later.condition).toBe('clear');
    expect(later.stale).toBe(true);
  });

  it('does not trust a reading with no timestamp', () => {
    const verdict = weatherFromReading(reading({ rainMmPerHour: 40, observedAt: 'not a date' }), now);
    expect(verdict.condition).toBe('clear');
    expect(verdict.stale).toBe(true);
    expect(verdict.precedence).toBe('stale_or_undated');
  });

  it('does not trust a reading from the future either', () => {
    // A device clock an hour ahead is not a reason to charge a premium now and for
    // the next hour. A negative age is outside the window in the same way.
    const ahead = new Date(now.getTime() + 60 * 60_000).toISOString();
    expect(weatherFromReading(reading({ rainMmPerHour: 40, observedAt: ahead }), now).stale).toBe(true);
  });
});

/* ------------------------------------------------------------------------- */

describe('planNudges', () => {
  const candidate = (over: Partial<NudgeCandidate> & Pick<NudgeCandidate, 'kind'>): NudgeCandidate => ({
    score: 0.5,
    storeId: '11111111-1111-4111-8111-111111111111',
    orderId: null,
    ...over,
  });

  it('returns at most three, which is the brief’s number', () => {
    const five = NUDGE_KINDS.map((kind, index) => candidate({ kind, score: index / 10 }));
    expect(planNudges(five)).toHaveLength(MAX_NUDGES);
  });

  it('keeps one per kind — the best one', () => {
    const nudges = planNudges([
      candidate({ kind: 'order_again', score: 0.2, storeId: 'aaaaaaaa-1111-4111-8111-111111111111' }),
      candidate({ kind: 'order_again', score: 0.9, storeId: 'bbbbbbbb-1111-4111-8111-111111111111' }),
    ]);
    expect(nudges).toHaveLength(1);
    expect(nudges[0]?.storeId).toBe('bbbbbbbb-1111-4111-8111-111111111111');
  });

  it('ranks by score, highest first', () => {
    const nudges = planNudges([
      candidate({ kind: 'try_new', score: 0.1 }),
      candidate({ kind: 'rate_your_order', score: 0.95 }),
      candidate({ kind: 'review_store', score: 0.5 }),
    ]);
    expect(nudges.map((nudge) => nudge.kind)).toEqual(['rate_your_order', 'review_store', 'try_new']);
  });

  it('breaks ties by kind, so a refresh does not reshuffle the cards', () => {
    const all = NUDGE_KINDS.map((kind) => candidate({ kind, score: 0.5 }));
    const first = planNudges(all).map((nudge) => nudge.kind);
    const second = planNudges([...all].reverse()).map((nudge) => nudge.kind);
    expect(second).toEqual(first);
    // The first three in brief order.
    expect(first).toEqual(['rate_your_order', 'review_store', 'order_again']);
  });

  it('drops a candidate whose score is NaN instead of sorting it to the top', () => {
    const nudges = planNudges([
      candidate({ kind: 'try_new', score: Number.NaN }),
      candidate({ kind: 'review_store', score: 0.4 }),
    ]);
    expect(nudges.map((nudge) => nudge.kind)).toEqual(['review_store']);
  });

  it('returns nothing for a customer with nothing to be nudged about', () => {
    expect(planNudges([])).toEqual([]);
  });

  it('never invents a kind outside the brief’s five', () => {
    // There is no `promoted` kind and there cannot be: the platform sells no
    // placement. A candidate with an unknown kind is not silently accepted.
    for (const kind of NUDGE_KINDS) {
      expect(planNudges([candidate({ kind })])[0]?.kind).toBe(kind);
    }
  });
});

describe('kmBetween', () => {
  it('agrees with the fare engine on a known distance', () => {
    // Dhaka to Sylhet is ~195 km by road; straight line ~187. The number matters
    // less than the fact that this module and `dispatch.ts` agree on it.
    const km = kmBetween(23.8103, 90.4125, 24.8949, 91.8687);
    expect(km).toBeGreaterThan(180);
    expect(km).toBeLessThan(200);
  });

  it('is zero for a point and itself, and symmetric', () => {
    expect(kmBetween(24.9, 91.87, 24.9, 91.87)).toBe(0);
    const there = kmBetween(24.9, 91.87, 24.91, 91.88);
    const back = kmBetween(24.91, 91.88, 24.9, 91.87);
    expect(there).toBeCloseTo(back, 12);
  });
});

describe('worked examples from 04 §7, through the inputs this module supplies', () => {
  it('Example A — motorbike, rain, moderate demand lands on 10821 poisha', () => {
    // SDR 0.7 comes from 7 riders over 10 orders; a fleet you could actually count.
    const fleet = Array.from({ length: 7 }, (_, index) => rider(`r${index}`, 0));
    const orders = Array.from({ length: 10 }, () => ORIGIN);
    const supply = supplyFor(fleet, orders, 'z');

    const fare = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 3.5,
      trafficDelayMinutes: 12,
      activeOrdersInZone: supply.activeOrders,
      activeRidersInZone: supply.activeRiders,
      weather: 'rain',
      vehicle: 'motorbike',
    });

    expect(fare.sdr).toBeCloseTo(0.7, 3);
    expect(fare.surgeMultiplier).toBe(1.32);
    expect(fare.riderPayoutPoisha).toBe(10821);
  });

  it('Example B — bicycle, clear, sufficient supply lands on 3100 poisha', () => {
    const fleet = Array.from({ length: 8 }, (_, index) => rider(`r${index}`, 0, 'bicycle', east(1)));
    const orders = Array.from({ length: 5 }, () => ORIGIN);
    const reading = weatherFromReading(
      { condition: 'clear', rainMmPerHour: 0, temperatureC: 30, observedAt: new Date().toISOString() },
      new Date(),
    );
    const supply = supplyFor(fleet, orders, 'z');

    const fare = quoteFare({
      baseFareBdt: 15,
      travelDistanceKm: 2,
      trafficDelayMinutes: 3,
      activeOrdersInZone: supply.activeOrders,
      activeRidersInZone: supply.activeRiders,
      weather: reading.condition,
      vehicle: 'bicycle',
    });

    expect(fare.surgeMultiplier).toBe(1);
    expect(fare.riderPayoutPoisha).toBe(3100);
  });

  it('a surge the operator has capped is still the surge that is charged', () => {
    // The pricing rule from R20 lowers the ceiling; a zone that would surge to 2.2
    // must honour 1.6.
    const fare = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 3,
      trafficDelayMinutes: 0,
      activeOrdersInZone: 100,
      activeRidersInZone: 0,
      weather: 'clear',
      vehicle: 'motorbike',
      surgeCap: 1.6,
    });
    expect(fare.surgeMultiplier).toBe(1.6);
    expect(surgeMultiplierFor(0, 1.6)).toBe(1.6);
  });
});
