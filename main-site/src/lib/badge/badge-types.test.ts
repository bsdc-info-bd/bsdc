import { describe, expect, it } from 'vitest';
import {
  approvedMonths,
  approvedPoisha,
  badgeApplicationIsValid,
  badgeState,
  badgeStateKey,
  bestValuePlan,
  coverUsedFraction,
  daysUrgency,
  dobIsValid,
  isCoverActive,
  nidDigitCount,
  nidIsValid,
  planDiscountPercent,
  planLabel,
  postScore,
  reviewNoteIsAcceptable,
  sortBadgePlans,
  tidyDigits,
  validateBadgeApplication,
  EMPTY_BADGE_APPLICATION,
  type BadgeApplication,
  type BadgePlan,
  type BadgeStatus,
} from './badge-types';

/** The four plans migration 0208 seeds, with the prices it seeds them at. */
const plan = (over: Partial<BadgePlan> = {}): BadgePlan => ({
  id: 'monthly',
  sort: 1,
  months: 1,
  pricePoisha: 12000,
  listPricePoisha: 20000,
  perMonthPoisha: 12000,
  savedPoisha: 8000,
  labelEn: '1 month',
  labelBn: '১ মাস',
  perkEn: 'Verified badge, priority in feed, detailed analytics',
  perkBn: 'ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার, বিস্তারিত অ্যানালিটিক্স',
  badgeEn: 'Verified',
  badgeBn: 'যাচাইকৃত',
  ...over,
});

const LADDER: BadgePlan[] = [
  plan(),
  plan({
    id: 'quarterly',
    sort: 2,
    months: 3,
    pricePoisha: 33000,
    listPricePoisha: 60000,
    perMonthPoisha: 11000,
    savedPoisha: 27000,
    labelEn: '3 months',
  }),
  plan({
    id: 'half-year',
    sort: 3,
    months: 6,
    pricePoisha: 60000,
    listPricePoisha: 120000,
    perMonthPoisha: 10000,
    savedPoisha: 60000,
    labelEn: '6 months',
  }),
  plan({
    id: 'yearly',
    sort: 4,
    months: 12,
    pricePoisha: 108000,
    listPricePoisha: 240000,
    perMonthPoisha: 9000,
    savedPoisha: 132000,
    labelEn: '12 months',
  }),
];

/** A form the server will accept, so each test can break exactly one field. */
const validInput = () => ({
  ...EMPTY_BADGE_APPLICATION,
  planId: 'monthly',
  fullName: 'Rifat Ahmed',
  nidNumber: '1234567890',
  dateOfBirth: '1998-04-01',
  phoneNumber: '01712345678',
  address: 'Sylhet, Bangladesh',
  occupation: 'Software engineer',
  senderNumber: '01712345678',
  accountHolder: 'Rifat Ahmed',
  txnId: 'BKSH0001',
});

const status = (over: Partial<BadgeStatus> = {}): BadgeStatus => ({
  isVerified: true,
  verifiedUntil: '2027-01-11T09:00:00.000Z',
  verifiedSince: '2026-12-11T09:00:00.000Z',
  daysRemaining: 31,
  renewalDue: false,
  hasPendingRequest: false,
  lifetimeMonths: 1,
  lifetimePoisha: 12000,
  ...over,
});

describe('the identity rules, which mirror the checks in 0208', () => {
  it('accepts the ten, thirteen and seventeen digit NID formats and nothing between', () => {
    expect(nidIsValid('1234567890')).toBe(true);
    expect(nidIsValid('1998123456789')).toBe(true);
    expect(nidIsValid('19981234567890123')).toBe(true);
    expect(nidIsValid('12345')).toBe(false);
    expect(nidIsValid('12345678901')).toBe(false);
    expect(nidIsValid('123456789012')).toBe(false);
    expect(nidIsValid('abcdefghij')).toBe(false);
    expect(nidIsValid('')).toBe(false);
  });

  it('strips the spaces and dashes a member types before counting digits', () => {
    expect(tidyDigits('1234 5678 90')).toBe('1234567890');
    expect(nidIsValid('1234-5678-90')).toBe(true);
    expect(nidDigitCount('1998-1234-5678-9')).toBe(13);
  });

  it('accepts a Bangladeshi mobile with or without the country prefix', () => {
    expect(validateBadgeApplication(validInput()).phoneNumber).toBeUndefined();
    expect(
      validateBadgeApplication({ ...validInput(), phoneNumber: '+8801712345678' }).phoneNumber,
    ).toBeUndefined();
    expect(
      validateBadgeApplication({ ...validInput(), phoneNumber: '01212345678' }).phoneNumber,
    ).toBe('badge.errors.phone');
    expect(
      validateBadgeApplication({ ...validInput(), phoneNumber: '1712345678' }).phoneNumber,
    ).toBe('badge.errors.phone');
  });

  it('treats the date of birth as optional but never as a future date', () => {
    const today = new Date('2026-12-11T12:00:00.000Z');
    expect(dobIsValid('', today)).toBe(true);
    expect(dobIsValid('1998-04-01', today)).toBe(true);
    expect(dobIsValid('2026-12-11', today)).toBe(true);
    expect(dobIsValid('2026-12-12', today)).toBe(false);
    expect(dobIsValid('1998-02-30', today)).toBe(false);
    expect(dobIsValid('2024-02-29', today)).toBe(true);
    expect(dobIsValid('2023-02-29', today)).toBe(false);
    expect(dobIsValid('01/04/1998', today)).toBe(false);
  });
});

