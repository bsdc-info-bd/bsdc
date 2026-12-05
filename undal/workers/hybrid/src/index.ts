/**
 * `hybrid.api.undal.badc.info.bd` — the edge gateway.
 *
 * The only Worker with no database, no session and no business rule, and the only
 * one whose routes are all `anonymous`: a redirector that verified a token would be
 * a second authentication implementation, and a `401` from one is indistinguishable
 * to a client from an expired session.
 *
 * Two surfaces (03 §11):
 *
 *   * `/route/*` — 307 to the Worker that owns the path. No request to the target,
 *     so no latency and no failure mode of its own.
 *   * `/compat/*` — the same routing, proxied, for a legacy BSDC client that needs
 *     a bare token turned into `Bearer` and a modern error turned into a string.
 *
 * `/health` is this Worker's own answer and is never redirected: a gateway whose
 * health check depends on the services it routes to reports every outage twice.
 */
import { createWorker, healthResponse, json, Router } from '@undal/shared-edge';
import type { Env } from './env.js';
import { gatewayRoutes } from './routes/gateway.js';
import { parseOverrides } from './services/gateway.js';

const STARTED_AT = Date.now();
const VERSION = '0.1.0';

export function buildRouter(env: Env): Router {
  const deps = { env, ...(env.UNDAL_HYBRID_DOMAIN !== undefined ? { domain: env.UNDAL_HYBRID_DOMAIN } : {}) };
  const gateway = gatewayRoutes(deps);
  const router = new Router();

  router
    .get(
      '/health',
      () => {
        const { overrides, problem } = parseOverrides(env.UNDAL_ROUTE_OVERRIDES);
        return healthResponse({
          worker: 'hybrid',
          version: VERSION,
          bindings: {
            UNDAL_HYBRID_DOMAIN: env.UNDAL_HYBRID_DOMAIN ?? '',
            /**
             * A malformed override map is reported as a *missing* dependency, which is
             * what it is: routing still works, on the default table, and the deploy's
             * smoke test is where somebody should see that the override was ignored.
             */
            UNDAL_ROUTE_OVERRIDES: problem === null ? Object.keys(overrides).length : '',
            UNDAL_PUBLIC_DIAGNOSTICS: env.UNDAL_PUBLIC_DIAGNOSTICS,
          },
          startedAt: STARTED_AT,
        });
      },
      { authenticated: false, anonymous: true },
    )
    .get('/version', () => json({ worker: 'hybrid', version: VERSION }), {
      authenticated: false,
      anonymous: true,
    })
    .post('/compat/verify', gateway.verify, { authenticated: false, anonymous: true });

  /**
   * Registered per verb rather than through a wildcard method: the router matches on
   * method as well as path, and a `*` verb would turn `OPTIONS` into a proxied call
   * instead of a preflight. Ten lines is a small price for a gateway that cannot be
   * talked into forwarding a CORS preflight to a service that will reject it.
   */
  const open = { authenticated: false, anonymous: true } as const;

  router
    .get('/route/*', gateway.route, open)
    .post('/route/*', gateway.route, open)
    .put('/route/*', gateway.route, open)
    .patch('/route/*', gateway.route, open)
    .delete('/route/*', gateway.route, open)
    .get('/compat/*', gateway.compatProxy, open)
    .post('/compat/*', gateway.compatProxy, open)
    .put('/compat/*', gateway.compatProxy, open)
    .patch('/compat/*', gateway.compatProxy, open)
    .delete('/compat/*', gateway.compatProxy, open);

  return router;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const app = createWorker({
      name: 'hybrid',
      version: VERSION,
      router: buildRouter(env),
      /**
       * A verifier that never runs. Every route is `anonymous`, so the kernel returns
       * `auth: null` before reaching it — and a throwing placeholder is better than a
       * permissive one if a future route forgets the flag.
       */
      auth: {
        verify: async () => {
          throw new Error('the gateway does not authenticate; its routes are anonymous');
        },
      },
      startedAt: STARTED_AT,
    });
    return app.fetch(request);
  },
};

export { buildRouter as buildRouterForTest };
