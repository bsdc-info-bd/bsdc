/**
 * The customer surface's service and routes — R40.
 *
 * The arithmetic is tested in `shared-math`; what is tested here is the seam:
 *
 *   * **a refusal becomes a sentence.** A tip on an order that is not delivered, a referral
 *     code already used, a wallet read for somebody else: each must reach the screen as a
 *     403/404/409 with a message, not as "supabase request failed (400)";
 *   * **the uid is the session's.** No route accepts a customer id, and a route that did
 *     would be a route where a crafted body reads a stranger's orders;
 *   * **a short search costs no request.** Two characters is the threshold, and the check
 *     happens before `fetch` the same way it does in the browser.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router, SupabaseClient, createWorker, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { customerRoutes } from '../src/routes/customer.js';
import { home, search, tip, translated } from '../src/services/customer.js';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  IMGBB_API_KEY: 'imgbb-key',
  CLOUDINARY_CLOUD_NAME: 'undal',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
};

const db = () =>
  new SupabaseClient({ url: 'https://test.supabase.co', serviceKey: 'k' }, { mode: 'service' });

interface Scripted {
  method?: 'GET' | 'POST';
  match: RegExp;
  body: unknown;
  status?: number;
}

let calls: Array<{ method: string; url: string; body: unknown; authorization: string | null }> = [];

function stub(script: Scripted[]) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({
        method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        authorization: new Headers(init?.headers).get('authorization'),
      });
      const found = script.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!found) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(found.body), { status: found.status ?? 200 });
    }),
  );
}

function buildApp(options: { script: Scripted[]; uid?: string | null; role?: Role | null }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const uid = options.uid === undefined ? 'cust-1' : options.uid;
  const baseDeps = depsFrom(env, service, {
    verify: async (token: string) => {
      if (token !== 'good') throw new Error('bad token');
      return {
        sub: uid ?? '',
        iss: 'https://securetoken.google.com/bsdc-bd',
        aud: 'bsdc-bd',
        exp: 9_999_999_999,
        iat: 1,
      } as TokenClaims;
    },
    loadRole: async () => (options.role === undefined ? 'customer' : options.role),
  });

  const deps = {
    ...baseDeps,
    as: (token: string) => new SupabaseClient(
      { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
      { mode: 'user', bearer: token },
    ),
  };
  const shopper = customerRoutes(deps);
  const router = new Router()
    .get('/search', shopper.search, { authenticated: false })
    .get('/home', shopper.home, { authenticated: false })
    .get('/me/favourites', shopper.favourites)
    .post('/stores/:id/favourite', shopper.favourite)
    .get('/me/wallet', shopper.wallet)
    .get('/me/tier', shopper.tier)
    .get('/me/referral', shopper.referralCode)
    .post('/me/referral', shopper.redeem)
    .post('/orders/:id/tip', shopper.tip)
    .post('/orders/:id/reorder', shopper.reorder);

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth, startedAt: 0 });
}

function call(path: string, init: RequestInit = {}, token = 'good'): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('search', () => {
  it('does not touch the network for a one-character query', async () => {
    stub([]);
    const result = await search(db(), { query: 'b' });
    expect(result).toMatchObject({ ran: false, total: 0 });
    expect(calls).toHaveLength(0);
  });

  it('maps the function’s rows into the two sections', async () => {
    stub([
      {
        match: /store_search/,
        body: [
          {
            kind: 'store',
            store_id: 's1',
            store_name: 'Biryani House',
            store_type: 'restaurants',
            logo_url: '',
            cover_url: '',
            avg_rating: '4.50',
            rating_count: 120,
            prep_base_min: 25,
            distance_km: '2.10',
            item_id: null,
            item_name: null,
            item_price_poisha: null,
            rank_score: '0.92',
          },
          {
            kind: 'item',
            store_id: 's1',
            store_name: 'Biryani House',
            store_type: 'restaurants',
            logo_url: '',
            cover_url: '',
            avg_rating: '4.50',
            rating_count: 120,
            prep_base_min: 25,
            distance_km: '2.10',
            item_id: 'i1',
            item_name: 'Kacchi Biryani',
            item_price_poisha: '21000',
            rank_score: '0.88',
          },
        ],
      },
    ]);

    const result = await search(db(), { query: 'biryani', lat: 24.9, lng: 91.87 });
    expect(result.ran).toBe(true);
    expect(result.stores[0]).toMatchObject({ storeName: 'Biryani House', avgRating: 4.5, distanceKm: 2.1 });
    expect(result.items[0]).toMatchObject({ itemName: 'Kacchi Biryani', itemPricePoisha: 21000 });
    // Coordinates travel to the function, because the distance column is what ranks the rail.
    expect((calls[0]!.body as Record<string, unknown>).p_lat).toBe(24.9);
  });

  it('is public, and cacheable only when nobody is signed in', async () => {
    stub([{ match: /store_search/, body: [] }]);
    const signedOut = await buildApp({ script: [{ match: /store_search/, body: [] }], uid: null }).fetch(
      call('/search?q=biryani', {}, ''),
    );
    expect(signedOut.status).toBe(200);
    expect(signedOut.headers.get('cache-control') ?? '').toMatch(/max-age/);

    const signedIn = await buildApp({ script: [{ match: /store_search/, body: [] }] }).fetch(
      call('/search?q=biryani'),
    );
    // `private` responses go out `no-store`: an edge cache that stored one customer's search
    // would answer another's request with it.
    expect(signedIn.headers.get('cache-control') ?? '').toMatch(/no-store/);
  });

  it('refuses coordinates that are not coordinates', async () => {
    const app = buildApp({ script: [] });
    expect((await app.fetch(call('/search?q=biry&lat=999'))).status).toBe(400);
  });
});

describe('the home screen', () => {
  it('re-derives the tier from the numbers rather than trusting the label', async () => {
    // The database says bronze; eleven delivered orders say silver. The workspace's arithmetic
    // wins, because it is the one with a test — and the two must never disagree in public.
    stub([
      {
        match: /customer_home/,
        body: {
          signedIn: true,
          creditPoisha: 15000,
          tier: { tier: 'bronze', delivered_orders: 11, lifetime_poisha: 250000 },
          orderAgain: [],
          favourites: [],
          promos: [],
          nearby: [],
        },
      },
    ]);
    const screen = await home(db(), 'cust-1');
    expect(screen.tier?.tier).toBe('silver');
    expect(screen.creditPoisha).toBe(15000);
  });

  it('answers a signed-out visitor without calling the personal half', async () => {
    stub([{ match: /customer_home/, body: { signedIn: false, nearby: [{ id: 's1' }] } }]);
    const screen = await home(db(), null, { lat: 24.9, lng: 91.8 });
    expect(screen.signedIn).toBe(false);
    expect(screen.tier).toBeNull();
    expect(screen.nearby).toHaveLength(1);
    expect((calls[0]!.body as Record<string, unknown>).p_uid).toBeNull();
  });

  it('serves the route to a visitor with no token', async () => {
    const app = buildApp({ script: [{ match: /customer_home/, body: { signedIn: false } }], uid: null });
    const response = await app.fetch(call('/home', {}, ''));
    expect(response.status).toBe(200);
  });
});

describe('the wallet and the tier', () => {
  it('reads only the caller’s entries', async () => {
    const app = buildApp({
      script: [
        {
          match: /undal_credit_entries/,
          body: [
            { kind: 'referral', amount_poisha: '10000', memo: 'invited a friend', created_at: '2026-12-01T00:00:00Z' },
            { kind: 'spend', amount_poisha: '-4000', memo: 'credit used', created_at: '2026-12-02T00:00:00Z' },
          ],
        },
      ],
    });
    const body = (await (await app.fetch(call('/me/wallet'))).json()) as {
      balancePoisha: number;
      grantedPoisha: number;
    };
    expect(body.balancePoisha).toBe(6000);
    expect(body.grantedPoisha).toBe(10000);
    // The filter is the session's uid — never a query parameter.
    expect(calls.some((entry) => /customer_uid=eq\.cust-1/.test(entry.url))).toBe(true);
    expect(calls.every((entry) => !/cust-2/.test(entry.url))).toBe(true);
  });

  it('counts only delivered orders toward the tier', async () => {
    const app = buildApp({
      script: [{ match: /undal_orders/, body: [{ subtotal_poisha: '20000' }, { subtotal_poisha: '30000' }] }],
    });
    const body = (await (await app.fetch(call('/me/tier'))).json()) as { tier: string; label: string };
    expect(body.tier).toBe('bronze');
    expect(calls[0]!.url).toMatch(/status=eq\.delivered/);
  });

  it('refuses a personal read with no session', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(call('/me/wallet', {}, ''));
    expect(response.status).toBe(401);
  });
});

describe('favourites', () => {
  it('toggles and answers with the new state', async () => {
    const app = buildApp({ script: [{ match: /toggle_favourite/, body: false }] });
    const body = (await (
      await app.fetch(call('/stores/00000000-0000-4000-8000-000000000001/favourite', { method: 'POST' }))
    ).json()) as { favourite: boolean };
    expect(body.favourite).toBe(false);
  });

  it('returns the customer’s order, not the stores’', async () => {
    const app = buildApp({
      script: [
        { match: /undal_favourites/, body: [{ store_id: 'b' }, { store_id: 'a' }] },
        {
          match: /undal_stores/,
          body: [
            { id: 'a', name: 'Alpha', logo_url: '', cover_url: '', avg_rating: '4.00', prep_base_min: 20, type: 'restaurants' },
            { id: 'b', name: 'Beta', logo_url: '', cover_url: '', avg_rating: '4.50', prep_base_min: 25, type: 'bakery' },
          ],
        },
      ],
    });
    const body = (await (await app.fetch(call('/me/favourites'))).json()) as {
      stores: Array<{ id: string; name: string }>;
    };
    expect(body.stores.map((store) => store.id)).toEqual(['b', 'a']);
  });

  it('drops a store that is no longer approved', async () => {
    const app = buildApp({
      script: [
        { match: /undal_favourites/, body: [{ store_id: 'gone' }] },
        { match: /undal_stores/, body: [] },
      ],
    });
    const body = (await (await app.fetch(call('/me/favourites'))).json()) as { stores: unknown[] };
    expect(body.stores).toHaveLength(0);
  });
});

describe('tips and reorder', () => {
  it('asks the order whether it was delivered, not the request body', async () => {
    stub([{ match: /undal_orders/, body: [{ id: 'o1', status: 'on_the_way' }] }]);
    await expect(tip(db(), 'cust-1', 'o1', 5000)).rejects.toThrow(/arrived/);
    expect(calls.some((entry) => /tip_rider/.test(entry.url))).toBe(false);
  });

  it('refuses a tip on somebody else’s order as a 404, not a 403', async () => {
    stub([{ match: /undal_orders/, body: [] }]);
    await expect(tip(db(), 'cust-1', 'o-foreign', 5000)).rejects.toThrow(/no such order/);
    expect(calls.every((entry) => !/tip_rider/.test(entry.url))).toBe(true);
  });

  it('tips a delivered order and reports what the database recorded', async () => {
    stub([
      { match: /undal_orders/, body: [{ id: 'o1', status: 'delivered' }] },
      { match: /tip_rider/, body: 5000 },
    ]);
    expect(await tip(db(), 'cust-1', 'o1', 5000)).toEqual({ amountPoisha: 5000 });
  });

  it('refuses a tip the arithmetic refuses, before the RPC', async () => {
    stub([{ match: /undal_orders/, body: [{ id: 'o1', status: 'delivered' }] }]);
    await expect(tip(db(), 'cust-1', 'o1', 900_000)).rejects.toThrow(/500/);
    expect(calls.every((entry) => !/tip_rider/.test(entry.url))).toBe(true);
  });

  it('refuses a tip body that is not a number', async () => {
    const app = buildApp({ script: [{ match: /undal_orders/, body: [{ id: 'o1', status: 'delivered' }] }] });
    const response = await app.fetch(
      call('/orders/o1/tip', { method: 'POST', body: JSON.stringify({ amountPoisha: 'lots' }) }),
    );
    expect(response.status).toBe(400);
  });

  it('reports what a reorder could not add', async () => {
    const app = buildApp({
      script: [
        {
          match: /reorder/,
          body: { added: 2, skipped: [{ name: 'Kacchi Biryani', reason: 'not available today' }] },
        },
      ],
    });
    const body = (await (
      await app.fetch(call('/orders/o1/reorder', { method: 'POST' }))
    ).json()) as { added: number; skipped: Array<{ name: string }> };
    expect(body.added).toBe(2);
    expect(body.skipped[0]!.name).toBe('Kacchi Biryani');
    const reorderCalls = calls.filter((entry) => /rpc\/reorder/.test(entry.url));
    expect(reorderCalls).toHaveLength(1);
    expect(reorderCalls[0]?.authorization).toBe('Bearer good');
    expect(reorderCalls[0]?.body).toEqual({ p_order: 'o1' });
  });
});

describe('referrals', () => {
  it('refuses a mistyped code without a round trip', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(
      call('/me/referral', { method: 'POST', body: JSON.stringify({ code: 'undal-abc' }) }),
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('sends the normalised code', async () => {
    const app = buildApp({
      script: [
        {
          match: /redeem_referral/,
          body: { status: 'pending', inviteeCreditPoisha: 10000, message: 'after your first delivery' },
        },
      ],
    });
    const response = await app.fetch(
      call('/me/referral', { method: 'POST', body: JSON.stringify({ code: 'a1b2-c3d4-e5f6' }) }),
    );
    expect(response.status).toBe(200);
    expect((calls[0]!.body as Record<string, unknown>).p_code).toBe('A1B2C3D4E5F6');
  });

  it('says a code was already used, rather than "conflict"', () => {
    // The database raises `P0001` with a sentence; the translator must keep it.
    const error = { detail: JSON.stringify({ code: 'P0001', message: 'an invitation code has already been used on this account' }) };
    expect(() => translated(error)).toThrow(/already been used/);
  });
});

describe('the translator', () => {
  it('maps a permission error to 403 and a gone row to 404', () => {
    expect(() => translated({ detail: '{"code":"42501","message":"that order is not yours"}' })).toThrow(
      /not yours/,
    );
    expect(() => translated({ detail: '{"code":"P0002","message":"no such order"}' })).toThrow(
      /no such order/,
    );
  });

  it('passes an unrecognised error through rather than inventing a status', () => {
    const original = new Error('the network is gone');
    expect(() => translated(original)).toThrow(original);
  });
});
