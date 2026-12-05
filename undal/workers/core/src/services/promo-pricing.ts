/**
 * What a promotion takes off a basket — R44e, `0197`.
 *
 * Split out of `checkout.ts`, which prices a cart and had reached 709 lines against a
 * 700-line budget. The cut is by concern and it is a real one: this file answers **"how much
 * is this voucher worth"**, which is a question with one answer computed in the database, and
 * `checkout.ts` answers "what does this order cost", which is the identity that has to
 * balance to the poisha.
 *
 * Two ways in, one answer out:
 *
 *   * **`promoId`** is the old path: a screen that already knows the promotion. It stays
 *     because an installed APK still sends it.
 *   * **`promoCode`** is a voucher a customer typed off a poster. It is resolved at *this*
 *     store, so the same code at another shop is a different offer and not a discount.
 *
 * Both go through `0197`'s SQL. That is the point: `resolve_promo_code` and `promo_discount`
 * are the single implementation of what a voucher is worth, so the preview the customer taps
 * and the amount the order is charged cannot drift. The old TypeScript arithmetic survives
 * below only as the fallback for a database that has not yet had the migration applied, which
 * is a rollout window and not a second opinion.
 *
 * The vendor funds the discount: it comes off the subtotal, which is what commission and tax
 * are computed on, so Undal does not pay for a vendor's promotion.
 */
import { badRequest, businessRule, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

/** What `priceCheckout` needs to know: the poisha, and which promotion it came from. */
export interface AppliedDiscount {
  readonly poisha: number;
  readonly promoId: string | null;
}

/**
 * A Postgres refusal from `0197`, as the sentence the customer acts on.
 *
 * The codes are the same table every other service uses; it is local because `checkout.ts`
 * imports nothing from a sibling service and a shared helper for five lines is a coupling
 * that outlives its usefulness.
 */
function translatePromoError(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that offer is not for this shop');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'that code is not valid here');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that code is not valid');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw businessRule(message ?? 'that voucher cannot be used on this order');
  }
  throw error as Error;
}

/**
 * A promo, if it is real, in date, and for *this* store.
 *
 * Two ways in, one answer out — R44e, `0197`:
 *
 *   * **`promoId`** is the old path: a screen that already knows the promotion (the offer
 *     list used to hand out ids). It stays because an installed APK still sends it.
 *   * **`promoCode`** is a voucher a customer typed off a poster. It is resolved at *this*
 *     store, so the same code at another shop is a different offer and not a discount.
 *
 * Both paths go through `0197`'s SQL. That is the point: `resolve_promo_code` and
 * `promo_discount` are the single implementation of "how much is this worth", so the
 * preview the customer taps and the amount the order is charged cannot drift. The old
 * TypeScript arithmetic — `Math.round(subtotal * pct / 100)` — survives below only as the
 * fallback for a database that has not yet had the migration applied, which is a rollout
 * window and not a second opinion:
 *
 *     `resolve_promo_code` is missing → the code path is refused with a sentence rather
 *     than a 500, because a voucher that silently does nothing is a refund.
 *
 * The vendor funds the discount: it comes off the subtotal, which is what commission and
 * tax are computed on, so Undal does not pay for a vendor's promotion.
 */
export async function resolveDiscount(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  input: { readonly promoId?: string | null; readonly promoCode?: string | null },
  lines: readonly { qty: number; unitPricePoisha: number }[],
): Promise<AppliedDiscount> {
  const promoId = input.promoId ?? null;
  const promoCode = (input.promoCode ?? '').trim();
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPricePoisha, 0);

  if (promoId && promoCode) {
    // A client that sends both does not know which voucher it is holding, and picking one
    // would apply a discount the customer did not choose.
    throw businessRule('send the voucher code or the offer id, not both');
  }
  if (!promoId && !promoCode) return { poisha: 0, promoId: null };

  interface PromoRow {
    id: string;
    store_id: string;
    discount_pct: number | string;
    starts_at: string;
    ends_at: string;
    active: boolean;
    paused?: boolean;
    min_subtotal_poisha?: number | null;
    per_customer_limit?: number | null;
  }

  if (promoCode) {
    try {
      const resolved = await db.rpc<{ promoId: string; discountPoisha: number }>(
        'resolve_promo_code',
        {
          p_store: storeId,
          p_code: promoCode.toUpperCase(),
          p_customer: uid,
          p_subtotal: subtotal,
        },
      );
      if (!resolved) throw businessRule('that voucher is not valid here');
      return {
        poisha: Math.max(0, Number(resolved.discountPoisha) || 0),
        promoId: resolved.promoId ?? null,
      };
    } catch (error) {
      // A 404/PGRST202 here means the migration is not applied in this environment. Say so
      // rather than charging full price for a voucher the customer believes they used.
      if (/PGRST202|does not exist|schema cache/i.test(String(error))) {
        throw conflict('voucher codes are not available yet; use the offer list');
      }
      // `0197` raises `P0002` for an unknown code, `P0001` for every "not now" and `42501`
      // for one belonging to another shop. `SupabaseError` puts the body in `.detail`, so the
      // sentence has to be read from there — testing `.message` alone only ever sees
      // "supabase request failed (400)", which is what a customer would have been shown.
      translatePromoError(error);
    }
  }

  const { data } = await db.select<PromoRow[]>('undal_promos', {
    columns: 'id,store_id,discount_pct,starts_at,ends_at,active,paused,min_subtotal_poisha',
    filter: { id: `eq.${promoId}` },
    limit: 1,
  });
  const promo = data[0];
  if (!promo || !promo.active) throw notFound('no such offer');
  if (promo.store_id !== storeId) throw businessRule('that offer is for another store');
  if (promo.paused) throw conflict('this offer is paused');

  // `0197`: the database's own arithmetic, so the cap and the rounding are the same as the
  // preview the customer saw. A deployment without the function falls back to the compiled
  // formula, which is what R35 shipped.
  try {
    const poisha = await db.rpc<number>('promo_discount', {
      p_promo: promo.id,
      p_subtotal: subtotal,
    });
    return {
      poisha: Math.min(Math.max(0, Number(poisha) || 0), subtotal),
      promoId: promo.id,
    };
  } catch (error) {
    if (!/PGRST202|does not exist|schema cache/i.test(String(error))) throw error;
    // The rollout window: `promo_discount` not yet deployed.
    const now = Date.now();
    if (now < Date.parse(promo.starts_at)) throw conflict('this offer has not started yet');
    if (now >= Date.parse(promo.ends_at)) throw conflict('this offer has expired');
    const discount = Math.round((subtotal * Number(promo.discount_pct)) / 100);
    // Never more than the subtotal: an order that pays the customer is not a discount, and
    // `computeOrderEconomics` refuses a negative subtotal anyway.
    return { poisha: Math.min(discount, subtotal), promoId: promo.id };
  }
}

