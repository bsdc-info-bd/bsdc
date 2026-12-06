/**
 * `@undal/shared-config` — the numbers and the permission table.
 *
 * Imported by Workers, apps and tests. Nothing here reads the environment:
 * a constant that can differ between deploys belongs in a Worker's `env`, not
 * in this file, because a constant that lies is worse than no constant.
 */
export * from './constants.js';
export * from './roles.js';
export * from './fanout.js';
