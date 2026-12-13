/**
 * The shared harness for the vendor route suites.
 *
 * Not a test file — no `describe` — so vitest collects nothing here. It exists because two
 * suites now need the same scripted PostgREST: `vendor-routes.test.ts` for stores, menus,
 * categories, uploads and statements, and `vendor-variants.test.ts` for R34's options
 * editor. A single 899-line file was the alternative, and the budget refused it.
 */
import { afterEach, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { adminRoutes, vendorRoutes } from '@undal/shared-ops/routes/vendor';
import { substitutionRoutes } from '../src/routes/substitutions.js';
import { referralRoutes } from '@undal/shared-ops/routes/referrals';
import { kitchenClockRoutes } from '../src/routes/kitchen-clock.js';
import { throughputRoutes } from '../src/routes/throughput.js';
import { voucherRoutes } from '../src/routes/vouchers.js';
import { onboardingRoutes } from '@undal/shared-ops/routes/onboarding';
import { discoveryRoutes } from '@undal/shared-ops/routes/discovery';
import { fraudRoutes } from '@undal/shared-ops/routes/fraud';
import { onboardingFlowRoutes } from '../src/routes/onboarding-flow.js';
import { invoicePdfRoutes } from '@undal/shared-ops/routes/invoice-pdf';

/**
 * Store, menu, category and upload routes against a scripted PostgREST.
 *
 * The tests that matter are the refusals: a second vendor editing someone
 * else's menu, a customer reaching a vendor route, a cycle in the category
 * tree, and an oversized "KYC document" that must be rejected before any
 * signature is minted.
 */

export const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  IMGBB_API_KEY: 'imgbb-key',
  CLOUDINARY_CLOUD_NAME: 'undal',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
  // R45: the unsigned preset the statement PDFs are uploaded with.
  CLOUDINARY_UPLOAD_PRESET: 'undal_unsigned',
  // The service-token routes (the substitution sweep) present it; the harness's
  // `call` attaches it only when a test asks, so a missing header still fails.
  UNDAL_INTERNAL_SECRET: 'secret',
};

export interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

/** The store every fixture belongs to; `owned-by-other` is the intruder's. */
export const STORE = '11111111-1111-4111-8111-111111111111';
export const OTHER_STORE = '22222222-2222-4222-8222-222222222222';
export const ITEM = '33333333-3333-4333-8333-333333333333';

export function storeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: STORE,
    owner_uid: 'vend-1',
    type: 'restaurant',
    status: 'pending',
    name: 'Rahman Kitchen',
    description: '',
    logo_url: '',
    cover_url: '',
    lat: 24.8949,
    lng: 91.8687,
    address: 'Zindabazar, Sylhet',
    phone: '01711111111',
    prep_base_min: 20,
    schedule: {},
    on_demand_only: false,
    avg_rating: 0,
    rating_count: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export const validSchedule = {
  mon: { open: true, from: '09:00', to: '22:00' },
  tue: { open: true, from: '09:00', to: '22:00' },
  wed: { open: true, from: '09:00', to: '22:00' },
  thu: { open: true, from: '09:00', to: '22:00' },
  fri: { open: true, from: '09:00', to: '22:00' },
  sat: { open: false, from: '09:00', to: '22:00' },
  sun: { open: false, from: '09:00', to: '22:00' },
};

export const draft = {
  name: 'Rahman Kitchen',
  type: 'restaurant',
  description: 'Home-style Sylheti food',
  phone: '01711111111',
  address: 'Zindabazar, Sylhet',
  coordinate: { lat: 24.8949, lng: 91.8687 },
  schedule: validSchedule,
  categoryIds: ['44444444-4444-4444-8444-444444444444'],
  onDemandOnly: false,
  prepBaseMinutes: 20,
  logoUrl: '',
  coverUrl: '',
};

export const requests: Array<{ method: string; url: string; body: unknown }> = [];

export function stub(responses: Scripted[]) {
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

const verifyAs = (uid: string) => async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: uid,
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  } as TokenClaims;
};

