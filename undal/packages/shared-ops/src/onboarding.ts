/**
 * Onboarding — R44f, `0198`.
 *
 * The gap this closes, in one sentence: the platform could **decide** an application and
 * nothing in the product could **make** one. `POST /vendor/kyc` existed in the router and no
 * screen called it; a rider had no application at all until an admin created them by hand.
 *
 * ### The six decisions
 *
 *   1. **A draft is a first-class thing.** `saveDraft` never refuses an incomplete form,
 *      because an interrupted applicant is the normal case and a rejection for it is how a
 *      form gets abandoned. The draft is deleted when it becomes a submission, so the next
 *      application starts clean.
 *   2. **The requirements come from the database.** `kyc_requirements` is the only list of
 *      what a motorbike rider needs; the app renders it (through `requirements()`) and the
 *      refusal names the first missing field from the same source. A TypeScript copy of that
 *      list is how the form and the reviewer come to disagree.
 *   3. **The refusal names the *next step*, not the list.** "we still need your tax token" is
 *      one upload; "missing: taxTokenUrl" is a wall. `kyc_next_step` produces it.
 *   4. **A rider's application and their paperwork move together.** `submitRider` submits
 *      both in one function, so the review queue never holds half of one.
 *   5. **Approval is not onboarding.** An approved application makes a person *eligible*; the
 *      rider row is written by `onboard`, deliberately, so an approval made in error does not
 *      put somebody on a motorbike tonight. This service keeps the two acts separate even
 *      though they are two taps apart.
 *   6. **The queue is ordered by age, and the age is shown.** A pending list with no age is a
 *      list an operator reads top-down and never notices is a week old.
 *
 * Nothing here accepts a uid. Every function takes the uid the router read from the session,
 * because the SQL functions read `undal.current_uid()` and the worker sets the claims.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export type RiderVehicle = 'motorbike' | 'bicycle';

export interface Requirement {
  readonly field: string;
  readonly label: string;
  readonly required: boolean;
}

export interface Requirements {
  readonly kind: string;
  readonly label: string;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly note: string;
}

interface RawRequirements {
  kind: string;
  label: string;
  required: string[];
  optional: string[];
  note: string;
}

export interface NextStep {
  readonly field: string;
  readonly label: string;
  readonly missing: number;
}

export interface OnboardingStatus {
  readonly role: string;
  readonly canStart: boolean;
  readonly canOnboard: boolean;
  readonly line: string;
  readonly application: {
    readonly id: string;
    readonly vehicle: string;
    readonly area: string;
    readonly radiusKm: number | string;
    readonly hoursPerWeek: number | string;
    readonly status: string;
    readonly reason: string;
  } | null;
  readonly draft: {
    readonly kind: string;
    readonly next: NextStep | null;
    readonly have: number;
    readonly updatedAt: string;
  } | null;
  readonly requirements: Requirements | null;
  readonly submission: {
    readonly id: string;
    readonly kind: string;
    readonly status: string;
    readonly reason: string;
    readonly documents: number;
    readonly submittedAt: string;
  } | null;
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  identityDocUrl: 'your national ID',
  tradeLicenseUrl: 'your trade licence',
  tinUrl: 'your TIN certificate',
  binUrl: 'your BIN certificate',
  utilityBillUrl: 'a utility bill for the address',
  drivingLicenseUrl: 'your driving licence',
  vehicleRegistrationUrl: 'the vehicle registration',
  taxTokenUrl: 'the tax token',
  bicyclePhotoUrl: 'a photo of the bicycle',
  payoutProofUrl: 'a bank or bKash proof for your pay',
  storefrontPhotoUrl: 'a photo of your shopfront',
  kitchenPhotoUrl: 'a photo of your kitchen',
  menuDocumentUrl: 'a copy of your menu',
  selfieUrl: 'a selfie holding your ID',
};

/**
 * The requirements for one kind, as a list of fields with labels.
 *
 * The labels are duplicated here from `kyc_field_label` on purpose: the SQL version is what a
 * *refusal* uses, and this one is what a *form* renders, and a form that had to call the
 * database for nine strings on every keystroke would be a form with a spinner. A mirror test
 * asserts the two tables have the same keys.
 */
