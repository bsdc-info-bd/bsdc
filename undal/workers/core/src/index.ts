/**
 * `core.api.undal.bsdc.info.bd` — the catalog and order spine.
 *
 * This file only wires routes to the kernel. Everything with logic lives in a service, so a
 * route file stays readable in one screen and a service is testable without an HTTP request.
 *
 * ### R46: the operator's surface moved out
 *
 * Seventy-six `/admin/*` registrations that used to be interleaved below now live in
 * `workers/admin/src/index.ts`, served on `admin.api.undal.bsdc.info.bd`. The handlers did
 * not move with them: they live in `@undal/shared-ops/routes`, which both Workers import, so
 * there is one copy of every handler and the question "which Worker answers this path" is
 * answered by reading a registration list rather than by guessing from a hostname.
 *
 * Two things deliberately stayed here:
 *
 *   * `/riders/:uid/cash` is `panel.riderCash`, an operations service, but the path is a
 *     rider's own cash position and the rider app calls this Worker. Moving it would have
 *     changed a URL compiled into an installed binary.
 *   * The route *factories* for identity, referrals, onboarding, discovery and invoices are
 *     shared, because each of those files serves both an operator path and a caller's own.
 *     Each Worker registers the subset it owns.
 */
import { MAX_KYC_BODY_BYTES } from '@undal/shared-config';
import { createWorker, healthResponse, json, Router, type RouteContext } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { brainRoutes } from './routes/brain.js';
import { catalogRoutes } from './routes/catalog.js';
import { checkoutRoutes } from './routes/checkout.js';
import { codRoutes } from './routes/cod.js';
import { customerRoutes } from './routes/customer.js';
import { kitchenClockRoutes } from './routes/kitchen-clock.js';
import { lifecycleRoutes } from './routes/lifecycle.js';
import { onboardingFlowRoutes } from './routes/onboarding-flow.js';
import { substitutionRoutes } from './routes/substitutions.js';
import { throughputRoutes } from './routes/throughput.js';
import { vendorConsoleRoutes } from './routes/vendor-console.js';
import { vendorOrderRoutes } from './routes/vendor-orders.js';
import { voucherRoutes } from './routes/vouchers.js';
import { adminPanelRoutes } from '@undal/shared-ops/routes/admin';
import { discoveryRoutes } from '@undal/shared-ops/routes/discovery';
import { identityRoutes } from '@undal/shared-ops/routes/identity';
import { invoiceRoutes } from '@undal/shared-ops/routes/invoices';
import { onboardingRoutes } from '@undal/shared-ops/routes/onboarding';
import { referralRoutes } from '@undal/shared-ops/routes/referrals';
import { vendorRoutes } from '@undal/shared-ops/routes/vendor';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const catalog = catalogRoutes(deps);
  const identity = identityRoutes(deps);
  const vendor = vendorRoutes(deps);
  const panel = adminPanelRoutes(deps);
  const checkout = checkoutRoutes(deps);
  const lifecycle = lifecycleRoutes(deps);
  const subs = substitutionRoutes(deps);
  const invites = referralRoutes(deps);
  const clock = kitchenClockRoutes(deps);
  const flow = throughputRoutes(deps);
  const vouchers = voucherRoutes(deps);
  const onboarding = onboardingRoutes(deps);
  const discover_ = discoveryRoutes(deps);
  const flowOnboard = onboardingFlowRoutes(deps);
  const shopper = customerRoutes(deps);
  const vendorOrders = vendorOrderRoutes(deps);
  const console_ = vendorConsoleRoutes(deps);
  const brain = brainRoutes(deps);
  const cash = codRoutes(deps);
  const billing = invoiceRoutes(deps);
  const router = new Router();

  router
  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'core',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
            DISPATCH: deps.env.DISPATCH,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    /* ---------------------------------------------------------------------
     * R40: the customer surface. Search and the home screen are public —
     * a shared link lands on one of them, and requiring a session to render
     * the first screen makes the platform invisible to someone deciding
     * whether to sign up. Everything personal is `private`: two customers'
     * wallets are not the same document.
     * ------------------------------------------------------------------- */
    .get('/search', shopper.search, { authenticated: false })
    .get('/home', shopper.home, { authenticated: false })
    .get('/me/favourites', shopper.favourites)
    .post('/stores/:id/favourite', shopper.favourite)
    .get('/me/wallet', shopper.wallet)
    .get('/me/tier', shopper.tier)
    // R44 — the invitation card grew a campaign, a cap and a share line. `POST` keeps R40's
    // path so an installed app still redeems.
    .get('/me/referral', invites.card)
    .post('/me/referral', invites.redeem)
    .get('/me/referral/pending', invites.pendingInvitations)
    .get('/me/streak', invites.streak)

    .get('/categories', catalog.categories, { authenticated: false })
    .get('/stores', catalog.stores, { authenticated: false })
    .get('/stores/:id', catalog.store, { authenticated: false })
    .get('/stores/:id/page', catalog.storePage, { authenticated: false })
    .get('/stores/:id/menu', catalog.menu, { authenticated: false })
    // R44 — the sign on the door: whether a shop is paused or full (0195). Public, because a
    // store card that cannot say so makes a customer build a basket it will refuse.
    .get('/stores/:id/capacity', flow.capacity, { authenticated: false })
    .post('/capacity/sweep', flow.sweep, { authenticated: false })
    .get('/version', () => json({ worker: 'core', version: VERSION }), { authenticated: false })

    /* ---------------------------------------------------------------------
     * Identity. `session` is the only authenticated route that must work
     * *before* a profile exists, so it is registered `profile: false`.
     * ------------------------------------------------------------------- */
    .post('/auth/session', identity.session, { authenticated: true, profile: false })
    .get('/me', identity.me)
    .patch('/me', identity.updateMe)
    .get('/me/sign-in-methods', identity.signInMethods)

    .get('/me/addresses', identity.listAddresses)
    .post('/me/addresses', identity.addAddress)
    .delete('/me/addresses/:id', identity.removeAddress)
    .post('/me/addresses/:id/default', identity.defaultAddress)

    .get('/serviceability', identity.serviceability, { authenticated: false })

    /* ---------------------------------------------------------------------
     * Brain v1. The ranker runs inside `GET /stores`; these are the three
     * questions a screen asks that the list cannot answer on its own.
     * ------------------------------------------------------------------- */
    .post('/brain/interactions', brain.interaction)
    .get('/brain/eta', brain.eta, { authenticated: false })
    .get('/brain/explain/:id', brain.explainStore, { authenticated: false })

    /* ---------------------------------------------------------------------
     * Brain v2 (R21). The supply picture, the sky and the nudge cards.
     *
     * `zone` and `weather` are public because they are facts a customer can
     * check; the fleet itself is not, and the handler narrows it. `nudges` is the
     * caller's own history. `record-weather` is the provider's write and is
     * re-checked in the handler, because the route is mounted unauthenticated for
     * the Worker-to-Worker call.
     * ------------------------------------------------------------------- */
    .get('/brain/zone', brain.zone, { authenticated: false })
    .get('/brain/weather', brain.weather, { authenticated: false })
    .post('/brain/record-weather', brain.recordWeather, { authenticated: false })
    .get('/brain/nudges', brain.nudges)

    /* ---------------------------------------------------------------------
     * Cart, quote and orders. Everything here is the caller's own data; the
     * services take the uid from the token and never from the body, so there is
     * no `?customerUid=` to tamper with.
     * ------------------------------------------------------------------- */
    .get('/cart', checkout.getCart)
    .put('/cart/items', checkout.setItem)
    .delete('/cart/items/:itemId', checkout.removeItem)
    // R35: a line is identified by its whole choice, and its note is its own edit.
    .put('/cart/lines/:lineId/note', checkout.setNote)
    .delete('/cart', checkout.clear)

    .post('/checkout/quote', checkout.quote)

    .post('/orders', checkout.place)
    .get('/orders', checkout.list)
    // R37: the order a customer changes after placing it.
    // R40: after the delivery. Both are the customer's own order, checked in the service.
    .post('/orders/:id/tip', shopper.tip)
    .post('/orders/:id/reorder', shopper.reorder)
    .get('/orders/:id/lifecycle', lifecycle.read)
    .post('/orders/:id/items', lifecycle.addItem)
    .post('/orders/:id/cancel-line', lifecycle.cancelLine)
    .post('/orders/:id/schedule', lifecycle.schedule)
    .post('/vendor/orders/:id/substitute', lifecycle.substitute, { roles: ['vendor', 'admin'] })
    // R44 — substitution offers: the half of 0184 that let the customer refuse.
    .get('/orders/:id/substitutions', subs.list, { roles: ['customer', 'rider', 'vendor', 'admin'] })
    .post('/vendor/orders/:id/substitutions', subs.offer, { roles: ['vendor', 'admin'] })
    .post('/substitutions/:id/accept', subs.accept, { roles: ['customer', 'admin'] })
    .post('/substitutions/:id/decline', subs.decline, { roles: ['customer', 'admin'] })
    .post('/substitutions/expire', subs.expire, { authenticated: false })
    .get('/vendor/stores/:id/substitution-pressure', subs.pressure, { roles: ['vendor', 'admin'] })
    // R44 — the kitchen's clock and the note to the rider (0194).
    .get('/vendor/stores/:id/clock', clock.clock, { roles: ['vendor', 'admin'] })
    .patch('/vendor/orders/:id/prep', clock.bump, { roles: ['vendor', 'admin'] })
    .get('/orders/:id/rider-note', clock.getNote, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .put('/orders/:id/rider-note', clock.putNote, { roles: ['customer', 'admin'] })
    // R44 — the kitchen's throughput: capacity, pause, and the orders about to be late.
    .get('/vendor/stores/:id/throughput', flow.throughput, { roles: ['vendor', 'admin'] })
    // R44e — the voucher a customer types (0197). POST for the resolve because a code in a
    // query string is a code in every log between here and the phone.
    .post('/vouchers/resolve', vouchers.resolve)
    .get('/stores/:id/vouchers', vouchers.list, { roles: ['customer', 'admin'] })
    .post('/vouchers/reserve', vouchers.reserve)
    .post('/orders/:id/voucher/settle', vouchers.settle)
    .post('/orders/:id/voucher/release', vouchers.release)
    .post('/vouchers/sweep', vouchers.sweep, { authenticated: false })
    .get('/vendor/stores/:id/vouchers', vouchers.life, { roles: ['vendor', 'admin'] })
    // R44f — onboarding: the paperwork a rider and a shop actually have to send (0198).
    .get('/onboarding', onboarding.status)
    .get('/onboarding/requirements', onboarding.requirements)
    .get('/onboarding/kinds', onboarding.kinds)
    .put('/onboarding/draft', onboarding.saveDraft)
    .post('/onboarding/submit', onboarding.submit)
    .put('/onboarding/rider', onboarding.saveRider)
    .post('/onboarding/rider/submit', onboarding.submitRider)
    .post('/onboarding/onboard', onboarding.onboard)
    // R44g — discovery: the search that parses what people type (0199).
    .get('/discover', discover_.search, { authenticated: false })
    .get('/discover/suggest', discover_.suggest, { authenticated: false })
    // R45 — the onboarding interview (0201): the profile, the pin, the week, the agreement and
    // the one act that closes the form. Every one is the caller's own record.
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
    // The rider's lock screen. A read, so it costs the read budget and nothing else.
    .get('/me/cash/gate', flowOnboard.cashGate, { roles: ['rider', 'admin'] })
    .get('/onboarding/cuisines', flowOnboard.cuisines)
    .put('/vendor/stores/:id/capacity', flow.setCapacity, { roles: ['vendor', 'admin'] })
    .get('/disputes/:id/file', lifecycle.dispute)
    .post('/disputes/:id/evidence', lifecycle.evidence)
    .get('/orders/:id', checkout.get)
    .post('/orders/:id/pickup', checkout.verify, { roles: ['rider', 'vendor', 'admin'] })

    /* Response 17: what the customer can say about an order they received. The
     * database guard (0169) is the authority on every rule here. */
    .get('/reviews/reviewable', checkout.reviewable)
    .get('/inbox', checkout.inbox)
    .post('/reviews', checkout.review)
    .get('/orders/:id/review', checkout.reviewFor)

    /* ---------------------------------------------------------------------
     * Vendor. Everything here acts on the caller's *own* store; the service
     * re-checks ownership against the row rather than trusting the URL, so an
     * admin override is the only way to touch someone else's.
     * ------------------------------------------------------------------- */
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

    /* The order board. Only the three kitchen moves exist: dispatch owns
     * `rider_assigned` and a rider owns everything after it. */
    .get('/vendor/orders', vendorOrders.board, { roles: ['vendor', 'admin'] })
    .get('/vendor/orders/:id', vendorOrders.get, { roles: ['vendor', 'admin'] })
    .get('/vendor/orders/:id/prep', vendorOrders.prepSuggestion, { roles: ['vendor', 'admin'] })
    .post('/vendor/orders/:id/accept', vendorOrders.accept, { roles: ['vendor', 'admin'] })
    .post('/vendor/orders/:id/start', vendorOrders.start, { roles: ['vendor', 'admin'] })
    .post('/vendor/orders/:id/ready', vendorOrders.ready, { roles: ['vendor', 'admin'] })
    .patch('/vendor/orders/:id/prep', vendorOrders.shortenPrep, { roles: ['vendor', 'admin'] })
    .post('/vendor/orders/prep/step', vendorOrders.step, { roles: ['vendor', 'admin'] })

    .get('/vendor/stores/:id/prep-stats', vendorOrders.prepStats, { roles: ['vendor', 'admin'] })

    /* R43: the kitchen console. The store is `?storeId=` on every route, because a vendor may
     * own several branches and defaulting to "the first" silently 86s the wrong kitchen. */
    .get('/vendor/console/state', console_.state, { roles: ['vendor', 'admin'] })
    .put('/vendor/console/state', console_.setState, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/menu', console_.menu, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/menu/:itemId/86', console_.blackout, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/menu/:itemId/back', console_.unblackout, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/reviews', console_.reviews, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/reviews/:id/reply', console_.reply, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/ledger', console_.ledger, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/items', console_.items, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/promos', console_.promos, { roles: ['vendor', 'admin'] })
    .put('/vendor/console/promos/:id/code', console_.setCode, { roles: ['vendor', 'admin'] })
    // Response 16: the weekly statement the vendor app's fourth tab reads. A GET with
    // no side effect, so it needs no idempotency key.
    .get('/vendor/stores/:id/statement', vendor.statement, { roles: ['vendor', 'admin'] })

    .get('/vendor/kyc', vendor.myKyc, { roles: ['vendor', 'rider'] })
    .post('/vendor/kyc', vendor.submitKyc, {
      roles: ['vendor', 'rider'],
      // A KYC submission is up to three document URLs and a note; the default 256 KB
      // is already generous, but a rejection reason written in Bengali is 3 bytes a
      // character and this is the one form a person fills in under stress.
      maxBodyBytes: MAX_KYC_BODY_BYTES,
    })

    /* Uploads are for anyone who can own an image: avatars, logos, documents. */
    .post('/me/uploads/sign', vendor.signUpload)
    // A rider's own outstanding cash, so the app can explain the lock before the
    // shift button is drawn. The service checks the uid; the router admits both.
    .get('/riders/:uid/cash', panel.riderCash, { roles: ['rider', 'admin'] })
    // A6's rider half: declare the cash back, correct a pending declaration, and
    // read the history. Every route here is scoped to the session's own uid.
    .get('/me/cod', cash.cash, { roles: ['rider'] })
    .get('/me/cod/remittances', cash.declarations, { roles: ['rider'] })
    .post('/me/cod/shifts/:id/remit', cash.remit, { roles: ['rider'] })
    .patch('/me/cod/remittances/:id', cash.correct, { roles: ['rider'] })
    // Response 23: the week's document. A rider sees Fridays, a vendor sees Saturdays,
    // and the operator's run issues and decides.
    .get('/me/invoices', billing.mine, { roles: ['rider', 'vendor', 'admin'] })
    .post('/me/invoices/:id/document', billing.attach, { roles: ['rider', 'vendor', 'admin'] });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'core',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },
};

/**
 * The router, for tests and for the handover registry.
 *
 * `index.ts` is the only place that knows every route, so it is the only place the
 * route list can be read without a database — `createDeps` is what reaches for
 * PostgREST, and a caller of this never runs it.
 */
export { buildRouter as buildRouterForTest };
