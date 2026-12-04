/**
 * `@undal/shared-types` — one definition per contract.
 *
 * A route handler validates its input with a schema from here; the app that
 * calls the route infers its types from the same schema. There is no second
 * copy of any request or response shape in the platform.
 */
export * from './primitives.js';
export * from './role.js';
export * from './health.js';
export * from './catalog.js';
export * from './order.js';
export * from './identity.js';
export * from './notification.js';
