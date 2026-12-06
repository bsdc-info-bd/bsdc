/**
 * Typed environment for `tracking.api`.
 *
 * The only Undal Worker with two databases. That is the fact this file is about:
 * D1 holds the dot on the map, Supabase holds the metadata and the shift, and
 * neither is authoritative for the other — so both bindings are first-class here
 * and `/health` reports them separately.
 */
export interface Env {
  /** D1: `undal-tracking`. Live coordinates, purged instantly. */
  readonly DB: D1Database;

  readonly SUPABASE_URL: string;
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly SUPABASE_SCHEMA?: string;
  readonly FIREBASE_PROJECT_ID?: string;

  /**
   * The cron secret, presented by the sweep trigger.
   *
   * Named `CRON_SECRET` in the Worker and `UNDAL_CRON_SECRET` in Actions, with an
   * empty placeholder var in `wrangler.toml` so the deploy workflow finds it — the
   * same indirection `realtime` uses, documented in 05 §4.6.
   */
  readonly CRON_SECRET?: string;

  /** Shared service-to-service secret; `dispatch` expects it on `/position`. */
  readonly UNDAL_INTERNAL_SECRET?: string;

  /** Service binding to `notifications`, for the "rider is near" nudge in R17. */
  readonly NOTIFICATIONS?: Fetcher;

  /** Service binding to `dispatch`, for the coarse position mirror. */
  readonly DISPATCH?: Fetcher;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
}

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/**
 * The D1 binding, structurally.
 *
 * Declared here as well as in `store.ts` because `wrangler.toml`'s `[[d1_databases]]`
 * block and this interface must agree, and one of them is compiled.
 */
export interface D1PreparedStatement {
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; meta?: { changes?: number } }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}
