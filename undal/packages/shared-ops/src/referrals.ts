/**
 * The invitation programme — R44, `0193`.
 *
 * `0187` stored a referral and paid it. This service runs the programme around it: what a
 * customer is promised today, how many invitations they have left, who they are still
 * waiting on, and — for support — the small queue of invitations that looked like a
 * customer inviting themselves.
 *
 * ### The four decisions worth reading
 *
 *   1. **The terms come from the database, not from a constant.** `referral_terms()` is the
 *      only source of what a code pays. If it were a TypeScript number, the app and the
 *      payout could disagree, and the disagreement would be discovered by a customer who
 *      shared a code for ৳100 and watched ৳50 arrive.
 *   2. **A cap is counted in *promises*, not in payments.** `referral_status` counts pending
 *      invitations against the cap. Otherwise a customer can open six pending invitations
 *      that all qualify later, which is exactly the shape the cap exists to stop.
 *   3. **A held invitation is not a refused one.** `decide` releases or voids, and releasing
 *      does not pay early: the delivery still qualifies it. Support is correcting the
 *      check, not overriding the rule.
 *   4. **The share line is built here** so the app, the email and the support script say the
 *      same sentence about the same offer.
 *
 * Nothing here accepts a uid from a caller. Every function takes the uid the router read
 * from the session, and the `p_uid` parameters exist because Postgres functions cannot read
 * a session — the router is the only place a uid enters.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export interface ReferralTerms {
  readonly active: boolean;
  readonly campaignId?: string;
  readonly name?: string;
  readonly inviterCreditPoisha: number;
  readonly inviteeCreditPoisha: number;
  readonly perInviterCap: number;
  readonly endsAt?: string | null;
}

export interface ReferralStatus {
  readonly code: string;
  readonly terms: ReferralTerms;
  readonly cap: number;
  readonly used: number;
  readonly paid: number;
  readonly pending: number;
  readonly remaining: number;
  readonly earnedPoisha: number;
  readonly line: string;
  /** The sentence a customer pastes into a group chat, built once here. */
  readonly shareLine: string;
}

interface RawStatus {
  code: string;
  terms: ReferralTerms;
  cap: number | string;
  used: number | string;
  paid: number | string;
  pending: number | string;
  remaining: number | string;
  earnedPoisha: number | string;
  line: string;
}