describe('the form as a whole', () => {
  it('accepts a complete form and reports nothing', () => {
    expect(validateBadgeApplication(validInput(), LADDER)).toEqual({});
    expect(badgeApplicationIsValid(validInput(), LADDER)).toBe(true);
  });

  it('reports every problem at once, so a member fixes the form in one pass', () => {
    const errors = validateBadgeApplication(
      { ...EMPTY_BADGE_APPLICATION, nidNumber: '12', phoneNumber: 'no', txnId: 'AB' },
      LADDER,
    );
    expect(errors.planId).toBe('badge.errors.planRequired');
    expect(errors.fullName).toBe('badge.errors.fullName');
    expect(errors.nidNumber).toBe('badge.errors.nid');
    expect(errors.phoneNumber).toBe('badge.errors.phone');
    expect(errors.senderNumber).toBe('badge.errors.sender');
    expect(errors.accountHolder).toBe('badge.errors.accountHolder');
    expect(errors.txnId).toBe('badge.errors.txn');
  });

  it('refuses a plan that is not on offer, which is what the server does first', () => {
    expect(validateBadgeApplication({ ...validInput(), planId: 'lifetime' }, LADDER).planId).toBe(
      'badge.errors.planUnknown',
    );
    // With no ladder loaded yet a chosen plan is not second-guessed: the form
    // should not accuse a member while the plans are still arriving.
    expect(
      validateBadgeApplication({ ...validInput(), planId: 'lifetime' }, []).planId,
    ).toBeUndefined();
  });

  it('warns about the fields the server truncates rather than refuses', () => {
    const errors = validateBadgeApplication({
      ...validInput(),
      address: 'x'.repeat(201),
      occupation: 'y'.repeat(81),
      noteToReviewer: 'z'.repeat(501),
    });
    expect(errors.address).toBe('badge.errors.addressTooLong');
    expect(errors.occupation).toBe('badge.errors.occupationTooLong');
    expect(errors.noteToReviewer).toBe('badge.errors.noteTooLong');
  });

  it('holds a rejection reason to the five characters the server demands', () => {
    expect(reviewNoteIsAcceptable('no')).toBe(false);
    expect(reviewNoteIsAcceptable('   no  ')).toBe(false);
    expect(reviewNoteIsAcceptable('The receipt does not match.')).toBe(true);
  });
});

describe('the price ladder', () => {
  it('reads the discount off the list price rather than trusting a stored figure', () => {
    expect(planDiscountPercent(LADDER[0]!)).toBe(40);
    expect(planDiscountPercent(LADDER[3]!)).toBe(55);
    expect(planDiscountPercent(plan({ pricePoisha: 20000, listPricePoisha: 20000 }))).toBe(0);
    expect(planDiscountPercent(plan({ pricePoisha: 20000, listPricePoisha: 0 }))).toBe(0);
  });

  it('names the yearly plan as the best value, because it is the cheapest month', () => {
    expect(bestValuePlan(LADDER)?.id).toBe('yearly');
    expect(bestValuePlan([])).toBeNull();
    expect(bestValuePlan([plan({ months: 0, perMonthPoisha: 0 })])).toBeNull();
  });

  it('orders plans by their own sort, and falls back to term then id', () => {
    const shuffled = [LADDER[3]!, LADDER[1]!, LADDER[0]!, LADDER[2]!];
    expect(sortBadgePlans(shuffled).map((p) => p.id)).toEqual([
      'monthly',
      'quarterly',
      'half-year',
      'yearly',
    ]);
    const tied = [plan({ id: 'b', sort: 1, months: 6 }), plan({ id: 'a', sort: 1, months: 6 })];
    expect(sortBadgePlans(tied).map((p) => p.id)).toEqual(['a', 'b']);
    // Sorting must not reorder the caller's array.
    const original = [LADDER[2]!, LADDER[0]!];
    sortBadgePlans(original);
    expect(original[0]?.id).toBe('half-year');
  });

  it('labels a plan in the language the member reads', () => {
    expect(planLabel(LADDER[0]!, 'en')).toBe('1 month');
    expect(planLabel(LADDER[0]!, 'bn')).toBe('১ মাস');
  });
});

