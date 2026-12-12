import { addMonths } from 'date-fns';

/**
 * The paid verification badge: its types, and the rules that decide what the
 * screens show. Nothing in this file touches the network.
 *
 * Migration 0208 is the authority on every number here. The validators mirror
 * its checks on purpose — a form that accepts what the database will refuse
 * only moves the failure somewhere worse, after somebody has typed their NID
 * twice — so `isNid`, `isBdMobile` and `isTxnId` are the marketplace's own,
 * the same regular expressions the SQL enforces. Where the server truncates
 * rather than refuses (address, occupation, the note to the reviewer), this
 * file truncates too, so what the member sees is what gets stored.
 */
import { isBdMobile, isNid, isTxnId, normaliseBdMobile, type Language } from '@/lib/mk/mk-logic';

/** A request is pending until staff approve or reject it. 0208 allows no other state. */
export type BadgeApplicationStatus = 'pending' | 'approved' | 'rejected';

/** What a member may buy. The price is the server's; this only displays it. */
export interface BadgePlan {
  id: string;
  sort: number;
  months: number;
  pricePoisha: number;
  listPricePoisha: number;
  perMonthPoisha: number;
  savedPoisha: number;
  labelEn: string;
  labelBn: string;
  perkEn: string;
  perkBn: string;
  badgeEn: string;
  badgeBn: string;
}

/** The shared bKash number and the price, read before a member commits. */
export interface BadgeInstructions {
  bikashNumber: string | null;
  monthlyPricePoisha: number;
  monthlyListPricePoisha: number;
  alreadyVerified: boolean;
  hasPendingRequest: boolean;
  verifiedUntil: string | null;
}

/** One of the member's own requests. Never carries the NID: they already have it. */
export interface BadgeApplication {
  id: string;
  planId: string;
  months: number;
  amountPoisha: number;
  status: BadgeApplicationStatus;
  txnId: string;
  senderNumber: string;
  accountHolder: string;
  labelEn: string;
  labelBn: string;
  badgeEn: string;
  badgeBn: string;
  reviewNote: string;
  createdAt: string;
  decidedAt: string | null;
  activeFrom: string | null;
  activeUntil: string | null;
}

/**
 * A row in the staff queue. This is the only place the NID number and the
 * document pictures exist, and the table behind it is deny-all: staff reach it
 * through `badge_admin_list_applications`, never by selecting from it.
 */
export interface BadgeQueueItem {
  id: string;
  ownerUid: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  planId: string;
  months: number;
  amountPoisha: number;
  status: BadgeApplicationStatus;
  fullName: string;
  nidNumber: string;
  dateOfBirth: string;
  nidFrontUrl: string;
  nidBackUrl: string;
  phoneNumber: string;
  address: string;
  occupation: string;
  noteToReviewer: string;
  senderNumber: string;
  accountHolder: string;
  txnId: string;
  reviewNote: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  activeFrom: string | null;
  activeUntil: string | null;
  /** Set when the member is already verified, so a renewal is visibly a renewal. */
  currentlyVerifiedUntil: string | null;
}

/** The badge as the member sees it: how much cover is left, and what it cost. */
export interface BadgeStatus {
  isVerified: boolean;
  verifiedUntil: string | null;
  verifiedSince: string | null;
  daysRemaining: number;
  renewalDue: boolean;
  hasPendingRequest: boolean;
  lifetimeMonths: number;
  lifetimePoisha: number;
}

/** A window over the member's published posts. Every counter is an integer. */
export interface BadgeReach {
  views: number;
  likes: number;
  comments: number;
  posts: number;
}

/** One of the member's best-performing posts, with the score that ranked it. */
export interface BadgeTopPost {
  id: string;
  slug: string;
  title: string;
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  publishedAt: string | null;
  score: number;
}

/**
 * The detailed metrics the badge pays for. A member without the badge cannot
 * read this at all: the function raises rather than returning zeros.
 */
