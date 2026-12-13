/**
 * `admin.api.undal.bsdc.info.bd` — the operator's surface, on its own Worker.
 *
 * Split out of `core` at R46 for one reason that is operational rather than tidy: a heavy
 * operator query — a ninety-day revenue report, a fleet-wide anomaly sweep, a bulk KYC
 * decision — used to run in the same isolate as a customer adding an item to a basket. Now
 * it cannot. The two paths have different traffic, different abuse patterns and different
 * consequences when they are slow, and `14-handover.md`'s rate-limit inventory already
 * treated reads and writes as separate budgets; this makes the separation physical.
 *
 * Every handler here is imported from `@undal/shared-ops/routes`, the same module `core`
 * imports the shared ones from. Nothing is copied and no Worker imports another, which
 * `scripts/audit-ops-exports.mjs` enforces.
 *
 * ### What is registered here and only here
 *
 * Seventy-six `/admin/*` paths. Three of them are not staff-gated and that is deliberate:
 *
 *   * `/admin/rbac` is callable by any signed-in account, because the panel asks who it is
 *     and a customer hitting it must receive an empty capability list rather than a 403 that
 *     looks like a broken login.
 *   * `/admin/invoices/close-week`, `/admin/invoices/render-pending` and `/admin/fraud/sweep`
 *     are mounted unauthenticated and re-check `UNDAL_INTERNAL_SECRET` in the handler, which
 *     is how a cron on another Worker calls them.
 *
 * `/admin/kyc/queue` was registered twice in `core`, against `onboarding.queue` and
 * `panel.kycQueue`. The router stores an array and `match()` returns the first hit, so the
 * second handler was unreachable and had been since it was added. Only the first is
 * registered here; the dead one is gone rather than moved.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { adminPanelRoutes } from '@undal/shared-ops/routes/admin';
import { analyticsRoutes } from '@undal/shared-ops/routes/analytics';
import { discoveryRoutes } from '@undal/shared-ops/routes/discovery';
import { fleetRoutes } from '@undal/shared-ops/routes/fleet';
import { fraudRoutes } from '@undal/shared-ops/routes/fraud';
import { governanceRoutes } from '@undal/shared-ops/routes/governance';
import { identityRoutes } from '@undal/shared-ops/routes/identity';
import { invoicePdfRoutes } from '@undal/shared-ops/routes/invoice-pdf';
import { invoiceRoutes } from '@undal/shared-ops/routes/invoices';
import { onboardingRoutes } from '@undal/shared-ops/routes/onboarding';
import { referralRoutes } from '@undal/shared-ops/routes/referrals';
import { adminRoutes } from '@undal/shared-ops/routes/vendor';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const identity = identityRoutes(deps);
  const admin = adminRoutes(deps);
  const panel = adminPanelRoutes(deps);
  const invites = referralRoutes(deps);
  const onboarding = onboardingRoutes(deps);
  const discover_ = discoveryRoutes(deps);
  const fraud = fraudRoutes(deps);
  const statements = invoicePdfRoutes(deps);
  const fleet = fleetRoutes(deps);
  const gov = governanceRoutes(deps);
  const stats = analyticsRoutes(deps);
  const billing = invoiceRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'admin',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => json({ worker: 'admin', version: VERSION }), { authenticated: false })
    .get('/admin/referrals/held', invites.held, { roles: ['admin'] })
    .post('/admin/referrals/:id/decide', invites.decide, { roles: ['admin'] })
    .post('/admin/applications/:id/decide', onboarding.decide, { roles: ['admin'] })
    .get('/admin/kyc/queue', onboarding.queue, { roles: ['admin'] })
    .get('/admin/search-gaps', discover_.gaps, { roles: ['admin'] })
    // R44h — the fraud queue (0200): the signals the platform already computed, in one list.
    .get('/admin/fraud', fraud.queue, { roles: ['admin'] })
    .post('/admin/fraud/sweep', fraud.sweep, { authenticated: false })
    .post('/admin/fraud/:id/decide', fraud.decide, { roles: ['admin'] })
    .get('/admin/fraud/history', fraud.history, { roles: ['admin'] })
    // R45 — the statement document (0202). Closing a week and rendering its files are two
    // acts: the numbers are the contract and the PDF is a copy of it.
    .post('/admin/invoices/close-week', statements.closeWeek, { authenticated: false })
    .post('/admin/invoices/render-pending', statements.renderPending, { authenticated: false })
    .get('/admin/invoices/:id/check', statements.check, { roles: ['admin'] })
    .post('/admin/invoices/:id/render', statements.render, { roles: ['admin'] })
    .get('/admin/invoices/:id/document', statements.document, { roles: ['admin'] })

    .get('/admin/users', identity.listUsers, { roles: ['admin'] })
    .post('/admin/users/:uid/role', identity.setRole, { roles: ['admin'] })

    /* ---------------------------------------------------------------------
     * Admin. Category CRUD is here rather than in `vendor.*` because the tree
     * is shared reference data, not a vendor's property.
     * ------------------------------------------------------------------- */
    .get('/admin/categories', admin.allCategories, { roles: ['admin'] })
    .post('/admin/categories', admin.createCategory, { roles: ['admin'] })
    .patch('/admin/categories/:id', admin.updateCategory, { roles: ['admin'] })
    .delete('/admin/categories/:id', admin.deleteCategory, { roles: ['admin'] })

    .get('/admin/stores', admin.pendingStores, { roles: ['admin'] })
    .post('/admin/stores/:id/decision', admin.decideStore, { roles: ['admin'] })
    .get('/admin/stores/:id/menu', admin.storeMenu, { roles: ['admin'] })
    .get('/admin/kyc', admin.pendingKyc, { roles: ['admin'] })
    .post('/admin/kyc/:id/decision', admin.decideKyc, { roles: ['admin'] })

    /* ---------------------------------------------------------------------
     * Response 18 — the operator's own surface. Read paths are cacheable by
     * nothing (they are live and per-caller); the writes are idempotency-keyed
     * like every other state change on this API.
     * ------------------------------------------------------------------- */
    .get('/admin/overview', panel.overview, { roles: ['admin'] })
    .get('/admin/tower', panel.tower, { roles: ['admin'] })
    .get('/admin/tower/:id', panel.orderDetail, { roles: ['admin'] })
    .get('/admin/orders/:id', panel.orderDetail, { roles: ['admin'] })
    .get('/admin/audit', panel.audit, { roles: ['admin'] })
    // Callable by every signed-in account: the page asks who it is, and a customer
    // hitting it must get an empty capability list rather than a 403 that looks
    // like a broken login.
    .get('/admin/rbac', panel.rbac)
    .post('/admin/orders/:id/cancel', panel.cancel, { roles: ['admin'] })
    .post('/admin/orders/:id/advance', panel.advance, { roles: ['admin'] })
    .post('/admin/orders/:id/refund', panel.refund, { roles: ['admin'] })

    /* A2 — the command map. The fleet read is one query; the zones are editable. */
    // R38: the fleet super-map's reads and its one action.
    // R39: the panel's own operators, their second factors, and the money.
    .get('/admin/me', gov.whoAmI, { roles: ['admin'] })
    .get('/admin/staff', gov.staff, { roles: ['admin'] })
    // R41: what the platform earned and what it gave up on. Reads for compliance and
    // finance; the one write is the settlement, which needs `payouts.pay`.
    .get('/admin/analytics/revenue', stats.revenue, { roles: ['admin'] })
    .get('/admin/analytics/stores', stats.stores, { roles: ['admin'] })
    .get('/admin/analytics/retention', stats.retention, { roles: ['admin'] })
    .get('/admin/outbox', stats.outbox, { roles: ['admin'] })
    .get('/admin/jobs', stats.jobs, { roles: ['admin'] })
    .get('/admin/settlements', stats.settlements, { roles: ['admin'] })
    .post('/admin/settlements', stats.settle, { roles: ['admin'] })
    .get('/admin/reads', gov.reads, { roles: ['admin'] })
    .post('/admin/mfa/verify', gov.verifyMfa, { roles: ['admin'] })
    .get('/admin/payouts', gov.payouts, { roles: ['admin'] })
    .get('/admin/payouts/balance', gov.balance, { roles: ['admin'] })
    .get('/admin/payouts/:id', gov.payout, { roles: ['admin'] })
    .post('/admin/payouts', gov.raise, { roles: ['admin'] })
    .post('/admin/payouts/:id/move', gov.move, { roles: ['admin'] })
    .get('/admin/fleet/anomalies', fleet.anomalies, { roles: ['admin'] })
    .get('/admin/fleet/zones', fleet.zones, { roles: ['admin'] })
    .post('/admin/orders/:id/reassign', fleet.reassign, { roles: ['admin'] })
    .get('/admin/map', panel.map, { roles: ['admin'] })
    .get('/admin/zones/templates', panel.templates, { roles: ['admin'] })
    .put('/admin/zones/:id', panel.saveZone, { roles: ['admin'] })
    .delete('/admin/zones/:id', panel.deleteZone, { roles: ['admin'] })
    // A5 — pricing. The preview is a POST because it carries a proposed value, and
    // it writes nothing; that is the whole reason an operator can preview freely.
    .get('/admin/pricing', panel.pricing, { roles: ['admin'] })
    .put('/admin/pricing/:key', panel.savePricing, { roles: ['admin'] })
    .post('/admin/pricing/:key/preview', panel.previewPricing, { roles: ['admin'] })

    /* A5's second half (R36): the zone × vehicle fare matrix a delivery is priced from. */
    .get('/admin/fares', panel.fareMatrix, { roles: ['admin'] })
    .put('/admin/fares', panel.saveFareMatrix, { roles: ['admin'] })
    .post('/admin/fares/preview', panel.previewFareMatrix, { roles: ['admin'] })
    .get('/admin/demand', panel.demand, { roles: ['admin'] })
    .post('/admin/kyc/:id/decide', panel.decideKyc, { roles: ['admin'] })
    .post('/admin/kyc/bulk', panel.decideKycBulk, { roles: ['admin'] })
    .get('/admin/menu/flags', panel.menuFlags, { roles: ['admin'] })
    .post('/admin/menu/:id/unlist', panel.unlistItem, { roles: ['admin'] })
    // A7's dispute half, and A6's cash.
    .get('/admin/disputes', panel.disputes, { roles: ['admin'] })
    .post('/admin/disputes/:id/move', panel.moveDispute, { roles: ['admin'] })
    .get('/admin/remittances', panel.remittances, { roles: ['admin'] })
    .post('/admin/remittances/:id/decide', panel.decideRemittance, { roles: ['admin'] })
    .get('/admin/invoices', billing.queue, { roles: ['admin'] })
    .post('/admin/invoices/issue', billing.issue, { roles: ['admin'] })
    .post('/admin/invoices/:id/decide', billing.decide, { roles: ['admin'] })
    .put('/admin/promos', panel.savePromo, { roles: ['admin'] });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'admin',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },
};

/** The router, for tests and for the feature registry. See `core`'s identical export. */
export { buildRouter as buildRouterForTest };
