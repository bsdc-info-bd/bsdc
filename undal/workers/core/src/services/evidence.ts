/**
 * Dispute evidence — Response 37.
 *
 * `0184` holds the table, the append-only trigger and the party derivation. This module is
 * the only caller, and it is where three decisions live:
 *
 *   1. **Where a photograph goes.** R2, through a signed upload the client performs directly;
 *      the platform stores the object *key*. Signing happens here so the key namespace is the
 *      platform's (`disputes/<order>/<dispute>/<uuid>`), which is what makes a later retention
 *      sweep a single prefix delete rather than a table scan.
 *   2. **What a reviewer gets.** `dispute_file` returns the dispute, the order, every line as
 *      it stands after cancellations and substitutions, the evidence, and the transition
 *      timeline — one JSON document, because an operator resolving a complaint should not be
 *      correlating five tabs.
 *   3. **What is refused.** A photo with no key, a note with no text, evidence on a resolved
 *      dispute, and evidence from somebody who is not a party. The database enforces all
 *      four; the service checks the cheap ones first so the failure is a 400 with a field
 *      rather than a constraint name.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export type EvidenceKind = 'photo' | 'note' | 'receipt' | 'ticket';

export interface EvidenceRow {
  readonly id: string;
  readonly uploadedBy: string;
  readonly party: 'customer' | 'vendor' | 'rider' | 'admin';
  readonly kind: EvidenceKind;
  readonly objectKey: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface DisputeFile {
  readonly dispute: {
    readonly id: string;
    readonly orderId: string;
    readonly openedBy: string;
    readonly status: string;
    readonly resolution: string;
    readonly createdAt: string;
  };
  readonly order: {
    readonly id: string;
    readonly number: string;
    readonly status: string;
    readonly totalPoisha: number;
    readonly refundedPoisha: number;
    readonly placedAt: string;
    readonly scheduledFor: string | null;
  };
  readonly lines: ReadonlyArray<{
    readonly id: string;
    readonly qty: number;
    readonly cancelledQty: number;
    readonly unitPricePoisha: number;
    readonly cancelledReason: string;
    readonly substitutedFrom: string;
  }>;
  readonly evidence: readonly EvidenceRow[];
  readonly timeline: ReadonlyArray<{
    readonly from: string | null;
    readonly to: string;
    readonly actor: string;
    readonly reason: string;
    readonly at: string;
  }>;
}

interface RawFile {
  dispute: {
    id: string;
    order_id: string;
    opened_by: string;
    status: string;
    resolution: string;
    created_at: string;
  };
  order: {
    id: string;
    number: string;
    status: string;
    totalPoisha: number | string;
    refundedPoisha: number | string;
    placedAt: string;
    scheduledFor: string | null;
  };
  lines: Array<{
    id: string;
    qty: number | string;
    cancelledQty: number | string;
    unitPricePoisha: number | string;
    cancelledReason: string;
    substitutedFrom: string;
  }>;
  evidence: Array<{ id: string; uploaded_by: string; party: string; kind: string; object_key: string; body: string; created_at: string }>;
  timeline: Array<{ from: string | null; to: string; actor: string; reason: string; at: string }>;
}

const num = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** One JSON document, normalised: the database returns snake_case and numbers as strings. */
export async function readDispute(db: SupabaseClient, disputeId: string): Promise<DisputeFile> {
  const rows = await db.rpc<RawFile[]>('dispute_file', { p_dispute: disputeId });
  const raw = Array.isArray(rows) ? rows[0] : undefined;
  if (!raw) throw notFound('no such dispute');

  return {
    dispute: {
      id: raw.dispute.id,
      orderId: raw.dispute.order_id,
      openedBy: raw.dispute.opened_by,
      status: raw.dispute.status,
      resolution: raw.dispute.resolution,
      createdAt: raw.dispute.created_at,
    },
    order: {
      id: raw.order.id,
      number: raw.order.number,
      status: raw.order.status,
      totalPoisha: num(raw.order.totalPoisha),
      refundedPoisha: num(raw.order.refundedPoisha),
      placedAt: raw.order.placedAt,
      scheduledFor: raw.order.scheduledFor,
    },
    lines: raw.lines.map((line) => ({
      id: line.id,
      qty: num(line.qty),
      cancelledQty: num(line.cancelledQty),
      unitPricePoisha: num(line.unitPricePoisha),
      cancelledReason: line.cancelledReason,
      substitutedFrom: line.substitutedFrom,
    })),
    evidence: raw.evidence.map((row) => ({
      id: row.id,
      uploadedBy: row.uploaded_by,
      party: row.party as EvidenceRow['party'],
      kind: row.kind as EvidenceKind,
      objectKey: row.object_key,
      body: row.body,
      createdAt: row.created_at,
    })),
    timeline: raw.timeline.map((row) => ({
      from: row.from,
      to: row.to,
      actor: row.actor,
      reason: row.reason,
      at: row.at,
    })),
  };
}