export interface BadgeAnalytics {
  followers: number;
  following: number;
  posts: number;
  reputation: number;
  reach: BadgeReach;
  last30Days: BadgeReach;
  topPosts: BadgeTopPost[];
}

/** Revenue and demand for one plan, as staff see it. */
export interface BadgePlanStat {
  planId: string;
  requests: number;
  approved: number;
  revenuePoisha: number;
}

/** The staff overview: the queue, the money, and who is about to lapse. */
export interface BadgeAdminStats {
  pending: number;
  approved: number;
  rejected: number;
  activeNow: number;
  expired: number;
  expiringIn7Days: number;
  pendingPoisha: number;
  revenuePoisha: number;
  byPlan: BadgePlanStat[];
}

/** The receipt a member gets the moment they submit. */
export interface BadgeSubmission {
  applicationId: string;
  status: BadgeApplicationStatus;
  amountPoisha: number;
  months: number;
}

/** What a decision did. Only an approval carries the term it granted. */
export interface BadgeDecision {
  applicationId: string;
  status: BadgeApplicationStatus;
  activeFrom: string | null;
  activeUntil: string | null;
}

// ---------------------------------------------------------------------------
// The form. Field limits are the column limits in 0208.
// ---------------------------------------------------------------------------

export const BADGE_NAME_MAX = 80;
export const BADGE_NAME_MIN = 2;
export const BADGE_ADDRESS_MAX = 200;
export const BADGE_OCCUPATION_MAX = 80;
export const BADGE_NOTE_MAX = 500;
export const BADGE_URL_MAX = 500;
/** A rejection needs a reason the member can act on. The server floor is five. */
export const BADGE_REVIEW_NOTE_MIN = 5;
/**
 * The most a reviewer's reason can carry.
 *
 * `badge_admin_decide_application` stores `left(p_note, 500)`, so it truncates
 * rather than refuses: a longer reason is silently shortened in the database and
 * the member reads a sentence that stops mid-thought. The form counts against
 * this limit so that cannot happen by accident.
 */
export const BADGE_REVIEW_NOTE_MAX = 500;

export interface BadgeApplicationInput {
  planId: string;
  fullName: string;
  nidNumber: string;
  dateOfBirth: string;
  phoneNumber: string;
  address: string;
  occupation: string;
  noteToReviewer: string;
  senderNumber: string;
  accountHolder: string;
  txnId: string;
  nidFrontUrl: string;
  nidBackUrl: string;
}

export const EMPTY_BADGE_APPLICATION: BadgeApplicationInput = {
  planId: '',
  fullName: '',
  nidNumber: '',
  dateOfBirth: '',
  phoneNumber: '',
  address: '',
  occupation: '',
  noteToReviewer: '',
  senderNumber: '',
  accountHolder: '',
  txnId: '',
  nidFrontUrl: '',
  nidBackUrl: '',
};

/** Fields the form can complain about, in the order the form shows them. */
export type BadgeField =
  | 'planId'
  | 'fullName'
  | 'nidNumber'
  | 'dateOfBirth'
  | 'phoneNumber'
  | 'address'
  | 'occupation'
  | 'noteToReviewer'
  | 'senderNumber'
  | 'accountHolder'
  | 'txnId'
  | 'nidFrontUrl'
  | 'nidBackUrl';

export type BadgeFieldErrors = Partial<Record<BadgeField, string>>;

/** Strips the spaces and dashes the server strips before it validates. */
export function tidyDigits(input: string): string {
  return input.replace(/[\s-]/g, '');
}

/** How many digits the NID has, so the hint can say which formats are accepted. */
export function nidDigitCount(input: string): number {
  return tidyDigits(input).replace(/[^0-9]/g, '').length;
}

/** The NID rule the database uses: ten, thirteen or seventeen digits, nothing else. */
export function nidIsValid(input: string): boolean {
  return isNid(tidyDigits(input));
}

/** The number that will actually be stored, so the member can see it normalised. */
export function mobileWillBeStoredAs(input: string): string {
  return normaliseBdMobile(input);
}

