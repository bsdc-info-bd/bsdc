/**
 * `@undal/shared-ops` — the operations services, in one place.
 *
 * ### Why this package exists
 *
 * Until R46 every one of these services lived in `workers/core/src/services/`, and so did
 * every route that used them. That was fine while one Worker answered everything, and it
 * stopped being fine the moment the operator's surface needed its own hostname: an `admin`
 * Worker that imported `../core/src/services/admin-ops.js` would be a Worker importing
 * another Worker's internals, which is the one dependency direction this monorepo has never
 * allowed. No Worker here imports another; each is `@undal/shared-*` plus its own routes, and
 * `hybrid-core` is the precedent — it has its own `services/bridge.ts` rather than reaching
 * into `core`.
 *
 * So the services moved here instead. Both Workers depend on this package, the dependency is
 * one-way, and a service has exactly one copy in the tree.
 *
 * ### What made the move safe
 *
 * Two properties of these files, both checked before anything was moved:
 *
 *   1. **They take `db: SupabaseClient`, not a Worker's `Deps`.** The client type comes from
 *      `@undal/shared-edge`, so a service never needed to know which Worker was calling it.
 *      The only three services in `core` that referenced `Deps` at all — `checkout`,
 *      `dispatch`, `order-place` — are not in this package.
 *   2. **The set is closed.** Following every `./sibling.js` import from the 25 services the
 *      operator's routes use reaches exactly these 28 files and no others, so nothing here
 *      imports something left behind in `core` and nothing left behind is required by
 *      something here.
 *
 * ### How to import
 *
 * Per-module subpaths, not the barrel: `import { queue } from '@undal/shared-ops/fraud'`.
 * The subpath map in `package.json` is generated from this directory, so a file added here
 * without an export entry is a file nobody can import — and `scripts/audit-ops-exports.mjs`
 * fails the build when the two disagree.
 *
 * The namespaced re-exports below are the readable index of the package. They exist so a
 * reader can see the whole surface in one screen and so the feature registry can enumerate
 * it; call sites use the subpaths, because `fraud.queue()` at a call site is a module
 * qualifier doing a job an import statement already did.
 */

/**
 * The two things an operations route factory is given, and why that is all it gets.
 * Imported for its type; a Worker supplies its own object that satisfies it.
 */
export type { OpsDeps, OpsEnv } from './deps.js';

/** Addresses and the delivery-area check. */
export * as address from './address.js';
/** Admin operations: the overview, the live tower, interventions and the audit log. */
export * as adminOps from './admin-ops.js';
/** Admin operations, part two: the writes, the audit search and the slide-over. */
export * as adminActions from './admin-actions.js';
/** Cases, cash and promotions — the dispute half, the remittance queue and the promo desk. */
export * as adminCash from './admin-cash.js';
/** The operator's second half: pricing, moderation, disputes and cash. */
export * as adminOpsDesk from './admin-ops-desk.js';
/** The three conversions every admin-desk service needs. */
export * as adminDeskShared from './admin-desk-shared.js';
/** The shapes the operator desk returns. */
export * as adminDeskTypes from './admin-desk-types.js';
/** Analytics and the reconciliation screen. */
export * as analytics from './analytics.js';
/** Catalogue reads and writes. */
export * as catalog from './catalog.js';
/** Shared assembly for catalogue and explanation scoring. */
export * as catalogRanking from './catalog-ranking.js';
/** Category administration — shared reference data, not a vendor's property. */
export * as categories from './categories.js';
/** The command map: the fleet, the live orders, and the fences they live in. */
export * as commandMap from './command-map.js';
/** Demand forecast, read for the pricing desk. */
export * as demand from './demand.js';
/** Discovery — the search that parses what people type, and the gaps it did not find. */
export * as discovery from './discovery.js';
/** The zone × vehicle fare matrix the pricing desk edits. */
export * as fareMatrix from './fare-matrix.js';
/** The fraud queue: findings with evidence, and the rule that nothing here blocks anybody. */
export * as fraud from './fraud.js';
/** Staff governance — operators, their second factors, and the read audit. */
export * as governance from './governance.js';
/** Issuing, deciding and attaching invoices — the document half of the weekly statement. */
export * as invoiceDocuments from './invoice-documents.js';
/** Invoice PDFs — rendering, uploading, attaching, and the queue that does all three. */
export * as invoicePdf from './invoice-pdf.js';
/** The weekly statement a rider sees on Friday and a vendor on Saturday. */
export * as invoices from './invoices.js';
/** KYC submissions: the paperwork that decides whether an account may trade. */
export * as kyc from './kyc.js';
/** Menu writes. */
export * as menu from './menu.js';
/** Menu variants: reading an item's groups and options in two queries. */
export * as menuVariants from './menu-variants.js';
/** Onboarding — the rider application and the vendor KYC state machines. */
export * as onboarding from './onboarding.js';
/** Payouts. */
export * as payouts from './payouts.js';
/** Profiles: the row that decides what an account may do. */
export * as profile from './profile.js';
/** The invitation programme. */
export * as referrals from './referrals.js';
/** Stores: the vendor's shopfront and the admin's decision about it. */
export * as store from './store.js';
/** Image uploads, and the one rule that makes them safe: the Worker decides. */
export * as upload from './upload.js';
