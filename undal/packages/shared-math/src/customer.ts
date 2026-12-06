/**
 * The arithmetic behind the customer surface — R40.
 *
 * Three things live here rather than in the Worker, and the same reason applies to all of
 * them: **they are decisions a screen shows and a support agent has to explain**, so they
 * must be testable without a database and identical in the app, the web and the operator's
 * screen when it answers "why does this customer say they are Silver".
 *
 *   * **ranking a merged search** — stores and dishes in one list, where the two are not
 *     comparable scores and must not be sorted against each other;
 *   * **the tier** — nine numbers in, one badge out, and the number that gets you to the next
 *     tier, because a badge with no explanation is a badge a customer distrusts;
 *   * **what a tip may be** — the bounds a numeric keypad needs, before the database refuses
 *     with a constraint name.
 *
 * What is *not* here: any price. Fares, commission and the small fee have exactly one
 * implementation (`fare.ts`, `order.ts`) and this file deliberately has no opinion about
 * money the platform charges — only about credit it grants and tips a customer chooses.
 */

/* ------------------------------------------------------------------------- */
/* Search                                                                     */
/* ------------------------------------------------------------------------- */

/** One row from `undal.store_search`, as the function returns it. */
export interface SearchHit {
  readonly kind: 'store' | 'item';
  readonly storeId: string;
  readonly storeName: string;
  readonly storeType: string;
  readonly logoUrl: string;
  readonly coverUrl: string;
  readonly avgRating: number;
  readonly ratingCount: number;
  readonly prepBaseMin: number;
  readonly distanceKm: number | null;
  readonly itemId: string | null;
  readonly itemName: string | null;
  readonly itemPricePoisha: number | null;
  readonly rankScore: number;
}

export interface SearchSections {
  readonly stores: SearchHit[];
  readonly items: SearchHit[];
  /**
   * How many results there were *before* the cap. A search that says "12 results" when there
   * were forty and the screen showed ten is a search that lies; the caller renders "10 of 40".
   */
  readonly total: number;
  /** The term as the server normalised it, so the screen's heading says what was searched. */
  readonly term: string;
}

/**
 * Split one merged result list into the two sections a screen can render.
 *
 * The sections are ordered rather than interleaved because the two kinds answer different
 * questions: a store hit is "here is where you can eat", an item hit is "here is the dish you
 * named, at these kitchens". Sorting them against each other by a score would put a mediocre
 * kitchen above the exact dish a customer typed.
 *
 * Within a section, the server's order is preserved: it already ranked by exact-name, then
 * mention, then rating, then distance, and re-sorting here would be a second opinion.
 */
export function splitSearch(hits: readonly SearchHit[], term: string): SearchSections {
  return {
    stores: hits.filter((hit) => hit.kind === 'store'),
    items: hits.filter((hit) => hit.kind === 'item'),
    total: hits.length,
    term: term.trim(),
  };
}

/**
 * Whether a search box should query at all.
 *
 * Two characters returns most of a city: every kitchen with "ব" somewhere, every dish with
 * "ch". That is a query nobody wants the result of and every keystroke pays for. The home
 * screen's own rail is the answer at that length, and the screen says so.
 */
export function searchIsWorthRunning(query: string): boolean {
  return query.trim().length >= 2;
}

/* ------------------------------------------------------------------------- */
/* Loyalty tiers                                                              */
/* ------------------------------------------------------------------------- */

export type Tier = 'bronze' | 'silver' | 'gold';

export interface TierFacts {
  readonly deliveredOrders: number;
  /** Lifetime spend on delivered orders, in poisha. */
  readonly lifetimePoisha: number;
}

export interface TierState {
  readonly tier: Tier;
  readonly label: string;
  /** Whole-taka discount this tier takes off a delivery fee. Zero for bronze. */
  readonly discountPct: number;
  /** Orders still needed for the next tier, or null at the top. */
  readonly ordersToNext: number | null;
  readonly next: Tier | null;
  /** 0–1, for a progress bar. 1 at the top. */
  readonly progress: number;
}

