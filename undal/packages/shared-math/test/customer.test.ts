/**
 * The customer surface's arithmetic — R40.
 *
 * Four things a customer sees and a support agent has to explain, tested as arithmetic
 * rather than as a page:
 *
 *   * the **two sections** a search produces, and why they are not sorted against each other;
 *   * the **tier**, on both legs, because a rule that required both would tell a frequent
 *     small-order customer they are not loyal;
 *   * the **tip bounds**, before a numeric keypad turns a thank-you into a transfer;
 *   * the **wallet**, which is a sum of entries and never a stored number.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_TIP_POISHA,
  TIER_THRESHOLDS,
  TIP_PRESETS_POISHA,
  checkTip,
  creditAllowance,
  normaliseReferralCode,
  searchIsWorthRunning,
  splitSearch,
  summariseWallet,
  tierFor,
  tierState,
  type SearchHit,
} from '../src/customer.js';

const hit = (overrides: Partial<SearchHit>): SearchHit => ({
  kind: 'store',
  storeId: 's1',
  storeName: 'Biryani House',
  storeType: 'restaurants',
  logoUrl: '',
  coverUrl: '',
  avgRating: 4.5,
  ratingCount: 100,
  prepBaseMin: 25,
  distanceKm: 2.1,
  itemId: null,
  itemName: null,
  itemPricePoisha: null,
  rankScore: 0.9,
  ...overrides,
});

describe('search', () => {
  it('does not run on a single character, and does on two', () => {
    // Two characters is where "ব" stops being most of a city and starts being a word.
    expect(searchIsWorthRunning('')).toBe(false);
    expect(searchIsWorthRunning(' b ')).toBe(false);
    expect(searchIsWorthRunning('bi')).toBe(true);
    expect(searchIsWorthRunning('বিরি')).toBe(true);
  });

  it('keeps stores and dishes in separate sections, in the server’s order', () => {
    const result = splitSearch(
      [
        hit({ storeId: 's1', storeName: 'Biryani House' }),
        hit({ storeId: 's2', storeName: 'Biryani Palace' }),
        hit({
          kind: 'item',
          storeId: 's1',
          itemId: 'i1',
          itemName: 'Kacchi Biryani',
          itemPricePoisha: 21000,
        }),
      ],
      'bir yani',
    );

    expect(result.stores.map((entry) => entry.storeName)).toEqual(['Biryani House', 'Biryani Palace']);
    expect(result.items.map((entry) => entry.itemName)).toEqual(['Kacchi Biryani']);
    expect(result.total).toBe(3);
    // The heading says what was searched, trimmed — not the raw query string.
    expect(result.term).toBe('bir yani');
  });

  it('does not reorder within a section: the server already ranked it', () => {
    // A second sort here would be a second opinion about ranking, and the list would then
    // disagree with the score the operator's screen shows when it explains a result.
    const first = hit({ storeId: 'a', rankScore: 0.2 });
    const second = hit({ storeId: 'b', rankScore: 0.99 });
    expect(splitSearch([first, second], 'x').stores.map((entry) => entry.storeId)).toEqual(['a', 'b']);
  });
});

describe('the tier', () => {
  it('starts at bronze with no history', () => {
    expect(tierFor({ deliveredOrders: 0, lifetimePoisha: 0 })).toBe('bronze');
  });

  it('earns silver on orders alone', () => {
    expect(tierFor({ deliveredOrders: TIER_THRESHOLDS.silver.orders, lifetimePoisha: 0 })).toBe('silver');
  });

  it('earns silver on spend alone', () => {
    // A customer who spends ৳10,000 in three orders is as good as one who orders ten times at
    // ৳1,200. Requiring both legs would tell the first that they are not loyal.
    expect(
      tierFor({ deliveredOrders: 3, lifetimePoisha: TIER_THRESHOLDS.silver.spendPoisha }),
    ).toBe('silver');
  });

  it('earns gold on either leg and not before', () => {
    expect(tierFor({ deliveredOrders: 29, lifetimePoisha: 0 })).toBe('silver');
    expect(tierFor({ deliveredOrders: 30, lifetimePoisha: 0 })).toBe('gold');
    expect(
      tierFor({ deliveredOrders: 1, lifetimePoisha: TIER_THRESHOLDS.gold.spendPoisha }),
    ).toBe('gold');
  });

  it('says how many orders are left, not how much money', () => {
    const state = tierState({ deliveredOrders: 6, lifetimePoisha: 300_000 });
    expect(state.tier).toBe('bronze');
    expect(state.next).toBe('silver');
    // "four more orders" is a sentence a customer can act on; "৳7,000 more" is not.
    expect(state.ordersToNext).toBe(4);
  });

  it('reports a full bar and no next tier at gold', () => {
    const state = tierState({ deliveredOrders: 40, lifetimePoisha: 0 }, 'bn');
    expect(state).toMatchObject({ tier: 'gold', next: null, ordersToNext: null, progress: 1 });
    expect(state.label).toBe('গোল্ড');
  });

  it('gives gold the larger discount and bronze none', () => {
    expect(tierState({ deliveredOrders: 0, lifetimePoisha: 0 }).discountPct).toBe(0);
    expect(tierState({ deliveredOrders: 100, lifetimePoisha: 0 }).discountPct).toBeGreaterThan(0);
  });

  it('never reports a progress outside 0–1', () => {
    for (const orders of [0, 1, 9, 10, 29, 30, 400]) {
      const progress = tierState({ deliveredOrders: orders, lifetimePoisha: 0 }).progress;
      expect(progress).toBeGreaterThanOrEqual(0);
      expect(progress).toBeLessThanOrEqual(1);
    }
  });
});

describe('tips', () => {
  it('accepts whole taka up to the ceiling', () => {
    expect(checkTip(5000, true)).toMatchObject({ ok: true, amountPoisha: 5000 });
    expect(checkTip(MAX_TIP_POISHA, true).ok).toBe(true);
  });

  it('refuses an order that has not been delivered', () => {
    expect(checkTip(5000, false)).toMatchObject({ ok: false });
    expect(checkTip(5000, false).reason).toMatch(/arrived/);
  });

  it('refuses more than the ceiling, because a keypad has no idea', () => {
    // ৳500 on a ৳250 delivery is a thank-you; ৳5,000 is a transfer the platform then has to
    // claw back from a rider who has already spent it.
    expect(checkTip(500_000, true).ok).toBe(false);
    expect(checkTip(MAX_TIP_POISHA + 100, true).reason).toMatch(/500/);
  });

  it('refuses poisha: a tip is whole taka', () => {
    expect(checkTip(5049, true).ok).toBe(false);
    expect(checkTip(5049, true).reason).toMatch(/whole taka/);
  });

  it('refuses zero and nonsense', () => {
    expect(checkTip(0, true).ok).toBe(false);
    expect(checkTip(Number.NaN, true).ok).toBe(false);
    expect(checkTip(-100, true).ok).toBe(false);
  });

  it('offers presets that are all valid', () => {
    for (const preset of TIP_PRESETS_POISHA) {
      expect(checkTip(preset, true).ok).toBe(true);
    }
  });
});

describe('the wallet', () => {
  it('sums grants and spends into one balance', () => {
    const summary = summariseWallet([
      { kind: 'referral', amountPoisha: 10000 },
      { kind: 'goodwill', amountPoisha: 5000 },
      { kind: 'spend', amountPoisha: -6000 },
    ]);
    expect(summary).toMatchObject({ balancePoisha: 9000, grantedPoisha: 15000, spentPoisha: 6000 });
    expect(summary.byKind['referral']).toBe(10000);
  });

  it('is zero for no entries rather than undefined', () => {
    expect(summariseWallet([])).toMatchObject({ balancePoisha: 0, grantedPoisha: 0, spentPoisha: 0 });
  });

  it('never lets an order use more credit than it costs', () => {
    // The platform does not hand cash back through a wallet: ৳100 of credit against a ৳60
    // order leaves ৳40 in the wallet, not ৳40 in the customer's bKash.
    expect(creditAllowance(6000, 10000)).toBe(6000);
    expect(creditAllowance(10000, 6000)).toBe(6000);
    expect(creditAllowance(0, 5000)).toBe(0);
    expect(creditAllowance(5000, 0)).toBe(0);
  });
});

describe('invitation codes', () => {
  it('normalises the case and the hyphens a person adds when reading one aloud', () => {
    expect(normaliseReferralCode('a1b2-c3d4-e5f6')).toBe('A1B2C3D4E5F6');
    expect(normaliseReferralCode(' A1B2C3D4E5F6 ')).toBe('A1B2C3D4E5F6');
  });

  it('refuses anything that is not twelve hex characters, without a round trip', () => {
    expect(normaliseReferralCode('undal')).toBeNull();
    expect(normaliseReferralCode('A1B2C3D4E5F')).toBeNull();
    expect(normaliseReferralCode('A1B2C3D4E5F6A')).toBeNull();
    // `G` is not hex: the database derives codes with md5, so this cannot be one.
    expect(normaliseReferralCode('G1B2C3D4E5F6')).toBeNull();
  });
});
