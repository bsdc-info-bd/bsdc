/**
 * `hybrid-core.api.undal.bsdc.info.bd` — the platform's only cross-system writer.
 *
 * Everything else reads from one store and writes to the same one. This Worker is
 * the seam: it reads the order from Postgres, the dot from D1, and pushes to a
 * phone through `notifications` — and the discipline that keeps three systems
 * coherent is that **every write is derived from the record, not from the request**.
 * `POST /sync/order` takes an order id and nothing else; the status it fans out is
 * whatever the database says at that moment. Replaying it is therefore safe, which
 * is the only kind of idempotence a retried webhook can actually use.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { syncRoutes } from './routes/sync.js';
import { liveOrders, readRiderFix } from './services/bridge.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const sync = syncRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'hybrid-core',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
            CRON_SECRET: deps.env.CRON_SECRET,
            TRACKING: deps.env.TRACKING,
            NOTIFICATIONS: deps.env.NOTIFICATIONS,
            DISPATCH: deps.env.DISPATCH,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => json({ worker: 'hybrid-core', version: VERSION }), {
      authenticated: false,
    })

    /* The bridge. All four are secret-guarded inside the handler. */
    .post('/sync/order', sync.order, { authenticated: false })
    .post('/sync/presence', sync.presence, { authenticated: false })
    .post('/sync/purge', sync.purge, { authenticated: false })

    /* The 2 s poll, driven by a cron trigger. */
    .post('/sync/tick', sync.tick, { authenticated: false });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'hybrid-core',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },

  /**
   * The poll tick.
   *
   * Cron delivers `scheduled()` with no request, so the tick cannot live only in a
   * route. This is the same work `POST /sync/tick` does, minus the HTTP shape: read
   * the live orders, resolve each rider's dot, and log the poll's cost so a heavy
   * minute is visible in the invocation log rather than on an invoice.
   *
   * A failure is logged, not thrown: the tick runs again in two seconds.
   */
  async scheduled(context: { cron?: string }, env: Env): Promise<void> {
    const deps = createDeps(env);
    try {
      const orders = await liveOrders(deps.service, 50);
      let withFix = 0;
      for (const order of orders) {
        if ((await readRiderFix(deps.tracking, order.id)) !== null) withFix += 1;
      }
      console.log(
        JSON.stringify({
          event: 'hybridCore.tick',
          cron: context.cron ?? '',
          polled: orders.length,
          withFix,
        }),
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'hybridCore.tick.failed',
          cron: context.cron ?? '',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  },
};

export { buildRouter as buildRouterForTest };
