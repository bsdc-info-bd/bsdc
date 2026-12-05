/**
 * Writing a cart line: the one place a basket changes.
 *
 * Split out of `cart.ts` in R35, by concern: `cart.ts` **reads** (the cart as a basket, the
 * cart as checkout money, the lookups both need), while this module **writes** — add, change
 * a quantity, remove, note. The split is not cosmetic. A read is called on every screen; a
 * write is called on a tap, must be idempotent about what it finds, and is the only path
 * that can make a cart wrong.
 *
 * ### The rule that shapes this file
 *
 * A line is identified by its **whole choice**, not by its item and not by one option id.
 * A half biryani and a full one are two lines; a half biryani with a borhani and a half
 * biryani without one are also two lines, because the customer ordered two different
 * things. `lineKey` is that identity, and finding the existing line with it is what makes
 * "+1" hit the row the customer meant.
 *
 * ### What the database still owns
 *
 * The price. `resolveSelections` refuses what 0178 refuses — a foreign option, a sold-out
 * one, two options of one group — but it refuses *earlier*, with a sentence a screen can
 * show. The numbers come from `undal.reprice_cart_line`, which is called once per write and
 * is the same function the guard trigger uses.
 */
import { badRequest, conflict, notFound, type SupabaseClient } from '@undal/shared-edge';
import type { Cart, CartItemInput } from '@undal/shared-types';
import {
  getCart,
  getOrCreateCart,
  menuLookup,
  selectionLookup,
  type CartItemRow,
} from './cart.js';

export interface SetItemResult {
  readonly cart: Cart;
}

/**
 * One chosen option, resolved against the menu.
 *
 * Returning the resolved row rather than the input is what lets the service refuse a
 * mismatched pair (group A, option of group B) before anything is written, and lets the
 * line be keyed on its *whole* choice rather than on whatever id the client happened to
 * put in `variantId`.
 */
interface ResolvedSelection {
  readonly groupId: string;
  readonly groupPosition: number;
  readonly variantId: string;
  readonly variantName: string;
  readonly priceDeltaPoisha: number;
}

interface VariantRelationRow {
  id: string;
  name: string;
  price_delta_poisha: number;
  available: boolean;
  position: number;
  group_id: string;
  group: { id: string; name: string; item_id: string; position: number; required: boolean } | null;
}

/**
 * Resolve a line's selections against the menu, refusing anything the database would.
 *
 * The database is still the authority — 0178's `reprice_cart_line` refuses a foreign or
 * sold-out option too — but a refusal here carries a sentence, and a sentence is what a
 * screen can show. Order is by group position so the headline option is deterministic.
 */
async function resolveSelections(
  db: SupabaseClient,
  itemId: string,
  input: CartItemInput,
): Promise<ResolvedSelection[]> {
  const asked =
    input.selections ??
    (input.variantId === undefined ? [] : [{ groupId: '', variantId: input.variantId }]);
  if (asked.length === 0) return [];

  const ids = [...new Set(asked.map((entry) => entry.variantId))];
  const { data } = await db.select<VariantRelationRow[]>('undal_menu_variants', {
    columns: 'id,name,price_delta_poisha,available,position,group_id,group:undal_menu_variant_groups(id,name,item_id,position,required)',
    filter: { id: `in.(${ids.join(',')})` },
    limit: ids.length,
  });
  const byId = new Map(data.map((row) => [row.id, row]));

  const resolved: ResolvedSelection[] = [];
  const seenGroups = new Set<string>();
  for (const entry of asked) {
    const row = byId.get(entry.variantId);
    if (!row || !row.group) throw badRequest('a chosen option is no longer on the menu');
    if (row.group.item_id !== itemId) throw badRequest('that option belongs to another dish');
    if (!row.available) throw conflict(`${row.name} is sold out`);
    if (seenGroups.has(row.group_id)) {
      // The database's unique (cart_item_id, group_id) would refuse this with a 23505
      // that says nothing a screen can show. One option per group is the rule; say it.
      throw badRequest(`choose one ${row.group.name.toLowerCase()}, not two`);
    }
    seenGroups.add(row.group_id);
    resolved.push({
      groupId: row.group_id,
      groupPosition: row.group.position,
      variantId: row.id,
      variantName: row.name,
      priceDeltaPoisha: row.price_delta_poisha,
    });
  }

  return resolved.sort((a, b) => a.groupPosition - b.groupPosition);
}

/**
 * The key a line is identified by: the item and its whole choice.
 *
 * A half biryani and a full one are two lines; a half biryani with a borhani and a half
 * biryani without one are also two lines, because the customer ordered two different
 * things. Sorted, so the same choice in a different tap order is the same line.
 */
function lineKey(itemId: string, selections: readonly ResolvedSelection[]): string {
  const ids = selections.map((entry) => entry.variantId).sort();
  return ids.length === 0 ? `${itemId}#` : `${itemId}#${ids.join('+')}`;
}

/**
 * Add a dish, or change its quantity.
 *
 * `qty: 0` removes the line, which lets a stepper's "−" button be the same call as "add".
 * When `note` is sent it replaces the line's note; when it is absent the note is kept,
 * because a customer changing a quantity did not mean to delete "no onions".
 */
