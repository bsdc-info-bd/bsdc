import { describe, expect, it } from 'vitest';
import {
  buildApp,
  call,
  requests,
  STORE,
  OTHER_STORE,
} from './vendor-harness.js';

/**
 * Substitution offers over HTTP — R44.
 *
 * `prove-substitutions.sql` pins the SQL; this pins the seam. Three things here are the
 * difference between a swap a customer agreed to and one they discovered on a receipt:
 *
 *   * an offer **returns 201 and changes no order line** — the whole point is that the
 *     kitchen has asked, not acted;
 *   * a kitchen offering a swap on another shop's order is **403 before the RPC**, not a
 *     database refusal after a transaction started;
 *   * `canRespond` is the database's answer, so the app never offers a button the
 *     function would reject on a clock the app cannot see.
 */

const ORDER = 'b1000000-0000-4000-8000-000000000001';
const LINE = 'b2000000-0000-4000-8000-000000000001';
const ITEM = 'b3000000-0000-4000-8000-000000000001';
const OFFER = 'b4000000-0000-4000-8000-000000000001';

function offerRow(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    id: OFFER,
    line_id: LINE,
    original_name: 'Hilsa',
    original_price_poisha: 55000,
    replacement_item_id: ITEM,
    replacement_name: 'Rui',
    replacement_price_poisha: 42000,
    qty: 2,
    delta_poisha: -13000,
    reason: 'the hilsa did not arrive',
    status: 'offered',
    offered_at: new Date(now - 60_000).toISOString(),
    expires_at: new Date(now + 240_000).toISOString(),
    responded_at: null,
    customer_note: '',
    can_respond: true,
    ...overrides,
  };
}

describe('GET /orders/:id/substitutions', () => {
  it('returns the offer with its sentence and the whole-line difference', async () => {
    const app = buildApp({ script: [{ method: 'POST', match: /rpc\/substitutions_for/, body: [offerRow()] }] });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      offers: Array<{ totalDeltaPoisha: number; line: string; canRespond: boolean }>;
      live: string | null;
      count: number;
    };
    expect(payload.count).toBe(1);
    // ৳130 per unit, two of them: the customer reads ৳260 less, not ৳130.
    expect(payload.offers[0]!.totalDeltaPoisha).toBe(-26000);
    expect(payload.offers[0]!.line).toContain('costs ৳260 less');
    expect(payload.live).toBe(OFFER);
  });

  it('says “the same” rather than ৳0 more when the swap is free', async () => {
    const app = buildApp({
      script: [
        { method: 'POST', match: /rpc\/substitutions_for/, body: [offerRow({ delta_poisha: 0 })] },
      ],
    });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    const payload = (await response.json()) as { offers: Array<{ line: string }> };
    expect(payload.offers[0]!.line).toContain('costs the same');
  });

  it('names the direction when the swap is dearer', async () => {
    const app = buildApp({
      script: [
        { method: 'POST', match: /rpc\/substitutions_for/, body: [offerRow({ delta_poisha: 5000 })] },
      ],
    });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    const payload = (await response.json()) as { offers: Array<{ line: string; totalDeltaPoisha: number }> };
    expect(payload.offers[0]!.line).toContain('costs ৳100 more');
    expect(payload.offers[0]!.totalDeltaPoisha).toBe(10000);
  });

  it('has no live offer when the only one has been answered', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/substitutions_for/,
          body: [offerRow({ status: 'accepted', can_respond: false })],
        },
      ],
    });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    const payload = (await response.json()) as { live: string | null };
    expect(payload.live).toBeNull();
  });

  it('has no live offer when the database says the caller may not answer', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/substitutions_for/,
          body: [offerRow({ can_respond: false })],
        },
      ],
    });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    const payload = (await response.json()) as { live: string | null };
    expect(payload.live).toBeNull();
  });

  it('reports zero remaining life, never a negative countdown', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/substitutions_for/,
          body: [offerRow({ expires_at: new Date(Date.now() - 60_000).toISOString() })],
        },
      ],
    });
    const response = await call(app, `/orders/${ORDER}/substitutions`);
    const payload = (await response.json()) as { offers: Array<{ expiresInMillis: number }> };
    expect(payload.offers[0]!.expiresInMillis).toBe(0);
  });
});

