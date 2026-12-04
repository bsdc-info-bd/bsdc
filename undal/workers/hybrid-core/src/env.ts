/**
 * Typed environment for `hybrid-core.api`.
 *
 * The bridge Worker is the only one that binds to *every* other Worker, which makes
 * this file the platform's wiring diagram: tracking for the dot, notifications for
 * the push, dispatch for an offer sweep that a dead order might need. All optional,
 * because a bridge that refuses to boot when one neighbour is undeployed is worse
 * than a bridge that reports what it could not reach.
 */
export interface Env {
  readonly SUPABASE_URL: string;
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly SUPABASE_SCHEMA?: string;
  readonly FIREBASE_PROJECT_ID?: string;

  /** Shared service-to-service secret; every internal route expects it. */
  readonly UNDAL_INTERNAL_SECRET?: string;

  /**
   * The cron secret for `POST /sync/tick`. Worker name `CRON_SECRET`, Actions
   * secret `UNDAL_CRON_SECRET` — the same indirection as `realtime` and `tracking`
   * (05 §4.6).
   */
  readonly CRON_SECRET?: string;

  readonly TRACKING?: Fetcher;
  readonly NOTIFICATIONS?: Fetcher;
  readonly DISPATCH?: Fetcher;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
}

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