/**
 * The key a photograph is stored under.
 *
 * Deterministic in prefix, random in suffix: the prefix is what a retention sweep deletes,
 * and the suffix stops a re-upload from overwriting the evidence it replaces. `crypto
 * .randomUUID()` rather than a counter, because two uploads in the same millisecond are a
 * thing that happens and a collision would silently lose one of them.
 */
export function evidenceKey(orderId: string, disputeId: string): string {
  return `disputes/${orderId}/${disputeId}/${crypto.randomUUID()}`;
}

export interface FileEvidenceInput {
  readonly disputeId: string;
  readonly uid: string;
  readonly kind: EvidenceKind;
  readonly objectKey?: string;
  readonly body?: string;
}

/**
 * File one piece of evidence.
 *
 * The cheap checks happen here so the caller gets a field-level 400: a photo needs a key, a
 * note needs text, and a receipt or ticket is the platform's own artefact. The expensive
 * checks — is this uid a party, is the dispute still open — are the database's, because they
 * need reads this function should not duplicate.
 */
export async function fileEvidence(db: SupabaseClient, input: FileEvidenceInput): Promise<{ id: string }> {
  const kind = input.kind;
  const body = (input.body ?? '').trim();
  const objectKey = (input.objectKey ?? '').trim();

  if (kind === 'photo' && objectKey === '') {
    throw badRequest('a photo needs the uploaded object — upload it first, then file it', [
      { path: 'objectKey', message: 'required for a photo' },
    ]);
  }
  if (kind === 'note' && body.length === 0) {
    throw badRequest('a note needs its text', [{ path: 'body', message: 'required for a note' }]);
  }
  if (kind !== 'photo' && objectKey !== '' && kind !== 'receipt' && kind !== 'ticket') {
    throw badRequest(`a ${kind} does not carry a photograph`);
  }
  if (body.length > 2000) throw badRequest('a note is at most 2000 characters');

  const id = await db.rpc<string>('file_dispute_evidence', {
    p_dispute: input.disputeId,
    p_uid: input.uid,
    p_kind: kind,
    p_object_key: objectKey,
    p_body: body,
  });
  if (!id || typeof id !== 'string') {
    // The function returns the row's id; nothing means the insert did not happen, and telling
    // a customer their photograph was attached when it was not is worse than an error.
    throw conflict('the evidence was not recorded');
  }
  return { id };
}

/** Who may file what, as the screen needs it before the customer taps "add photo". */
export function filingRules(party: EvidenceRow['party']): { readonly kinds: readonly EvidenceKind[]; readonly note: string } {
  switch (party) {
    case 'customer':
      return { kinds: ['photo', 'note'], note: 'a photo of what arrived, or a description' };
    case 'vendor':
      return { kinds: ['photo', 'note', 'ticket'], note: 'the kitchen ticket and a photo of what left' };
    case 'rider':
      return { kinds: ['photo', 'note'], note: 'a photo at the door, if the handover is disputed' };
    default:
      return {
        kinds: ['photo', 'note', 'receipt', 'ticket'],
        note: 'anything on file, including the receipt',
      };
  }
}

/** A guard the route uses: a refund request with no evidence at all is a refund on trust. */
export async function requireEvidence(db: SupabaseClient, disputeId: string): Promise<DisputeFile> {
  const file = await readDispute(db, disputeId);
  if (file.evidence.length === 0) {
    throw forbidden('this dispute has no evidence yet; attach what you have before a refund can be decided');
  }
  return file;
}
