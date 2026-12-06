/**
 * `notifications.api.undal.bsdc.info.bd` — the platform's voice.
 *
 * The only Worker that holds a Google private key, and the only one whose job is to
 * reach a person whose screen is off. That shapes the file in three ways:
 *
 *   * **The signer is built once, at module scope.** Importing an RSA key per
 *     request would add milliseconds to every push and import it twice for two
 *     pushes in one tick.
 *   * **`/send` is secret-guarded.** Every intended caller holds a service binding,
 *     but a route that puts arbitrary data on a user's phone is worth more than the
 *     convenience of trusting the caller.
 *   * **`/health` reports whether the key is bound but never its value.** The deploy
 *     smoke test reads that field to fail a deploy that shipped without it.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { notificationRoutes } from './routes/notifications.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const notifications = notificationRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'notifications',
          version: VERSION,
          bindings: {
            SUPABASE_URL: deps.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: deps.env.SUPABASE_SERVICE_ROLE_KEY,
            FIREBASE_PROJECT_ID: deps.env.FIREBASE_PROJECT_ID,
            // The presence of the key, never the key. `healthResponse` only records
            // bound/missing; a disabled signer must appear as missing.
            FIREBASE_SERVICE_ACCOUNT: deps.signer ?? undefined,
            UNDAL_INTERNAL_SECRET: deps.env.UNDAL_INTERNAL_SECRET,
            REALTIME: deps.env.REALTIME,
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/version', () => json({ worker: 'notifications', version: VERSION }), {
      authenticated: false,
    })
    .get('/types', notifications.types, { authenticated: false })

    /* The device's own registration. Any signed-in account may have a phone. */
    .post('/tokens', notifications.register)
    .get('/tokens', notifications.list)
    .delete('/tokens/:token', notifications.forget)

    /* The platform → notifications. Secret-guarded inside the handler. */
    .post('/send', notifications.send, { authenticated: false })
    .post('/broadcast', notifications.broadcast, { roles: ['admin'] });

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deps = createDeps(env);
    const app = createWorker({
      name: 'notifications',
      version: VERSION,
      router: buildRouter(deps),
      auth: deps.auth,
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },
};

export { buildRouter as buildRouterForTest };
