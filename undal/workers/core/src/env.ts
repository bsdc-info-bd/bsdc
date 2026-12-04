/**
 * Typed environment for `core.api`.
 *
 * Declared once, here. A secret that is not in this interface does not exist as
 * far as the Worker is concerned, which is how a typo in a `wrangler secret put`
 * becomes a type error rather than a 500 at 2am.
 */

export interface Env {
  /** PostgREST origin, e.g. `https://xyz.supabase.co`. */
  readonly SUPABASE_URL: string;
  /** Service role key. Server-side only; never in a client bundle. */
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  /** Anon key, sent as `apikey` on user-scoped calls. */
  readonly SUPABASE_ANON_KEY?: string;
  /** Firebase project that issues the ID tokens. */
  readonly FIREBASE_PROJECT_ID: string;
  /** Non-secret identifier reported by `/health`. */
  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
  readonly SUPABASE_SCHEMA?: string;

  /** Service bindings (see wrangler.toml). Optional so tests can omit them. */
  readonly BRAIN?: Fetcher;
  readonly DISPATCH?: Fetcher;
}

/** The subset of the Workers `Fetcher` interface this Worker uses. */
export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
