import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import { brainRoutes } from '../src/routes/brain.js';
import { catalogRoutes } from '../src/routes/catalog.js';
import type { Deps } from '../src/deps.js';
import type { Env } from '../src/env.js';

const STORE = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '44444444-4444-4444-8444-444444444444';
const now = new Date('2026-12-01T06:00:00Z');
const day = { open: true, from: '00:00', to: '23:59' };
const schedule = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((dayName) => [dayName, day]));
const row = { id: STORE, name: 'Kitchen', type: 'restaurant', logo_url: '', cover_url: '', avg_rating: 4.5, rating_count: 100,
  lat: 24.89, lng: 91.86, prep_base_min: 20, status: 'approved', description: '', phone: '', address: '', schedule, on_demand_only: false };
const signal = { store_id: STORE, avg_rating: 4.5, rating_count: 100, prep_base_min: 20, on_time_preps: 9, total_preps: 10,
  avg_prep_minutes: 18, avg_item_price_poisha: 10000, past_orders: 2, interaction_score: 0.5, active_orders_in_zone: 2,
  active_riders_in_zone: 4, menu_updated_days_ago: 2, cancelled_orders: 0, disputed_orders: 0, total_orders: 10 };
const env: Env = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-key', SUPABASE_ANON_KEY: 'public-key', FIREBASE_PROJECT_ID: 'project' };
const calls: Array<{ url: string; authorization: string | null; body: unknown }> = [];
let failResolver = false;
let failSignals = false;
let signalRows: unknown[] = [signal];
function stub() {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, authorization: new Headers(init?.headers).get('authorization'), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    if (url.includes('category_id_from')) return failResolver ? new Response('failure', { status: 500 }) : Response.json(CATEGORY);
    if (url.includes('store_ids_in_category')) return Response.json([STORE]);
    if (url.includes('brain_store_signals')) return failSignals ? new Response('failure', { status: 500 }) : Response.json(signalRows);
    if (url.includes('brain_category_stats')) return Response.json([{ median_prep_minutes: 25, median_price_poisha: 15000 }]);
    if (url.includes('record_interaction')) return new Response(null, { status: 204 });
    if (url.includes('undal_stores')) return new Response(JSON.stringify([row]), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/1' } });
    throw new Error(`unexpected test request: ${url}`);
  }));
}
function app() {
  const config = { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY, anonKey: env.SUPABASE_ANON_KEY };
  const service = new SupabaseClient(config, { mode: 'service' });
  const auth = { verify: async (token: string) => {
    if (token !== 'customer-token') throw new Error('bad token');
    return { sub: 'customer-1', iss: 'https://securetoken.google.com/project', aud: 'project', exp: 9999999999, iat: 1 } as TokenClaims;
  }, loadRole: async () => 'customer' as const };
  const deps: Deps = { env, service, as: (token) => new SupabaseClient(config, { mode: 'user', bearer: token }), auth, loadRole: auth.loadRole };
  const brain = brainRoutes(deps); const catalog = catalogRoutes(deps);
  const router = new Router().post('/brain/interactions', brain.interaction)
    .get('/brain/explain/:id', brain.explainStore, { authenticated: false })
    .get('/stores', catalog.stores, { authenticated: false });
  return createWorker({ name: 'core', version: '1', router, auth, startedAt: 0 });
}
const call = (path: string, token = false, init: RequestInit = {}) => new Request(`https://api.invalid/v1${path}`, {
  ...init, headers: { ...(token ? { Authorization: 'Bearer customer-token' } : {}), ...(init.headers as Record<string, string> | undefined) },
});
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); failResolver = false; failSignals = false; signalRows = [signal]; stub(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('ranking transport contracts', () => {
  it('uses the verified caller token, not the service key, for a customer interaction RPC', async () => {
    const response = await app().fetch(call('/brain/interactions', true, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId: STORE, kind: 'favorite' }) }));
    expect(response.status).toBe(202);
    const request = calls.find((c) => c.url.includes('record_interaction'));
    expect(request?.authorization).toBe('Bearer customer-token');
    expect(request?.body).toEqual({ p_store_id: STORE, p_kind: 'favorite' });
  });
  it('resolves a category slug to UUID before both ranking RPCs and reports per-page affinity', async () => {
    const response = await app().fetch(call('/stores?categoryId=biryani&lat=24.9&lng=91.9', true));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json() as { ranking: { ordering: string; signalStatus: string; personalization: string } };
    expect(body.ranking).toEqual({ ordering: 'page-local', signalStatus: 'available', personalization: 'positive-affinity-on-page' });
    expect(calls.find((c) => c.url.includes('category_id_from'))?.body).toEqual({ p_key: 'biryani' });
    const ranking = calls.find((c) => c.url.includes('brain_store_signals'))?.body as Record<string, unknown>;
    const medians = calls.find((c) => c.url.includes('brain_category_stats'))?.body as Record<string, unknown>;
    expect(ranking.p_category_id).toBe(CATEGORY); expect(ranking.p_customer_uid).toBe('customer-1');
    expect(medians.p_category_id).toBe(CATEGORY);
  });
  it('does not silently substitute unfiltered signals if category resolution fails', async () => {
    failResolver = true;
    const response = await app().fetch(call('/stores?categoryId=biryani', true));
    expect(response.status).toBe(200);
    const body = await response.json() as { ranking: { signalStatus: string; personalization: string } };
    expect(body.ranking).toMatchObject({ signalStatus: 'unavailable', personalization: 'unavailable' });
    expect(calls.some((c) => c.url.includes('brain_store_signals') || c.url.includes('brain_category_stats'))).toBe(false);
  });
  it('distinguishes a partial signal result from observed no-affinity evidence', async () => {
    signalRows = [];
    const response = await app().fetch(call('/stores', true));
    const body = await response.json() as { ranking: { signalStatus: string; personalization: string } };
    expect(body.ranking).toMatchObject({ signalStatus: 'partial', personalization: 'partial' });
  });
  it('explains the same score with ten contributions and does not invent a distance', async () => {
    const api = app();
    const page = await (await api.fetch(call('/stores?categoryId=biryani', true))).json() as { data: Array<{ rankScore: number }> };
    const explanationResponse = await api.fetch(call(`/brain/explain/${STORE}?categoryId=biryani`, true));
    expect(explanationResponse.status).toBe(200);
    expect(explanationResponse.headers.get('cache-control')).toContain('no-store');
    const explanation = await explanationResponse.json() as { score: number; distanceKm: number | null; stages: Array<{ points: number }>; reasons: Array<{ stage: string }>; basis: { location: string; ordering: string } };
    expect(explanation.score).toBe(page.data[0]?.rankScore);
    expect(explanation.stages).toHaveLength(10);
    expect(explanation.stages.reduce((sum, stage) => sum + stage.points, 0)).toBeCloseTo(explanation.score, 1);
    expect(explanation.distanceKm).toBeNull();
    expect(explanation.reasons.some((x) => x.stage === 'geo')).toBe(false);
    expect(explanation.basis).toMatchObject({ location: 'defaulted', ordering: 'recomputed-page-local' });
  });
  it('rejects partial coordinates, duplicates, empty values and unknown query fields before database reads', async () => {
    const api = app();
    for (const query of ['lat=24', 'lat=&lng=91', 'lat=1&lat=2&lng=3', 'customer=other']) {
      expect((await api.fetch(call(`/brain/explain/${STORE}?${query}`))).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
  it('does not share-cache an anonymous location-specific catalogue', async () => {
    const response = await app().fetch(call('/stores?lat=24.9&lng=91.9'));
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('rejects malformed or incomplete catalogue coordinates before querying', async () => {
    const api = app();
    for (const query of ['lat=24', 'lat=&lng=91', 'lat=1&lat=2&lng=3']) {
      expect((await api.fetch(call(`/stores?${query}`))).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
  it('identifies an observed zero-affinity store without calling it a personalised score', async () => {
    signalRows = [{ ...signal, past_orders: 0, interaction_score: 0 }];
    const response = await app().fetch(call('/stores', true));
    const body = await response.json() as { ranking: { signalStatus: string; personalization: string } };
    expect(body.ranking).toMatchObject({ signalStatus: 'available', personalization: 'no-positive-affinity-on-page' });
  });

});