describe('POST /vendor/orders/:id/substitutions', () => {
  it('offers a swap and answers 201 with the offer id', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_orders/, body: [{ store_id: STORE }] },
        { method: 'GET', match: /undal_stores/, body: [{ id: STORE, owner_uid: 'vend-1' }] },
        { method: 'POST', match: /rpc\/offer_substitution/, body: OFFER },
      ],
    });

    const response = await call(app, `/vendor/orders/${ORDER}/substitutions`, {
      method: 'POST',
      body: { lineId: LINE, itemId: ITEM, reason: 'the hilsa did not arrive' },
    });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { offerId: string; minutes: number };
    expect(payload.offerId).toBe(OFFER);
    expect(payload.minutes).toBe(5);
  });

  it('changes no order line: the only write is the offer', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_orders/, body: [{ store_id: STORE }] },
        { method: 'GET', match: /undal_stores/, body: [{ id: STORE, owner_uid: 'vend-1' }] },
        { method: 'POST', match: /rpc\/offer_substitution/, body: OFFER },
      ],
    });

    await call(app, `/vendor/orders/${ORDER}/substitutions`, {
      method: 'POST',
      body: { lineId: LINE, itemId: ITEM, reason: 'the hilsa did not arrive' },
    });

    // No PATCH/PUT/DELETE to `undal_order_items` and no call to the swap function:
    // an offer is a question, and a question must not have already changed the answer.
    const suspicious = requests.filter(
      (entry) =>
        entry.url.includes('undal_order_items') ||
        entry.url.includes('substitute_order_item') ||
        entry.url.includes('reprice_order'),
    );
    expect(suspicious).toHaveLength(0);
  });

  it('refuses a kitchen offering a swap on another shop’s order', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_orders/, body: [{ store_id: OTHER_STORE }] },
        // The ownership query filters by the caller's uid, so a rival's store answers
        // nothing — which is what `assertStoreOwnedBy` reads as "not yours".
        { method: 'GET', match: /undal_stores/, body: [] },
      ],
    });

    const refused = await call(app, `/vendor/orders/${ORDER}/substitutions`, {
    method: 'POST',
    body: { lineId: LINE, itemId: ITEM, reason: 'the hilsa did not arrive' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toMatch(/not yours|does not own|forbidden/i);

    // And it never reached the function.
    expect(requests.some((entry) => entry.url.includes('offer_substitution'))).toBe(false);
  });

  it('refuses a reason too short to tell the customer anything', async () => {
    const app = buildApp({ script: [] });
    const refused = await call(app, `/vendor/orders/${ORDER}/substitutions`, {
    method: 'POST',
    body: { lineId: LINE, itemId: ITEM, reason: 'out' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toMatch(/at least five characters/i);
  });

  it('refuses a malformed line id at the schema', async () => {
    const app = buildApp({ script: [] });
    const refused = await call(app, `/vendor/orders/${ORDER}/substitutions`, {
    method: 'POST',
    body: { lineId: 'line-1', itemId: ITEM, reason: 'the hilsa did not arrive' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toMatch(/give the line/i);
  });

  it('clamps the answer window to the range the function accepts', async () => {
    const app = buildApp({ script: [] });
    const refused = await call(app, `/vendor/orders/${ORDER}/substitutions`, {
    method: 'POST',
    body: { lineId: LINE, itemId: ITEM, reason: 'the hilsa did not arrive', minutes: 90 },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toMatch(/less than or equal to 30|too_big/i);
  });
});

describe('POST /substitutions/:id/accept', () => {
  it('applies the swap through the one implementation and returns the new total', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/respond_substitution/,
          body: [{ status: 'accepted', new_line: LINE, price_delta_poisha: -13000, new_total: 90000 }],
        },
      ],
    });

    const response = await call(app, `/substitutions/${OFFER}/accept`, {
      method: 'POST',
      body: { note: 'fine, thanks' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      status: string;
      priceDeltaPoisha: number;
      newTotalPoisha: number;
      newLine: string;
    };
    expect(payload.status).toBe('accepted');
    expect(payload.priceDeltaPoisha).toBe(-13000);
    expect(payload.newTotalPoisha).toBe(90000);
    expect(payload.newLine).toBe(LINE);
  });

  it('passes the note through so the kitchen reads why', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/respond_substitution/,
          body: [{ status: 'accepted', new_line: LINE, price_delta_poisha: 0, new_total: 1 }],
        },
      ],
    });
    await call(app, `/substitutions/${OFFER}/accept`, {
      method: 'POST',
      body: { note: 'rui is fine' },
    });
    const rpc = requests.find((entry) => entry.url.includes('respond_substitution'));
    expect((rpc?.body as { p_note: string }).p_note).toBe('rui is fine');
    expect((rpc?.body as { p_accept: boolean }).p_accept).toBe(true);
  });
});

