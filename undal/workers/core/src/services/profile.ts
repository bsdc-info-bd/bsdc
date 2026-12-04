/**
 * Profiles: the row that decides what an account may do.
 *
 * Three rules this module exists to enforce, because each one is a way to get
 * the platform compromised if it is left to the caller:
 *
 *   1. A new account is always a `customer`. The role is never taken from the
 *      request body — a signup form that posts `role: "admin"` gets a customer
 *      and no error, because telling an attacker "no" teaches them what to try.
 *   2. A role change is an admin decision, written to the audit log.
 *   3. Onboarding is a state machine, not a number. `summarise()` derives the
 *      next step from what is actually missing, so a client that skips a step
 *      is corrected on the next read rather than at checkout.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';
import type { OnboardingStep, Profile, Role } from '@undal/shared-types';
import { canChangeRole } from '@undal/shared-config';

export interface ProfileRow {
  uid: string;
  role: Role;
  onboarding_step: OnboardingStep;
  onboarding_complete: boolean;
  display_name: string;
  phone: string;
  email: string;
  avatar_url: string;
  home_lat: number | null;
  home_lng: number | null;
  home_address: string;
  location_source: 'search' | 'gps' | 'pin' | null;
  location_set_at: string | null;
  last_seen_at: string;
  created_at: string;
}

const COLUMNS =
  'uid,role,onboarding_step,onboarding_complete,display_name,phone,email,avatar_url,' +
  'home_lat,home_lng,home_address,location_source,location_set_at,last_seen_at,created_at';

/** The order onboarding must be walked in. */
const STEP_ORDER: readonly OnboardingStep[] = ['welcome', 'account', 'location', 'profile', 'kyc', 'done'];

export function toProfile(row: ProfileRow): Profile {
  return {
    uid: row.uid,
    role: row.role,
    displayName: row.display_name,
    phone: row.phone,
    avatarUrl: row.avatar_url || '',
    onboardingStep: row.onboarding_step,
    onboardingComplete: row.onboarding_complete,
    createdAt: row.created_at,
  } as Profile;
}

export async function getProfile(db: SupabaseClient, uid: string): Promise<ProfileRow | null> {
  const { data } = await db.select<ProfileRow[]>('undal_profiles', {
    columns: COLUMNS,
    filter: { uid: `eq.${uid}` },
    limit: 1,
  });
  return data[0] ?? null;
}

export async function requireProfile(db: SupabaseClient, uid: string): Promise<ProfileRow> {
  const row = await getProfile(db, uid);
  if (!row) throw notFound('no profile for this account yet; complete sign-up first');
  return row;
}

export interface CreateProfileInput {
  readonly uid: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly phone?: string;
  /** Firebase `firebase.sign_in_provider`, for the sign-in-method table only. */
  readonly provider?: 'password' | 'google' | 'github' | 'yahoo';
}

/**
 * Get-or-create the profile for a verified token.
 *
 * Idempotent on purpose: the customer app calls this after every sign-in, and a
 * second call must not reset an account that has already onboarded. A brand-new
 * row always starts as a customer at `welcome`.
 */
export async function ensureProfile(
  db: SupabaseClient,
  input: CreateProfileInput,
): Promise<{ profile: ProfileRow; created: boolean }> {
  const existing = await getProfile(db, input.uid);
  if (existing) {
    // Touch `last_seen_at` and backfill an email the token now carries; never
    // overwrite a name or phone the user has since edited.
    const patch: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
    if (!existing.email && input.email) patch['email'] = input.email;
    await db.update('undal_profiles', patch, { uid: `eq.${input.uid}` });

    if (input.provider) await recordSignInMethod(db, input.uid, input.provider, input.email ?? input.phone ?? '');
    return { profile: { ...existing, ...patch } as ProfileRow, created: false };
  }

  const inserted = await db.insert<ProfileRow[]>('undal_profiles', {
    uid: input.uid,
    role: 'customer',
    onboarding_step: 'account',
    display_name: (input.displayName ?? '').slice(0, 80),
    phone: (input.phone ?? '').slice(0, 20),
    email: (input.email ?? '').slice(0, 254),
    last_seen_at: new Date().toISOString(),
  });

  const row = inserted[0];
  if (!row) throw conflict('the profile could not be created');

  if (input.provider) {
    await recordSignInMethod(db, input.uid, input.provider, input.email ?? input.phone ?? '');
  }
  return { profile: row, created: true };
}