/** The thresholds, in one place. A tier boundary is a policy, not a scattered constant. */
export const TIER_THRESHOLDS = {
  silver: { orders: 10, spendPoisha: 1_000_000 },
  gold: { orders: 30, spendPoisha: 3_000_000 },
} as const;

/**
 * Which tier these facts earn.
 *
 * Earning on **either** leg: a customer who orders thirty times a month at ৳120 is as good a
 * customer as one who orders ten times at ৳1,200, and a rule that required both would tell
 * the first one they are not loyal.
 *
 * `spendPoisha` counts the *subtotal* — food, not delivery fee — because a fee the platform
 * charges for a long trip is not a measure of loyalty to the kitchen.
 */
export function tierFor(facts: TierFacts): Tier {
  if (facts.deliveredOrders >= TIER_THRESHOLDS.gold.orders) return 'gold';
  if (facts.lifetimePoisha >= TIER_THRESHOLDS.gold.spendPoisha) return 'gold';
  if (facts.deliveredOrders >= TIER_THRESHOLDS.silver.orders) return 'silver';
  if (facts.lifetimePoisha >= TIER_THRESHOLDS.silver.spendPoisha) return 'silver';
  return 'bronze';
}

const TIER_LABELS: Record<Tier, { en: string; bn: string }> = {
  bronze: { en: 'Bronze', bn: 'ব্রোঞ্জ' },
  silver: { en: 'Silver', bn: 'সিলভার' },
  gold: { en: 'Gold', bn: 'গোল্ড' },
};

const TIER_DISCOUNT: Record<Tier, number> = { bronze: 0, silver: 3, gold: 5 };

/**
 * The whole badge: what it is, what it is worth, and what gets you the next one.
 *
 * `ordersToNext` is computed from the *orders* leg even when the spend leg is closer, because
 * the sentence a customer reads is "seven more orders". Telling somebody "৳4,200 more" is
 * accurate and demoralising; the spend leg still counts, it just is not what the progress bar
 * shows, and `tierFor` will promote them without warning when it crosses.
 */
export function tierState(facts: TierFacts, locale: 'bn' | 'en' = 'en'): TierState {
  const tier = tierFor(facts);
  const label = TIER_LABELS[tier][locale];
  const discountPct = TIER_DISCOUNT[tier];

  if (tier === 'gold') {
    return { tier, label, discountPct, ordersToNext: null, next: null, progress: 1 };
  }

  const target = tier === 'bronze' ? TIER_THRESHOLDS.silver : TIER_THRESHOLDS.gold;
  const floor = tier === 'bronze' ? 0 : TIER_THRESHOLDS.silver.orders;
  const next: Tier = tier === 'bronze' ? 'silver' : 'gold';
  const ordersToNext = Math.max(0, target.orders - facts.deliveredOrders);
  const span = target.orders - floor;

  return {
    tier,
    label,
    discountPct,
    ordersToNext,
    next,
    progress: span <= 0 ? 1 : Math.min(1, Math.max(0, (facts.deliveredOrders - floor) / span)),
  };
}

/* ------------------------------------------------------------------------- */
/* Tips                                                                       */
/* ------------------------------------------------------------------------- */

/**
 * The tip bounds, and why each exists.
 *
 * `MAX` is ৳500. A tip is a thank-you, not a payment for a catering job; a ceiling is what
 * stops a fat finger on a numeric keypad (and a child with a phone) from turning a ৳250
 * delivery into a ৳5,000 transfer that the platform then has to claw back from a rider who
 * has already spent it.
 *
 * Whole taka only: poisha in a tip are a rounding artefact of the screen's formatter, and a
 * customer who meant to give ৳50 did not mean ৳49.99.
 */
export const MIN_TIP_POISHA = 100;
export const MAX_TIP_POISHA = 50_000;

