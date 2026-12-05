/**
 * `realtime.api.undal.bsdc.info.bd` — presence and the vendor watchdog.
 *
 * The only Undal Worker with a `scheduled()` entry point. That single fact shapes
 * the whole file:
 *
 *   * **The cron runs the same function as the HTTP route.** `scheduled()` calls
 *     `runTick()`, not a copy of it. A scheduled sweep that is a second
 *     implementation is a scheduled sweep that will one day cancel an order the
 *     HTTP path would have saved.
 *   * **A failed tick is logged, not thrown.** Cloudflare will retry a throw, and
 *     retrying a *cancel* sweep is the one retry that must not happen blindly —
 *     the whole design relies on the sweep being idempotent from evidence, so a
 *     retry is harmless, but a retry storm is not. The tick logs and returns; the
 *     next minute tries again.
 *   * **The heartbeat budget is not the platform default.** One device beats once
 *     a second; the kernel's 30-writes-a-minute limit would throttle it to half
 *     its cadence. This Worker is constructed with a write limit derived from
 *     `HEARTBEAT_INTERVAL_MS`, with headroom for the check-in and offline calls
 *     that share the budget.
 */
import { createWorker, healthResponse, Router, type RouteContext } from '@undal/shared-edge';
import { HEARTBEAT_INTERVAL_MS } from '@undal/shared-math';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { realtimeRoutes } from './routes/presence.js';
import { runTick } from './services/watchdog.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

/**
 * Writes a minute for one device.
 *
 * 60 heartbeats at a 1 s cadence, doubled: a client that retries a failed beat
 * (which it should) sends two a second for as long as the network is flaky, and
 * being rate-limited *because your connection is bad* is the wrong answer.
 */
const HEARTBEATS_PER_MINUTE = Math.ceil(60_000 / HEARTBEAT_INTERVAL_MS) * 2;

function buildRouter(deps: Deps): Router {
  const realtime = realtimeRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'realtime',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            CRON_SECRET: deps.env.CRON_SECRET,
            TRACKING: deps.env.TRACKING,
            NOTIFICATIONS: deps.env.NOTIFICATIONS,
            DISPATCH: deps.env.DISPATCH,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => new Response(JSON.stringify({ worker: 'realtime', version: VERSION })), {
      authenticated: false,
    })

    /* Presence. Vendors and riders only — the role gate is on the route so the
     * handler never has to start by checking, and a customer gets a 403 before a
     * database read rather than after one. */
    .post('/presence/heartbeat', realtime.heartbeat, { roles: ['vendor', 'rider', 'admin'] })
    .post('/presence/checkin', realtime.checkin, { roles: ['vendor', 'rider', 'admin'] })
    .post('/presence/offline', realtime.offline, { roles: ['vendor', 'rider', 'admin'] })
    .get('/presence/:uid', realtime.get)

    /* The platform's own heartbeat. Registered as unauthenticated because the
     * caller is a cron, not a user: `X-Cron-Secret` is checked inside the handler,
     * where it can be compared without timing side channels. */
    .post('/watchdog/tick', realtime.tick, { authenticated: false });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'realtime',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      readLimit: { limit: HEARTBEATS_PER_MINUTE, windowMs: 60_000 },
      writeLimit: { limit: HEARTBEATS_PER_MINUTE, windowMs: 60_000 },
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },

  /**
   * The cron trigger.
   *
   * `env` is not passed by Cloudflare to `scheduled()` in the module-worker
   * format — the handler receives `(controller, env, ctx)` — so the signature here
   * takes all three and ignores the controller, which is what the runtime calls.
   */
  async scheduled(
    _controller: { readonly cron: string; readonly scheduledTime: number },
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    const deps = createDeps(env);
    const now = deps.now();
    ctx.waitUntil(
      runTick(
        {
          service: deps.service,
          tracking: env.TRACKING,
          notifications: env.NOTIFICATIONS,
          dispatch: env.DISPATCH,
          internalSecret: env.UNDAL_INTERNAL_SECRET,
          // The release, so a lease holder or a stuck row can be attributed to one deploy.
          instance: `realtime@${VERSION}`,
        },
        now,
      ).then((result) => {
        // One structured line per tick. `counts` is always present so a quiet
        // minute is distinguishable from a broken one in the log.
        console.log(
          JSON.stringify({
            worker: 'realtime',
            event: 'watchdog.tick',
            at: result.now,
            disconnected: result.disconnected.length,
            offline: result.offline.length,
            prompted: result.prompted.length,
            cancelled: result.cancelled.length,
            pinged: result.pinged.length,
            unacceptedCancelled: result.unacceptedCancelled,
            outboxSent: result.outbox.sent,
            outboxRetried: result.outbox.retried,
            outboxDead: result.outbox.dead,
            outboxPending: result.outbox.pending,
            outboxPages: result.outbox.page,
            offersExpired: result.offersExpired,
            needsRedispatch: result.needsRedispatch.length,
            sweepFailures: result.sweepFailures,
            ...result.counts,
          }),
        );
      }),
    );
  },
};

/** Exported for the route-level tests, which build the router without a runtime. */
export { buildRouter as buildRouterForTest };

// `RouteContext` is re-exported so a consumer of this module's types does not
// have to depend on `shared-edge` directly.
export type { RouteContext };