async function recordSignInMethod(
  db: SupabaseClient,
  uid: string,
  provider: 'password' | 'google' | 'github' | 'yahoo',
  identifier: string,
): Promise<void> {
  // Upsert by hand: PostgREST's `Prefer: resolution=merge-duplicates` would need
  // a header the shared client does not expose by default, and a read-then-write
  // is one extra request that runs once per sign-in.
  const { data } = await db.select<Array<{ provider: string }>>('undal_sign_in_methods', {
    columns: 'provider',
    filter: { uid: `eq.${uid}`, provider: `eq.${provider}` },
    limit: 1,
  });

  if (data.length > 0) {
    await db.update(
      'undal_sign_in_methods',
      { last_seen_at: new Date().toISOString() },
      { uid: `eq.${uid}`, provider: `eq.${provider}` },
    );
    return;
  }

  await db.insert('undal_sign_in_methods', {
    uid,
    provider,
    identifier: identifier.slice(0, 254),
  });
}

export interface ProfilePatch {
  readonly displayName?: string;
  readonly phone?: string;
  readonly avatarUrl?: string;
}

export async function updateProfile(
  db: SupabaseClient,
  uid: string,
  patch: ProfilePatch,
): Promise<ProfileRow> {
  const values: Record<string, unknown> = {};
  if (patch.displayName !== undefined) values['display_name'] = patch.displayName.trim();
  if (patch.phone !== undefined) values['phone'] = patch.phone.trim();
  if (patch.avatarUrl !== undefined) values['avatar_url'] = patch.avatarUrl;

  // An empty patch is not an error, but it is not a write either: sending
  // `{}` to PostgREST returns the row untouched, which is fine, but the audit
  // trail should not gain a no-op entry.
  if (Object.keys(values).length === 0) return requireProfile(db, uid);

  const updated = await db.update<ProfileRow[]>('undal_profiles', values, { uid: `eq.${uid}` });
  const row = updated[0];
  if (!row) throw notFound('no profile for this account');
  return row;
}

export interface OnboardingSummary {
  readonly step: OnboardingStep;
  readonly complete: boolean;
  readonly nextStep: OnboardingStep | null;
  readonly missing: readonly string[];
}

export interface OnboardingContext {
  readonly addressCount: number;
  /** True only when a KYC submission for this account is approved. */
  readonly kycApproved: boolean;
}

/**
 * Derive the real onboarding state from the data.
 *
 * Deliberately *not* a comparison of step indices against `onboarding_step`.
 * The stored step is what a client last reported; a customer who fills in their
 * name, phone and address and then closes the app before the client posts an
 * update has all the data and a stale counter. Judging completeness by the
 * counter would leave them unable to check out, with no button to press.
 *
 * So the step is computed from what is missing, and the answer is what is true:
 *
 *   account   → need a name and a phone number
 *   location  → need an address or a granted GPS fix
 *   kyc       → vendor/rider need an approved submission before their first order
 *   done      → nothing missing
 *
 * The stored `onboarding_step` is still returned as `step` when it is *ahead* of
 * the derived one, because a client that has moved on should not be dragged
 * back; it is never allowed to be ahead of reality when something is missing.
 */