export async function setCartItem(
  db: SupabaseClient,
  uid: string,
  input: CartItemInput,
): Promise<Cart> {
  const cart = await getOrCreateCart(db, uid);

  const menu = await menuLookup(db, [input.itemId]);
  const dish = menu.get(input.itemId);
  if (!dish) throw notFound('no such menu item');

  // Checked here as well as in the trigger: this is the version that produces a
  // message a screen can show, and the trigger is the one that cannot be
  // bypassed. Both are needed; neither is redundant.
  if (cart.store_id && dish.store_id !== cart.store_id) {
    throw conflict('that item is from another store. Clear the cart to switch.');
  }
  if (!dish.available) throw conflict('that item is sold out');

  const selections = await resolveSelections(db, input.itemId, input);

  // Which line this call is about. With selections the key is the whole choice; without
  // them it is the item alone, which is what a single-price dish means. The search is over
  // the cart's lines rather than a PostgREST filter, because the identity is a set of ids
  // and PostgREST cannot express "these three and no others" in one filter.
  const { data: lines } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id,note',
    filter: { cart_id: `eq.${cart.id}` },
    limit: 100,
  });
  const existingSelections = await selectionLookup(db, lines.map((line) => line.id));
  const wanted = lineKey(input.itemId, selections);
  const existing = lines.find(
    (line) =>
      lineKey(
        line.item_id,
        (existingSelections.get(line.id) ?? []).map((row) => ({
          groupId: row.group_id,
          groupPosition: 0,
          variantId: row.variant_id,
          variantName: row.variant_name,
          priceDeltaPoisha: row.price_delta_poisha,
        })),
      ) === wanted,
  );

  if (input.qty <= 0) {
    if (existing) await db.delete('undal_cart_items', { id: `eq.${existing.id}` });
    await db.update('undal_carts', { updated_at: new Date().toISOString() }, { id: `eq.${cart.id}` });
    return getCart(db, uid);
  }

  // The note is only written when the caller mentions it: `undefined` means "leave the
  // line's note alone", `null` means "clear it". Collapsing the two would make a quantity
  // change silently drop a customer's instruction to the kitchen.
  const notePatch =
    input.note === undefined ? {} : { note: input.note === null || input.note === '' ? null : input.note };

  let lineId: string;
  if (existing) {
    lineId = existing.id;
    await db.update(
      'undal_cart_items',
      { qty: input.qty, ...notePatch },
      { id: `eq.${existing.id}` },
    );
  } else {
    const inserted = await db.insert<CartItemRow[]>('undal_cart_items', {
      cart_id: cart.id,
      item_id: input.itemId,
      qty: input.qty,
      // Overwritten by 0178's re-price below, and by the trigger on any update. Sent so the
      // row is valid on a database where 0178 has not been applied yet (a branch
      // mid-migration): the worst case there is a line priced at the base.
      unit_price_poisha: dish.price_poisha,
      variant_id: selections[0]?.variantId ?? null,
      ...notePatch,
    });
    const row = Array.isArray(inserted) ? inserted[0] : undefined;
    if (!row?.id) throw conflict('the cart did not accept that item');
    lineId = row.id;
  }

  // Selections are replaced wholesale, because a line's choice *is* its identity: the line
  // this call matched was found by that choice, so there is nothing to patch selectively.
  if (selections.length > 0) {
    await db.delete('undal_cart_item_selections', { cart_item_id: `eq.${lineId}` });
    await db.insert('undal_cart_item_selections', selections.map((entry) => ({
      cart_item_id: lineId,
      group_id: entry.groupId,
      variant_id: entry.variantId,
      price_delta_poisha: entry.priceDeltaPoisha,
    })));
  } else {
    await db.delete('undal_cart_item_selections', { cart_item_id: `eq.${lineId}` });
  }

  // The price and the headline label come from one function, so a line can never show a
  // "Full" label it is not being charged for.
  await db.rpc<number>('reprice_cart_line', { p_line: lineId });

  // Touching the cart is what the TTL measures; without this a cart being filled
  // every day would look untouched and be purged.
  await db.update('undal_carts', { updated_at: new Date().toISOString() }, { id: `eq.${cart.id}` });

  return getCart(db, uid);
}

/** Set (or clear) one line's note to the kitchen, without touching its quantity. */
export async function setLineNote(
  db: SupabaseClient,
  uid: string,
  lineId: string,
  note: string | null,
): Promise<Cart> {
  const cart = await getOrCreateCart(db, uid);
  const { data: lines } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id,note',
    filter: { id: `eq.${lineId}`, cart_id: `eq.${cart.id}` },
    limit: 1,
  });
  if (!lines[0]) throw notFound('no such cart line');

  const trimmed = note?.trim() ?? '';
  await db.update(
    'undal_cart_items',
    { note: trimmed === '' ? null : trimmed },
    { id: `eq.${lineId}` },
  );
  await db.update('undal_carts', { updated_at: new Date().toISOString() }, { id: `eq.${cart.id}` });
  return getCart(db, uid);
}

/** Empty the cart, and forget which store it was for. */
