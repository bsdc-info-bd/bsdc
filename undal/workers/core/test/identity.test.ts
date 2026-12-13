import { describe, expect, it } from 'vitest';
import {
  isPlausiblePhone,
  summarise,
  toProfile,
  type OnboardingContext,
  type ProfileRow,
} from '@undal/shared-ops/profile';

/** A customer context: `n` addresses, no KYC needed. */
const ctx = (addressCount: number, kycApproved = false): OnboardingContext => ({
  addressCount,
  kycApproved,
});
import { normaliseProvider } from '@undal/shared-ops/routes/identity';
import {
  isInsideAnyZone,
  parsePolygon,
  pointInPolygon,
  serviceability,
} from '@undal/shared-ops/address';

const baseRow: ProfileRow = {
  uid: 'uid-1',
  role: 'customer',
  onboarding_step: 'account',
  onboarding_complete: false,
  display_name: '',
  phone: '',
  email: 'a@example.com',
  avatar_url: '',
  home_lat: null,
  home_lng: null,
  home_address: '',
  location_source: null,
  location_set_at: null,
  last_seen_at: '2026-12-04T00:00:00Z',
  created_at: '2026-12-04T00:00:00Z',
};

describe('isPlausiblePhone', () => {
  it('accepts the three forms a Bangladeshi number is written in', () => {
    expect(isPlausiblePhone('01712345678')).toBe(true);
    expect(isPlausiblePhone('+8801712345678')).toBe(true);
    expect(isPlausiblePhone('8801712345678')).toBe(true);
  });

  it('accepts spacing and dashes, which people type', () => {
    expect(isPlausiblePhone('017 1234 5678')).toBe(true);
    expect(isPlausiblePhone('017-1234-5678')).toBe(true);
  });

  it('rejects the wrong length, a bad prefix, and junk', () => {
    expect(isPlausiblePhone('0171234567')).toBe(false); // one digit short
    expect(isPlausiblePhone('017123456789')).toBe(false); // one long
    expect(isPlausiblePhone('01212345678')).toBe(false); // 012 is not a mobile prefix
    expect(isPlausiblePhone('+8801911111111')).toBe(true); // 019 is valid
    expect(isPlausiblePhone('')).toBe(false);
    expect(isPlausiblePhone('not a phone')).toBe(false);
  });
});

describe('summarise — onboarding is derived from data, not from a counter', () => {
  it('a fresh customer still needs a name and a phone', () => {
    const summary = summarise(baseRow, ctx(0));
    expect(summary.complete).toBe(false);
    expect(summary.missing).toContain('display_name');
    expect(summary.missing).toContain('phone');
    expect(summary.nextStep).not.toBeNull();
  });

  it('a customer with a name, a phone and an address is complete', () => {
    const summary = summarise({ ...baseRow, display_name: 'Rina', phone: '01712345678' }, ctx(1));
    expect(summary.complete).toBe(true);
    expect(summary.nextStep).toBeNull();
    expect(summary.missing).toEqual([]);
  });

  it('a name alone does not complete onboarding', () => {
    const summary = summarise({ ...baseRow, display_name: 'Rina' }, ctx(0));
    expect(summary.complete).toBe(false);
    expect(summary.missing).toContain('phone');
  });

  it('a saved location counts even without an address row', () => {
    // The user granted GPS but has not named the place yet.
    const summary = summarise(
      { ...baseRow, display_name: 'Rina', phone: '01712345678', location_source: 'gps' },
      ctx(0),
    );
    expect(summary.missing).not.toContain('location');
    expect(summary.complete).toBe(true);
  });

  it('a vendor is not complete until KYC is behind them', () => {
    const vendor: ProfileRow = {
      ...baseRow,
      role: 'vendor',
      display_name: 'Kitchen',
      phone: '01712345678',
      onboarding_step: 'kyc',
      location_source: 'pin',
    };
    const summary = summarise(vendor, ctx(1));
    expect(summary.complete).toBe(false);
    expect(summary.missing).toContain('kyc');
  });

  it('a rider whose step has passed KYC is complete', () => {
    const rider: ProfileRow = {
      ...baseRow,
      role: 'rider',
      display_name: 'Karim',
      phone: '01712345678',
      onboarding_step: 'done',
      onboarding_complete: true,
      location_source: 'pin',
    };
    expect(summarise(rider, ctx(1, true)).complete).toBe(true);
  });

  it('never returns a nextStep for a complete account', () => {
    for (const role of ['customer', 'vendor', 'rider'] as const) {
      const row: ProfileRow = {
        ...baseRow,
        role,
        // A one-character name is not a name; `summarise` says so.
        display_name: 'Rina Akter',
        phone: '01712345678',
        onboarding_step: 'done',
        location_source: 'pin',
      };
      expect(summarise(row, ctx(1, true)).nextStep).toBeNull();
    }
  });
});

describe('toProfile', () => {
  it('maps snake_case to the contract and never leaks internal fields', () => {
    const profile = toProfile({ ...baseRow, display_name: 'Rina' });
    expect(profile).toEqual({
      uid: 'uid-1',
      role: 'customer',
      displayName: 'Rina',
      phone: '',
      avatarUrl: '',
      onboardingStep: 'account',
      onboardingComplete: false,
      createdAt: '2026-12-04T00:00:00Z',
    });
    expect(JSON.stringify(profile)).not.toContain('home_lat');
  });
});

