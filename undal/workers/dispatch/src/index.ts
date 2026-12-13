/**
 * `dispatch.api.undal.bsdc.info.bd` — the Worker that hands a bag to a person.
 *
 * Two things make this Worker different from `core`:
 *
 *   * **Half of it is service-to-service.** `/assign`, `/batch/plan` and the offer
 *     sweep are called by `core` (after a vendor accepts) and by the realtime tick,
 *     never by a phone. They are guarded by a shared secret rather than a token,
 *     because the caller is the platform.
 *   * **The rider half is thin on purpose.** `accept`, `reject`, `pickup` and
 *     `dropoff` all delegate to a database function that re-checks ownership. A
 *     dispatch Worker that trusted its own role check would be one refactor away
 *     from letting a rider accept someone else's bag.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { courierRoutes } from './routes/courier.js';
import { dispatchRoutes } from './routes/dispatch.js';
import { supportRoutes } from './routes/support.js';
import { queueRoutes } from './routes/queue.js';
import { riderMoneyRoutes } from './routes/rider-money.js';
import { runSheetRoutes } from './routes/run-sheet.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const dispatch = dispatchRoutes(deps);
  const support = supportRoutes(deps);
  const courier = courierRoutes(deps);
  const queue = queueRoutes(deps);
  const money = riderMoneyRoutes(deps);
  const sheet = runSheetRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'dispatch',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
            NOTIFICATIONS: deps.env.NOTIFICATIONS,
            TRACKING: deps.env.TRACKING,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => json({ worker: 'dispatch', version: VERSION }), {
      authenticated: false,
    })

    /* Platform → dispatch. Secret-guarded inside the handler. */
    .post('/assign', dispatch.assign, { authenticated: false })
    .post('/batch/plan', dispatch.batchPlan, { authenticated: false })
    // R36: a plan becomes an offer, and a rider answers it. The offer is the platform's;
    // the answer is the rider's own.
    .post('/batch/offer', dispatch.batchOffer, { authenticated: false })
    .get('/batch/current', dispatch.batchCurrent, { roles: ['rider'] })
    .post('/batch/:id/accept', dispatch.batchAccept, { roles: ['rider'] })
    .post('/batch/:id/reject', dispatch.batchReject, { roles: ['rider'] })
    .post('/offers/sweep', dispatch.sweep, { authenticated: false })

    /* R47 — the sheet a batch becomes once somebody accepts it. `0210` holds the sequence and
     * the refusals; these routes are the caller and the translation. The rider routes all read
     * the caller's own uid, and the cancellation route is the platform's: a rider who could
     * skip their own stops could close a batch without driving it. */
    .post('/batch/:id/sheet', sheet.open, { roles: ['rider'] })
    .get('/me/sheet', sheet.mine, { roles: ['rider'] })
    .post('/batch/:id/sheet/:seq/done', sheet.done, { roles: ['rider'] })
    .get('/batch/:id/progress', sheet.progress, { roles: ['rider', 'admin'] })
    .get('/batch/:id/ledger', sheet.ledger, { roles: ['admin'] })
    .post('/batch/:id/sheet/cancellations', sheet.cancellations, { authenticated: false })

    /* R44 — what happens when nobody takes the batch. The two writes are the platform's
     * (secret-guarded in the handler); `offers` and `route` are the rider's own reads. */
    .get('/batch/:id/offers', queue.offers, { roles: ['rider', 'admin'] })
    .post('/batch/:id/redispatch', queue.redispatch, { authenticated: false })
    .post('/batch/:id/rewind', queue.rewind, { authenticated: false })
    .get('/me/route', queue.route, { roles: ['rider', 'admin'] })

    /* R44 — the rider's money: the balance, the catalogue a fine came from, and the
     * rider's own argument against one. Every read is the caller's own uid. */
    .get('/me/earnings', money.earnings, { roles: ['rider', 'admin'] })
    .get('/penalty-rules', money.rules, { roles: ['rider', 'admin'] })
    .post('/penalties/:id/dispute', money.dispute, { roles: ['rider'] })
    .get('/admin/disputes', money.queue, { roles: ['admin'] })
    .post('/admin/disputes/:id/decide', money.decide, { roles: ['admin'] })
    .post('/admin/penalties', money.raise, { roles: ['admin'] })

    /* Rider → dispatch. */
    .get('/offers/current', dispatch.current, { roles: ['rider', 'admin'] })
    .post('/offers/:id/accept', dispatch.accept, { roles: ['rider', 'admin'] })
    .post('/offers/:id/reject', dispatch.reject, { roles: ['rider', 'admin'] })

    .post('/pickup/verify', dispatch.pickupVerify, { roles: ['rider', 'admin'] })
    .post('/dropoff/verify', dispatch.dropoffVerify, { roles: ['rider', 'admin'] })

    /* R42: proof of delivery, and the week a rider books.
     *
     * The PIN is a conversation and the proof is a row, so they are two routes: a rider
     * who mistypes must retry without having filed anything, and a phone that files a
     * photo twice must get its own row back rather than a duplicate.
     */
    .get('/delivery/:orderId/proof-rules', courier.proofRules, { roles: ['rider', 'admin'] })
    .post('/delivery/:orderId/pin', courier.checkPin, { roles: ['rider', 'admin'] })
    .post('/delivery/:orderId/proof', courier.recordProof, { roles: ['rider', 'admin'] })
    .get('/shifts', courier.shifts, { roles: ['rider', 'admin'] })
    .post('/shifts/:id/book', courier.bookShift, { roles: ['rider', 'admin'] })
    // R44 — the order thread. Every role shares these URLs; the token decides.
    .get('/orders/:id/messages', support.thread, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .get('/messages', support.inbox, { roles: ['customer', 'rider', 'vendor', 'admin'] })
    .get('/messages/unread', support.unread, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .get('/messages/quick-replies', support.quickReplies, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .post('/orders/:id/messages', support.send, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .post('/orders/:id/messages/read', support.read, {
      roles: ['customer', 'rider', 'vendor', 'admin'],
    })
    .put('/messages/:id', support.edit, { roles: ['admin'] })
    .get('/messages/:id/history', support.history, { roles: ['admin'] });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'dispatch',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },
};

/** Exported for the route-level tests, which build the router without a runtime. */
export { buildRouter as buildRouterForTest };