/**
 * A real calendar date, not merely a parseable one. `date_of_birth` is optional
 * on the server — it is validated only when supplied — and may not be in the
 * future, so an empty string is valid here and `'2030-01-01'` is not.
 */
export function dobIsValid(input: string, today = new Date()): boolean {
  const value = input.trim();
  if (value === '') return true;
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  // noUncheckedIndexedAccess: a split could in principle be short, so each part
  // is defaulted rather than assumed. The regex above already ruled that out,
  // but the compiler is right not to take my word for it.
  const parts = value.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 0;
  const day = parts[2] ?? 0;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  const endOfToday = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return date.getTime() <= endOfToday;
}

/**
 * Validates the whole form against the same rules `badge_submit_application`
 * enforces, and returns i18n keys rather than sentences so the errors can be
 * read in Bangla. An empty object means the server should accept it.
 */
export function validateBadgeApplication(
  input: BadgeApplicationInput,
  plans: BadgePlan[] = [],
): BadgeFieldErrors {
  const errors: BadgeFieldErrors = {};

  const planId = input.planId.trim();
  if (planId === '') {
    errors.planId = 'badge.errors.planRequired';
  } else if (plans.length > 0 && !plans.some((plan) => plan.id === planId)) {
    errors.planId = 'badge.errors.planUnknown';
  }

  const fullName = input.fullName.trim();
  if (fullName.length < BADGE_NAME_MIN || fullName.length > BADGE_NAME_MAX) {
    errors.fullName = 'badge.errors.fullName';
  }

  if (!nidIsValid(input.nidNumber)) errors.nidNumber = 'badge.errors.nid';
  if (!dobIsValid(input.dateOfBirth)) errors.dateOfBirth = 'badge.errors.dob';
  if (!isBdMobile(input.phoneNumber)) errors.phoneNumber = 'badge.errors.phone';
  if (!isBdMobile(input.senderNumber)) errors.senderNumber = 'badge.errors.sender';

  const accountHolder = input.accountHolder.trim();
  if (accountHolder.length < BADGE_NAME_MIN || accountHolder.length > BADGE_NAME_MAX) {
    errors.accountHolder = 'badge.errors.accountHolder';
  }

  if (!isTxnId(input.txnId)) errors.txnId = 'badge.errors.txn';

  // These three the server truncates rather than refuses, so a member who
  // pasted too much is told before they lose the end of it silently.
  if (input.address.trim().length > BADGE_ADDRESS_MAX)
    errors.address = 'badge.errors.addressTooLong';
  if (input.occupation.trim().length > BADGE_OCCUPATION_MAX) {
    errors.occupation = 'badge.errors.occupationTooLong';
  }
  if (input.noteToReviewer.trim().length > BADGE_NOTE_MAX) {
    errors.noteToReviewer = 'badge.errors.noteTooLong';
  }
  if (input.nidFrontUrl.trim().length > BADGE_URL_MAX) {
    errors.nidFrontUrl = 'badge.errors.urlTooLong';
  }
  if (input.nidBackUrl.trim().length > BADGE_URL_MAX) {
    errors.nidBackUrl = 'badge.errors.urlTooLong';
  }

  return errors;
}

/** Whether the form is ready to send. */
export function badgeApplicationIsValid(
  input: BadgeApplicationInput,
  plans: BadgePlan[] = [],
): boolean {
  return Object.keys(validateBadgeApplication(input, plans)).length === 0;
}

/** A rejection reason the server will accept: five characters or more. */
export function reviewNoteIsAcceptable(note: string): boolean {
  return note.trim().length >= BADGE_REVIEW_NOTE_MIN;
}

// ---------------------------------------------------------------------------
// Display logic
// ---------------------------------------------------------------------------

export function planLabel(plan: BadgePlan, language: Language): string {
  return language === 'bn' ? plan.labelBn : plan.labelEn;
}

export function planPerk(plan: BadgePlan, language: Language): string {
  return language === 'bn' ? plan.perkBn : plan.perkEn;
}

