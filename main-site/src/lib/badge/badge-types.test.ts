import { describe, expect, it } from 'vitest';
import { bn } from '@/i18n/locales/bn';
import { en } from '@/i18n/locales/en';
import {
  BADGE_ADDRESS_MAX,
  BADGE_NOTE_MAX,
  BADGE_OCCUPATION_MAX,
  BADGE_URL_MAX,
  EMPTY_BADGE_APPLICATION,
  NUDGE_SNOOZE_DAYS,
  approvedMonths,
  approvedPoisha,
  badgeApplicationIsValid,
  badgeNudgeVisible,
  badgeState,
  badgeStateKey,
  bestValuePlan,
  coverUsedFraction,
  daysUrgency,
  dobIsValid,
  isCoverActive,
  nidDigitCount,
  nidIsValid,
  parseInstant,
  planDiscountPercent,
  planLabel,
  postScore,
  renewalEndsOn,
  renewalStartsFrom,
  reviewNoteIsAcceptable,
  sortBadgePlans,
  tidyDigits,
  type BadgeApplication,
  type BadgePlan,
  type BadgeState,
  type BadgeStatus,
  validateBadgeApplication,
} from './badge-types';

/**
 * Resolve a dotted translation key against a locale, or undefined if it is not
 * there or is blank.
 *
 * This is the assertion that matters for anything the data layer hands back as
 * a key rather than as text: `badgeStateKey('active')` returning the string
 * `'badge.state.active'` proves nothing on its own, because a page that renders
 * it shows the raw key to the member when no such translation exists. The
 * parity test in `i18n.test.ts` cannot catch that either — it only checks that
 * Bangla and English agree with each other, never that either one contains what
 * the code asks for.
 */
function lookupKey(locale: unknown, key: string): string | undefined {
  let node: unknown = locale;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.trim() !== '' ? node : undefined;
}

