/**
 * A cart line's *whole* choice — Response 35.
 *
 * `cart.test.ts` covers the cart as a basket: one store, a total, a blocker, and a line
 * that is one dish with one option. This file covers the thing R34 could not express: a
 * dish with two groups (a portion *and* a drink), whose price is the sum of both and whose
 * label is derived from the first. Every case here is a way that could regress — a total
 * that drops the drink, a label that names the wrong group, an archive guard that only
 * protects the headline.
 *
 * Split from `cart.test.ts` at the point where the subject changes from "the basket" to
 * "one line's configuration" — and, not incidentally, to stay inside the 700-line budget.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { getCart, readCartForCheckout } from '../src/services/cart.js';
import { setCartItem, setLineNote } from '../src/services/cart-write.js';

const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const STORE = '11111111-1111-4111-8111-111111111111';
const CART = '33333333-3333-4333-8333-333333333333';
const TEHARI = '44444444-4444-4444-8444-444444444444';
const BORHANI = '55555555-5555-4555-8555-555555555555';
const UID = 'cust-1';

interface Stub {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({
        method,
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );

afterEach(() => vi.unstubAllGlobals());

const storeRow = () => ({
  id: STORE,
  owner_uid: 'vend-1',
  type: 'restaurant',
  status: 'approved',
  name: 'Rahman Kitchen',
  description: '',
  logo_url: '',
  cover_url: '',
  lat: 24.8949,
  lng: 91.8687,
  address: 'Zindabazar',
  area: 'Zindabazar',
  min_order_poisha: 5000,
  prep_minutes: 20,
  created_at: '2026-01-01T00:00:00Z',
});

const dish = (id: string, price: number) => ({
  id,
  store_id: STORE,
  name: 'Tehari',
  image_url: '',
  price_poisha: price,
  available: true,
});

describe('cart lines with more than one group', () => {
  const FULL = '77777777-7777-4777-8777-777777777777';
  const BORHANI = '88888888-8888-4888-8888-888888888888';
  const PORTION = '99999999-9999-4999-8999-999999999999';
  const DRINK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  /** A selection row as the cart reads it, joined to its group and option names. */
  const selection = (
    lineId: string,
    group: { id: string; name: string },
    variant: { id: string; name: string; delta: number; available?: boolean },
  ) => ({
    cart_item_id: lineId,
    variant_id: variant.id,
    group_id: group.id,
    price_delta_poisha: variant.delta,
    group: { name: group.name, position: 0 },
    variant: { name: variant.name, available: variant.available ?? true, position: 0 },
  });

  const twoGroupStubs = (linePrice: number) => [
    { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
    {
      match: /undal_cart_items/,
      body: [
        {
          id: 'line-1',
          cart_id: CART,
          item_id: TEHARI,
          qty: 2,
          unit_price_poisha: linePrice,
          variant_id: FULL,
          note: 'no onions',
        },
      ],
    },
    { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
    {
      match: /undal_cart_item_selections/,
      body: [
        selection('line-1', { id: PORTION, name: 'Portion' }, { id: FULL, name: 'Full', delta: 6000 }),
        selection('line-1', { id: DRINK, name: 'Drink' }, { id: BORHANI, name: 'Borhani', delta: 3000 }),
      ],
    },
    { match: /undal_menu_variants/, body: [] },
    { match: /undal_menu_variant_groups/, body: [] },
    { match: /undal_stores\?/, body: [storeRow()] },
  ];

  it('sums every chosen option, so the borhani is in the price and in the label', async () => {
    // 16000 + 6000 (full) + 3000 (borhani) = 25000, and the line is *not* stale: the
    // comparison uses the same sum the price came from.
    stub(twoGroupStubs(25000));

    const cart = await getCart(db(), UID);
    expect(cart.lines[0]!.unitPricePoisha).toBe(25000);
    expect(cart.stale).toBe(false);
    expect(cart.lines[0]!.selections.map((entry) => entry.variantName)).toEqual(['Full', 'Borhani']);
    expect(cart.lines[0]!.variantName).toBe('Full');
    expect(cart.lines[0]!.note).toBe('no onions');
    expect(cart.lines[0]!.lineId).toBe('line-1');
  });

  it('marks the line unavailable when the *second* option is off the menu', async () => {
    // The headline is fine; the borhani is gone. A cart that only checked the headline
    // would let this through to checkout and refuse it there, with the rider already sent.
    const stubs = twoGroupStubs(25000);
    stubs[3] = {
      match: /undal_cart_item_selections/,
      body: [
        selection('line-1', { id: PORTION, name: 'Portion' }, { id: FULL, name: 'Full', delta: 6000 }),
        selection('line-1', { id: DRINK, name: 'Drink' }, {
          id: BORHANI,
          name: 'Borhani',
          delta: 3000,
          available: false,
        }),
      ],
    };
    stub(stubs);

    const cart = await getCart(db(), UID);
    expect(cart.lines[0]!.available).toBe(false);
    expect(cart.canCheckout).toBe(false);
    expect(cart.blockedReason).toMatch(/no longer available/i);
  });

  it('keeps a pre-0178 line priced at its option, not at the base', async () => {
    // A line with a `variant_id` and no selection rows is a cart written before 0178 or by
    // an older client. Dropping the surcharge because a migration landed is a refund the
    // customer did not ask for.
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 22000, variant_id: FULL }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_cart_item_selections/, body: [] },
      { match: /undal_menu_variants/, body: [{ id: FULL, name: 'Full', price_delta_poisha: 6000, available: true }] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    expect(cart.lines[0]!.unitPricePoisha).toBe(22000);
    expect(cart.stale).toBe(false);
  });

  it('sends the whole choice to checkout, so the receipt can name both options', async () => {
    stub([
      ...twoGroupStubs(25000).slice(0, 3),
      {
        match: /undal_cart_item_selections/,
        body: [
          selection('line-1', { id: PORTION, name: 'Portion' }, { id: FULL, name: 'Full', delta: 6000 }),
          selection('line-1', { id: DRINK, name: 'Drink' }, { id: BORHANI, name: 'Borhani', delta: 3000 }),
        ],
      },
    ]);
    const { lines } = await readCartForCheckout(db(), UID);
    expect(lines[0]!.selections).toHaveLength(2);
    expect(lines[0]!.unitPricePoisha).toBe(25000);
  });

  it('refuses at checkout when the chosen second option is sold out', async () => {
    stub([
      ...twoGroupStubs(25000).slice(0, 3),
      {
        match: /undal_cart_item_selections/,
        body: [
          selection('line-1', { id: PORTION, name: 'Portion' }, { id: FULL, name: 'Full', delta: 6000 }),
          selection('line-1', { id: DRINK, name: 'Drink' }, {
            id: BORHANI,
            name: 'Borhani',
            delta: 3000,
            available: false,
          }),
        ],
      },
    ]);
    await expect(readCartForCheckout(db(), UID)).rejects.toThrow(/Borhani is sold out/i);
  });

  it('refuses at checkout while a required group is unanswered, before any order exists', async () => {
    stub([
      ...twoGroupStubs(25000).slice(0, 3),
      { match: /undal_cart_item_selections/, body: [] },
      { match: /undal_menu_variant_groups/, body: [{ item_id: TEHARI }] },
      { match: /cart_missing_choices/, body: [{ item_id: TEHARI, group_id: PORTION, group_name: 'Portion' }] },
    ]);
    await expect(readCartForCheckout(db(), UID)).rejects.toThrow(/choose a portion/i);
  });
});

