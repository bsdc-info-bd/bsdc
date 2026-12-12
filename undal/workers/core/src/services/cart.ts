/**
 * The cart.
 *
 * A cart is a *preference*: which dishes, how many. It is not an agreement about
 * money. Three rules follow from that, and every function here obeys them:
 *
 *   1. **The price is the menu's.** `unit_price_poisha` is written by a database
 *      trigger from `undal_menu_items`, never by the client (0161). If the vendor
 *      changes a price, the cart total changes on the next read and the customer
 *      is told (`stale: true`) rather than charged a number nobody saw.
 *   2. **The totals are computed here, on every read.** A stored total is a total
 *      that can go stale between two screens. `computeOrderEconomics` from
 *      `@undal/shared-math` is the only arithmetic, and it is the same function
 *      checkout uses, so the cart and the order cannot disagree.
 *   3. **One store per cart.** The trigger refuses a foreign item; this module
 *      checks first so the error is a sentence rather than a Postgres code.
 */
import { badRequest, businessRule, conflict, notFound, type SupabaseClient } from '@undal/shared-edge';
import { DEFAULT_MIN_ORDER_POISHA } from '@undal/shared-config';
import { computeOrderEconomics } from '@undal/shared-math';
import type { Cart, CartItemInput, CartLine } from '@undal/shared-types';
import { getStoreRow } from '@undal/shared-ops/store';

interface CartRow {
  id: string;
  customer_uid: string;
  store_id: string | null;
  updated_at: string;
}

export interface CartItemRow {
  id: string;
  cart_id: string;
  item_id: string;
  qty: number;
  unit_price_poisha: number;
  /** The headline option, derived by 0178 from the line's selections. */
  variant_id?: string | null;
  note?: string | null;
}

/** A chosen option on a line, joined to the names a screen shows (0178). */
interface SelectionRow {
  cart_item_id: string;
  variant_id: string;
  group_id: string;
  group_name: string;
  variant_name: string;
  price_delta_poisha: number;
  /** False once the vendor has taken the option off the menu (0178 keeps the row). */
  variant_available?: boolean;
  /** The group's and the option's menu positions: what makes the headline deterministic. */
  group_position: number;
  variant_position: number;
}

interface MenuLookupRow {
  id: string;
  store_id: string;
  name: string;
  image_url: string;
  price_poisha: number;
  available: boolean;
}

/**
 * The cart a customer sees before they have added anything.
 *
 * `blockedReason` is a sentence rather than `null`: a checkout button that is
 * disabled with no explanation is a button the customer taps twice, then
 * abandons. The reason comes from `checkoutBlocker`, so an empty cart and an
 * under-minimum cart are described by the same function.
 */
const EMPTY_CART: Cart = {
  storeId: null,
  storeName: '',
  lines: [],
  subtotalPoisha: 0,
  smallOrderFeePoisha: 0,
  deliveryFeePoisha: null,
  totalPoisha: null,
  stale: false,
  canCheckout: false,
  blockedReason: 'the cart is empty',
};

/**
 * The cart for this customer, created on first use.
 *
 * `select` then `insert` rather than an upsert: the unique index makes a
 * concurrent insert fail with 23505, and the retry below reads the row the other
 * request created. An upsert would need `on conflict do nothing returning`,
 * which PostgREST does not reliably return a row for.
 */
export async function getOrCreateCart(db: SupabaseClient, uid: string): Promise<CartRow> {
  const { data } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  if (data[0]) return data[0];

  const inserted = await db.insert<CartRow[]>('undal_carts', { customer_uid: uid });
  if (inserted[0]) return inserted[0];

  // Lost the race with another request. The row exists; read it.
  const { data: again } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  if (again[0]) return again[0];
  throw conflict('the cart could not be created');
}

export async function menuLookup(db: SupabaseClient, itemIds: string[]): Promise<Map<string, MenuLookupRow>> {
  if (itemIds.length === 0) return new Map();
  const { data } = await db.select<MenuLookupRow[]>('undal_menu_items', {
    columns: 'id,store_id,name,image_url,price_poisha,available',
    filter: { id: `in.(${itemIds.join(',')})` },
    limit: itemIds.length,
  });
  return new Map(data.map((row) => [row.id, row]));
}

/**
 * Read the cart, recomputed.
 *
 * `stale` is the honest part: it is true when a line's stored price no longer
 * matches the menu, or when an item is no longer available. The screen can then
 * say "the price of X changed" instead of silently charging a different total
 * than the one the customer was looking at when they tapped "checkout".
 */
