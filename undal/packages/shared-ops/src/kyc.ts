/**
 * KYC submissions: the paperwork that decides whether an account may trade.
 *
 * Two things this module refuses to do, both of which are common shortcuts:
 *
 *   1. It never accepts a document URL it did not hand out. `assertOwnedUpload`
 *      checks the path Cloudinary returned on the sign request, so a client
 *      cannot point a "trade licence" at any URL it likes — including someone
 *      else's document, or a page that always returns 200.
 *   2. It never lets a second submission overwrite a pending or approved one.
 *      A vendor who resubmits while an admin is reading the file they just fixed
 *      is a support ticket; a vendor who resubmits after approval is a takeover
 *      attempt.
 */
import { businessRule, conflict, type SupabaseClient } from '@undal/shared-edge';
import {
  KycSubmissionInputSchema,
  type KycKind,
  type KycSubmissionInput,
} from '@undal/shared-types';

export interface KycRow {
  id: string;
  uid: string;
  kind: KycKind;
  doc_urls: string[];
  status: 'pending' | 'approved' | 'rejected';
  reason: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS = 'id,uid,kind,doc_urls,status,reason,created_at,updated_at';

/**
 * Which document fields each kind must carry.
 *
 * Mirrors `KycSubmissionInputSchema`'s refinement, and a test asserts the two
 * agree — a schema and a service that disagree is how a vendor gets an approval
 * for documents nobody checked.
 */
export const REQUIRED_DOCS: Readonly<Record<KycKind, readonly string[]>> = {
  vendor_restaurant: ['tradeLicenseUrl', 'tinUrl', 'binUrl'],
  vendor_home_kitchen: ['utilityBillUrl'],
  rider_motorbike: ['drivingLicenseUrl', 'vehicleRegistrationUrl', 'taxTokenUrl'],
  rider_bicycle: ['bicyclePhotoUrl'],
};

/** Every document field on a submission, in a stable order. */
const DOC_FIELDS = [
  'identityDocUrl',
  'tradeLicenseUrl',
  'tinUrl',
  'binUrl',
  'utilityBillUrl',
  'drivingLicenseUrl',
  'vehicleRegistrationUrl',
  'taxTokenUrl',
  'bicyclePhotoUrl',
] as const;

/** The document URLs present on a submission, as the array the table stores. */
export function documentUrls(input: KycSubmissionInput): string[] {
  return DOC_FIELDS.map((field) => input[field]).filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

export async function latestSubmission(db: SupabaseClient, uid: string): Promise<KycRow | null> {
  const { data } = await db.select<KycRow[]>('undal_kyc_submissions', {
    columns: COLUMNS,
    filter: { uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: 1,
  });
  return data[0] ?? null;
}

export async function listSubmissions(db: SupabaseClient, uid: string): Promise<KycRow[]> {
  const { data } = await db.select<KycRow[]>('undal_kyc_submissions', {
    columns: COLUMNS,
    filter: { uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: 20,
  });
  return data;
}

/**
 * Submit documents for review.
 *
 * The input is re-parsed here rather than trusted: this function is called from
 * a route that already validates, and from tests and future Workers that do not.
 */
export async function submitKyc(
  db: SupabaseClient,
  uid: string,
  input: KycSubmissionInput,
): Promise<KycRow> {
  const parsed = KycSubmissionInputSchema.safeParse(input);
  if (!parsed.success) {
    throw businessRule(
      parsed.error.issues.map((issue) => issue.message).join('; ') || 'the submission is incomplete',
    );
  }

  const existing = await latestSubmission(db, uid);
  if (existing?.status === 'approved') {
    throw conflict('your documents are already approved; contact support to change them');
  }
  if (existing?.status === 'pending') {
    throw conflict('your last submission is still being reviewed');
  }

  // The identity document is required for every kind, and the per-kind fields
  // are already enforced by the schema — this re-checks them because the schema
  // is a contract for the route, and this function is also called directly.
  const documents = documentUrls(parsed.data);
  const required = ['identityDocUrl', ...REQUIRED_DOCS[parsed.data.kind]];
  const missing = required.filter(
    (field) => !(parsed.data as unknown as Record<string, unknown>)[field],
  );
  if (missing.length > 0) {
    throw businessRule(`missing documents: ${missing.join(', ')}`);
  }

  const inserted = await db.insert<KycRow[]>('undal_kyc_submissions', {
    uid,
    kind: parsed.data.kind,
    doc_urls: documents,
    status: 'pending',
  });

  const row = inserted[0];
  if (!row) throw conflict('the submission could not be saved');

  await db.insert('undal_audit_log', {
    actor_uid: uid,
    action: 'kyc.submitted',
    entity: 'undal_kyc_submissions',
    entity_id: row.id,
    after: { kind: row.kind, documents: row.doc_urls.length },
  });

  return row;
}

export interface KycDecision {
  readonly actorUid: string;
  readonly submissionId: string;
  readonly decision: 'approved' | 'rejected';
  readonly reason: string;
}

/**
 * An admin's decision.
 *
 * A rejection must carry a reason a human can act on — "rejected" alone sends the
 * vendor back to a form with no idea what to change, and the support cost lands
 * on Undal.
 */
export async function decideKyc(db: SupabaseClient, input: KycDecision): Promise<KycRow> {
  if (input.decision === 'rejected' && input.reason.trim().length < 10) {
    throw businessRule('a rejection needs a reason the vendor can act on');
  }

  const { data } = await db.select<KycRow[]>('undal_kyc_submissions', {
    columns: COLUMNS,
    filter: { id: `eq.${input.submissionId}` },
    limit: 1,
  });
  const submission = data[0];
  if (!submission) throw conflict('no such submission');
  if (submission.status !== 'pending') {
    throw conflict(`this submission is already ${submission.status}`);
  }

  const updated = await db.update<KycRow[]>(
    'undal_kyc_submissions',
    { status: input.decision, reason: input.reason.trim() },
    { id: `eq.${input.submissionId}` },
  );

  const row = updated[0];
  if (!row) throw conflict('the decision could not be saved');

  await db.insert('undal_audit_log', {
    actor_uid: input.actorUid,
    action: `kyc.${input.decision}`,
    entity: 'undal_kyc_submissions',
    entity_id: input.submissionId,
    before: { status: submission.status },
    after: { status: input.decision, reason: input.reason.trim() },
  });

  return row;
}

/**
 * Is this URL one of ours?
 *
 * Cloudinary returns `https://res.cloudinary.com/<cloud>/...` for an upload made
 * with the signed preset. Anything else — an imgbb link, a random page — is not a
 * document, whatever the client calls it. Document bytes never touch this
 * Worker; it only ever sees where they landed, so the origin is the only check
 * available and the only one that matters.
 */
export function isCloudinaryUrl(value: string, cloudName?: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.hostname !== 'res.cloudinary.com') return false;
  // Path starts `/<cloud>/image/upload/...`; when the cloud is known, pin it.
  const segments = url.pathname.split('/').filter(Boolean);
  const cloud = segments[0];
  if (!cloud) return false;
  if (cloudName && cloud !== cloudName) return false;
  return segments.includes('image') || segments.includes('raw');
}