describe('setCartItem with selections', () => {
  const PORTION = '99999999-9999-4999-8999-999999999999';
  const DRINK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const FULL = '77777777-7777-4777-8777-777777777777';
  const HALF = '66666666-6666-4666-8666-666666666666';
  const BORHANI = '88888888-8888-4888-8888-888888888888';

  const variant = (id: string, name: string, delta: number, group: unknown, available = true) => ({
    id,
    name,
    price_delta_poisha: delta,
    available,
    position: 0,
    group_id: (group as { id: string }).id,
    group,
  });

  const portionGroup = { id: PORTION, name: 'Portion', item_id: TEHARI, position: 0, required: true };
  const drinkGroup = { id: DRINK, name: 'Drink', item_id: TEHARI, position: 1, required: false };

  const writeStubs = (lines: unknown[], selections: unknown[]): Stub[] => [
    { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
    // The row the insert "returns": `return=representation` means the caller reads the id
    // it must then attach selections to.
    {
      method: 'POST',
      match: /undal_cart_items$/,
      body: [{ id: 'line-new', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 16000 }],
    },
    { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
    { match: /undal_cart_items\?/, body: lines },
    { match: /undal_cart_item_selections/, body: selections },
    {
      match: /undal_menu_variants/,
      body: [
        variant(FULL, 'Full', 6000, portionGroup),
        variant(HALF, 'Half', 0, portionGroup),
        variant(BORHANI, 'Borhani', 3000, drinkGroup),
      ],
    },
    { match: /reprice_cart_line/, body: 25000 },
    { match: /undal_stores\?/, body: [storeRow()] },
  ];

  it('stores both choices and asks the database to re-price the line', async () => {
    stub(writeStubs([], []));

    await setCartItem(db(), UID, {
      itemId: TEHARI,
      qty: 1,
      selections: [
        { groupId: PORTION, variantId: FULL },
        { groupId: DRINK, variantId: BORHANI },
      ],
      note: 'no onions',
    });

    const inserted = requests.find(
      (entry) => entry.method === 'POST' && entry.url.includes('undal_cart_item_selections'),
    );
    expect(inserted).toBeDefined();
    expect(Array.isArray(inserted!.body)).toBe(true);
    expect((inserted!.body as unknown[]).length).toBe(2);

    // The price is written by the database, not by this call: the service asks for it.
    expect(requests.some((entry) => entry.url.includes('rpc/reprice_cart_line'))).toBe(true);

    const line = requests.find(
      (entry) => entry.method === 'POST' && entry.url.includes('undal_cart_items'),
    );
    expect((line!.body as Record<string, unknown>).note).toBe('no onions');
  });

  it('refuses two options of one group, naming the group', async () => {
    stub(writeStubs([], []));

    // The database's unique constraint would say 23505, which no screen can show.
    await expect(
      setCartItem(db(), UID, {
        itemId: TEHARI,
        qty: 1,
        selections: [
          { groupId: PORTION, variantId: FULL },
          { groupId: PORTION, variantId: HALF },
        ],
      }),
    ).rejects.toThrow(/choose one portion, not two/i);
  });

  it('refuses an option belonging to another dish', async () => {
    const foreign = { id: PORTION, name: 'Portion', item_id: BORHANI, position: 0, required: true };
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      {
        match: /undal_menu_variants/,
        body: [variant(FULL, 'Full', 6000, foreign)],
      },
    ]);

    await expect(
      setCartItem(db(), UID, { itemId: TEHARI, qty: 1, selections: [{ groupId: PORTION, variantId: FULL }] }),
    ).rejects.toThrow(/another dish/i);
  });

  it('refuses an option the vendor has taken off the menu', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      {
        match: /undal_menu_variants/,
        body: [variant(FULL, 'Full', 6000, portionGroup, false)],
      },
    ]);

    await expect(
      setCartItem(db(), UID, { itemId: TEHARI, qty: 1, selections: [{ groupId: PORTION, variantId: FULL }] }),
    ).rejects.toThrow(/Full is sold out/i);
  });

  it('changes the quantity of an existing line only when the whole choice matches', async () => {
    // The same dish, same portion, no drink: a *different* line from full + borhani, and
    // adding it must create a line rather than bumping the one that has a drink.
    stub(
      writeStubs(
        [{ id: 'line-1', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000, variant_id: FULL }],
        [
          {
            cart_item_id: 'line-1',
            variant_id: FULL,
            group_id: PORTION,
            price_delta_poisha: 6000,
            group: { name: 'Portion', position: 0 },
            variant: { name: 'Full', available: true, position: 0 },
          },
          {
            cart_item_id: 'line-1',
            variant_id: BORHANI,
            group_id: DRINK,
            price_delta_poisha: 3000,
            group: { name: 'Drink', position: 1 },
            variant: { name: 'Borhani', available: true, position: 0 },
          },
        ],
      ),
    );

    await setCartItem(db(), UID, {
      itemId: TEHARI,
      qty: 2,
      selections: [{ groupId: PORTION, variantId: FULL }],
    });

    // No PATCH to the existing line: it is a different choice, so a POST.
    expect(requests.some((e) => e.method === 'PATCH' && e.url.includes('undal_cart_items'))).toBe(false);
    expect(requests.some((e) => e.method === 'POST' && e.url.includes('undal_cart_items'))).toBe(true);
  });

  it('bumps the quantity when the whole choice matches', async () => {
    stub(
      writeStubs(
        [{ id: 'line-1', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 16000, variant_id: FULL }],
        [
          {
            cart_item_id: 'line-1',
            variant_id: FULL,
            group_id: PORTION,
            price_delta_poisha: 6000,
            group: { name: 'Portion', position: 0 },
            variant: { name: 'Full', available: true, position: 0 },
          },
        ],
      ),
    );

    await setCartItem(db(), UID, {
      itemId: TEHARI,
      qty: 3,
      selections: [{ groupId: PORTION, variantId: FULL }],
    });

    const patch = requests.find(
      (e) => e.method === 'PATCH' && e.url.includes('undal_cart_items'),
    );
    expect(patch!.body).toMatchObject({ qty: 3 });
    // The note was not mentioned, so it is not in the patch: a quantity change must not
    // silently drop "no onions".
    expect(patch!.body).not.toHaveProperty('note');
  });
});

