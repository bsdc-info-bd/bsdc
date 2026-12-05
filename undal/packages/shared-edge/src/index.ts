/**
 * `@undal/shared-edge` — the Worker kernel.
 *
 * Every Undal Worker is `createWorker({ router })` plus its own routes. The
 * kernel owns the lifecycle (CORS, auth, rate limiting, error envelope, request
 * id), the adapters (Supabase, Firebase, JWT) and `/health`, so ten Workers
 * cannot disagree about what a 401 looks like.
 */
export * from './errors.js';
export * from './router.js';
export * from './http.js';
export * from './auth.js';
export * from './rate-limit.js';
export * from './app-check.js';
export * from './health.js';
export * from './supabase.js';
export * from './firebase.js';
export * from './app.js';
export * from './jwt.js';
export * from './fcm.js';
export * from './fcm-send.js';
export * from './geo.js';