export async function requirements(
  db: SupabaseClient,
  kind: string,
): Promise<Requirements | null> {
  if (!isKind(kind)) {
    // The database is the authority; this only stops an obviously wrong value from travelling.
    throw badRequest('that is not an application we accept');
  }
  const raw = await db.rpc<RawRequirements | null>('kyc_requirements', { p_kind: kind });
  if (!raw) return null;
  return {
    kind: raw.kind,
    label: raw.label,
    required: [...raw.required],
    optional: [...raw.optional],
    note: raw.note,
  };
}

/** Every kind, for a picker: the vendor's two and the rider's two. */
export async function kinds(db: SupabaseClient): Promise<Requirements[]> {
  const rows = await db.rpc<RawRequirements[] | null>('kyc_kinds', {});
  return (rows ?? []).map((raw) => ({
    kind: raw.kind,
    label: raw.label,
    required: [...raw.required],
    optional: [...raw.optional],
    note: raw.note,
  }));
}

/** The four kinds `kyc_requirements` answers for. Kept as one array so `kinds()` and the
 * route validators cannot disagree about what an application is. */
export const APPLICATION_KINDS = [
  'vendor_restaurant',
  'vendor_home_kitchen',
  'rider_motorbike',
  'rider_bicycle',
] as const;

export type ApplicationKind = (typeof APPLICATION_KINDS)[number];

export function isKind(kind: string): kind is ApplicationKind {
  return (APPLICATION_KINDS as readonly string[]).includes(kind);
}

/** A form's view of one kind: which fields, with which labels, in the order they are asked. */
export function fieldsFor(requirement: Requirements): Requirement[] {
  return [
    ...requirement.required.map((field) => ({
      field,
      label: FIELD_LABELS[field] ?? 'the document',
      required: true,
    })),
    ...requirement.optional.map((field) => ({
      field,
      label: FIELD_LABELS[field] ?? 'the document',
      required: false,
    })),
  ];
}

/**
 * Save the draft.
 *
 * `documents` is a partial object and is stored as given: the caller uploads one file at a
 * time and the field it belongs to, so a save after the first upload carries one key. The
 * return value is the *next step*, which is what makes the form a step rather than a checklist.
 */
export async function saveDraft(
  db: SupabaseClient,
  input: {
    kind: string;
    documents: Record<string, string>;
    note?: string;
    vehicle?: RiderVehicle | 'none' | null;
  },
): Promise<{ kind: string; saved: boolean; have: number; next: NextStep | null }> {
  if (!isKind(input.kind)) throw badRequest('that is not an application we accept');
  const documents = Object.fromEntries(
    Object.entries(input.documents ?? {})
      .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
      .map(([key, value]) => [key, value.trim()]),
  );

  const result = await db.rpc<{
    kind: string;
    saved: boolean;
    have: number;
    next: NextStep | null;
  }>('save_kyc_draft', {
    p_kind: input.kind,
    p_documents: documents,
    p_note: (input.note ?? '').slice(0, 500),
    p_vehicle: input.vehicle ?? null,
  });

  if (!result) throw conflict('the draft could not be saved');
  return result;
}

export interface Submitted {
  readonly submissionId?: string;
  readonly applicationId?: string;
  readonly kind: string;
  readonly status: string;
  readonly documents: number;
  readonly line: string;
}

/** The KYC submit, for a vendor (or a rider who already has an application on file). */
export async function submitApplication(db: SupabaseClient): Promise<Submitted> {
  const result = await db.rpc<Submitted>('submit_kyc_application', {});
  if (!result) throw conflict('the application could not be submitted');
  return result;
}