export function buildApp(options: { uid?: string; role?: Role | null; script: Scripted[] }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'vendor' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'vend-1'),
    loadRole: async () => role,
  });

  const vendor = vendorRoutes(deps);
  const admin = adminRoutes(deps);
  const subs = substitutionRoutes(deps);
  const invites = referralRoutes(deps);
  const clock = kitchenClockRoutes(deps);
  const flow = throughputRoutes(deps);
  const vouchers = voucherRoutes(deps);
  const onboarding = onboardingRoutes(deps);
  const discover_ = discoveryRoutes(deps);
  const fraud = fraudRoutes(deps);
  const flowOnboard = onboardingFlowRoutes(deps);
  const statements = invoicePdfRoutes(deps);

  const router = new Router()
    .get('/vendor/stores', vendor.listStores, { roles: ['vendor', 'admin'] })
    .post('/vendor/stores', vendor.createStore, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id', vendor.getStore, { roles: ['vendor', 'admin'] })
    .patch('/vendor/stores/:id', vendor.updateStore, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id/menu', vendor.listMenu, { roles: ['vendor', 'admin'] })
    .post('/vendor/stores/:id/menu', vendor.addMenuItem, { roles: ['vendor', 'admin'] })
    .patch('/vendor/menu/:itemId', vendor.updateMenuItem, { roles: ['vendor', 'admin'] })
    .delete('/vendor/menu/:itemId', vendor.removeMenuItem, { roles: ['vendor', 'admin'] })
    .get('/vendor/menu/:itemId/variants', vendor.listVariants, { roles: ['vendor', 'admin'] })
    .put('/vendor/menu/:itemId/variants', vendor.replaceVariants, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id/statement', vendor.statement, { roles: ['vendor', 'admin'] })
    .get('/vendor/kyc', vendor.myKyc, { roles: ['vendor', 'rider'] })
    .post('/me/uploads/sign', vendor.signUpload)
    .get('/admin/categories', admin.allCategories, { roles: ['admin'] })
    .post('/admin/categories', admin.createCategory, { roles: ['admin'] })
    .patch('/admin/categories/:id', admin.updateCategory, { roles: ['admin'] })
    .delete('/admin/categories/:id', admin.deleteCategory, { roles: ['admin'] })
    .post('/admin/stores/:id/decision', admin.decideStore, { roles: ['admin'] })
    // R44 — substitution offers.
    .get('/orders/:id/substitutions', subs.list, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .post('/vendor/orders/:id/substitutions', subs.offer, { roles: ['vendor', 'admin'] })
    .post('/substitutions/:id/accept', subs.accept, { roles: ['customer', 'admin'] })
    .post('/substitutions/:id/decline', subs.decline, { roles: ['customer', 'admin'] })
    .post('/substitutions/expire', subs.expire, { authenticated: false })
    .get('/vendor/stores/:id/substitution-pressure', subs.pressure, {
      roles: ['vendor', 'admin'],
    })
    // R44 — the invitation programme (0193).
    .get('/me/referral', invites.card)
    .post('/me/referral', invites.redeem)
    .get('/me/referral/pending', invites.pendingInvitations)
    .get('/me/streak', invites.streak)
    .get('/admin/referrals/held', invites.held, { roles: ['admin'] })
    .post('/admin/referrals/:id/decide', invites.decide, { roles: ['admin'] })
    // R44 — the kitchen's clock and the rider note (0194).
    .get('/vendor/stores/:id/clock', clock.clock, { roles: ['vendor', 'admin'] })
    .patch('/vendor/orders/:id/prep', clock.bump, { roles: ['vendor', 'admin'] })
    .get('/orders/:id/rider-note', clock.getNote, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .put('/orders/:id/rider-note', clock.putNote, { roles: ['customer', 'admin'] })
    // R44 — throughput (0195).
    .get('/stores/:id/capacity', flow.capacity, { authenticated: false })
    .post('/capacity/sweep', flow.sweep, { authenticated: false })
    .get('/vendor/stores/:id/throughput', flow.throughput, { roles: ['vendor', 'admin'] })
    .put('/vendor/stores/:id/capacity', flow.setCapacity, { roles: ['vendor', 'admin'] })
    // R44e — vouchers (0197).
    .post('/vouchers/resolve', vouchers.resolve)
    .get('/stores/:id/vouchers', vouchers.list, { roles: ['customer', 'admin'] })
    .post('/vouchers/reserve', vouchers.reserve)
    .post('/orders/:id/voucher/settle', vouchers.settle)
    .post('/orders/:id/voucher/release', vouchers.release)
    .post('/vouchers/sweep', vouchers.sweep, { authenticated: false })
    .get('/vendor/stores/:id/vouchers', vouchers.life, { roles: ['vendor', 'admin'] })
    // R44f — onboarding (0198).
    .get('/onboarding', onboarding.status)
    .get('/onboarding/requirements', onboarding.requirements)
    .get('/onboarding/kinds', onboarding.kinds)
    .put('/onboarding/draft', onboarding.saveDraft)
    .post('/onboarding/submit', onboarding.submit)
    .put('/onboarding/rider', onboarding.saveRider)
    .post('/onboarding/rider/submit', onboarding.submitRider)
    .post('/onboarding/onboard', onboarding.onboard)
    .post('/admin/applications/:id/decide', onboarding.decide, { roles: ['admin'] })
    .get('/admin/kyc/queue', onboarding.queue, { roles: ['admin'] })
    // R44g — discovery (0199).
    .get('/discover', discover_.search, { authenticated: false })
    .get('/discover/suggest', discover_.suggest, { authenticated: false })
    .get('/admin/search-gaps', discover_.gaps, { roles: ['admin'] })
    // R44h — the fraud queue (0200).
    .get('/admin/fraud', fraud.queue, { roles: ['admin'] })
    .post('/admin/fraud/sweep', fraud.sweep, { authenticated: false })
    .post('/admin/fraud/:id/decide', fraud.decide, { roles: ['admin'] })
    .get('/admin/fraud/history', fraud.history, { roles: ['admin'] })
    // R45 — the onboarding interview (0201).
    .get('/onboarding/state', flowOnboard.state)
    .get('/onboarding/check', flowOnboard.check)
    .put('/onboarding/profile', flowOnboard.saveProfile)
    .put('/onboarding/device', flowOnboard.saveDevice)
    .put('/onboarding/hours', flowOnboard.saveHours)
    .get('/onboarding/pin', flowOnboard.previewPin)
    .put('/onboarding/pin', flowOnboard.savePin)
    .put('/onboarding/agreement', flowOnboard.acceptAgreement)
    .post('/onboarding/flow/submit', flowOnboard.submit)
    .post('/onboarding/store', flowOnboard.openStore, { roles: ['vendor', 'admin'] })
    .get('/me/cash/gate', flowOnboard.cashGate, { roles: ['rider', 'admin'] })
    .get('/onboarding/cuisines', flowOnboard.cuisines)
    // R45 — the statement document (0202).
    .post('/admin/invoices/close-week', statements.closeWeek, { authenticated: false })
    .post('/admin/invoices/render-pending', statements.renderPending, { authenticated: false })
    .get('/admin/invoices/:id/check', statements.check, { roles: ['admin'] })
    .post('/admin/invoices/:id/render', statements.render, { roles: ['admin'] })
    .get('/admin/invoices/:id/document', statements.document, { roles: ['admin'] });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth });
}

export const call = (
  app: { fetch: (request: Request) => Promise<Response> },
  path: string,
  init: {
    method?: string;
    body?: unknown;
    token?: string;
    /** Extra headers, for the service-token routes (`X-Internal-Secret`). */
    headers?: Record<string, string>;
  } = {},
) =>
  app.fetch(
    new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${init.token ?? 'good'}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});