describe('POST /substitutions/:id/decline', () => {
  it('records the refusal and leaves the line alone', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/respond_substitution/,
          body: [{ status: 'declined', new_line: null, price_delta_poisha: 0, new_total: 100000 }],
        },
      ],
    });

    const response = await call(app, `/substitutions/${OFFER}/decline`, {
      method: 'POST',
      body: {},
    });
    const payload = (await response.json()) as { status: string; newLine: string | null };
    expect(payload.status).toBe('declined');
    expect(payload.newLine).toBeNull();

    const rpc = requests.find((entry) => entry.url.includes('respond_substitution'));
    expect((rpc?.body as { p_accept: boolean }).p_accept).toBe(false);
  });
});

describe('POST /substitutions/expire', () => {
  it('refuses a caller without the internal secret', async () => {
    const app = buildApp({ script: [] });
    const refused = await call(app, '/substitutions/expire', { method: 'POST' });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toMatch(/platform/i);
  });

  it('closes what nobody answered and says how many', async () => {
    const app = buildApp({
      script: [{ method: 'POST', match: /rpc\/expire_substitution_offers/, body: 3 }],
    });
    const response = await call(app, '/substitutions/expire', {
      method: 'POST',
      body: {},
      headers: { 'X-Internal-Secret': 'secret' },
    });
    const payload = (await response.json()) as { closed: number };
    expect(payload.closed).toBe(3);
  });
});

describe('GET /vendor/stores/:id/substitution-pressure', () => {
  it('names the dish that most often cannot be cooked', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [{ id: STORE, owner_uid: 'vend-1' }] },
        {
          method: 'POST',
          match: /rpc\/substitution_pressure/,
          body: [
            { item_name: 'Hilsa', offers: '11', accepted: '6', declined: '2', unanswered: '3', extra_poisha: '-120000' },
            { item_name: 'Prawn', offers: '2', accepted: '2', declined: '0', unanswered: '0', extra_poisha: '8000' },
          ],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/substitution-pressure?days=30`);
    const payload = (await response.json()) as {
      worst: string | null;
      count: number;
      items: Array<{ offers: number; extraPoisha: number }>;
    };
    expect(payload.worst).toBe('Hilsa');
    expect(payload.count).toBe(2);
    // bigint-as-string coerced: a table that sums "-120000" by concatenation is the bug.
    expect(payload.items[0]!.offers).toBe(11);
    expect(payload.items[0]!.extraPoisha).toBe(-120000);
  });

  it('says there is no worst dish rather than inventing one', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [{ id: STORE, owner_uid: 'vend-1' }] },
        { method: 'POST', match: /rpc\/substitution_pressure/, body: [] },
      ],
    });
    const response = await call(app, `/vendor/stores/${STORE}/substitution-pressure`);
    const payload = (await response.json()) as { worst: string | null; count: number };
    expect(payload.worst).toBeNull();
    expect(payload.count).toBe(0);
  });

  it('refuses a day count outside the window', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_stores/, body: [{ id: STORE }] }],
    });
    const refused = await call(app, `/vendor/stores/${STORE}/substitution-pressure?days=999`);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toMatch(/1 to 180/);
  });
});