describe('normaliseProvider', () => {
  it('maps every Firebase provider Undal supports', () => {
    expect(normaliseProvider('password')).toBe('password');
    expect(normaliseProvider('phone')).toBe('password');
    expect(normaliseProvider('google.com')).toBe('google');
    expect(normaliseProvider('github.com')).toBe('github');
    expect(normaliseProvider('yahoo.com')).toBe('yahoo');
  });

  it('returns null for a provider Undal does not offer', () => {
    expect(normaliseProvider('facebook.com')).toBeNull();
    expect(normaliseProvider('apple.com')).toBeNull();
    expect(normaliseProvider(undefined)).toBeNull();
    expect(normaliseProvider('')).toBeNull();
  });
});

/* ------------------------------- geofences -------------------------------- */

const square = [
  { lat: 24.85, lng: 91.83 },
  { lat: 24.85, lng: 91.92 },
  { lat: 24.94, lng: 91.92 },
  { lat: 24.94, lng: 91.83 },
];

describe('pointInPolygon', () => {
  it('is true for a point inside the square', () => {
    expect(pointInPolygon({ lat: 24.9, lng: 91.87 }, square)).toBe(true);
  });

  it('is false outside, in each direction', () => {
    expect(pointInPolygon({ lat: 24.8, lng: 91.87 }, square)).toBe(false); // south
    expect(pointInPolygon({ lat: 25.0, lng: 91.87 }, square)).toBe(false); // north
    expect(pointInPolygon({ lat: 24.9, lng: 91.8 }, square)).toBe(false); // west
    expect(pointInPolygon({ lat: 24.9, lng: 91.95 }, square)).toBe(false); // east
  });

  it('handles a concave polygon, where a bounding box would lie', () => {
    // A U shape: the notch at the top is outside even though it is inside the
    // bounding box. Ray casting gets this right; a bbox check does not.
    const u = [
      { lat: 24.8, lng: 91.8 },
      { lat: 24.8, lng: 91.9 },
      { lat: 24.9, lng: 91.9 },
      { lat: 24.9, lng: 91.86 },
      { lat: 24.85, lng: 91.86 },
      { lat: 24.85, lng: 91.84 },
      { lat: 24.9, lng: 91.84 },
      { lat: 24.9, lng: 91.8 },
    ];
    expect(pointInPolygon({ lat: 24.95, lng: 91.87 }, u)).toBe(false);
    expect(pointInPolygon({ lat: 24.83, lng: 91.82 }, u)).toBe(true);
  });

  it('treats a degenerate polygon as "we do not serve here"', () => {
    expect(pointInPolygon({ lat: 24.9, lng: 91.87 }, [])).toBe(false);
    expect(pointInPolygon({ lat: 24.9, lng: 91.87 }, square.slice(0, 2))).toBe(false);
    expect(pointInPolygon({ lat: 24.9, lng: 91.87 }, [{ lat: 24.9, lng: 91.87 }])).toBe(false);
  });
});

describe('parsePolygon', () => {
  it('drops vertices that are not valid coordinates', () => {
    const parsed = parsePolygon([
      { lat: 24.85, lng: 91.83 },
      { lat: 'north', lng: 91.9 },
      { lat: 200, lng: 91.9 },
      null,
      { lat: 24.94, lng: 91.92 },
      { lng: 91.92 },
    ]);
    expect(parsed).toEqual([
      { lat: 24.85, lng: 91.83 },
      { lat: 24.94, lng: 91.92 },
    ]);
  });

  it('returns an empty polygon for junk rather than throwing', () => {
    expect(parsePolygon(null)).toEqual([]);
    expect(parsePolygon('oops')).toEqual([]);
    expect(parsePolygon({})).toEqual([]);
  });
});

describe('serviceability', () => {
  const zones = [
    { id: 'z1', name: 'Sylhet city', polygon: square },
    { id: 'z2', name: 'Zindabazar', polygon: [
      { lat: 24.88, lng: 91.86 },
      { lat: 24.88, lng: 91.89 },
      { lat: 24.91, lng: 91.89 },
      { lat: 24.91, lng: 91.86 },
    ] },
  ];

  it('reports the zone that contains the point', () => {
    const result = serviceability({ lat: 24.895, lng: 91.87 }, zones);
    expect(result.serviceable).toBe(true);
    expect(result.zoneName).toBeTruthy();
  });

  it('reports not serviceable outside every zone, as a value not an error', () => {
    const result = serviceability({ lat: 23.8103, lng: 90.4125 }, zones);
    expect(result).toEqual({ serviceable: false, zoneName: null });
  });

  it('a broken zone never means "serve everyone"', () => {
    const broken = [{ id: 'z', name: 'Broken', polygon: [] }];
    expect(isInsideAnyZone({ lat: 24.9, lng: 91.87 }, broken)).toBe(false);
    expect(serviceability({ lat: 24.9, lng: 91.87 }, broken).serviceable).toBe(false);
  });

  it('no zones at all is not serviceable', () => {
    expect(serviceability({ lat: 24.9, lng: 91.87 }, []).serviceable).toBe(false);
  });
});