/** Save the rider application's own facts: vehicle, area, radius, hours. */
export async function saveRiderApplication(
  db: SupabaseClient,
  input: {
    vehicle: string;
    area?: string;
    radiusKm?: number;
    hoursPerWeek?: number;
    zoneId?: string | null;
    ridingElsewhere?: boolean;
  },
): Promise<{ applicationId: string; status: string; kind: string; line: string }> {
  if (input.vehicle !== 'motorbike' && input.vehicle !== 'bicycle') {
    throw badRequest('say how you will ride: a motorbike or a bicycle');
  }
  const radius = input.radiusKm ?? 8;
  if (!Number.isFinite(radius) || radius <= 0 || radius > 60) {
    throw badRequest('a radius is more than 0 and at most 60 km');
  }
  const hours = input.hoursPerWeek ?? 20;
  if (!Number.isInteger(hours) || hours < 0 || hours > 90) {
    throw badRequest('a week has 168 hours; tell us 0 to 90 of them');
  }

  const result = await db.rpc<{ applicationId: string; status: string; kind: string; line: string }>(
    'save_rider_application',
    {
      p_vehicle: input.vehicle,
      p_area: (input.area ?? '').slice(0, 120),
      p_radius_km: radius,
      p_hours_per_week: hours,
      p_zone: input.zoneId ?? null,
      p_riding_elsewhere: Boolean(input.ridingElsewhere),
    },
  );
  if (!result) throw conflict('the application could not be saved');
  return result;
}

/** The rider's one submit: application plus documents. */
export async function submitRiderApplication(db: SupabaseClient): Promise<Submitted> {
  const result = await db.rpc<Submitted>('submit_rider_application', {});
  if (!result) throw conflict('the application could not be submitted');
  return result;
}

/** Support's decision. A rejection's reason is required by the SQL and restated here. */
export async function decideApplication(
  db: SupabaseClient,
  input: { applicationId: string; approve: boolean; reason?: string },
): Promise<Submitted> {
  const reason = (input.reason ?? '').trim();
  if (!input.approve && reason.length < 8) {
    // Eight characters, the same floor `decide_rider_application` uses: "blurry ID" is nine and
    // "no" is not a sentence a rider can act on.
    throw badRequest('a rejection needs a reason the rider can act on');
  }
  const result = await db.rpc<Submitted>('decide_rider_application', {
    p_application: input.applicationId,
    p_approve: input.approve,
    p_reason: reason,
  });
  if (!result) throw conflict('the decision could not be saved');
  return result;
}

/** The approved applicant's last step. Refused by the SQL unless the application is approved. */
export async function onboard(
  db: SupabaseClient,
  applicationId: string,
): Promise<{ uid: string; vehicle: string; radiusKm: number | string; line: string }> {
  const result = await db.rpc<{ uid: string; vehicle: string; radiusKm: number; line: string }>(
    'onboard_rider',
    { p_application: applicationId },
  );
  if (!result) throw conflict('the rider could not be set up');
  return result;
}

/** Everything the applicant's screen needs, in one read. */
export async function status(db: SupabaseClient): Promise<OnboardingStatus> {
  const raw = await db.rpc<OnboardingStatus>('my_onboarding', {});
  if (!raw) throw notFound('no onboarding state for this account');
  return raw;
}

export interface QueueRow {
  readonly submissionId: string;
  readonly uid: string;
  readonly kind: string;
  readonly status: string;
  readonly documents: number;
  readonly vehicle: string | null;
  readonly applicationId: string | null;
  readonly daysWaiting: number;
  readonly slow: boolean;
  readonly submittedAt: string;
}

interface RawQueueRow {
  submission_id: string;
  uid: string;
  kind: string;
  status: string;
  documents: number;
  vehicle: string | null;
  application_id: string | null;
  days_waiting: number;
  slow: boolean;
  submitted_at: string;
}

/**
 * The operator's queue.
 *
 * Ordered by age by the SQL, and the *age* travels with each row: a queue sorted oldest-first
 * whose rows do not say how old they are is a queue an operator cannot triage.
 */
export async function queue(db: SupabaseClient, limit = 50): Promise<QueueRow[]> {
  const rows = await db.rpc<RawQueueRow[] | null>('kyc_queue', { p_limit: limit });
  return (rows ?? []).map((row) => ({
    submissionId: row.submission_id,
    uid: row.uid,
    kind: row.kind,
    status: row.status,
    documents: Number(row.documents),
    vehicle: row.vehicle,
    applicationId: row.application_id,
    daysWaiting: Number(row.days_waiting),
    slow: Boolean(row.slow),
    submittedAt: row.submitted_at,
  }));
}

/**
 * A Postgres refusal from `0198`, as the sentence the applicant acts on.
 *
 * Same table as `vouchers.ts` and `referrals.ts`; kept local because each service's mapping
 * names its own nouns and a shared helper would grow a second parameter for every caller.
 */
export function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such application');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  throw error as Error;
}
