/**
 * The rider's side of COD — declaring cash back, and correcting a declaration.
 *
 * `admin-cash.ts` owns the operator's side: the queue and the decision. This file
 * is the half the rider holds, and it exists because Response 22 found the loop was
 * open — `0172` could approve a declaration no rider could make.
 *
 * Three rules live here, all of them about *not* quietly fixing a number:
 *
 *   1. **A shortfall is submitted, not corrected.** The Worker computes the shortfall
 *      from the shift and returns it. A rider who sent ৳1,200 of ৳1,850 needs the
 *      app to say "৳650 not accounted for" at the moment they can still explain it,
 *      not at the end of the month.
 *   2. **Proof is checked before the database is asked.** The database checks it
 *      too — it is the last line — but a `22023` from Postgres carries no field
 *      names, and a form should be able to point at the empty box.
 *   3. **Uploads are ours.** A screenshot URL that is not under our Cloudinary
 *      folder was not uploaded through Undal, and a proof pointing at someone
 *      else's image host is not a proof. `expectedCloudinaryPrefix` already exists
 *      for KYC; the same check applies to a bKash screenshot, for the same reason.
 */
import { SupabaseClient, badRequest, forbidden } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { firstRow, num } from '@undal/shared-ops/admin-desk-shared';
import type {
  RemittanceDeclaration,
  RemittanceDraft,
  RiderCash,
} from '@undal/shared-ops/admin-desk-types';
import { expectedCloudinaryPrefix, type UploadPurpose } from '@undal/shared-ops/upload';

/**
 * bKash transaction ids are alphanumeric **and always contain letters**.
 *
 * The `(?=.*[A-Za-z])` is not decoration: without it `01710000009` — a phone
 * number, which is the thing people paste most often — is a valid transaction id
 * by shape, and the operator discovers it does not exist when the transfer is not
 * found. A digit-only string is refused here with a message the rider can act on.
 */
const TXID = /^(?=.*[A-Za-z])[A-Za-z0-9]{8,40}$/;
/**
 * A bKash sender's own number, in either form bKash itself accepts: the local
 * `01X…` (11 digits) or the international `+8801X…`. The first version of this
 * regex was `\+?880?1[3-9]\d{8}`, which requires ten digits after an optional
 * prefix and therefore rejects every local number — the tests caught it, and the
 * failure mode would have been a form nobody could submit.
 */
const SENDER = /^(?:\+?880|0)1[3-9]\d{8}$/;
const MAX_SCREENSHOTS = 4;

/**
 * What a rider owes, with the two numbers the app has to tell apart.
 *
 * `cashPoisha` is money in hand with nothing filed against it. `shortfallPoisha` is
 * money a filed declaration admits it did not send. They look similar and mean
 * opposite things: the first is a rider who has not checked in yet, the second is a
 * rider who has told us they are short.
 */
export async function riderCashInHand(db: SupabaseClient, uid: string): Promise<RiderCash> {
  const row = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('cod_account', { p_rider_uid: uid }),
  );
  return {
    lockedShifts: num(row?.locked_shifts),
    cashPoisha: num(row?.cash_poisha),
    pendingRemittances: num(row?.pending_remittances),
    shortfallPoisha: num(row?.shortfall_poisha),
    owedPoisha: num(row?.owed_poisha),
    blocked: row?.blocked === true,
  };
}

/**
 * Validate a declaration the way the form needs it checked.
 *
 * Returns the reasons in a shape `badRequest` can carry per field, so the app can
 * mark the boxes instead of showing one sentence at the top.
 */
export function validateDeclaration(
  draft: RemittanceDraft,
): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];

  if (!Number.isInteger(draft.amountPoisha) || draft.amountPoisha < 0) {
    issues.push({ path: 'amountPoisha', message: 'say how much you sent, in poisha' });
  }
  const txid = draft.bkashTxid.trim();
  const screenshots = draft.screenshotUrls.filter((url) => url.trim().length > 0);

  if (txid.length === 0 && screenshots.length === 0) {
    issues.push({
      path: 'bkashTxid',
      message: 'a transaction id or a screenshot is needed — otherwise there is nothing to check',
    });
  }
  if (txid.length > 0 && !TXID.test(txid)) {
    issues.push({
      path: 'bkashTxid',
      message: 'a bKash transaction id is 8 to 40 characters and contains letters',
    });
  }
  if (draft.senderNumber.trim().length > 0 && !SENDER.test(draft.senderNumber.replace(/[\s-]/g, ''))) {
    issues.push({ path: 'senderNumber', message: 'that is not a bKash number' });
  }
  if (screenshots.length > MAX_SCREENSHOTS) {
    issues.push({
      path: 'screenshotUrls',
      message: `at most ${MAX_SCREENSHOTS} screenshots`,
    });
  }
  return issues;
}

/**
 * A declaration's proof must be an upload of ours.
 *
 * The folder prefix is checked against the purpose the upload was signed for, so a
 * KYC document cannot be pasted in as a payment screenshot — the two are different
 * upload folders precisely so this check can be exact.
 */
export function proofUrlsAreOurs(
  draft: RemittanceDraft,
  cloud: string | undefined,
): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  const urls = [draft.selfieUrl, ...draft.screenshotUrls].filter((url) => url.trim().length > 0);
  if (urls.length === 0) return issues;

  if (!cloud) {
    // No Cloudinary configured means no signed uploads existed, so any URL claiming
    // to be one is not ours. Refused rather than waved through: a proof that was
    // not uploaded through Undal is an image from anywhere on the internet.
    return [{ path: 'screenshotUrls', message: 'proof uploads are not configured' }];
  }

  const prefix = expectedCloudinaryPrefix(cloud, 'cod_proof' satisfies UploadPurpose);
  for (const url of urls) {
    if (!url.startsWith(prefix)) {
      issues.push({
        path: 'screenshotUrls',
        message: 'that proof was not uploaded through Undal — re-upload it and try again',
      });
      break;
    }
  }
  return issues;
}