describe('the state of a badge', () => {
  it('tells an active badge from one that is lapsing, lapsed, or never bought', () => {
    expect(badgeState(status())).toBe('active');
    expect(badgeState(status({ renewalDue: true }))).toBe('renewalDue');
    expect(badgeState(status({ isVerified: false }))).toBe('expired');
    expect(
      badgeState(status({ isVerified: false, verifiedUntil: null, verifiedSince: null })),
    ).toBe('none');
    expect(badgeState(null)).toBe('none');
  });

  it('gives each state a translation key', () => {
    expect(badgeStateKey('active')).toBe('badge.state.active');
    expect(badgeStateKey('expired')).toBe('badge.state.expired');
  });

  it('answers the same question the database does about whether cover is live', () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    expect(isCoverActive('2027-01-11T09:00:00.000Z', now)).toBe(true);
    expect(isCoverActive('2026-12-11T11:59:59.000Z', now)).toBe(false);
    expect(isCoverActive(null, now)).toBe(false);
    expect(isCoverActive('not-a-date', now)).toBe(false);
  });

  it('draws the cover ring from the timestamps, and clamps a disagreeing clock', () => {
    // A thirty-day window, so the halfway point is exact rather than 15/31.
    const thirtyDays = status({
      verifiedSince: '2026-12-11T09:00:00.000Z',
      verifiedUntil: '2027-01-10T09:00:00.000Z',
    });
    const now = new Date('2026-12-26T09:00:00.000Z');
    expect(coverUsedFraction(thirtyDays, now)).toBeCloseTo(0.5, 10);
    expect(coverUsedFraction(status(), new Date('2026-12-11T09:00:00.000Z'))).toBe(0);
    expect(coverUsedFraction(status(), new Date('2028-01-01T00:00:00.000Z'))).toBe(1);
    expect(coverUsedFraction(null, now)).toBe(0);
    expect(coverUsedFraction(status({ verifiedSince: null }), now)).toBe(0);
    // A row whose expiry precedes its start would otherwise divide by a
    // negative and draw an impossible ring.
    expect(
      coverUsedFraction(
        status({
          verifiedSince: '2027-01-11T09:00:00.000Z',
          verifiedUntil: '2026-12-11T09:00:00.000Z',
        }),
        now,
      ),
    ).toBe(0);
  });

  it('bands the countdown so the colour is not decided in a component', () => {
    expect(daysUrgency(31)).toBe('calm');
    expect(daysUrgency(7)).toBe('soon');
    expect(daysUrgency(4)).toBe('soon');
    expect(daysUrgency(3)).toBe('urgent');
    expect(daysUrgency(0)).toBe('urgent');
  });
});

describe('what a member has spent', () => {
  const application = (over: Partial<BadgeApplication> = {}): BadgeApplication => ({
    id: 'a1',
    planId: 'monthly',
    months: 1,
    amountPoisha: 12000,
    status: 'approved',
    txnId: 'BKSH0001',
    senderNumber: '01712345678',
    accountHolder: 'Rifat Ahmed',
    labelEn: '1 month',
    labelBn: '১ মাস',
    badgeEn: 'Verified',
    badgeBn: 'যাচাইকৃত',
    reviewNote: '',
    createdAt: '2026-12-11T09:00:00.000Z',
    decidedAt: null,
    activeFrom: null,
    activeUntil: null,
    ...over,
  });

  it('counts only what was approved, so a refusal is not a purchase', () => {
    const rows = [
      application(),
      application({ id: 'a2', months: 12, amountPoisha: 108000 }),
      application({ id: 'a3', status: 'rejected', months: 3, amountPoisha: 33000 }),
      application({ id: 'a4', status: 'pending', months: 6, amountPoisha: 60000 }),
    ];
    expect(approvedMonths(rows)).toBe(13);
    expect(approvedPoisha(rows)).toBe(120000);
    expect(approvedMonths([])).toBe(0);
  });
});

describe('the ranking the analytics explain', () => {
  it('is likes times three plus comments times five plus views', () => {
    expect(postScore(10, 4, 100)).toBe(150);
    expect(postScore(0, 0, 0)).toBe(0);
    // A comment is worth more than a like, and both beat a view.
    expect(postScore(0, 1, 0)).toBeGreaterThan(postScore(0, 0, 4));
    expect(postScore(1, 0, 0)).toBeGreaterThan(postScore(0, 0, 2));
  });
});
