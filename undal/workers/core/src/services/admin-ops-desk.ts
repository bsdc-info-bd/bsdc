/**
 * The operator's second half: pricing, moderation, disputes and cash.
 *
 * `07` §4.4 lists three screens here — A4 (KYC/moderation), A5 (pricing rules) and
 * A6 (invoices and remittances) — and the database side landed in `0172`. This file
 * is the part a database cannot do: decide what an operator is allowed to change,
 * make a preview cheap enough to run on every keystroke, and turn a PostgreSQL
 * error code into a sentence someone can act on.
 *
 * **Four rules that shape every function here.**
 *
 *   1. **A preview must never write.** A5's critical state is "change preview shows
 *      effect on a sample order", which means the operator sees the number *before*
 *      committing. `pricingPreview()` therefore takes the proposed value as an
 *      argument and passes it to `undal.pricing_preview()`, which is `stable` and
 *      overlays the proposal on the live rules without saving it. An operator who
 *      opens a preview and walks away changes nothing.
 *
 *   2. **Nothing here trusts a client's number.** Every amount is recomputed in
 *      Postgres from the integer poisha in the database. The `baseFareBdt ?? 20`
 *      that used to live in three places in `checkout.ts` is now one reader
 *      (`settings()`) so the default and the override cannot drift — a fare
 *      computed from a missing setting is a free delivery.
 *
 *   3. **A refusal must name the alternative.** "A fence with riders cannot be
 *      deleted, deactivate it" (R19) has a sibling here: a submission already
 *      decided is a 409 that says who decided it when the audit log knows, and a
 *      COD-blocked rider is told the amount, not the policy.
 *
 *   4. **Bulk is a loop of decisions, never one decision.** `kyc_bulk_decide`
 *      commits each success in its own sub-transaction and reports the refusals
 *      with their reasons, so a bulk approve of forty does not become a bulk error
 *      because the thirty-first was already handled. Each success writes its own
 *      audit row, because a bulk action with one summary row cannot be audited.
 */
import { SupabaseClient, badRequest, conflict, forbidden, notFound } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { asObject, firstRow, num } from './admin-desk-shared.js';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type SettingKind = 'bdt' | 'poisha' | 'value' | 'rate';

export interface PricingSetting {
  key: string;
  label: string;
  kind: string;
  /** The value the fare engine would use right now. */
  value: Record<string, unknown>;
  /** The compiled default, so the screen can say what it changed *from*. */
  effect: Record<string, unknown>;
  source: 'rule' | 'paused' | 'default';
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface PricingPreview {
  key: string;
  sample: {
    distanceKm: number;
    subtotalPoisha: number;
    vehicle: string;
    activeOrdersInZone: number;
    activeRidersInZone: number;
  };
  current: Record<string, number>;
  proposed: Record<string, number>;
  delta: {
    deliveryFeePoisha: number;
    smallOrderFeePoisha: number;
    commissionPoisha: number;
    taxPoisha: number;
  };
}

export interface KycQueueRow {
  id: string;
  uid: string;
  kind: string;
  docUrls: string[];
  status: string;
  reason: string;
  submittedAt: string;
  waitingSeconds: number;
}

export interface KycDecisionResult {
  id: string;
  uid: string;
  kind: string;
  status: string;
  reason: string;
  documents: number;
  stillPending: number;
}

export interface BulkDecisionResult {
  decision: string;
  approved: number;
  failed: number;
  results: KycDecisionResult[];
  refusals: Array<{ id: string; error: string; code: string }>;
}

export interface MenuFlag {
  itemId: string;
  storeId: string;
  storeName: string;
  name: string;
  pricePoisha: number;
  available: boolean;
  flag: 'zero_price' | 'big_change';
  detail: string;
  updatedAt: string;
}




/* -------------------------------------------------------------------------- */
/* Pricing                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * What the fare engine will actually charge, and where each number came from.
 *
 * `source` is the field the screen needs and the one a naive implementation omits:
 * `default` and `paused` both mean "your rule is not in effect", and an operator who
 * cannot tell them apart will file a bug the day they pause a surge cap and see no
 * change. The value is returned even when paused, so the screen can show it greyed
 * beside the live one.
 */
export async function pricingSettings(db: SupabaseClient): Promise<PricingSetting[]> {
  const rows = await db.rpc<Array<Record<string, unknown>>>('pricing_view', {});
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    key: String(row.key),
    label: String(row.label),
    kind: String(row.kind),
    value: asObject(row.value),
    effect: asObject(row.effect),
    source: (row.source === 'rule' || row.source === 'paused' ? row.source : 'default') as
      | 'rule'
      | 'paused'
      | 'default',
    updatedAt: (row.updated_at as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
  }));
}

/**
 * Save one rule.
 *
 * The value is validated against the rule's own kind before the round trip: a
 * `{"poisha": 25}` sent for `fare.base_bdt` (which is quoted in BDT) is a fare that
 * is twenty-five times too small, and the database cannot tell the difference
 * because both are integers of money in a JSON object. The key's kind comes from
 * `pricing_view()`, not from the client.
 */
