import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * The voucher a customer types — R44e, `0197`.
 *
 * `prove-vouchers.sql` will pin the SQL; this pins the seam, and the assertions that matter
 * are these:
 *
 *   * a badly shaped code is refused **before the round trip**, so a mistyped `E` costs
 *     nothing and says what a code is;
 *   * the refusal the database raises travels to the caller **as a sentence** — "this offer
 *     has expired" reaches the screen, not a 500 and not "conflict";
 *   * `resolve` is a `POST` and a code never appears in a URL, which is asserted by reading
 *     the recorded requests rather than trusting the route table;
 *   * `settle` names the order and the customer comes from the session, so there is no body
 *     a caller could use to spend someone else's voucher;
 *   * the sweep refuses without the internal secret, because it is the platform's act.
 */

const STORE = '11111111-1111-4111-8111-111111111111';
const PROMO = '55555555-5555-4555-8555-555555555555';
const ORDER = '66666666-6666-4666-8666-666666666666';

/** A PostgREST failure carrying the sentence `0197` raised, the way Supabase surfaces it. */
function rpcFailure(status: number, message: string) {
  return {
    method: 'POST' as const,
    match: /rpc\//,
    status,
    body: { code: 'P0001', message, details: null, hint: null },
  };
}

function resolved(overrides: Record<string, unknown> = {}) {
  return {
    promoId: PROMO,
    code: 'EID25',
    discountPct: 25,
    discountPoisha: 6250,
    minSubtotalPoisha: 0,
    usedByYou: 0,
    perCustomerLimit: 1,
    line: 'EID25 takes ৳62 off this order.',
    ...overrides,
  };
}

describe('POST /vouchers/resolve', () => {
  it('returns the discount and the sentence for a good code', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/resolve_promo_code/, body: resolved() }],
    });

    const response = await call(app, '/vouchers/resolve', {
      method: 'POST',
      body: { storeId: STORE, code: 'eid25', subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      promoId: string;
      code: string;
      discountPoisha: number;
      line: string;
    };
    expect(payload.promoId).toBe(PROMO);
    expect(payload.discountPoisha).toBe(6250);
    expect(payload.line).toContain('৳62');
    // A reservation changes `usedByYou`; a cached "you can use this" is a dead button.
    // The worker already stamps `no-store` on an authenticated write; the route adds it again
    // deliberately, and a duplicated directive is harmless where a missing one is a leak.
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('upper-cases the code before it is sent, so eid25 and EID25 are one voucher', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/resolve_promo_code/, body: resolved() }],
    });

    await call(app, '/vouchers/resolve', {
      method: 'POST',
      body: { storeId: STORE, code: ' eid25 ', subtotalPoisha: 100 },
    });

    const sent = requests.find((entry) => /resolve_promo_code/.test(entry.url));
    expect((sent?.body as { p_code: string }).p_code).toBe('EID25');
  });

  it('refuses a malformed code before any round trip', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });

    await expect(
      call(app, '/vouchers/resolve', {
        method: 'POST',
        body: { storeId: STORE, code: 'E!', subtotalPoisha: 100 },
      }),
    ).resolves.toMatchObject({ status: 400 });
    // Nothing was asked of the database: one malformed character is not a request.
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });

  it('passes the expiry refusal through as the sentence the customer needs', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [rpcFailure(400, 'this offer has expired')],
    });

    const response = await call(app, '/vouchers/resolve', {
      method: 'POST',
      body: { storeId: STORE, code: 'EID25', subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('this offer has expired');
  });

  it('turns an unknown code into a 404 that says where it is not valid', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/resolve_promo_code/,
          status: 400,
          body: { code: 'P0002', message: 'that code is not valid here' },
        },
      ],
    });

    const response = await call(app, '/vouchers/resolve', {
      method: 'POST',
      body: { storeId: STORE, code: 'NOPE1', subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('not valid here');
  });

  it('keeps the code out of the URL', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/resolve_promo_code/, body: resolved() }],
    });

    const response = await call(app, '/vouchers/resolve', {
      method: 'POST',
      body: { storeId: STORE, code: 'EID25', subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(200);
    for (const entry of requests) {
      expect(entry.url).not.toContain('EID25');
    }
  });
});