export interface DeclareContext {
  /** The Cloudinary cloud name, for the proof-prefix check. */
  readonly cloud?: string;
}

/**
 * File a declaration.
 *
 * The rider identity comes from the session, never from the body: `submit_remittance`
 * checks `current_uid()` against the shift's rider, and passing a uid from the
 * client would only give an attacker a better error message.
 */
export async function declareRemittance(
  db: SupabaseClient,
  uid: string,
  shiftId: string,
  draft: RemittanceDraft,
  context: DeclareContext = {},
): Promise<RemittanceDeclaration> {
  const issues = [...validateDeclaration(draft), ...proofUrlsAreOurs(draft, context.cloud)];
  if (issues.length > 0) {
    throw badRequest(issues[0]?.message ?? 'the declaration is incomplete', issues);
  }

  const row = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('submit_remittance', {
      p_shift_id: shiftId,
      p_amount_poisha: draft.amountPoisha,
      p_bkash_txid: draft.bkashTxid.trim(),
      p_selfie_url: draft.selfieUrl.trim(),
      p_screenshot_urls: draft.screenshotUrls.filter((url) => url.trim().length > 0),
      p_sender_number: draft.senderNumber.replace(/[\s-]/g, ''),
      p_sender_name: draft.senderName.trim(),
      p_note: draft.note.trim(),
    }),
  );
  if (!row) throw badRequest('the declaration was not recorded');

  return {
    id: String(row.id),
    shiftId: String(row.shiftId),
    status: String(row.status),
    amountPoisha: num(row.amountPoisha),
    owedPoisha: num(row.owedPoisha),
    shortfallPoisha: num(row.shortfallPoisha),
    exact: row.exact === true,
    filedBy: uid,
  };
}

/**
 * Correct a pending declaration.
 *
 * Separate from `declareRemittance` on purpose. A correction is not a new claim —
 * it is the same claim with a different number, and the audit log records both
 * sides. The service refuses a correction that changes nothing, because that is a
 * double tap, and a double tap that writes an audit row is noise in the one log
 * that has to stay readable.
 */
export async function correctRemittance(
  db: SupabaseClient,
  uid: string,
  id: string,
  amountPoisha: number,
  reason: string,
): Promise<{ id: string; amountPoisha: number; owedPoisha: number; shortfallPoisha: number }> {
  if (!Number.isInteger(amountPoisha) || amountPoisha < 0) {
    throw badRequest('the corrected amount must be a whole number of poisha', [
      { path: 'amountPoisha', message: 'the corrected amount must be a whole number of poisha' },
    ]);
  }
  if (reason.trim().length > 0 && reason.trim().length < 4) {
    throw badRequest('a note is either worth writing or absent', [
      { path: 'reason', message: 'a note is either worth writing or absent' },
    ]);
  }

  const row = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('adjust_remittance', {
      p_remittance_id: id,
      p_amount_poisha: amountPoisha,
      p_reason: reason.trim(),
    }),
  );
  if (!row) throw badRequest('the correction was not recorded');

  return {
    id: String(row.id),
    amountPoisha: num(row.amountPoisha),
    owedPoisha: num(row.owedPoisha),
    shortfallPoisha: num(row.shortfallPoisha),
  };
}

/** The rider's own declarations, newest first — the history the app shows. */
export async function riderDeclarations(
  db: SupabaseClient,
  uid: string,
  limit = 20,
): Promise<
  Array<{
    id: string;
    shiftId: string;
    status: string;
    amountPoisha: number;
    owedPoisha: number;
    shortfallPoisha: number;
    reason: string;
    createdAt: string;
  }>
> {
  const { data } = await db.select<
    Array<{
      id: string;
      shift_id: string;
      status: string;
      amount_poisha: number | string;
      reason: string;
      created_at: string;
      undal_rider_shifts: { cod_collected_poisha: number | string } | Array<{ cod_collected_poisha: number | string }> | null;
    }>
  >('undal_cod_remittances', {
    columns: 'id,shift_id,status,amount_poisha,reason,created_at,undal_rider_shifts(cod_collected_poisha)',
    filter: { rider_uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: Math.min(Math.max(limit, 1), 50),
  });

  return (data ?? []).map((row) => {
    const shift = Array.isArray(row.undal_rider_shifts)
      ? row.undal_rider_shifts[0]
      : row.undal_rider_shifts;
    const owed = num(shift?.cod_collected_poisha);
    const amount = num(row.amount_poisha);
    return {
      id: row.id,
      shiftId: row.shift_id,
      status: row.status,
      amountPoisha: amount,
      owedPoisha: owed,
      shortfallPoisha: Math.max(0, owed - amount),
      reason: row.reason ?? '',
      createdAt: row.created_at,
    };
  });
}

/**
 * A guard the routes use: an admin may act for anyone, a rider only for themselves.
 *
 * Kept as a function rather than inline so the two routes that need it (`declare`
 * and `correct`) cannot drift apart — one of them allowing a colleague is the kind
 * of bug that only shows up in an incident report.
 */
export function assertOwnCash(callerUid: string, callerRole: Role, targetUid: string): void {
  if (callerRole === 'admin' || callerRole === 'rider') {
    if (callerRole === 'admin') return;
    if (callerUid === targetUid) return;
  }
  throw forbidden('that is not your cash');
}