export async function savePricingSetting(
  db: SupabaseClient,
  role: Role,
  input: { key: string; value: Record<string, unknown>; active?: boolean },
): Promise<{ key: string; before: Record<string, unknown>; after: Record<string, unknown>; active: boolean }> {
  if (role !== 'admin') throw forbidden('only an admin may change pricing');

  const settings = await pricingSettings(db);
  const setting = settings.find((row) => row.key === input.key);
  if (!setting) throw notFound(`no pricing rule called ${input.key}`);

  const numeric = input.value['poisha'] ?? input.value['bdt'] ?? input.value['value'];
  if (numeric === undefined || numeric === null) {
    throw badRequest('a pricing value is a number, as { poisha }, { bdt } or { value }');
  }
  if (!Number.isFinite(Number(numeric)) || Number(numeric) < 0) {
    throw badRequest('a pricing value is a number of zero or more');
  }

  // The unit has to match the rule. `bdt` and `poisha` are both integers of money,
  // so a mismatch parses and is silently 100x out — the one failure mode this
  // check exists for.
  if (setting.kind === 'bdt' && input.value['poisha'] !== undefined) {
    throw badRequest(`${input.key} is quoted in taka; send { bdt } rather than { poisha }`);
  }
  if (setting.kind === 'poisha' && input.value['bdt'] !== undefined) {
    throw badRequest(`${input.key} is quoted in poisha; send { poisha } rather than { bdt }`);
  }
  if ((setting.kind === 'value' || setting.kind === 'rate') && input.value['value'] === undefined) {
    throw badRequest(`${input.key} takes { value }`);
  }

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('save_pricing_rule', {
      p_key: input.key,
      p_value: input.value,
      p_active: input.active ?? true,
    }),
  );
  if (!result) throw conflict('the change could not be saved');

  return {
    key: String(result.key ?? input.key),
    before: asObject(result.before),
    after: asObject(result.after),
    active: result.active === true,
  };
}

/**
 * What the proposed value does to a sample order.
 *
 * Deliberately a **GET-shaped** call that writes nothing, so the panel can run it
 * on every keystroke without an undo. The sample defaults are those an operator
 * recognises — a 3 km trip on a ৳450 order, which is the median Sylhet delivery —
 * and every one is overridable so the panel can show the effect on a small order
 * and a large one side by side.
 */
export async function pricingPreview(
  db: SupabaseClient,
  role: Role,
  input: {
    key: string;
    value: Record<string, unknown>;
    distanceKm?: number;
    subtotalPoisha?: number;
    vehicle?: 'motorbike' | 'bicycle';
    activeOrders?: number;
    activeRiders?: number;
  },
): Promise<PricingPreview> {
  if (role !== 'admin') throw forbidden('only an admin may preview pricing');

  if (input.distanceKm !== undefined && (input.distanceKm < 0 || input.distanceKm > 40)) {
    throw badRequest('a sample distance is between 0 and 40 km');
  }
  if (input.subtotalPoisha !== undefined && input.subtotalPoisha < 0) {
    throw badRequest('a sample subtotal cannot be negative');
  }

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('pricing_preview', {
      p_key: input.key,
      p_value: input.value,
      p_distance_km: input.distanceKm ?? 3,
      p_subtotal_poisha: input.subtotalPoisha ?? 45000,
      p_vehicle: input.vehicle ?? 'motorbike',
      p_active_orders: input.activeOrders ?? 0,
      p_active_riders: input.activeRiders ?? 0,
    }),
  );
  if (!result) throw conflict('the preview could not be computed');

  const current = asObject(result.current);
  const proposed = asObject(result.proposed);
  const delta = asObject(result.delta);
  const sample = asObject(result.sample);

  return {
    key: String(result.key ?? input.key),
    sample: {
      distanceKm: num(sample.distanceKm),
      subtotalPoisha: num(sample.subtotalPoisha),
      vehicle: String(sample.vehicle ?? 'motorbike'),
      activeOrdersInZone: num(sample.activeOrdersInZone),
      activeRidersInZone: num(sample.activeRidersInZone),
    },
    current: {
      baseFarePoisha: num(current.baseFarePoisha),
      distanceFarePoisha: num(current.distanceFarePoisha),
      surgeMultiplier: num(current.surgeMultiplier),
      smallOrderFeePoisha: num(current.smallOrderFeePoisha),
      commissionPoisha: num(current.commissionPoisha),
      taxPoisha: num(current.taxPoisha),
    },
    proposed: {
      baseFarePoisha: num(proposed.baseFarePoisha),
      distanceFarePoisha: num(proposed.distanceFarePoisha),
      surgeMultiplier: num(proposed.surgeMultiplier),
      smallOrderFeePoisha: num(proposed.smallOrderFeePoisha),
      commissionPoisha: num(proposed.commissionPoisha),
      taxPoisha: num(proposed.taxPoisha),
    },
    delta: {
      deliveryFeePoisha: num(delta.deliveryFeePoisha),
      smallOrderFeePoisha: num(delta.smallOrderFeePoisha),
      commissionPoisha: num(delta.commissionPoisha),
      taxPoisha: num(delta.taxPoisha),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Moderation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The KYC queue, oldest first.
 *
 * `waitingSeconds` is computed by the database against its own clock, not by the
 * Worker against the request's: an operator's device with a wrong date must not
 * turn a two-day-old submission into a fresh one.
 */
export async function kycQueue(
  db: SupabaseClient,
  role: Role,
  status: 'pending' | 'approved' | 'rejected' | null = 'pending',
): Promise<KycQueueRow[]> {
  if (role !== 'admin') throw forbidden('only an admin may read the moderation queue');

  const rows = await db.rpc<Array<Record<string, unknown>>>('admin_kyc_queue', {
    p_status: status,
    p_limit: 100,
  });
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    id: String(row.id),
    uid: String(row.uid),
    kind: String(row.kind),
    docUrls: Array.isArray(row.doc_urls) ? (row.doc_urls as string[]) : [],
    status: String(row.status),
    reason: String(row.reason ?? ''),
    submittedAt: String(row.submitted_at),
    waitingSeconds: num(row.waiting_seconds),
  }));
}

