/**
 * The ingestion rules, asserted.
 *
 * These are the tests that decide how much the fleet costs: every one of them is a
 * sentence from 02 §2.3 ("100 m delta, server also enforces, force for pickup and
 * dropoff") turned into an arithmetic assertion. A rule that is wrong here is not
 * wrong loudly — it is either a duplicate write every twelve seconds per rider or a
 * dot that stops moving.
 */
import { describe, expect, it } from 'vitest';
import {
  HEARTBEAT_SECONDS,
  MAX_PLAUSIBLE_SPEED_MPS,
  MIRROR_INTERVAL_SECONDS,
  MOVEMENT_THRESHOLD_M,
  STALE_AFTER_SECONDS,
  checkPlausibility,
  distanceMeters,
  isStale,
  roundCoordinate,
  shouldMirror,
  shouldStore,
  type PreviousFix,
} from '../src/geo.js';

/* A point in Dhaka, and a way to make fixes relative to it. */
const ORIGIN = { lat: 23.8103, lng: 90.4125 };

/**
 * A point `metres` due north, derived from the same radius the code uses.
 *
 * The first draft hardcoded 111,320 m per degree — the equatorial figure — which at
 * 23.8°N is 0.17% too large, so a "100 m" fixture was really 99.8 m and landed on
 * the wrong side of the threshold. The fixture has to be derived, not approximated,
 * or the test measures the fixture's rounding rather than the rule.
 */
const EARTH_RADIUS_M = 6_371_008.8;
const metresNorth = (metres: number) => ({
  lat: ORIGIN.lat + (metres / EARTH_RADIUS_M) * (180 / Math.PI),
  lng: ORIGIN.lng,
});

const previous = (overrides: Partial<PreviousFix> = {}): PreviousFix => ({
  ...ORIGIN,
  updatedAt: 1_000,
  orderId: null,
  shiftId: null,
  ...overrides,
});

const incoming = (overrides: Partial<{ lat: number; lng: number; orderId: string | null; shiftId: string | null; force: boolean }> = {}) => ({
  ...ORIGIN,
  orderId: null as string | null,
  shiftId: null as string | null,
  force: false,
  ...overrides,
});

describe('distance', () => {
  it('measures 0.00248° of longitude at the equator as ~276 m', () => {
    // A worked figure, so a silent switch to a different formula is caught.
    const metres = distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 0.00248 });
    expect(Math.round(metres)).toBe(276);
  });

  it('measures 1,000 m due north as 1,000 m, at Dhaka\'s latitude', () => {
    // Derived from the radius, so this asserts the haversine rather than a table.
    expect(distanceMeters(ORIGIN, metresNorth(1000))).toBeCloseTo(1000, 6);
    expect(distanceMeters(ORIGIN, metresNorth(100))).toBeCloseTo(100, 6);
  });

  it('is symmetric and zero at a point', () => {
    const a = { lat: 23.8, lng: 90.4 };
    const b = { lat: 23.81, lng: 90.42 };
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
    expect(distanceMeters(a, a)).toBe(0);
  });
});

