import { describe, it, expect } from 'vitest';
import {
  calculateSdr,
  calculateSurgeMultiplier,
  calculateRiderFare,
  shouldUploadGpsDelta,
  predictPrepMinutes
} from '@undal/shared-math';
import { generateTotpCode, verifyTotpCode, assertAdminAuthorized } from '@undal/shared-auth';

describe('Undal Surge, Geospatial 100m Filter, TOTP 2FA & RBAC', () => {
  it('computes SDR surge curve accurately across shortage, moderate, and surplus regimes', () => {
    expect(calculateSdr(10, 0)).toBe(2.0);
    expect(calculateSurgeMultiplier(2.0)).toBe(1.0);
    expect(calculateSurgeMultiplier(0.25)).toBeCloseTo(1.85, 5);
    expect(calculateSurgeMultiplier(0.75)).toBeCloseTo(1.3, 5);
  });

  it('computes motorbike, bicycle rain, and batched secondary fares to exact paisa', () => {
    const moto = calculateRiderFare({
      vehicleType: 'MOTORBIKE',
      baseFarePaisa: 3000,
      perKmPaisa: 1200,
      travelDistanceKm: 5.0,
      trafficDelayMinutes: 0,
      trafficStepPaisa: 500,
      activeOrdersInZone: 10,
      activeRidersInZone: 15,
      weatherCondition: 'clear',
      isBatchedSecondary: false
    });
    expect(moto.totalRiderFarePaisa).toBe(6600);

    const bikeRain = calculateRiderFare({
      vehicleType: 'BICYCLE',
      baseFarePaisa: 2500,
      perKmPaisa: 800,
      travelDistanceKm: 3.5,
      trafficDelayMinutes: 10,
      trafficStepPaisa: 500,
      activeOrdersInZone: 5,
      activeRidersInZone: 10,
      weatherCondition: 'rain',
      isBatchedSecondary: false
    });
    expect(bikeRain.totalRiderFarePaisa).toBe(5640);

    const batched = calculateRiderFare({
      vehicleType: 'MOTORBIKE',
      baseFarePaisa: 3000,
      perKmPaisa: 1200,
      travelDistanceKm: 2.0,
      trafficDelayMinutes: 0,
      trafficStepPaisa: 500,
      activeOrdersInZone: 5,
      activeRidersInZone: 10,
      weatherCondition: 'clear',
      isBatchedSecondary: true
    });
    expect(batched.bundleBonusPaisa).toBe(1000);
    expect(batched.totalRiderFarePaisa).toBe(2250 + 1000);
  });

  it('enforces >= 100m GPS displacement filter and 200-minute prep-time cap', () => {
    const origin = { lat: 24.8949, lng: 91.8687 };
    expect(shouldUploadGpsDelta(origin, { lat: 24.8952, lng: 91.8687 })).toBe(false);
    expect(shouldUploadGpsDelta(origin, { lat: 24.8962, lng: 91.8687 })).toBe(true);
    expect(predictPrepMinutes(180, 10, 20, 'storm')).toBe(200);
  });

  it('verifies RFC-6238 TOTP 2FA and enforces 5-role Admin RBAC', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const now = 1_796_370_000_000;
    const code = await generateTotpCode(secret, now);
    expect(await verifyTotpCode(secret, code, now)).toBe(true);
    expect(await verifyTotpCode(secret, '000000', now)).toBe(false);

    expect(() =>
      assertAdminAuthorized(
        { firebaseUid: 'u1', userId: '1', role: 'ADMIN_FINANCE', totpVerified: false },
        'INVOICE_PAY'
      )
    ).toThrow('FORBIDDEN_TOTP_REQUIRED');

    expect(() =>
      assertAdminAuthorized(
        { firebaseUid: 'u1', userId: '1', role: 'ADMIN_ONBOARDING', totpVerified: true },
        'INVOICE_PAY'
      )
    ).toThrow('FORBIDDEN_RBAC:INVOICE_PAY');

    expect(() =>
      assertAdminAuthorized(
        { firebaseUid: 'u1', userId: '1', role: 'ADMIN_FINANCE', totpVerified: true },
        'INVOICE_PAY'
      )
    ).not.toThrow();
  });
});