describe('GET /stores/:id/vouchers', () => {
  it('marks a spent voucher instead of hiding it, and counts what is usable', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/promos_for/,
          body: [
            {
              promo_id: PROMO,
              code: 'WELCOME50',
              discount_pct: 50,
              discount_poisha: 5000,
              min_subtotal_poisha: 0,
              ends_at: '2027-01-01T00:00:00.000Z',
              used_by_you: true,
              can_use: false,
              why_not: 'you have already used this one',
            },
            {
              promo_id: '77777777-7777-4777-8777-777777777777',
              code: 'EID25',
              discount_pct: 25,
              discount_poisha: 6250,
              min_subtotal_poisha: 20000,
              ends_at: '2027-01-01T00:00:00.000Z',
              used_by_you: false,
              can_use: true,
              why_not: '',
            },
          ],
        },
      ],
    });

    const response = await call(app, `/stores/${STORE}/vouchers?subtotalPoisha=25000`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      usable: number;
      line: string;
      vouchers: Array<{ code: string; canUse: boolean; line: string; usedByYou: boolean }>;
    };
    expect(payload.usable).toBe(1);
    expect(payload.vouchers).toHaveLength(2);
    expect(payload.vouchers[0]!.usedByYou).toBe(true);
    expect(payload.vouchers[0]!.line).toContain('already used');
    expect(payload.vouchers[1]!.line).toContain('৳62');
    expect(payload.line).toContain('1 voucher');
  });

  it('says so when nothing applies', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, `/stores/${STORE}/vouchers`);
    const payload = (await response.json()) as { usable: number; line: string };
    expect(payload.usable).toBe(0);
    expect(payload.line.toLowerCase()).toContain('no voucher');
  });
});

describe('POST /vouchers/reserve', () => {
  it('holds the voucher and returns the redemption id', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/reserve_promo/,
          body: { redemptionId: 'red-1', promoId: PROMO, discountPoisha: 6250 },
        },
      ],
    });

    const response = await call(app, '/vouchers/reserve', {
      method: 'POST',
      body: { storeId: STORE, promoId: PROMO, subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { redemptionId: string; discountPoisha: number };
    expect(payload.redemptionId).toBe('red-1');
    expect(payload.discountPoisha).toBe(6250);
  });

  it('refuses a voucher for another shop', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/reserve_promo/,
          status: 403,
          body: { code: '42501', message: 'that offer is not for this shop' },
        },
      ],
    });

    const response = await call(app, '/vouchers/reserve', {
      method: 'POST',
      body: { storeId: STORE, promoId: PROMO, subtotalPoisha: 25000 },
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('not for this shop');
  });
});

describe('POST /orders/:id/voucher/settle', () => {
  it('spends the reservation for the session’s customer, not one in the body', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/settle_promo/, body: 1 }],
    });

    const response = await call(app, `/orders/${ORDER}/voucher/settle`, { method: 'POST' });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { spent: number };
    expect(payload.spent).toBe(1);

    const sent = requests.find((entry) => /settle_promo/.test(entry.url));
    expect((sent?.body as { p_customer: string }).p_customer).toBe('cust-1');
    expect((sent?.body as { p_order: string }).p_order).toBe(ORDER);
  });

  it('is idempotent: a second call finds nothing reserved and reports zero', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/settle_promo/, body: 0 }],
    });

    const response = await call(app, `/orders/${ORDER}/voucher/settle`, { method: 'POST' });
    expect(((await response.json()) as { spent: number }).spent).toBe(0);
  });
});

describe('POST /vouchers/sweep', () => {
  it('refuses a caller without the internal secret', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, '/vouchers/sweep', { method: 'POST' });
    expect(response.status).toBe(403);
  });

  it('releases abandoned reservations for the scheduler', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [{ method: 'POST', match: /rpc\/sweep_promo_reservations/, body: 4 }],
    });

    const response = await call(app, '/vouchers/sweep', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { released: number }).released).toBe(4);
  });
});

describe('GET /vendor/stores/:id/vouchers', () => {
  it('counts spent, reserved and customers per code', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /undal_stores\?/,
          body: [{ id: STORE, owner_uid: 'vend-1', status: 'approved' }],
        },
        {
          match: /undal_promos/,
          body: [
            { id: PROMO, code: 'EID25', total_limit: 100, per_customer_limit: 1, active: true },
          ],
        },
        {
          match: /undal_promo_redemptions/,
          body: [
            { promo_id: PROMO, status: 'spent', customer_uid: 'cust-1' },
            { promo_id: PROMO, status: 'spent', customer_uid: 'cust-2' },
            { promo_id: PROMO, status: 'reserved', customer_uid: 'cust-3' },
            { promo_id: PROMO, status: 'released', customer_uid: 'cust-1' },
          ],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/vouchers`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      vouchers: Array<{
        code: string;
        spent: number;
        reserved: number;
        released: number;
        customers: number;
        line: string;
      }>;
    };
    expect(payload.count).toBe(1);
    expect(payload.vouchers[0]!.spent).toBe(2);
    expect(payload.vouchers[0]!.reserved).toBe(1);
    expect(payload.vouchers[0]!.released).toBe(1);
    expect(payload.vouchers[0]!.customers).toBe(2);
    expect(payload.vouchers[0]!.line).toContain('2 of 100');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
