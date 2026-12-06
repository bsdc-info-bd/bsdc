/**
 * `tracking.api.undal.bsdc.info.bd` — where the rider is.
 *
 * The only Undal Worker that writes continuously, and the only one whose data has a
 * **lifetime**: every row in D1 belongs to a rider who is currently working, and it
 * is deleted when they stop. That is not a retention policy bolted on afterwards;
 * it is the shape of the tables (one row per rider, upserted) and the reason the
 * free tier holds a fleet.
 *
 * Two entry points:
 *
 *   * `fetch` — the eight routes in 03 §7.
 *   * `scheduled` — the hourly sweep. Cloudflare cron calls `scheduled()` with no
 *     HTTP request at all, so the sweep cannot live only in a route. The route
 *     remains for a manual run and for CI's smoke test, and both call `sweep()`.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { trackingRoutes } from './routes/tracking.js';
import { sweep } from './services/tracker.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const tracking = trackingRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'tracking',
          version: VERSION,
          bindings: {
            DB: deps.env.DB,
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
            CRON_SECRET: deps.env.CRON_SECRET,
            NOTIFICATIONS: deps.env.NOTIFICATIONS,
            DISPATCH: deps.env.DISPATCH,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => json({ worker: 'tracking', version: VERSION }), {
      authenticated: false,
    })
    .get('/tracking/summary', tracking.summary, { authenticated: false })

    /* The rider's own phone. */
    .post('/tracking/point', tracking.point, { roles: ['rider', 'admin'] })
    .post('/tracking/online', tracking.online, { roles: ['rider', 'admin'] })
    .post('/tracking/offline', tracking.offline, { roles: ['rider', 'admin'] })
    .post('/tracking/end-shift', tracking.endShift, { roles: ['rider', 'admin'] })

    /* Readers. Any signed-in account, narrowed inside the handler. */
    .get('/tracking/rider/:id', tracking.rider)
    .get('/tracking/order/:orderId', tracking.order)

    /* The platform's paths, secret-guarded. */
    .post('/tracking/sweep', tracking.sweep, { authenticated: false })
    .post('/tracking/purge', tracking.purge, { authenticated: false });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'tracking',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },

  /**
   * The hourly sweep.
   *
   * `waitUntil` is not available on this shape of trigger in every runtime, so the
   * sweep is awaited: it is a handful of `DELETE`s and finishing it is the point of
   * the trigger. A failure is logged by Cloudflare's own invocation log rather than
   * thrown, because throwing would mark the cron run failed for a sweep that will
   * run again in an hour anyway.
   */
  async scheduled(context: { cron?: string }, env: Env): Promise<void> {
    const deps = createDeps(env);
    try {
      const result = await sweep(deps);
      console.log(
        JSON.stringify({
          event: 'tracking.sweep',
          cron: context.cron ?? '',
          ...result,
        }),
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'tracking.sweep.failed',
          cron: context.cron ?? '',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  },
};

export { buildRouter as buildRouterForTest };