/** The suggestions a tip sheet offers, in poisha — the three amounts most people choose. */
export const TIP_PRESETS_POISHA = [2000, 5000, 10000] as const;

export interface TipVerdict {
  readonly ok: boolean;
  /** The amount in poisha, or 0 when refused. */
  readonly amountPoisha: number;
  readonly reason: string;
}

/**
 * Whether a tip may be submitted.
 *
 * Refused before the network call, with the same sentence the database would use, because a
 * tip screen that fails *after* the customer has decided to be generous is the worst possible
 * moment to show an error.
 */
export function checkTip(amountPoisha: number, delivered: boolean): TipVerdict {
  if (!delivered) {
    return { ok: false, amountPoisha: 0, reason: 'a tip is for a delivery that has arrived' };
  }
  if (!Number.isFinite(amountPoisha) || amountPoisha <= 0) {
    return { ok: false, amountPoisha: 0, reason: 'choose an amount first' };
  }
  if (amountPoisha % 100 !== 0) {
    return { ok: false, amountPoisha: 0, reason: 'tips are in whole taka' };
  }
  if (amountPoisha > MAX_TIP_POISHA) {
    return { ok: false, amountPoisha: 0, reason: 'a tip is at most 500 taka' };
  }
  if (amountPoisha < MIN_TIP_POISHA) {
    return { ok: false, amountPoisha: 0, reason: 'a tip is at least 1 taka' };
  }
  return { ok: true, amountPoisha, reason: '' };
}

/* ------------------------------------------------------------------------- */
/* Wallet                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * A balance with the sentence that explains it.
 *
 * A wallet showing "৳150" and nothing else generates a support ticket every time; the same
 * balance beside "৳100 from inviting a friend, ৳50 goodwill" generates none. The entries are
 * grouped by the kind of grant, not by date, because "where did this come from" is the
 * question, not "when".
 */
export interface CreditEntry {
  readonly kind: 'referral' | 'goodwill' | 'refund' | 'promo' | 'spend';
  readonly amountPoisha: number;
}

export interface WalletSummary {
  readonly balancePoisha: number;
  readonly grantedPoisha: number;
  readonly spentPoisha: number;
  readonly byKind: Record<string, number>;
}

export function summariseWallet(entries: readonly CreditEntry[]): WalletSummary {
  const byKind: Record<string, number> = {};
  let granted = 0;
  let spent = 0;

  for (const entry of entries) {
    byKind[entry.kind] = (byKind[entry.kind] ?? 0) + entry.amountPoisha;
    if (entry.amountPoisha > 0) granted += entry.amountPoisha;
    else spent += -entry.amountPoisha;
  }

  return { balancePoisha: granted - spent, grantedPoisha: granted, spentPoisha: spent, byKind };
}

/**
 * The most credit an order can consume.
 *
 * Never more than the order total, because the platform does not hand cash back through a
 * wallet: a ৳100 credit against a ৳60 order leaves ৳40 in the wallet, not ৳40 in the
 * customer's bKash.
 */
export function creditAllowance(orderTotalPoisha: number, balancePoisha: number): number {
  if (orderTotalPoisha <= 0 || balancePoisha <= 0) return 0;
  return Math.min(orderTotalPoisha, balancePoisha);
}

/* ------------------------------------------------------------------------- */
/* Referral codes                                                             */
/* ------------------------------------------------------------------------- */

/**
 * The client-side shape of a code, before it is sent.
 *
 * The database derives the code from the inviter's uid with `md5`, so this cannot *compute*
 * one — and must not try to: a second implementation of the derivation is a code that works
 * on a phone and not on the server. What it can do is refuse an obvious mistype without a
 * round trip, and normalise the case and the hyphens a person adds when reading a code aloud.
 */
export function normaliseReferralCode(raw: string): string | null {
  const cleaned = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(cleaned)) return null;
  return cleaned;
}