/** Both locales must carry real copy for a key, or the test names the key. */
function expectTranslated(key: string): void {
  expect(lookupKey(en, key), `English has no copy for ${key}`).toBeDefined();
  expect(lookupKey(bn, key), `Bangla has no copy for ${key}`).toBeDefined();
}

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

  it('and every one of those keys resolves to copy in both languages', () => {
    const states: BadgeState[] = ['active', 'renewalDue', 'expired', 'none'];
    for (const state of states) {
      expectTranslated(badgeStateKey(state));
    }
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

describe('every field error validation can report', () => {
  /**
   * One deliberately bad form that trips all thirteen rules at once. The
   * validator checks each field independently rather than stopping at the
   * first failure, so a single input can visit every branch it has — which is
   * what makes it possible to assert that *all* of its messages are translated
   * instead of hoping about the ones a happy-path test happens to hit.
   */
  it('is translated, so a member is told what is wrong in their own language', () => {
    const tooLong = (limit: number): string => 'a'.repeat(limit + 1);
    const errors = validateBadgeApplication({
      ...EMPTY_BADGE_APPLICATION,
      planId: '',
      fullName: 'x',
      nidNumber: '12',
      dateOfBirth: '1998-02-30',
      phoneNumber: '01234',
      senderNumber: '01234',
      accountHolder: 'x',
      txnId: 'ab',
      address: tooLong(BADGE_ADDRESS_MAX),
      occupation: tooLong(BADGE_OCCUPATION_MAX),
      noteToReviewer: tooLong(BADGE_NOTE_MAX),
      nidFrontUrl: tooLong(BADGE_URL_MAX),
      nidBackUrl: tooLong(BADGE_URL_MAX),
    });

    const keys = Object.values(errors).filter((key): key is string => key !== undefined);
    // Twelve distinct messages from thirteen fields: the two document URLs
    // share one, because a member does not care which of the two is too long.
    expect(keys).toHaveLength(13);
    expect(new Set(keys).size).toBe(12);
    for (const key of keys) {
      expectTranslated(key);
    }
  });

  it('also translates the plan rule, which only fires against a real ladder', () => {
    const errors = validateBadgeApplication({ ...EMPTY_BADGE_APPLICATION, planId: 'not-a-plan' }, [
      plan(),
    ]);
    expect(errors.planId).toBe('badge.errors.planUnknown');
    expectTranslated('badge.errors.planUnknown');
  });
});

describe('the renewal arithmetic the renew page promises', () => {
  // Noon UTC, so a test runner in any timezone still reads the same calendar
  // date: a fixture at midnight would be the previous day east of Greenwich.
  const now = new Date('2027-01-15T12:00:00.000Z');
  const withCover = (verifiedUntil: string | null): BadgeStatus => ({
    isVerified: verifiedUntil !== null,
    verifiedUntil,
    verifiedSince: '2026-12-15T12:00:00.000Z',
    daysRemaining: 15,
    renewalDue: false,
    hasPendingRequest: false,
    lifetimeMonths: 1,
    lifetimePoisha: 12000,
  });

  it('starts a renewal from now when there is no cover left to extend', () => {
    expect(renewalStartsFrom(null, now).toISOString()).toBe(now.toISOString());
    expect(renewalStartsFrom(withCover(null), now).toISOString()).toBe(now.toISOString());
    // Lapsed last month: the database uses greatest(now(), verified_until), so
    // the old date is in the past and loses.
    expect(renewalStartsFrom(withCover('2026-12-20T12:00:00.000Z'), now).toISOString()).toBe(
      now.toISOString(),
    );
  });

  it('starts it from the day the current cover ends when that is later', () => {
    // This is the whole reason renewing early costs nothing: the member keeps
    // the days they already paid for and the new term is added after them.
    expect(renewalStartsFrom(withCover('2027-02-15T12:00:00.000Z'), now).toISOString()).toBe(
      '2027-02-15T12:00:00.000Z',
    );
  });

  it('ignores a timestamp it cannot read rather than guessing a date', () => {
    expect(renewalStartsFrom(withCover('not-a-date'), now).toISOString()).toBe(now.toISOString());
  });

  it('adds whole months the way Postgres make_interval does', () => {
    const from = new Date('2027-01-15T12:00:00.000Z');
    expect(renewalEndsOn(from, 1).toISOString()).toBe('2027-02-15T12:00:00.000Z');
    expect(renewalEndsOn(from, 12).toISOString()).toBe('2028-01-15T12:00:00.000Z');
    expect(renewalEndsOn(from, 0).toISOString()).toBe(from.toISOString());
  });

  it('clamps to the last day of a shorter month instead of overflowing into the next one', () => {
    // Hand-rolled setMonth arithmetic turns 31 January plus one month into
    // 3 March, which would promise three days of cover nobody will get. Both
    // Postgres and date-fns land on the last day of February.
    expect(renewalEndsOn(new Date('2027-01-31T12:00:00.000Z'), 1).toISOString()).toBe(
      '2027-02-28T12:00:00.000Z',
    );
    // 2024 is a leap year, so one month on from 31 January reaches 29 February;
    // twelve months on lands in a non-leap year and clamps to 28.
    expect(renewalEndsOn(new Date('2024-01-31T12:00:00.000Z'), 1).toISOString()).toBe(
      '2024-02-29T12:00:00.000Z',
    );
    expect(renewalEndsOn(new Date('2024-02-29T12:00:00.000Z'), 12).toISOString()).toBe(
      '2025-02-28T12:00:00.000Z',
    );
  });

  it('treats a nonsense term as no term rather than as a negative one', () => {
    const from = new Date('2027-01-15T12:00:00.000Z');
    expect(renewalEndsOn(from, -3).toISOString()).toBe(from.toISOString());
    expect(renewalEndsOn(from, 1.9).toISOString()).toBe('2027-02-15T12:00:00.000Z');
  });
});

describe('parseInstant', () => {
  it('returns a Date for what the server sends and null for everything else', () => {
    expect(parseInstant('2027-01-15T12:00:00.000Z')?.toISOString()).toBe(
      '2027-01-15T12:00:00.000Z',
    );
    expect(parseInstant(null)).toBeNull();
    expect(parseInstant(undefined)).toBeNull();
    expect(parseInstant('')).toBeNull();
    expect(parseInstant('   ')).toBeNull();
    expect(parseInstant('not-a-date')).toBeNull();
  });
});

describe('the badge recommendation rule', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
  const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString();

  it('never nudges a member who already has live cover', () => {
    expect(badgeNudgeVisible(inDays(9), null, now)).toBe(false);
  });

  it('nudges a member with no cover and no dismissal', () => {
    expect(badgeNudgeVisible(null, null, now)).toBe(true);
    expect(badgeNudgeVisible(daysAgo(3), null, now)).toBe(true);
  });

  it('stays quiet inside the snooze window after a dismissal', () => {
    expect(badgeNudgeVisible(null, daysAgo(NUDGE_SNOOZE_DAYS - 1), now)).toBe(false);
  });

  it('asks again once the snooze window has passed', () => {
    expect(badgeNudgeVisible(null, daysAgo(NUDGE_SNOOZE_DAYS + 1), now)).toBe(true);
  });

  it('treats an unreadable dismissal as no dismissal rather than as forever', () => {
    expect(badgeNudgeVisible(null, 'not-a-date', now)).toBe(true);
    expect(badgeNudgeVisible(null, '', now)).toBe(true);
  });

  it('shows nothing while the cover state is still unknown', () => {
    expect(badgeNudgeVisible(undefined, null, now)).toBe(false);
  });
});
