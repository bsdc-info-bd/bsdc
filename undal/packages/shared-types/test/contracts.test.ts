import { describe, expect, it } from 'vitest';
import {
  ApiErrorSchema,
  CartItemInputSchema,
  CheckoutInputSchema,
  HealthSchema,
  KycSubmissionInputSchema,
  OrderNumberSchema,
  PageQuerySchema,
  PhoneSchema,
  PayoutAccountInputSchema,
  PoishaSchema,
  ScheduleSchema,
  StoreDraftSchema,
  TransitionInputSchema,
  UidSchema,
} from '../src/index.js';

const DAY = { open: true, from: '09:00', to: '22:00' };
const schedule = { mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY };

describe('primitives reject what they should', () => {
  it('money must be an integer and cannot be negative', () => {
    expect(PoishaSchema.safeParse(2500).success).toBe(true);
    expect(PoishaSchema.safeParse(25.5).success).toBe(false);
    expect(PoishaSchema.safeParse(-1).success).toBe(false);
    expect(PoishaSchema.safeParse('2500').success).toBe(false);
  });

  it('a uid is opaque but not arbitrary', () => {
    expect(UidSchema.safeParse('abc123_-X').success).toBe(true);
    expect(UidSchema.safeParse('').success).toBe(false);
    expect(UidSchema.safeParse('has space').success).toBe(false);
    expect(UidSchema.safeParse('emoji😀').success).toBe(false);
  });

  it('order numbers are the shape the receipt prints', () => {
    expect(OrderNumberSchema.safeParse('UND-20261204-7F3A').success).toBe(true);
    expect(OrderNumberSchema.safeParse('UND-2026-7F3A').success).toBe(false);
    expect(OrderNumberSchema.safeParse('und-20261204-7f3a').success).toBe(false);
  });

  it('phones: Bangladesh mobile, with or without the country code', () => {
    for (const phone of ['01712345678', '+8801712345678', '8801912345678']) {
      expect(PhoneSchema.safeParse(phone).success).toBe(true);
    }
    for (const phone of ['0171234567', '01212345678', '+15551234567', 'not a phone']) {
      expect(PhoneSchema.safeParse(phone).success).toBe(false);
    }
  });

  it('pagination coerces query strings and caps the page size', () => {
    expect(PageQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(PageQuerySchema.parse({ limit: '50' })).toEqual({ limit: 50 });
    expect(PageQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(PageQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('the error envelope requires a requestId, so a support ticket can be traced', () => {
    const error = {
      error: { code: 'NOT_FOUND', message: 'no such order', requestId: 'req-1' },
    };
    expect(ApiErrorSchema.safeParse(error).success).toBe(true);
    const { requestId: _dropped, ...withoutId } = error.error;
    expect(ApiErrorSchema.safeParse({ error: withoutId }).success).toBe(false);
  });
});

describe('store drafts', () => {
  const draft = {
    name: 'Rahman Kitchen',
    type: 'home_kitchen',
    phone: '01712345678',
    address: 'Zindabazar, Sylhet',
    coordinate: { lat: 24.8949, lng: 91.8687 },
    schedule,
    categoryIds: ['3f0a5b2e-0f1c-4b7d-9d2e-2f6a1c8e4b11'],
    prepBaseMinutes: 20,
  };

  it('accepts a complete draft and applies defaults', () => {
    const parsed = StoreDraftSchema.parse(draft);
    expect(parsed.description).toBe('');
    expect(parsed.logoUrl).toBe('');
    expect(parsed.onDemandOnly).toBe(false);
  });

  it('requires at least one category — a store with no category is unfindable', () => {
    expect(StoreDraftSchema.safeParse({ ...draft, categoryIds: [] }).success).toBe(false);
  });

  it('caps prep time at 200 minutes', () => {
    expect(StoreDraftSchema.safeParse({ ...draft, prepBaseMinutes: 201 }).success).toBe(false);
    expect(StoreDraftSchema.safeParse({ ...draft, prepBaseMinutes: 200 }).success).toBe(true);
  });

  it('rejects an impossible schedule time', () => {
    const bad = { ...schedule, mon: { open: true, from: '9:00', to: '22:00' } };
    expect(ScheduleSchema.safeParse(bad).success).toBe(false);
    expect(ScheduleSchema.safeParse({ ...schedule, mon: { open: true, from: '24:00', to: '25:00' } }).success).toBe(false);
  });
});

describe('cart and checkout', () => {
  it('the client sends item and quantity, never a price', () => {
    const parsed = CartItemInputSchema.parse({ itemId: '3f0a5b2e-0f1c-4b7d-9d2e-2f6a1c8e4b11', qty: 2 });
    expect(Object.keys(parsed).sort()).toEqual(['itemId', 'qty']);
    // A smuggled price is not "ignored" — the schema strips it, so it can never
    // reach a service that might be tempted to trust it.
    const withPrice = CartItemInputSchema.parse({
      itemId: '3f0a5b2e-0f1c-4b7d-9d2e-2f6a1c8e4b11',
      qty: 2,
      unitPricePoisha: 1,
    } as unknown);
    expect(withPrice).not.toHaveProperty('unitPricePoisha');
  });

  it('checkout defaults to COD and requires an address', () => {
    const base = {
      storeId: '3f0a5b2e-0f1c-4b7d-9d2e-2f6a1c8e4b11',
      items: [{ itemId: '9c1d3f4a-5b6e-4788-9a0b-1c2d3e4f5a6b', qty: 1 }],
      addressId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    };
    expect(CheckoutInputSchema.parse(base).paymentMethod).toBe('cod');
    const { addressId: _missing, ...noAddress } = base;
    expect(CheckoutInputSchema.safeParse(noAddress).success).toBe(false);
  });

  it('a transition carries a QR token only when it needs one', () => {
    expect(TransitionInputSchema.parse({ toStatus: 'confirmed' }).toStatus).toBe('confirmed');
    const pickedUp = TransitionInputSchema.parse({
      toStatus: 'picked_up',
      qrToken: 'a'.repeat(20),
    });
    expect(pickedUp.qrToken).toHaveLength(20);
  });
});

describe('KYC document requirements mirror the brief', () => {
  const base = {
    fullName: 'Rahim Uddin',
    phone: '01712345678',
    identityDocUrl: 'https://i.ibb.co/x/nid.jpg',
    payoutAccount: { method: 'bkash' as const, accountName: 'Rahim Uddin', accountRef: '01712345678' },
  };

  it('a motorbike rider needs licence, registration and tax token', () => {
    const incomplete = KycSubmissionInputSchema.safeParse({ ...base, kind: 'rider_motorbike' });
    expect(incomplete.success).toBe(false);
    const complete = KycSubmissionInputSchema.safeParse({
      ...base,
      kind: 'rider_motorbike',
      drivingLicenseUrl: 'https://res.cloudinary.com/d/dl.jpg',
      vehicleRegistrationUrl: 'https://res.cloudinary.com/d/rc.jpg',
      taxTokenUrl: 'https://res.cloudinary.com/d/tt.jpg',
    });
    expect(complete.success).toBe(true);
  });

  it('a bicycle rider needs only a photo of the bicycle', () => {
    expect(
      KycSubmissionInputSchema.safeParse({
        ...base,
        kind: 'rider_bicycle',
        bicyclePhotoUrl: 'https://i.ibb.co/x/bike.jpg',
      }).success,
    ).toBe(true);
    expect(KycSubmissionInputSchema.safeParse({ ...base, kind: 'rider_bicycle' }).success).toBe(false);
  });

  it('a restaurant needs trade licence, TIN and BIN', () => {
    const restaurant = {
      ...base,
      kind: 'vendor_restaurant' as const,
      tradeLicenseUrl: 'https://res.cloudinary.com/d/tl.jpg',
      tinUrl: 'https://res.cloudinary.com/d/tin.jpg',
    };
    const result = KycSubmissionInputSchema.safeParse(restaurant);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes('binUrl'))).toBe(true);
    }
  });

  it('a bank payout account needs a bank name and branch', () => {
    expect(
      PayoutAccountInputSchema.safeParse({
        method: 'bank',
        accountName: 'Rahim Uddin',
        accountRef: '1234567890',
      }).success,
    ).toBe(false);
    expect(
      PayoutAccountInputSchema.safeParse({
        method: 'bank',
        accountName: 'Rahim Uddin',
        accountRef: '1234567890',
        bankName: 'Dutch-Bangla',
        branch: 'Zindabazar',
      }).success,
    ).toBe(true);
  });
});

describe('health', () => {
  it('is a positive assertion: ok must be true', () => {
    const health = {
      ok: true as const,
      worker: 'core',
      version: '0.1.0',
      uptimeSeconds: 12,
      checkedAt: new Date().toISOString(),
    };
    expect(HealthSchema.parse(health).dependencies).toEqual({});
    expect(HealthSchema.safeParse({ ...health, ok: false }).success).toBe(false);
  });
});
