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
import { badRequest, conflict, notFound, type SupabaseClient } from '@undal/shared-edge';
import { DEFAULT_MIN_ORDER_POISHA } from '@undal/shared-config';
import { computeOrderEconomics } from '@undal/shared-math';
import type { Cart, CartItemInput, CartLine } from '@undal/shared-types';
import { getStoreRow } from './store.js';

interface CartRow {
  id: string;
  customer_uid: string;
  store_id: string | null;
  updated_at: string;
}

interface CartItemRow {
  id: string;
  cart_id: string;
  item_id: string;
  qty: number;
  unit_price_poisha: number;
  /** The chosen option, or `null` for a single-price item (R34, 0177). */
  variant_id?: string | null;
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

async function menuLookup(db: SupabaseClient, itemIds: string[]): Promise<Map<string, MenuLookupRow>> {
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
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id',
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
  const store = await getStoreRow(db, cart.store_id);

  let stale = false;
  const lines: CartLine[] = items.map((item) => {
    const dish = menu.get(item.item_id);
    // A dish deleted from the menu mid-shop: keep the line, mark it unavailable,
    // and let the customer decide. Dropping it silently would change their total
    // with no explanation.
    const basePrice = dish?.price_poisha ?? item.unit_price_poisha;
    const available = dish?.available === true && dish.store_id === cart.store_id;

    // The option's name is shown beside the dish — "Kacchi Biryani · Full" — because a
    // customer comparing two lines of the same dish must be able to see which is which.
    const variant = item.variant_id == null ? undefined : variants.get(item.variant_id);

    // What this line *should* cost now: the base plus the chosen option's delta. Comparing
    // against the base alone would mark every line with a priced option as stale, on every
    // read, forever — a permanent "prices changed" banner that trains the customer to
    // ignore the one that matters.
    const price = variant === undefined ? basePrice : basePrice + variant.price_delta_poisha;
    if (!dish || !available || price !== item.unit_price_poisha) stale = true;

    return {
      itemId: item.item_id,
      name: dish?.name ?? '',
      imageUrl: dish?.image_url ?? '',
      qty: item.qty,
      unitPricePoisha: price,
      lineTotalPoisha: price * item.qty,
      available: available && (item.variant_id == null || variant?.available === true),
      ...(variant === undefined ? {} : { variantId: variant.id, variantName: variant.name }),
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

export interface SetItemResult {
  readonly cart: Cart;
}

/**
 * Add a dish, or change its quantity.
 *
 * `qty: 0` removes the line, which lets a stepper's "−" button be the same call
 * as "add". Anything else is a quantity.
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

  // Keyed on the item *and* the option: a half biryani and a full one are two lines, and
  // adding the same option twice is a quantity change on one line (R34).
  const { data: existing } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha,variant_id',
    filter: {
      cart_id: `eq.${cart.id}`,
      item_id: `eq.${input.itemId}`,
      ...(input.variantId === undefined
        ? { variant_id: 'is.null' }
        : { variant_id: `eq.${input.variantId}` }),
    },
    limit: 1,
  });

  if (input.qty <= 0) {
    if (existing[0]) {
      await db.delete('undal_cart_items', { id: `eq.${existing[0].id}` });
    }
  } else if (existing[0]) {
    await db.update(
      'undal_cart_items',
      { qty: input.qty },
      { id: `eq.${existing[0].id}` },
    );
  } else {
    await db.insert('undal_cart_items', {
      cart_id: cart.id,
      item_id: input.itemId,
      qty: input.qty,
      // Overwritten by the trigger with the menu's price plus the option's delta; sent so
      // the row is valid on a database where the trigger has not been applied yet (a
      // branch mid-migration). The trigger always wins.
      unit_price_poisha: dish.price_poisha,
      variant_id: input.variantId ?? null,
    });
  }

  // Touching the cart is what the TTL measures; without this a cart being filled
  // every day would look untouched and be purged.
  await db.update('undal_carts', { updated_at: new Date().toISOString() }, { id: `eq.${cart.id}` });

  return getCart(db, uid);
}

/** Empty the cart, and forget which store it was for. */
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
 * The cart contents as checkout needs them: price from the menu, right now.
 *
 * Separate from `getCart` because checkout must have *numbers*, not a display
 * model: it re-reads the menu through the same lookup and refuses a cart with an
 * unavailable line rather than quietly dropping it.
 */
export async function readCartForCheckout(
  db: SupabaseClient,
  uid: string,
): Promise<{ cart: CartRow; lines: Array<{ itemId: string; name: string; qty: number; unitPricePoisha: number }> }> {
  const { data: carts } = await db.select<CartRow[]>('undal_carts', {
    columns: 'id,customer_uid,store_id,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    limit: 1,
  });
  const cart = carts[0];
  if (!cart || !cart.store_id) throw badRequest('the cart is empty');

  const { data: items } = await db.select<CartItemRow[]>('undal_cart_items', {
    columns: 'id,cart_id,item_id,qty,unit_price_poisha',
    filter: { cart_id: `eq.${cart.id}` },
    order: 'id.asc',
    limit: 100,
  });
  if (items.length === 0) throw badRequest('the cart is empty');

  const menu = await menuLookup(db, [...new Set(items.map((item) => item.item_id))]);

  return {
    cart,
    lines: items.map((item) => {
      const dish = menu.get(item.item_id);
      if (!dish) throw conflict('an item in your cart is no longer on the menu');
      if (!dish.available) throw conflict(`${dish.name} is sold out`);
      if (dish.store_id !== cart.store_id) {
        throw conflict('an item in your cart is from another store');
      }
      return {
        itemId: item.item_id,
        name: dish.name,
        qty: item.qty,
        unitPricePoisha: dish.price_poisha,
      };
    }),
  };
}