function int(value: number | string | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/**
 * The sentence a customer shares.
 *
 * Taka, not poisha: this string is read by a person in a chat. It states both sides of the
 * offer because a share that only mentions the sender's reward reads as spam, and it says
 * *when* the credit lands so nobody expects it at sign-up.
 */
export function shareLine(input: {
  readonly code: string;
  readonly inviteeCreditPoisha: number;
  readonly appName?: string;
}): string {
  const app = input.appName ?? 'Undal';
  const taka = Math.round(input.inviteeCreditPoisha / 100);
  if (taka <= 0) {
    return `Order on ${app} with my code ${input.code}.`;
  }
  return `Order on ${app} with my code ${input.code} and ৳${taka} comes off your first order once it is delivered.`;
}

/** What a customer sees on the invitation card, or `active: false` when nothing is running. */
export async function terms(db: SupabaseClient): Promise<ReferralTerms> {
  const raw = await db.rpc<ReferralTerms>('referral_terms');
  if (!raw || typeof raw !== 'object') {
    return { active: false, inviterCreditPoisha: 0, inviteeCreditPoisha: 0, perInviterCap: 0 };
  }
  return raw;
}

/** The card: code, terms, remaining invitations, what has been earned, and the share line. */
export async function status(db: SupabaseClient, uid: string): Promise<ReferralStatus> {
  const raw = await db.rpc<RawStatus>('referral_status', { p_uid: uid });
  if (!raw) throw notFound('your invitation card is not available yet');
  const code = String(raw.code ?? '');
  const termsOut = (raw.terms ?? {
    active: false,
    inviterCreditPoisha: 0,
    inviteeCreditPoisha: 0,
    perInviterCap: 0,
  }) as ReferralTerms;
  return {
    code,
    terms: termsOut,
    cap: int(raw.cap),
    used: int(raw.used),
    paid: int(raw.paid),
    pending: int(raw.pending),
    remaining: int(raw.remaining),
    earnedPoisha: int(raw.earnedPoisha),
    line: String(raw.line ?? ''),
    shareLine: shareLine({ code, inviteeCreditPoisha: termsOut.inviteeCreditPoisha }),
  };
}

export interface Redemption {
  readonly status: string;
  readonly inviteeCreditPoisha: number;
  readonly inviterCreditPoisha: number;
  readonly underReview: boolean;
  readonly message: string;
}

/**
 * Redeem an invitation.
 *
 * The code is normalised before the round trip (`normalise` below) because the twelve hex
 * characters are the whole input: a client that sends spaces or lowercase is a client that
 * meant the right thing, and a database call to discover that is a wasted second at the one
 * moment a new customer is deciding whether to bother.
 */
export async function redeem(db: SupabaseClient, rawCode: string): Promise<Redemption> {
  const code = normalise(rawCode);
  if (!code) throw badRequest('an invitation code is 12 letters and numbers');

  const raw = await db
    .rpc<Redemption>('redeem_referral_v2', { p_code: code })
    .catch((error) => translate(error));

  if (!raw) throw conflict('the invitation could not be recorded');
  return {
    status: String(raw.status ?? 'pending'),
    inviteeCreditPoisha: int(raw.inviteeCreditPoisha),
    inviterCreditPoisha: int(raw.inviterCreditPoisha),
    underReview: Boolean(raw.underReview),
    message: String(raw.message ?? ''),
  };
}

/**
 * The twelve characters, uppercased, with anything a person might paste around them removed.
 *
 * Deliberately permissive on input and strict on output: `undal-3f2a…`, `"3F2A…"` and
 * `3f2a…` all become the same code, and anything that is not exactly twelve hex characters
 * becomes the empty string, which the caller refuses with one sentence.
 *
 * The label has to be removed *before* the hex filter, not after it: `UNDAL` is spelled only
 * in hex letters, so filtering first would turn a pasted share line into a fourteen-character
 * code that is refused. What is left after the label is taken from the end, because a code
 * quoted inside a sentence sits at the end of it.
 */
export function normalise(raw: string | null | undefined): string {
  const upper = String(raw ?? '').toUpperCase().replace(/UNDAL/g, '');

  // A code quoted inside a sentence is one token: `…my code 3F2A9C41B7DE and…`. Scanning the
  // tokens first means the words around it (`THE`, `CODE`, `OFF` are all hex letters) cannot
  // contaminate it, which is exactly what a naive "strip everything else" would do.
  const tokens = upper.split(/[^0-9A-Z]+/).filter((token) => token.length > 0);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (/^[0-9A-F]{12}$/.test(tokens[i]!)) return tokens[i]!;
  }

  // The other shape a person pastes is the code broken by separators — `undal-3f2a-9c41b7de`.
  // Here the fragments are the code and nothing else, so joining them is safe.
  const joined = upper.replace(/[^0-9A-F]/g, '');
  if (joined.length === 12 && /^[0-9A-F]{12}$/.test(joined)) return joined;
  return '';
}

export interface PendingInvitation {
  readonly inviteeName: string;
  readonly status: string;
  readonly createdAt: string;
  readonly daysWaiting: number;
  readonly reminderDue: boolean;
}

/** Who the customer is still waiting on, first names only, oldest first. */
export async function pending(db: SupabaseClient, uid: string): Promise<PendingInvitation[]> {
  const { data } = await db.select<
    Array<{
      invitee_name: string;
      status: string;
      created_at: string;
      days_waiting: number | string;
      reminder_due: boolean;
    }>
  >('pending_invitations', { filter: { p_uid: `eq.${uid}` }, limit: 20 });

  // `pending_invitations` is a set-returning function; the client cannot `.rpc` a
  // `returns table` into an array portably, so it is called through the table syntax and
  // the rows arrive here. An empty set is a legitimate answer: nobody is waiting.
  return (data ?? []).map((row) => ({
    inviteeName: row.invitee_name,
    status: row.status,
    createdAt: row.created_at,
    daysWaiting: int(row.days_waiting),
    reminderDue: Boolean(row.reminder_due),
  }));
}

