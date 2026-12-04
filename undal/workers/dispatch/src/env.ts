/**
 * Typed environment for `dispatch.api`.
 *
 * `NOTIFICATIONS` is not a convenience: an offer that is not pushed to a phone is
 * an offer that expires in the rider's pocket. `TRACKING` supplies the latest
 * positions, because the hot location table lives in D1 and dispatch cannot query
 * it — `undal.zone_dispatch_supply()` reads the Postgres mirror instead, and this
 * binding exists only for the one call that needs a live fix.
 */

export interface Env {
  readonly SUPABASE_URL: string;
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly FIREBASE_PROJECT_ID: string;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
  readonly SUPABASE_SCHEMA?: string;

  /**
   * Shared secret for the service-to-service routes (`POST /assign`,
   * `POST /batch/plan`, `POST /offers/sweep`).
   *
   * The Workers secret is named exactly as the Actions secret — no indirection.
   * An earlier draft renamed it on the way in (`DISPATCH_SECRET`), which meant the
   * deploy pushed a value under one name and the code read another, and the only
   * symptom was a 403 nobody could explain.
   */
  readonly UNDAL_INTERNAL_SECRET?: string;

  /** Service bindings (see wrangler.toml). Optional so tests can omit them. */
  readonly NOTIFICATIONS?: Fetcher;
  readonly TRACKING?: Fetcher;
}

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