export async function getCart(db: SupabaseClient, uid: string): Promise<Cart> {
  const { data: carts } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  const cart = carts[0];
  if (!cart || !cart.store_id) return EMPTY_CART;

  const { data: items } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id,note',
    filter: { cart_id: `eq.${cart.id}` },
    order: 'id.asc',
    limit: 100,
  });
  if (items.length === 0) {
    return { ...EMPTY_CART, storeId: cart.store_id };
  }

  const menu = await menuLookup(db, [...new Set(items.map((item) => item.item_id))]);
  const variants = await variantLookup(
    db,
    // `!= null` and not `!== null`: a PostgREST row that omits the column because a
    // branch is mid-migration is *absent*, not null, and both mean "no option chosen".
    items.map((item) => item.variant_id).filter((id): id is string => id != null),
  );
  const selections = await selectionLookup(db, items.map((item) => item.id));
  const store = await getStoreRow(db, cart.store_id);

  let stale = false;
  const lines: CartLine[] = items.map((item) => {
    const dish = menu.get(item.item_id);
    // A dish deleted from the menu mid-shop: keep the line, mark it unavailable,
    // and let the customer decide. Dropping it silently would change their total
    // with no explanation.
    const basePrice = dish?.price_poisha ?? item.unit_price_poisha;
    const available = dish?.available === true && dish.store_id === cart.store_id;

    // Every choice on the line, cheapest-first by group position, with its delta. This is
    // the authoritative "what did I order": the headline `variant_id` is only a label.
    const chosen = selections.get(item.id) ?? [];

    // The option's name is shown beside the dish — "Kacchi Biryani · Full" — because a
    // customer comparing two lines of the same dish must be able to see which is which.
    const headline =
      chosen.length > 0
        ? { id: chosen[0]!.variant_id, name: chosen[0]!.variant_name }
        : (item.variant_id == null
            ? undefined
            : (() => {
                const held = variants.get(item.variant_id);
                return held === undefined ? undefined : { id: held.id, name: held.name };
              })());

    // What this line *should* cost now: the base plus **every** chosen delta. Comparing
    // against the base alone marks every line with a priced option stale, on every read,
    // forever — a permanent "prices changed" banner that trains the customer to ignore the
    // one that matters.
    // A line written before 0178 (or by an older client, mid-deploy) has only the headline
    // `variant_id` and no selection rows. Its delta still applies — a cart that suddenly
    // drops a size's surcharge because a migration landed is the worst kind of refund.
    const legacyDelta =
      chosen.length === 0 && item.variant_id != null
        ? (variants.get(item.variant_id)?.price_delta_poisha ?? 0)
        : 0;
    const deltaSum = chosen.reduce((sum, row) => sum + row.price_delta_poisha, 0) + legacyDelta;
    const price = basePrice + deltaSum;
    if (!dish || !available || price !== item.unit_price_poisha) stale = true;

    // A line is available only if the dish and *all* of its options still are. One sold-out
    // second group (the borhani) is enough to make the line unorderable, and hiding that
    // behind the headline option's `available` is how a customer reaches checkout and is
    // refused there.
    const optionAvailable = chosen.every((row) => row.variant_available !== false);
    const headlineAvailable =
      chosen.length > 0 || headline === undefined || variants.get(headline.id)?.available !== false;

    return {
      itemId: item.item_id,
      name: dish?.name ?? '',
      imageUrl: dish?.image_url ?? '',
      qty: item.qty,
      unitPricePoisha: price,
      lineTotalPoisha: price * item.qty,
      available: available && optionAvailable && headlineAvailable,
      ...(headline === undefined
        ? {}
        : { variantId: headline.id, variantName: headline.name }),
      selections: chosen.map((row) => ({
        groupId: row.group_id,
        groupName: row.group_name,
        variantId: row.variant_id,
        variantName: row.variant_name,
        priceDeltaPoisha: row.price_delta_poisha,
      })),
      note: item.note ?? null,
      lineId: item.id,
    };
  });

  // A required group with no option chosen means the cart cannot be priced, and the
  // sentence names the group — "Choose a portion before checking out" is actionable where
  // "cart incomplete" is not. `undal.cart_missing_choices` is the same rule in SQL and
  // checkout calls it too; this copy is what the cart screen can show immediately.
  const missing = await missingChoices(
    db,
    cart.id,
    [...new Set(items.map((item) => item.item_id))],
  );

  const buyable = lines.filter((line) => line.available);
  const economics =
    buyable.length === 0
      ? null
      : computeOrderEconomics({
          lines: buyable.map((line) => ({ qty: line.qty, unitPricePoisha: line.unitPricePoisha })),
          // The delivery fee needs a destination, which the cart does not have
          // until checkout names an address. `null` is returned rather than 0:
          // showing "delivery: free" and then charging is the worst option.
          deliveryFeePoisha: 0,
        });

  const subtotal = economics?.subtotalPoisha ?? 0;
  const blockedReason = checkoutBlocker({
    lines,
    storeStatus: store.status,
    subtotalPoisha: subtotal,
  });

  return {
    storeId: cart.store_id,
    storeName: store.name,
    lines,
    subtotalPoisha: subtotal,
    smallOrderFeePoisha: economics?.smallOrderFeePoisha ?? 0,
    deliveryFeePoisha: null,
    totalPoisha: null,
    stale,
    canCheckout: blockedReason === null && missing === null,
    blockedReason: blockedReason ?? missing,
  };
}