describe('should a fix become a row', () => {
  it('stores the first fix — otherwise the rider is invisible until they move', () => {
    const decision = shouldStore(null, incoming(), 1_000);
    expect(decision).toMatchObject({ store: true, reason: 'first_fix' });
  });

  it('skips a fix under 100 m inside the heartbeat window', () => {
    const decision = shouldStore(previous(), incoming(metresNorth(99)), 1_010);
    expect(decision.store).toBe(false);
    expect(decision.reason).toBe('still_here');
    expect(decision.movedM).toBeGreaterThan(98);
    expect(decision.movedM).toBeLessThan(100);
  });

  it('stores a fix at exactly the threshold — the rule is "at least 100 m"', () => {
    expect(shouldStore(previous(), incoming(metresNorth(MOVEMENT_THRESHOLD_M)), 1_010)).toMatchObject({
      store: true,
      reason: 'moved',
    });
  });

  it('stores a stationary rider every two minutes, so "last seen" never looks dead', () => {
    expect(shouldStore(previous(), incoming(), 1_000 + HEARTBEAT_SECONDS)).toMatchObject({
      store: true,
      reason: 'heartbeat',
    });
    // ... but not a second earlier.
    expect(shouldStore(previous(), incoming(), 1_000 + HEARTBEAT_SECONDS - 1).store).toBe(false);
  });

  it('stores immediately when the rider is handed an order, even standing still', () => {
    // The customer's map must not watch a rider who appears to do nothing for two
    // minutes after being assigned.
    expect(shouldStore(previous(), incoming({ orderId: 'order-1' }), 1_001)).toMatchObject({
      store: true,
      reason: 'assignment_changed',
    });
  });

  it('stores when the order is completed and the rider goes idle', () => {
    expect(
      shouldStore(previous({ orderId: 'order-1' }), incoming({ orderId: null }), 1_001),
    ).toMatchObject({ store: true, reason: 'assignment_changed' });
  });

  it('stores when a shift starts', () => {
    expect(shouldStore(previous(), incoming({ shiftId: 'shift-1' }), 1_001)).toMatchObject({
      store: true,
      reason: 'assignment_changed',
    });
  });

  it('stores a forced fix at the counter even with no movement', () => {
    expect(shouldStore(previous(), incoming({ force: true }), 1_001)).toMatchObject({
      store: true,
      reason: 'forced',
    });
  });

  it('treats a forced first fix as a first fix, not a jump from nowhere', () => {
    expect(shouldStore(null, incoming({ force: true }), 1_000)).toMatchObject({
      store: true,
      reason: 'forced',
      movedM: 0,
    });
  });
});

describe('plausibility', () => {
  it('accepts a bike doing 40 km/h', () => {
    // 11.1 m/s for 30 s over ~333 m.
    expect(checkPlausibility(previous(), metresNorth(333), 1_030)).toEqual({ ok: true });
  });

  it('rejects a fix that would need 400 km/h', () => {
    const result = checkPlausibility(previous(), metresNorth(3_300), 1_030);
    expect(result).toMatchObject({ ok: false, code: 'implausible_jump' });
    if (!result.ok) expect(result.message).toContain('km/h');
  });

  it('rejects the teleport where the clock and the position agree to be absurd', () => {
    const result = checkPlausibility(previous(), metresNorth(5_000), 1_001);
    expect(result.ok).toBe(false);
  });

  it('does not reject a jump when the previous fix is old — that is a reconnect', () => {
    // Five minutes in a tunnel, then the phone reports from two kilometres away:
    // 6.7 m/s, entirely plausible.
    expect(checkPlausibility(previous({ updatedAt: 1_000 }), metresNorth(2_000), 1_300)).toEqual({
      ok: true,
    });
  });

  it('rejects a coordinate off the planet', () => {
    expect(checkPlausibility(null, { lat: 91, lng: 90 }, 1_000)).toMatchObject({
      ok: false,
      code: 'invalid_coordinate',
    });
    expect(checkPlausibility(null, { lat: Number.NaN, lng: 90 }, 1_000)).toMatchObject({
      ok: false,
      code: 'invalid_coordinate',
    });
  });

  it('exposes the speed ceiling it uses', () => {
    expect(MAX_PLAUSIBLE_SPEED_MPS * 3.6).toBe(162);
  });
});

describe('staleness', () => {
  it('is stale after the brief hour, not before', () => {
    expect(isStale(0, STALE_AFTER_SECONDS)).toBe(false);
    expect(isStale(0, STALE_AFTER_SECONDS + 1)).toBe(true);
  });
});

describe('the dispatch mirror', () => {
  it('mirrors the first fix at once', () => {
    expect(shouldMirror(null, 1_000)).toBe(true);
  });

  it('mirrors at most every ten minutes', () => {
    expect(shouldMirror(1_000, 1_000 + MIRROR_INTERVAL_SECONDS)).toBe(true);
    expect(shouldMirror(1_000, 1_000 + MIRROR_INTERVAL_SECONDS - 1)).toBe(false);
  });
});

describe('rounding', () => {
  it('rounds to ~1.1 m, so two nearby fixes produce one payload', () => {
    expect(roundCoordinate(23.810345678)).toBe(23.81035);
    expect(roundCoordinate(90.412500001)).toBe(90.4125);
  });

  it('keeps negative coordinates correct', () => {
    expect(roundCoordinate(-0.000001)).toBe(-0);
    expect(roundCoordinate(-23.810345678)).toBe(-23.81035);
  });
});
