/**
 * The shared harness for the cart, checkout and voucher suites.
 *
 * Not a test file — no `describe` — so vitest collects nothing here. It exists because the
 * voucher tests need the same scripted PostgREST, the same cart fixture and the same address
 * as the checkout tests, and a second copy of `stub()` is how two suites end up disagreeing
 * about what a promo response looks like.
 */
import { afterEach, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';

export const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

export const STORE = '11111111-1111-4111-8111-111111111111';
export const OTHER_STORE = '22222222-2222-4222-8222-222222222222';
export const CART = '33333333-3333-4333-8333-333333333333';
export const TEHARI = '44444444-4444-4444-8444-444444444444';
export const BORHANI = '55555555-5555-4555-8555-555555555555';
export const FOREIGN = '66666666-6666-4666-8666-666666666666';
export const ADDRESS = '77777777-7777-4777-8777-777777777777';
export const UID = 'cust-1';

export interface Stub {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

export const requests: Array<{ method: string; url: string; body: unknown }> = [];

export function stub(responses: Stub[]) {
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

export const db = () =>
  new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );

afterEach(() => vi.unstubAllGlobals());

export const storeRow = (overrides: Record<string, unknown> = {}) => ({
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
  phone: '01711111111',
  prep_base_min: 20,
  schedule: {},
  on_demand_only: false,
  avg_rating: 4.5,
  rating_count: 10,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

export const addressRow = (overrides: Record<string, unknown> = {}) => ({
  id: ADDRESS,
  uid: UID,
  label: 'home',
  address: 'House 12, Road 3, Zindabazar, Sylhet',
  lat: 24.8949,
  lng: 91.8687,
  ...overrides,
});

export const dish = (id: string, price: number, overrides: Record<string, unknown> = {}) => ({
  id,
  store_id: STORE,
  name: id === TEHARI ? 'Mutton Tehari' : 'Borhani',
  image_url: '',
  price_poisha: price,
  available: true,
  ...overrides,
});


afterEach(() => vi.unstubAllGlobals());