/**
 * The first required group this cart has not answered, as a sentence — or `null`.
 *
 * Calls the database function rather than re-deriving the rule in TypeScript: the function
 * is what checkout enforces, and two implementations of "is this cart complete" is how a
 * cart shows `canCheckout: true` and then gets a 422.
 */
async function missingChoices(
  db: SupabaseClient,
  cartId: string,
  itemIds: string[],
): Promise<string | null> {
  if (itemIds.length === 0) return null;
  // A cart with no line that belongs to a group cannot be missing a choice, so most carts
  // need no round trip at all — and that matters: this runs on every cart read, and a
  // cart read is the most frequent authenticated request in the app.
  const { data: grouped } = await db.select<Array<{ item_id: string }>>(
    'undal_menu_variant_groups',
    {
      columns: 'item_id',
      filter: { item_id: `in.(${itemIds.join(',')})` },
      limit: 1,
    },
  );
  if (grouped.length === 0) return null;

  const rows = await db.rpc<Array<{ item_id: string; group_id: string; group_name: string }>>(
    'cart_missing_choices',
    { p_cart: cartId },
  );
  const first = rows?.[0];
  if (!first) return null;
  return `Choose a ${first.group_name.toLowerCase()} before checking out.`;
}

/**
 * Every chosen option of these lines, in one read.
 *
 * One query for the whole cart rather than one per line: a cart of ten dishes would
 * otherwise be ten round trips to Singapore before the screen could draw. Rows come back
 * ordered by group position, which is what makes `chosen[0]` a stable headline label.
 */
export async function selectionLookup(
  db: SupabaseClient,
  lineIds: string[],
): Promise<Map<string, SelectionRow[]>> {
  const map = new Map<string, SelectionRow[]>();
  if (lineIds.length === 0) return map;

  const { data } = await db.select<Array<SelectionRow & {
    group: { name: string; position: number } | { name: string; position: number }[] | null;
    variant: { name: string; available: boolean; position: number } | null;
  }>>('undal_cart_item_selections', {
    // Embedding the ids *and* the names in one request: PostgREST follows the foreign
    // keys to the group and the option, so the cart screen needs no second lookup.
    columns:
      'cart_item_id,variant_id,group_id,variant:undal_menu_variants(id,name,available,position),group:undal_menu_variant_groups(name,position)',
    filter: { cart_item_id: `in.(${lineIds.join(',')})` },
    limit: lineIds.length * 12,
  });

  for (const row of data) {
    // PostgREST types a to-one embed as an object, but an ambiguous relationship comes
    // back as a one-element array. Handling both keeps a rename in a future migration
    // from crashing the cart rather than degrading the label.
    const group = Array.isArray(row.group) ? row.group[0] : row.group;
    const variant = row.variant;
    const list = map.get(row.cart_item_id) ?? [];
    list.push({
      cart_item_id: row.cart_item_id,
      variant_id: row.variant_id,
      group_id: row.group_id,
      group_name: group?.name ?? '',
      variant_name: variant?.name ?? '',
      price_delta_poisha: row.price_delta_poisha,
      variant_available: variant?.available,
      group_position: group?.position ?? 0,
      variant_position: variant?.position ?? 0,
    });
    map.set(row.cart_item_id, list);
  }

  // Ordered the way the vendor arranged the menu, tie-broken by the option's own position:
  // `chosen[0]` is then a stable headline ("Kacchi Biryani · Full") across reads, which is
  // what a cart row label and a kitchen ticket both need.
  for (const list of map.values()) {
    list.sort((a, b) => a.group_position - b.group_position || a.variant_position - b.variant_position);
  }
  return map;
}

/** The options held by a cart's lines, in one read. */
async function variantLookup(
  db: SupabaseClient,
  ids: string[],
): Promise<Map<string, { id: string; name: string; price_delta_poisha: number; available: boolean }>> {
  const map = new Map<string, { id: string; name: string; price_delta_poisha: number; available: boolean }>();
  if (ids.length === 0) return map;
  const { data } = await db.select<Array<{
    id: string;
    name: string;
    price_delta_poisha: number;
    available: boolean;
  }>>('undal_menu_variants', {
    columns: 'id,name,price_delta_poisha,available',
    filter: { id: `in.(${[...new Set(ids)].join(',')})` },
    limit: ids.length,
  });
  for (const row of data) map.set(row.id, row);
  return map;
}

