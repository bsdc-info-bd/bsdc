/**
 * `core.api.undal.bsdc.info.bd` — the catalog and order spine.
 *
 * This file only wires routes to the kernel. Everything with logic lives in
 * `src/services/*`, so a route file stays readable in one screen and a service
 * is testable without an HTTP request.
 */
import { createWorker, healthResponse, json, Router, type RouteContext } from '@undal/shared-edge';
import { createDeps, type Deps } from './deps.js';
import type { Env } from './env.js';
import { catalogRoutes } from './routes/catalog.js';
import { identityRoutes } from './routes/identity.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

function buildRouter(deps: Deps): Router {
  const catalog = catalogRoutes(deps);
  const identity = identityRoutes(deps);
  const router = new Router();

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
          },
          startedAt: STARTED_AT,
        }),
      { authenticated: false },
    )
    .get('/categories', catalog.categories, { authenticated: false })
    .get('/stores', catalog.stores, { authenticated: false })
    .get('/stores/:id', catalog.store, { authenticated: false })
    .get('/stores/:id/menu', catalog.menu, { authenticated: false })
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

    .get('/admin/users', identity.listUsers, { roles: ['admin'] })
    .post('/admin/users/:uid/role', identity.setRole, { roles: ['admin'] });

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
