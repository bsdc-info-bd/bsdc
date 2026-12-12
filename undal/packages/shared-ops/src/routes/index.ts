/**
 * The operations route factories — every handler the operator's surface serves, plus the
 * handlers that share a file with a customer- or vendor-facing route.
 *
 * These are factories, not routes: each takes an `OpsDeps` and returns a table of handlers,
 * and the *registration* of a path lives in a Worker's `src/index.ts`. That split is the
 * whole point of the package. `core` registers the customer, vendor and rider paths;
 * `admin` registers the operator's. One copy of every handler, two deployments, and which
 * Worker answers `/admin/invoices` is a fact you can read off one file instead of inferring
 * it from a hostname.
 *
 * Flat re-export rather than namespaced: all seventeen exported names are unique, verified
 * by `scripts/audit-ops-exports.mjs`, which fails on a collision rather than letting the
 * barrel silently shadow one module's export with another's.
 */

export * from './admin.js';
export * from './analytics.js';
export * from './discovery.js';
export * from './fleet.js';
export * from './fraud.js';
export * from './governance.js';
export * from './identity.js';
export * from './invoice-pdf.js';
export * from './invoices.js';
export * from './onboarding.js';
export * from './referrals.js';
export * from './vendor.js';