/**
 * Why this cart cannot be checked out, in a sentence — or `null`.
 *
 * Returned with the cart rather than thrown, because "you cannot check out" is a
 * state the checkout screen must render, not an error it must catch. The same
 * function is called by checkout itself, so the button and the endpoint agree.
 */
export function checkoutBlocker(input: {
  lines: readonly CartLine[];
  storeStatus: string;
  subtotalPoisha: number;
}): string | null {
  if (input.lines.length === 0) return 'the cart is empty';
  if (input.lines.some((line) => !line.available)) {
    return 'remove the items that are no longer available';
  }
  if (input.storeStatus !== 'approved') return 'this store is not taking orders right now';
  if (input.subtotalPoisha < DEFAULT_MIN_ORDER_POISHA) {
    const short = DEFAULT_MIN_ORDER_POISHA - input.subtotalPoisha;
    return `add ${Math.ceil(short / 100)} taka more to reach the minimum order`;
  }
  return null;
}

export async function clearCart(db: SupabaseClient, uid: string): Promise<Cart> {
  const { data } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  const cart = data[0];
  if (!cart) return EMPTY_CART;

  await db.delete('undal_cart_items', { cart_id: `eq.${cart.id}` });
  // Order matters: `store_id` may only be cleared once the lines are gone, which
  // is exactly what the store guard enforces.
  await db.update('undal_carts', { store_id: null }, { id: `eq.${cart.id}` });
  return EMPTY_CART;
}

/**
 * One line as checkout needs it: numbers, choices, and a note.
 *
 * `selections` is what the order's own line snapshots, so a customer who chose a borhani
 * finds it on the receipt rather than only in the price.
 */
export interface CheckoutLine {
  readonly itemId: string;
  readonly lineId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPricePoisha: number;
  readonly selections: ReadonlyArray<{
    groupId: string;
    groupName: string;
    variantId: string;
    variantName: string;
    priceDeltaPoisha: number;
  }>;
  readonly note: string | null;
}

/**
 * The cart contents as checkout needs them: numbers, right now.
 *
 * Separate from `getCart` because checkout must have *money*, not a display model, and
 * because it must refuse rather than annotate: a cart whose required choice is missing, or
 * whose chosen option has been taken off the menu, throws here — before the order exists —
 * instead of producing an order the kitchen cannot cook.
 *
 * The price is the **stored** `unit_price_poisha`, and that is deliberate: the database's
 * trigger and `reprice_cart_line` wrote it, the client never did, and it was computed at the
 * moment the line's options were frozen. Recomputing from the menu here would silently
 * charge today's price for a choice the customer made yesterday, and R35's whole point is
 * that a line's price is the sum of the options it actually carries.
 */
export async function readCartForCheckout(
  db: SupabaseClient,
  uid: string,
): Promise<{ cart: CartRow; lines: CheckoutLine[] }> {
  const { data: carts } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  const cart = carts[0];
  if (!cart || !cart.store_id) throw badRequest('the cart is empty');

  const { data: items } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id,note',
    filter: { cart_id: `eq.${cart.id}` },
    order: 'id.asc',
    limit: 100,
  });
  if (items.length === 0) throw badRequest('the cart is empty');

  const menu = await menuLookup(db, [...new Set(items.map((item) => item.item_id))]);
  const selections = await selectionLookup(db, items.map((item) => item.id));

  // The required-choice rule, once, in the database's own words. Checkout is the last place
  // a cart can be refused for free; after this an order exists and a rider is dispatched.
  const missing = await missingChoices(db, cart.id, [...new Set(items.map((item) => item.item_id))]);
  if (missing !== null) throw businessRule(missing);

  return {
    cart,
    lines: items.map((item) => {
      const dish = menu.get(item.item_id);
      if (!dish) throw conflict('an item in your cart is no longer on the menu');
      if (!dish.available) throw conflict(`${dish.name} is sold out`);
      if (dish.store_id !== cart.store_id) {
        throw conflict('an item in your cart is from another store');
      }

      const chosen = selections.get(item.id) ?? [];
      // An option taken off the menu after it was chosen: the line cannot be cooked as
      // ordered, so the customer is told which one rather than given the base dish.
      const gone = chosen.find((row) => row.variant_available === false);
      if (gone) throw conflict(`${gone.variant_name} is sold out — choose another option`);

      return {
        itemId: item.item_id,
        lineId: item.id,
        name: dish.name,
        qty: item.qty,
        unitPricePoisha: item.unit_price_poisha,
        selections: chosen.map((row) => ({
          groupId: row.group_id,
          groupName: row.group_name,
          variantId: row.variant_id,
          variantName: row.variant_name,
          priceDeltaPoisha: row.price_delta_poisha,
        })),
        note: item.note ?? null,
      };
    }),
  };
}

