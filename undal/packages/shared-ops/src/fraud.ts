/**
 * The fraud queue — R44h, `0200`.
 *
 * Every signal here was already in the database and none of it was anywhere an operator could
 * look: `0193`'s held referrals, `0197`'s per-customer voucher limits (which forty accounts
 * satisfy), `0196`'s penalty clusters, `0154`'s unremitted cash, `0199`'s unfound searches.
 * This service is the queue over them, and its whole job is to turn five queries into one list
 * of *findings with evidence*.
 *
 * ### The five decisions
 *
 *   1. **A finding is a sentence with evidence, not a score.** "Seven accounts on one device,
 *      ৳1,400 of credit promised" is actionable. "Risk 0.82" is not, because an operator cannot
 *      explain a number they cannot see through, and a customer on the phone will ask.
 *   2. **The sweep is idempotent per (kind, subject).** `raise_finding` upserts an open finding
 *      and raises its severity; a sweep every fifteen minutes produces one row per problem, not
 *      ninety-six. This service adds no state of its own to that.
 *   3. **Nothing here blocks anybody.** The queue informs a human, and the human acts through
 *      routes that already exist — suspend a store, hold a referral, reverse a credit. A detector
 *      that suspends an account will, one Friday, suspend a restaurant at dinner time.
 *   4. **Dismissing needs a reason, and the history counts dismissals.** A shape dismissed every
 *      time it fires is a detector that is wrong, and `fraud_history` says so in one sentence so
 *      nobody has to notice it by memory.
 *   5. **The evidence is stored, not recomputed.** A support call about a finding from last week
 *      is answered from the JSON that produced it — re-running the detector against a database
 *      that has moved on would give a different answer and undermine the decision already taken.
 *
 * No uid from a request reaches the detectors: they are platform-wide queries and the routes
 * that expose them are staff-guarded.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export type FindingKind =
  | 'shared_device'
  | 'shared_address'
  | 'voucher_farming'
  | 'cod_shortfall'
  | 'penalty_cluster'
  | 'refund_cluster'
  | 'search_scraping';

export type Severity = 'watch' | 'act' | 'urgent';

export interface Finding {
  readonly id: string;
  readonly kind: FindingKind;
  readonly subject: string;
  readonly severity: Severity;
  readonly summary: string;
  readonly evidence: Record<string, unknown>;
  readonly ageHours: number;
  readonly detectedAt: string;
}

interface RawFinding {
  finding_id: string;
  kind: string;
  subject: string;
  severity: string;
  summary: string;
  evidence: Record<string, unknown> | null;
  age_hours: number | string;
  detected_at: string;
}

export interface SweepResult {
  readonly sharedDevice: number;
  readonly sharedAddress: number;
  readonly voucherFarming: number;
  readonly codShortfall: number;
  readonly penaltyCluster: number;
  readonly searchScraping: number;
  readonly total: number;
}

/**
 * The queue.
 *
 * `severity` arrives from the SQL as a string because the column is constrained there; this
 * narrows it and treats anything unexpected as `watch`, which is the safe direction: an unknown
 * severity never jumps the queue.
 */
export async function queue(db: SupabaseClient, limit = 50): Promise<Finding[]> {
  const rows = await db.rpc<RawFinding[]>('fraud_queue', { p_limit: limit });
  return (rows ?? []).map((row) => ({
    id: row.finding_id,
    kind: (row.kind as FindingKind) ?? 'shared_device',
    subject: row.subject,
    severity: narrow(row.severity),
    summary: row.summary,
    evidence: row.evidence ?? {},
    ageHours: Number(row.age_hours) || 0,
    detectedAt: row.detected_at,
  }));
}

function narrow(severity: string): Severity {
  return severity === 'urgent' || severity === 'act' ? severity : 'watch';
}

/**
 * Run every detector.
 *
 * Returns the per-detector count so the cron's log says *which* one fired — a sweep that reports
 * only a total is a sweep nobody can debug on the day a detector starts matching everything.
 * Idempotent through `raise_finding`'s upsert, so it is safe on a fifteen-minute schedule and safe
 * to run by hand.
 */