describe('setLineNote', () => {
  const line = (id: string, note: string | null = null) => ({
    id,
    cart_id: CART,
    item_id: TEHARI,
    qty: 1,
    unit_price_poisha: 16000,
    note,
  });

  it('writes a trimmed note on the line and touches the cart', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_cart_items\?/, body: [line('line-1')] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_cart_item_selections/, body: [] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    await setLineNote(db(), UID, 'line-1', '  extra raita  ');

    const patch = requests.find((e) => e.method === 'PATCH' && e.url.includes('undal_cart_items'));
    expect(patch!.body).toEqual({ note: 'extra raita' });
  });

  it('clears the note to null rather than an empty string', async () => {
    // An empty string would pass a `not null` check and render as an empty line on a
    // kitchen ticket; null is "no note" and renders as nothing at all.
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_cart_items\?/, body: [line('line-1', 'no onions')] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_cart_item_selections/, body: [] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    await setLineNote(db(), UID, 'line-1', '   ');

    const patch = requests.find((e) => e.method === 'PATCH' && e.url.includes('undal_cart_items'));
    expect(patch!.body).toEqual({ note: null });
  });

  it('refuses a line from another cart as a 404', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_cart_items\?/, body: [] },
    ]);

    await expect(setLineNote(db(), UID, 'someone-elses-line', 'hi')).rejects.toThrow(/no such cart line/i);
  });
});
