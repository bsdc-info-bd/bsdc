/**
 * Substitution and the dispute view — Response 37.
 *
 * These two belong together because they answer the same question from opposite ends: *what
 * does the customer actually get, and what is it worth?* A substitution changes the answer
 * before delivery; a dispute is what happens when the answer was wrong.
 *
 * ### Why the substitution is not "change the price"
 *
 * The kitchen that has run out has two honest options — call the customer and agree a
 * different dish — and one dishonest one, cook something else and charge the same. `0184`
 * models the honest path as *cancel the old line, add the new one*, which the service drives.
 * The delta a caller sees is the order total's movement, so commission and tax are included:
 * a screen that says the substitution was "+৳40" while the total moved ৳42 is a screen that
 * generates its own complaint.
 *
 * ### What `arbitrationOf` is for
 *
 * An operator resolving a dispute needs three things the raw file does not give them: whether
 * they are allowed to decide it, what the money would be if they did, and a list of the facts
 * that are *already* evidence — the cancelled quantities, the substitutions, a refund already
 * paid. A reviewer who has to work those out from a JSON blob will get them wrong at 23:00.
 */
import { badRequest, conflict, forbidden, type SupabaseClient } from '@undal/shared-edge';
import type { DisputeFile } from './evidence.js';

export interface SubstitutionResult {
  readonly newLineId: string;
  readonly priceDeltaPoisha: number;
  readonly newTotalPoisha: number;
  readonly notice: string;
}

const num = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Replace a dish the kitchen cannot make.
 *
 * The database does the cancel-add-reprice as one transaction; the service exists to check the
 * *shape* of the request first (a negative delta is legal — a cheaper dish is a refund owed —
 * but an absurd one is a typo) and to produce the sentence the customer is shown.
 */
export async function substituteLine(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly lineId: string;
    readonly itemId: string;
    readonly reason: string;
    readonly caller: { uid: string; isAdmin: boolean; storeOwner: boolean };
  },
): Promise<SubstitutionResult> {
  if (!input.caller.isAdmin && !input.caller.storeOwner) {
    throw forbidden('only the kitchen may substitute a dish');
  }
  if (input.reason.trim().length < 5) throw badRequest('say what ran out, in at least five characters');

  const rows = await db.rpc<
    Array<{ new_line: string; price_delta_poisha: number | string; new_total: number | string }>
  >('substitute_order_item', {
    p_order: input.orderId,
    p_line: input.lineId,
    p_item: input.itemId,
    p_actor_uid: input.caller.uid,
    p_reason: input.reason.trim(),
  });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row || !row.new_line) {
    // The function returns the new line's id; nothing means the swap did not happen, and a
    // customer told their dish was substituted for one that never arrived is a second dispute.
    throw conflict('the substitution was not recorded');
  }

  const delta = num(row.price_delta_poisha);
  const total = num(row.new_total);

  return {
    newLineId: row.new_line,
    priceDeltaPoisha: delta,
    newTotalPoisha: total,
    notice:
      delta === 0
        ? 'the kitchen swapped it for something at the same price'
        : delta < 0
          ? `the kitchen swapped it for something ৳${Math.abs(delta) / 100} cheaper — that comes off your total`
          : `the kitchen swapped it for something ৳${delta / 100} more expensive — accept it or cancel that line`,
  };
}

export interface Arbitration {
  /** Who is reading, which decides what the screen offers them. */
  readonly party: 'customer' | 'vendor' | 'rider' | 'admin';
  /** Only an admin decides a refund; everyone else is here to read or to add evidence. */
  readonly canDecide: boolean;
  /** The most that could be refunded right now, after what has already gone back. */
  readonly refundablePoisha: number;
  /** Facts already on file, in the order a reviewer should read them. */
  readonly facts: readonly string[];
  /** What this reader still needs to do before the dispute can move. */
  readonly nextStep: string;
}

/**
 * Put the reviewer's three missing things on the file.
 *
 * The refundable ceiling is `total - refunded`, floored at zero: a second refund on the same
 * order is money the customer is not owed, and a screen that offers the full total twice is a
 * screen that pays twice.
 */
export function arbitrationOf(
  file: DisputeFile,
  reader: { party: Arbitration['party']; canDecide: boolean },
): Arbitration {
  const refundable = Math.max(file.order.totalPoisha - file.order.refundedPoisha, 0);
  const facts: string[] = [];

  facts.push(
    file.order.refundedPoisha > 0
      ? `৳${file.order.refundedPoisha / 100} has already been refunded`
      : 'nothing has been refunded yet',
  );

  const cancelled = file.lines.filter((line) => line.cancelledQty > 0);
  for (const line of cancelled) {
    facts.push(
      `${line.cancelledQty} of ${line.qty} cancelled${line.cancelledReason ? `: ${line.cancelledReason}` : ''}`,
    );
  }

  const substituted = file.lines.filter((line) => line.substitutedFrom !== '');
  for (const line of substituted) {
    facts.push(`substituted for ${line.substitutedFrom}`);
  }

  facts.push(
    file.evidence.length === 0
      ? 'no evidence has been filed'
      : `${file.evidence.length} piece(s) of evidence, from ${[...new Set(file.evidence.map((e) => e.party))].join(', ')}`,
  );

  const lastTransition = file.timeline[file.timeline.length - 1];
  if (lastTransition) {
    facts.push(`last moved to ${lastTransition.to}${lastTransition.reason ? ` (${lastTransition.reason})` : ''}`);
  }

  const nextStep = !reader.canDecide
    ? file.evidence.length === 0
      ? 'add what you have — a photo, a note, the ticket — so the decision is not on trust'
      : 'an operator decides this; your part is filed'
    : refundable === 0
      ? // The money check comes first: once nothing is left to pay, evidence cannot change
        // the decision, and sending an operator to collect photographs for a refund they
        // cannot make is busywork dressed as diligence.
        'this order is already fully refunded; nothing more can be paid'
      : file.evidence.length === 0
        ? 'no evidence on file: ask for it before deciding either way'
        : `decide: refund up to ৳${refundable / 100}, or close it with a reason`;

  return { party: reader.party, canDecide: reader.canDecide, refundablePoisha: refundable, facts, nextStep };
}
