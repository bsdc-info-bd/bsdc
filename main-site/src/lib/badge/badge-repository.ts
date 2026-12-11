/**
 * The paid verification badge, as the web platform talks to it.
 *
 * Every read and write goes through a SECURITY DEFINER function in migration
 * 0208. Nothing here selects from `badge_applications` directly: that table
 * holds NID numbers and document pictures, and its row policy denies every
 * caller, so a direct select would return an empty list rather than an error.
 *
 * The price is never sent. `badge_submit_application` looks the plan up and
 * decides the amount itself, so a tampered body cannot buy a year for one
 * poisha — which t118 proves on real Postgres.
 */
import { getSupabase } from '@/lib/supabase/client';
import { dataErrorKey, toDataError } from '@/lib/supabase/errors';
import type { Json } from '@/lib/supabase/types';
import { normaliseBdMobile } from '@/lib/mk/mk-logic';
import {
  BADGE_QUEUE_PAGE_SIZE,
  tidyDigits,
  type BadgeAnalytics,
  type BadgeApplication,
  type BadgeApplicationInput,
  type BadgeApplicationStatus,
  type BadgeDecision,
  type BadgeInstructions,
  type BadgePlan,
  type BadgeQueueFilter,
  type BadgeQueueItem,
  type BadgeReach,
  type BadgeStatus,
  type BadgeSubmission,
  type BadgeTopPost,
  type BadgePlanStat,
  type BadgeAdminStats,
} from './badge-types';

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Timestamps come back as strings, and an absent one stays null rather than ''. */
function asTimestamp(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function asNum(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asBool(value: unknown): boolean {
  return value === true;
}

function asStatus(value: unknown): BadgeApplicationStatus {
  return value === 'approved' || value === 'rejected' ? value : 'pending';
}

// ---------------------------------------------------------------------------
// What is on offer
// ---------------------------------------------------------------------------

function toPlan(row: unknown): BadgePlan {
  const r = asObject(row);
  return {
    id: asText(r.id),
    sort: asNum(r.sort),
    months: asNum(r.months),
    pricePoisha: asNum(r.price_poisha),
    listPricePoisha: asNum(r.list_price_poisha),
    perMonthPoisha: asNum(r.per_month_poisha),
    savedPoisha: asNum(r.saved_poisha),
    labelEn: asText(r.label_en),
    labelBn: asText(r.label_bn),
    perkEn: asText(r.perk_en),
    perkBn: asText(r.perk_bn),
    badgeEn: asText(r.badge_en, 'Verified'),
    badgeBn: asText(r.badge_bn, 'যাচাইকৃত'),
  };
}

/**
 * The plan ladder. Readable signed out, because a visitor who cannot see the
 * price cannot decide to pay it.
 */
export async function fetchBadgePlans(): Promise<BadgePlan[]> {
  const { data, error } = await getSupabase().rpc('badge_list_plans');
  if (error) throw toDataError(error);
  return asArray(data).map(toPlan);
}

function toInstructions(value: unknown): BadgeInstructions {
  const r = asObject(value);
  const bikash = asText(r.bikash_number).trim();
  return {
    // An unset mk_settings key answers as an empty string, which is not a
    // number anybody can send money to.
    bikashNumber: bikash === '' ? null : bikash,
    monthlyPricePoisha: asNum(r.monthly_price_poisha),
    monthlyListPricePoisha: asNum(r.monthly_list_price_poisha),
    alreadyVerified: asBool(r.already_verified),
    hasPendingRequest: asBool(r.has_pending_request),
    verifiedUntil: asTimestamp(r.verified_until),
  };
}

/** The shared bKash number and the monthly price, read before a member commits. */
export async function fetchBadgeInstructions(): Promise<BadgeInstructions> {
  const { data, error } = await getSupabase().rpc('badge_instructions');
  if (error) throw toDataError(error);
  return toInstructions(data);
}

// ---------------------------------------------------------------------------
// Buying
// ---------------------------------------------------------------------------

/**
 * The body the server expects. Values are tidied here as well as there so the
 * member sees the number that will be stored, but the server re-checks every
 * one of them: this is a courtesy, not the guard.
 */
function toPayload(input: BadgeApplicationInput): Json {
  return {
    plan_id: input.planId.trim(),
    full_name: input.fullName.trim(),
    nid_number: tidyDigits(input.nidNumber),
    date_of_birth: input.dateOfBirth.trim(),
    phone_number: normaliseBdMobile(input.phoneNumber),
    address: input.address.trim(),
    occupation: input.occupation.trim(),
    note_to_reviewer: input.noteToReviewer.trim(),
    sender_number: normaliseBdMobile(input.senderNumber),
    account_holder: input.accountHolder.trim(),
    txn_id: input.txnId.trim(),
    nid_front_url: input.nidFrontUrl.trim(),
    nid_back_url: input.nidBackUrl.trim(),
  };
}

/**
 * Submits the payment proof for review. Throws rather than returning a failure
 * the caller might ignore: a duplicate transaction ID and a second request
 * while one is pending are both refusals a member has to read.
 */
export async function submitBadgeApplication(
  input: BadgeApplicationInput,
): Promise<BadgeSubmission> {
  const { data, error } = await getSupabase().rpc('badge_submit_application', {
    p: toPayload(input),
  });
  if (error) throw toDataError(error);
  const r = asObject(data);
  const id = asText(r.application_id);
  if (id === '') throw new Error('badge/no-application-id');
  return {
    applicationId: id,
    status: asStatus(r.status),
    amountPoisha: asNum(r.amount_poisha),
    months: asNum(r.months),
  };
}

function toApplication(row: unknown): BadgeApplication {
  const r = asObject(row);
  return {
    id: asText(r.id),
    planId: asText(r.plan_id),
    months: asNum(r.months),
    amountPoisha: asNum(r.amount_poisha),
    status: asStatus(r.status),
    txnId: asText(r.txn_id),
    senderNumber: asText(r.sender_number),
    accountHolder: asText(r.account_holder),
    labelEn: asText(r.label_en),
    labelBn: asText(r.label_bn),
    badgeEn: asText(r.badge_en, 'Verified'),
    badgeBn: asText(r.badge_bn, 'যাচাইকৃত'),
    reviewNote: asText(r.review_note),
    createdAt: asText(r.created_at),
    decidedAt: asTimestamp(r.decided_at),
    activeFrom: asTimestamp(r.active_from),
    activeUntil: asTimestamp(r.active_until),
  };
}

/** The member's own requests, newest first. No NID comes back: they have it. */
export async function fetchMyBadgeApplications(limit = 30): Promise<BadgeApplication[]> {
  const { data, error } = await getSupabase().rpc('badge_my_applications', { p_limit: limit });
  if (error) throw toDataError(error);
  return asArray(data).map(toApplication);
}

function toStatusValue(value: unknown): BadgeStatus {
  const r = asObject(value);
  return {
    isVerified: asBool(r.is_verified),
    verifiedUntil: asTimestamp(r.verified_until),
    verifiedSince: asTimestamp(r.verified_since),
    daysRemaining: asNum(r.days_remaining),
    renewalDue: asBool(r.renewal_due),
    hasPendingRequest: asBool(r.has_pending_request),
    lifetimeMonths: asNum(r.lifetime_months),
    lifetimePoisha: asNum(r.lifetime_poisha),
  };
}

/** How much cover is left, and what it has cost over the member's lifetime. */
export async function fetchBadgeStatus(): Promise<BadgeStatus> {
  const { data, error } = await getSupabase().rpc('badge_my_status');
  if (error) throw toDataError(error);
  return toStatusValue(data);
}

// ---------------------------------------------------------------------------
// What the badge pays for
// ---------------------------------------------------------------------------

function toReach(value: unknown): BadgeReach {
  const r = asObject(value);
  return {
    views: asNum(r.views),
    likes: asNum(r.likes),
    comments: asNum(r.comments),
    posts: asNum(r.posts),
  };
}

function toTopPost(row: unknown): BadgeTopPost {
  const r = asObject(row);
  return {
    id: asText(r.id),
    slug: asText(r.slug),
    title: asText(r.title),
    viewsCount: asNum(r.views_count),
    likesCount: asNum(r.likes_count),
    commentsCount: asNum(r.comments_count),
    publishedAt: asTimestamp(r.published_at),
    score: asNum(r.score),
  };
}

function toAnalytics(value: unknown): BadgeAnalytics {
  const r = asObject(value);
  return {
    followers: asNum(r.followers),
    following: asNum(r.following),
    posts: asNum(r.posts),
    reputation: asNum(r.reputation),
    reach: toReach(r.reach),
    last30Days: toReach(r.last_30_days),
    topPosts: asArray(r.top_posts).map(toTopPost),
  };
}

/**
 * The detailed metrics. A member without the badge gets an error, not zeros:
 * the function raises 42501, and the caller should show the offer instead.
 */
export async function fetchBadgeAnalytics(): Promise<BadgeAnalytics> {
  const { data, error } = await getSupabase().rpc('badge_my_analytics');
  if (error) throw toDataError(error);
  return toAnalytics(data);
}

// ---------------------------------------------------------------------------
// Reviewing (needs badge.review)
// ---------------------------------------------------------------------------

function toQueueItem(row: unknown): BadgeQueueItem {
  const r = asObject(row);
  return {
    id: asText(r.id),
    ownerUid: asText(r.owner_uid),
    username: asText(r.username),
    displayName: asText(r.display_name),
    avatarUrl: asText(r.avatar_url),
    planId: asText(r.plan_id),
    months: asNum(r.months),
    amountPoisha: asNum(r.amount_poisha),
    status: asStatus(r.status),
    fullName: asText(r.full_name),
    nidNumber: asText(r.nid_number),
    dateOfBirth: asText(r.date_of_birth),
    nidFrontUrl: asText(r.nid_front_url),
    nidBackUrl: asText(r.nid_back_url),
    phoneNumber: asText(r.phone_number),
    address: asText(r.address),
    occupation: asText(r.occupation),
    noteToReviewer: asText(r.note_to_reviewer),
    senderNumber: asText(r.sender_number),
    accountHolder: asText(r.account_holder),
    txnId: asText(r.txn_id),
    reviewNote: asText(r.review_note),
    createdAt: asText(r.created_at),
    decidedAt: asTimestamp(r.decided_at),
    decidedBy: asText(r.decided_by) === '' ? null : asText(r.decided_by),
    activeFrom: asTimestamp(r.active_from),
    activeUntil: asTimestamp(r.active_until),
    currentlyVerifiedUntil: asTimestamp(r.currently_verified_until),
  };
}

/**
 * The staff queue, oldest first so review is first-in-first-out. `all` is a
 * real filter; the page size is capped by the function at 200.
 */
export async function fetchBadgeQueue(
  status: BadgeQueueFilter = 'pending',
  limit = BADGE_QUEUE_PAGE_SIZE,
): Promise<BadgeQueueItem[]> {
  const { data, error } = await getSupabase().rpc('badge_admin_list_applications', {
    p_status: status,
    p_limit: limit,
  });
  if (error) throw toDataError(error);
  return asArray(data).map(toQueueItem);
}

/**
 * Approves or rejects. Approving grants exactly the term that was bought,
 * extending from the current expiry when the member is already covered, so
 * paying early never forfeits days they had left.
 *
 * A boolean rather than the SQL's text, because there are only two decisions
 * and a caller should not be able to invent a third; `BadgeRepository` on
 * Android takes the same boolean, so the two platforms ask the same question.
 */
export async function decideBadgeApplication(
  applicationId: string,
  approve: boolean,
  note = '',
): Promise<BadgeDecision> {
  const { data, error } = await getSupabase().rpc('badge_admin_decide_application', {
    p_application_id: applicationId,
    p_decision: approve ? 'approve' : 'reject',
    p_note: note.trim(),
  });
  if (error) throw toDataError(error);
  const r = asObject(data);
  return {
    applicationId: asText(r.application_id, applicationId),
    status: asStatus(r.status),
    activeFrom: asTimestamp(r.active_from),
    activeUntil: asTimestamp(r.active_until),
  };
}

function toPlanStat(row: unknown): BadgePlanStat {
  const r = asObject(row);
  return {
    planId: asText(r.plan_id),
    requests: asNum(r.requests),
    approved: asNum(r.approved),
    revenuePoisha: asNum(r.revenue_poisha),
  };
}

function toAdminStats(value: unknown): BadgeAdminStats {
  const r = asObject(value);
  return {
    pending: asNum(r.pending),
    approved: asNum(r.approved),
    rejected: asNum(r.rejected),
    activeNow: asNum(r.active_now),
    expired: asNum(r.expired),
    expiringIn7Days: asNum(r.expiring_in_7_days),
    pendingPoisha: asNum(r.pending_poisha),
    revenuePoisha: asNum(r.revenue_poisha),
    byPlan: asArray(r.by_plan).map(toPlanStat),
  };
}

/** Demand, revenue and who is about to lapse, in integer poisha. */
export async function fetchBadgeAdminStats(): Promise<BadgeAdminStats> {
  const { data, error } = await getSupabase().rpc('badge_admin_stats');
  if (error) throw toDataError(error);
  return toAdminStats(data);
}

// ---------------------------------------------------------------------------
// The badge's own failure vocabulary
// ---------------------------------------------------------------------------

/**
 * What migration 0208 says, matched to the copy a member should read.
 *
 * `badge_submit_application` refuses six different mistakes with the same
 * Postgres errcode (`22023`, invalid_parameter_value), and `badge_admin_decide_application`
 * refuses three more with it. `dataErrorKey` can only see the code, so every one
 * of them arrives as "that input was invalid" — which is true and useless. The
 * member who typed a transaction ID somebody else already used needs to hear
 * *that*, because the fix is different for each.
 *
 * Matching on message text is a deliberate trade: the wording lives in a
 * migration that has already shipped, so it is as stable as the schema is, and
 * anything that does not match falls through to `dataErrorKey` and keeps the
 * generic behaviour it has today. Substrings rather than whole sentences, so a
 * trailing full stop or a reword cannot break the match.
 */
const BADGE_MESSAGE_KEYS: readonly (readonly [needle: string, key: string])[] = [
  // Submitting
  ['already have a verification payment waiting', 'badge.errors.alreadyPending'],
  ['transaction ID has already been used', 'badge.errors.duplicateTxn'],
  ['Choose a plan that is currently on offer', 'badge.errors.planUnknown'],
  // Deciding
  ['was already decided', 'badge.admin.alreadyDecided'],
  ['reason of at least 5 characters', 'badge.admin.reasonTooShort'],
  ['decision must be approve or reject', 'badge.admin.decisionError'],
];

/**
 * The i18n key for a badge failure, specific when the function was specific.
 *
 * `DataError` keeps the raw Postgres text as its `message`, so the needles above
 * can be matched after `toDataError` has already wrapped the cause.
 */
export function badgeErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  for (const [needle, key] of BADGE_MESSAGE_KEYS) {
    if (message.includes(needle)) return key;
  }
  return dataErrorKey(error);
}