/** The word that goes on the badge itself: "Verified" / "যাচাইকৃত". */
export function badgeWord(plan: BadgePlan, language: Language): string {
  return language === 'bn' ? plan.badgeBn : plan.badgeEn;
}

export function applicationLabel(application: BadgeApplication, language: Language): string {
  return language === 'bn' ? application.labelBn : application.labelEn;
}

/** Orders plans the way the ladder is meant to be read: cheapest term first. */
export function sortBadgePlans(plans: BadgePlan[]): BadgePlan[] {
  return [...plans].sort(
    (a, b) => a.sort - b.sort || a.months - b.months || a.id.localeCompare(b.id),
  );
}

/**
 * How much of the list price the member does not pay, as a whole percentage.
 * Zero when a plan is not discounted, so a "save 0%" pill is never rendered.
 */
export function planDiscountPercent(plan: BadgePlan): number {
  if (plan.listPricePoisha <= 0 || plan.pricePoisha >= plan.listPricePoisha) return 0;
  const percent = ((plan.listPricePoisha - plan.pricePoisha) / plan.listPricePoisha) * 100;
  return Math.round(percent);
}

/** The plan with the lowest cost per month — the one the ladder is selling. */
export function bestValuePlan(plans: BadgePlan[]): BadgePlan | null {
  const usable = plans.filter((plan) => plan.months > 0 && plan.perMonthPoisha > 0);
  if (usable.length === 0) return null;
  return usable.reduce((best, plan) => (plan.perMonthPoisha < best.perMonthPoisha ? plan : best));
}

/**
 * The four states a badge can be in, which is what every screen branches on:
 * still covered, covered but lapsing, lapsed, or never bought.
 */
export type BadgeState = 'active' | 'renewalDue' | 'expired' | 'none';

export function badgeState(status: BadgeStatus | null): BadgeState {
  if (!status) return 'none';
  if (status.isVerified) return status.renewalDue ? 'renewalDue' : 'active';
  // Not verified now: either the cover ran out, or there was never any.
  return status.verifiedUntil !== null ? 'expired' : 'none';
}

/** i18n key for the state, so a heading reads correctly in both languages. */
export function badgeStateKey(state: BadgeState): string {
  switch (state) {
    case 'active':
      return 'badge.state.active';
    case 'renewalDue':
      return 'badge.state.renewalDue';
    case 'expired':
      return 'badge.state.expired';
    default:
      return 'badge.state.none';
  }
}

/**
 * How much of the bought term has been used, from 0 to 1, for the progress
 * ring. A member who was never verified gets 0 rather than NaN, and a clock
 * that disagrees with the server is clamped instead of drawing an impossible
 * ring.
 */
export function coverUsedFraction(status: BadgeStatus | null, now = new Date()): number {
  if (!status?.verifiedSince || !status.verifiedUntil) return 0;
  const from = Date.parse(status.verifiedSince);
  const until = Date.parse(status.verifiedUntil);
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) return 0;
  const elapsed = now.getTime() - from;
  if (elapsed <= 0) return 0;
  return Math.min(1, elapsed / (until - from));
}

/** Colour band for the countdown: comfortable, worth thinking about, or urgent. */
export type BadgeUrgency = 'calm' | 'soon' | 'urgent';

export function daysUrgency(daysRemaining: number): BadgeUrgency {
  if (daysRemaining <= 3) return 'urgent';
  if (daysRemaining <= 7) return 'soon';
  return 'calm';
}

/**
 * Whether the badge is worth showing next to this member right now. The
 * database is the authority (`bsdc.badge_is_active`); this is the same question
 * answered from a timestamp a list already carries, so a feed does not need an
 * extra round trip per author.
 */
export function isCoverActive(verifiedUntil: string | null, now = new Date()): boolean {
  if (!verifiedUntil) return false;
  const until = Date.parse(verifiedUntil);
  return Number.isFinite(until) && until > now.getTime();
}