export async function sweep(db: SupabaseClient): Promise<SweepResult> {
  const result = await db.rpc<Record<string, number | string>>('run_fraud_sweep', {});
  const n = (value: number | string | undefined): number => Number(value ?? 0) || 0;
  return {
    sharedDevice: n(result?.sharedDevice),
    sharedAddress: n(result?.sharedAddress),
    voucherFarming: n(result?.voucherFarming),
    codShortfall: n(result?.codShortfall),
    penaltyCluster: n(result?.penaltyCluster),
    searchScraping: n(result?.searchScraping),
    total: n(result?.total),
  };
}

export interface Decision {
  readonly findingId: string;
  readonly status: 'actioned' | 'dismissed';
  readonly line: string;
}

/**
 * Close a finding.
 *
 * The eight-character floor is the SQL's and is restated here so the operator gets the sentence
 * without a round trip. Both outcomes need it: an action with no note is an act nobody can
 * review, and a dismissal with no note is the blind spot that goes unnoticed until someone asks
 * why nothing was done.
 */
export async function decide(
  db: SupabaseClient,
  input: { findingId: string; actioned: boolean; note: string },
): Promise<Decision> {
  const note = (input.note ?? '').trim();
  if (note.length < 8) throw badRequest('say what you did, in at least eight characters');
  if (!input.findingId) throw badRequest('which finding?');

  const result = await db.rpc<Decision>('decide_finding', {
    p_finding: input.findingId,
    p_actioned: input.actioned,
    p_note: note,
  });
  if (!result) throw conflict('the decision could not be saved');
  return result;
}

export interface History {
  readonly subject: string;
  readonly findings: Array<{
    id: string;
    kind: string;
    severity: string;
    status: string;
    summary: string;
    detectedAt: string;
    decidedAt: string | null;
    decidedBy: string;
    decision: string;
  }>;
  readonly count: number;
  readonly dismissed: number;
  readonly actioned: number;
  readonly line: string;
}

/**
 * Everything flagged about one subject.
 *
 * The interesting number is `dismissed`: a shape dismissed every time it fires is a detector
 * that is wrong, and the SQL's sentence says so. That is the cheapest possible feedback loop on
 * a rule-based detector and it costs one count.
 */
export async function history(
  db: SupabaseClient,
  subject: string,
): Promise<History> {
  const trimmed = (subject ?? '').trim();
  if (trimmed.length === 0) throw badRequest('which subject?');
  const result = await db.rpc<History>('fraud_history', { p_subject: trimmed });
  if (!result) throw notFound('nothing is known about that subject');
  return { ...result, count: Number(result.count) || 0 };
}

/**
 * The queue with its own headline.
 *
 * A screen needs the sentence before the list: "three urgent, one waiting nine days" is what
 * decides whether the operator starts now or after lunch, and computing it here means every
 * client shows the same arithmetic.
 */
export interface QueueView {
  readonly findings: readonly Finding[];
  readonly count: number;
  readonly urgent: number;
  readonly oldestHours: number;
  readonly line: string;
}

export async function queueView(db: SupabaseClient, limit = 50): Promise<QueueView> {
  const findings = await queue(db, limit);
  const urgent = findings.filter((finding) => finding.severity === 'urgent').length;
  const oldestHours = findings.reduce((max, finding) => Math.max(max, finding.ageHours), 0);
  return {
    findings,
    count: findings.length,
    urgent,
    oldestHours,
    line:
      findings.length === 0
        ? 'Nothing has been flagged. That is the normal answer.'
        : urgent > 0
          ? `${urgent} of ${findings.length} need a decision today; the oldest has waited ${days(oldestHours)}.`
          : `${findings.length} open; the oldest has waited ${days(oldestHours)}.`,
  };
}

function days(hours: number): string {
  if (hours < 1) return 'less than an hour';
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const d = Math.floor(hours / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

/**
 * A Postgres refusal from `0200`, as the sentence an operator acts on.
 *
 * Same table as the other services'; local because each names its own nouns.
 */
export function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'only support may do that');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such finding');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  throw error as Error;
}