export async function decideKycSubmission(
  db: SupabaseClient,
  role: Role,
  input: { id: string; decision: 'approved' | 'rejected'; reason: string },
): Promise<KycDecisionResult> {
  if (role !== 'admin') throw forbidden('only an admin may decide a submission');

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('kyc_decide', {
      p_submission_id: input.id,
      p_decision: input.decision,
      p_reason: input.reason,
    }),
  );
  if (!result) throw conflict('the decision could not be saved');

  return {
    id: String(result.id),
    uid: String(result.uid),
    kind: String(result.kind),
    status: String(result.status),
    reason: String(result.reason ?? ''),
    documents: num(result.documents),
    stillPending: num(result.stillPending),
  };
}

/**
 * Decide many, and report the ones that could not be.
 *
 * The result's `failed` count is the number the panel must show: a bulk approve
 * that says "40 done" when three were refused is a lie an operator relies on.
 */
export async function bulkDecideKyc(
  db: SupabaseClient,
  role: Role,
  input: { ids: string[]; decision: 'approved' | 'rejected'; reason: string },
): Promise<BulkDecisionResult> {
  if (role !== 'admin') throw forbidden('only an admin may decide submissions');
  if (input.ids.length === 0) throw badRequest('nothing to decide');
  if (input.ids.length > 100) throw badRequest('decide at most 100 at a time');

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('kyc_bulk_decide', {
      p_ids: input.ids,
      p_decision: input.decision,
      p_reason: input.reason,
    }),
  );
  if (!result) throw conflict('the bulk decision could not be run');

  const results = Array.isArray(result.results)
    ? (result.results as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        uid: String(row.uid),
        kind: String(row.kind),
        status: String(row.status),
        reason: String(row.reason ?? ''),
        documents: num(row.documents),
        stillPending: num(row.stillPending),
      }))
    : [];

  const refusals = Array.isArray(result.refusals)
    ? (result.refusals as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        error: String(row.error ?? 'refused'),
        code: String(row.code ?? ''),
      }))
    : [];

  return {
    decision: String(result.decision ?? input.decision),
    approved: num(result.approved),
    failed: num(result.failed),
    results,
    refusals,
  };
}

/** Menu items that need a second look: a free item, or a price that just halved. */
export async function menuFlags(db: SupabaseClient, role: Role): Promise<MenuFlag[]> {
  if (role !== 'admin') throw forbidden('only an admin may read the menu queue');

  const rows = await db.rpc<Array<Record<string, unknown>>>('admin_menu_flags', { p_limit: 100 });
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    itemId: String(row.item_id),
    storeId: String(row.store_id),
    storeName: String(row.store_name ?? ''),
    name: String(row.name),
    pricePoisha: num(row.price_poisha),
    available: row.available === true,
    flag: row.flag === 'zero_price' ? 'zero_price' : 'big_change',
    detail: String(row.detail ?? ''),
    updatedAt: String(row.updated_at),
  }));
}

export async function unlistMenuItem(
  db: SupabaseClient,
  role: Role,
  input: { itemId: string; reason: string },
): Promise<{ id: string; available: boolean; reason: string; storeId: string }> {
  if (role !== 'admin') throw forbidden('only an admin may unlist an item');
  if (input.reason.trim().length < 8) {
    throw badRequest('unlisting an item needs a reason the vendor can act on');
  }

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('admin_unlist_item', {
      p_item_id: input.itemId,
      p_reason: input.reason.trim(),
    }),
  );
  if (!result) throw conflict('the item could not be unlisted');

  return {
    id: String(result.id),
    available: result.available === true,
    reason: String(result.reason ?? ''),
    storeId: String(result.storeId ?? ''),
  };
}