/**
 * How long a declined recommendation stays declined, in days. Fourteen because
 * a nudge that returns tomorrow is nagging and one that never returns is a
 * door that closed once: the member who declines today may be ready next month.
 */
export const NUDGE_SNOOZE_DAYS = 14;

/**
 * Whether the "get verified" recommendation may be shown right now.
 *
 * Pure on purpose: the web hook, the web tests and (next) the Android policy
 * all answer from this one function, so a snoozed member is snoozed everywhere
 * and a member whose cover started is never nudged to buy what they have.
 * A dismissal older than the snooze window counts as no dismissal at all.
 */
export function badgeNudgeVisible(
  verifiedUntil: string | null | undefined,
  dismissedAt: string | null,
  now: Date = new Date(),
): boolean {
  if (verifiedUntil === undefined) return false;
  if (isCoverActive(verifiedUntil, now)) return false;
  if (dismissedAt === null || dismissedAt.trim() === '') return true;
  const at = Date.parse(dismissedAt);
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at > NUDGE_SNOOZE_DAYS * 86_400_000;
}

/** Months of cover a set of applications actually bought, ignoring refusals. */
export function approvedMonths(applications: BadgeApplication[]): number {
  return applications
    .filter((application) => application.status === 'approved')
    .reduce((total, application) => total + application.months, 0);
}

/** Poisha a member has spent on the badge, ignoring refusals. */
export function approvedPoisha(applications: BadgeApplication[]): number {
  return applications
    .filter((application) => application.status === 'approved')
    .reduce((total, application) => total + application.amountPoisha, 0);
}

/** The queue filters staff can ask for; `all` is a client-side convenience. */
export type BadgeQueueFilter = 'pending' | 'approved' | 'rejected' | 'all';

export const BADGE_QUEUE_FILTERS: BadgeQueueFilter[] = ['pending', 'approved', 'rejected', 'all'];

/**
 * What to send to `badge_admin_list_applications`. The function takes a status
 * and a page size; `all` is not a status it understands, so the caller passes
 * `pending` and widens locally — which is why the page size is capped here
 * rather than left to the screen.
 */
export const BADGE_QUEUE_PAGE_SIZE = 50;

/** Engagement score, restated so the UI can explain a ranking without SQL. */
// ---------------------------------------------------------------------------
// Renewal arithmetic — the page must promise what the database will do
// ---------------------------------------------------------------------------

/**
 * Parse an instant the server sent, or null when it is absent or unreadable.
 *
 * A `null` here is deliberate rather than a fallback to "now": a badge whose
 * timestamp cannot be read must not be treated as either live or lapsed by
 * guessing, because the two answers lead to opposite advice.
 */
export function parseInstant(value: string | null | undefined): Date | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

/**
 * When a renewal bought right now would start.
 *
 * This mirrors the database rather than approximating it: approving a request
 * computes `v_from := greatest(now(), coalesce(p.verified_until, now()))` under
 * a row lock, so cover that is still running pushes the new term later and a
 * member who has already lapsed starts from the moment of approval. A page that
 * got this wrong would promise a date the database will not honour — which is
 * exactly the kind of promise that turns into a support conversation about money.
 */
export function renewalStartsFrom(status: BadgeStatus | null, now = new Date()): Date {
  const until = parseInstant(status?.verifiedUntil ?? null);
  if (until === null) return now;
  return until.getTime() > now.getTime() ? until : now;
}

/**
 * When that renewal would end: whole months on from the start.
 *
 * `addMonths` clamps to the last day of the month exactly the way Postgres
 * `make_interval(months => n)` does, so 31 January plus one month is 28 February
 * and not 3 March. Hand-rolled `setMonth` arithmetic would silently overflow
 * here and show a member three extra days of cover they will never get.
 */
export function renewalEndsOn(startsFrom: Date, months: number): Date {
  return addMonths(startsFrom, Math.max(0, Math.trunc(months)));
}

export function postScore(likes: number, comments: number, views: number): number {
  return likes * 3 + comments * 5 + views;
}