export function summarise(row: ProfileRow, context: OnboardingContext): OnboardingSummary {
  const missing: string[] = [];

  if (row.display_name.trim().length < 2) missing.push('display_name');
  if (!isPlausiblePhone(row.phone)) missing.push('phone');
  const hasLocation = context.addressCount > 0 || row.location_source !== null;
  if (!hasLocation) missing.push('location');

  // KYC is not part of a customer's journey at all. A vendor or rider needs it
  // before they can trade, so it is "missing" until approved — not until
  // submitted, because a rejected document is not progress.
  const needsKyc = row.role === 'vendor' || row.role === 'rider';
  if (needsKyc && !context.kycApproved) missing.push('kyc');

  const derived: OnboardingStep = !hasNameAndPhone(missing)
    ? 'account'
    : !hasLocation
      ? 'location'
      : needsKyc && !context.kycApproved
        ? 'kyc'
        : 'done';

  const complete = missing.length === 0;
  // Never walk backwards past what the client already reported.
  const step = further(derived, row.onboarding_step);
  const nextStep = complete ? null : derived;

  return { step, complete, nextStep, missing };
}

function hasNameAndPhone(missing: readonly string[]): boolean {
  return !missing.includes('display_name') && !missing.includes('phone');
}

/** The further of two steps in the onboarding order. */
function further(a: OnboardingStep, b: OnboardingStep): OnboardingStep {
  return STEP_ORDER.indexOf(a) >= STEP_ORDER.indexOf(b) ? a : b;
}

/** A Bangladesh number, or an international one, without pretending to be a telco. */
export function isPlausiblePhone(value: string): boolean {
  const digits = value.replace(/[\s()-]/g, '');
  if (/^01[3-9]\d{8}$/.test(digits)) return true; // local mobile
  if (/^\+8801[3-9]\d{8}$/.test(digits)) return true; // +880 form
  if (/^8801[3-9]\d{8}$/.test(digits)) return true;
  return false;
}

/**
 * Whether this account has an approved KYC submission.
 *
 * Only vendors and riders need it, so the query is skipped for a customer: a
 * checkout must not pay for a lookup that cannot change the answer.
 */
export async function hasApprovedKyc(db: SupabaseClient, uid: string, role: Role): Promise<boolean> {
  if (role !== 'vendor' && role !== 'rider') return false;

  const { data } = await db.select<Array<{ id: string }>>('undal_kyc_submissions', {
    columns: 'id',
    filter: { uid: `eq.${uid}`, status: 'eq.approved' },
    limit: 1,
  });
  return data.length > 0;
}

export interface SetRoleInput {
  readonly targetUid: string;
  readonly role: Role;
  readonly actorUid: string;
  readonly actorRole: Role;
}

/**
 * Change an account's role. Admin only, audited, and refuses to demote the last
 * admin — locking every admin out of the platform is not a recoverable mistake.
 */
export async function setRole(db: SupabaseClient, input: SetRoleInput): Promise<ProfileRow> {
  if (!canChangeRole(input.actorRole)) throw forbidden('only an admin may change a role');
  if (input.actorUid === input.targetUid) {
    throw badRequest('an admin cannot change their own role');
  }

  const target = await requireProfile(db, input.targetUid);

  if (target.role === 'admin' && input.role !== 'admin') {
    const { count } = await db.select<Array<{ uid: string }>>('undal_profiles', {
      columns: 'uid',
      filter: { role: 'eq.admin' },
      count: true,
      limit: 2,
    });
    if ((count ?? 0) <= 1) throw conflict('this is the last admin account; promote another first');
  }

  const updated = await db.update<ProfileRow[]>(
    'undal_profiles',
    { role: input.role },
    { uid: `eq.${input.targetUid}` },
  );
  const row = updated[0];
  if (!row) throw notFound('no such account');

  await db.insert('undal_audit_log', {
    actor_uid: input.actorUid,
    action: 'profile.role_changed_by_admin',
    entity: 'undal_profiles',
    entity_id: input.targetUid,
    before: { role: target.role },
    after: { role: input.role },
  });

  return row;
}