export interface Streak {
  readonly weeks: number;
  readonly longestWeeks: number;
  readonly thisWeek: boolean;
  readonly orders: number;
  readonly lifetimePoisha: number;
  readonly line: string;
}

/** The loyalty surface: consecutive weeks with a delivered order, plus the lifetime totals. */
export async function streak(db: SupabaseClient, uid: string): Promise<Streak> {
  const raw = await db.rpc<{
    weeks: number | string;
    longestWeeks: number | string;
    thisWeek: boolean;
    orders: number | string;
    lifetimePoisha: number | string;
    line: string;
  }>('customer_streak', { p_uid: uid });

  return {
    weeks: int(raw?.weeks),
    longestWeeks: int(raw?.longestWeeks),
    thisWeek: Boolean(raw?.thisWeek),
    orders: int(raw?.orders),
    lifetimePoisha: int(raw?.lifetimePoisha),
    line: String(raw?.line ?? ''),
  };
}

/* ------------------------------------------------------------------------- */
/* Support: the review queue                                                  */
/* ------------------------------------------------------------------------- */

export interface HeldReferral {
  readonly referralId: string;
  readonly inviterUid: string;
  readonly inviteeUid: string;
  readonly signals: readonly string[];
  readonly risk: number;
  readonly createdAt: string;
  readonly inviterInvites: number;
}

/**
 * The queue itself.
 *
 * Staff only, and checked here rather than only at the router: the route's role check is one
 * line that a future refactor can move, and this queue names two customers per row.
 */
export async function heldQueue(db: SupabaseClient, actorUid: string): Promise<HeldReferral[]> {
  const staff = await isStaff(db, actorUid);
  if (!staff) throw forbidden('only support may read the invitation queue');

  const { data } = await db.select<
    Array<{
      referral_id: string;
      inviter_uid: string;
      invitee_uid: string;
      signals: string[] | null;
      risk: number | string;
      created_at: string;
      inviter_invites: number | string;
    }>
  >('held_referrals', { filter: { p_limit: 'eq.50' }, limit: 50 });

  return (data ?? []).map((row) => ({
    referralId: row.referral_id,
    inviterUid: row.inviter_uid,
    inviteeUid: row.invitee_uid,
    signals: row.signals ?? [],
    risk: int(row.risk),
    createdAt: row.created_at,
    inviterInvites: int(row.inviter_invites),
  }));
}

/**
 * Release or void one held invitation.
 *
 * The note is optional on release and *required* on void: voiding takes credit away from a
 * customer who may have done nothing wrong, and an unexplained void is a support ticket.
 */
export async function decide(
  db: SupabaseClient,
  actorUid: string,
  referralId: string,
  release: boolean,
  note: string,
): Promise<{ status: string; released: boolean; note: string }> {
  const trimmed = String(note ?? '').trim();
  if (!release && trimmed.length < 5) {
    throw badRequest('say why the invitation is being voided');
  }
  if (!/^[0-9a-f-]{36}$/i.test(referralId)) {
    throw badRequest('that is not a referral id');
  }

  const raw = await db
    .rpc<{ status: string; released?: boolean; note?: string }>('decide_referral', {
      p_referral: referralId,
      p_actor_uid: actorUid,
      p_release: release,
      p_note: trimmed,
    })
    .catch((error) => translate(error));

  return {
    status: String(raw?.status ?? (release ? 'pending' : 'void')),
    released: Boolean(raw?.released ?? release),
    note: String(raw?.note ?? trimmed),
  };
}

async function isStaff(db: SupabaseClient, uid: string): Promise<boolean> {
  const { data } = await db.select<Array<{ uid: string }>>('undal_staff', {
    columns: 'uid',
    filter: { uid: `eq.${uid}`, active: 'eq.true' },
    limit: 1,
  });
  return (data ?? []).length > 0;
}

/** Postgres error → the sentence a screen shows. Same table as `customer.ts`, kept local. */
function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such row');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  throw error as Error;
}
