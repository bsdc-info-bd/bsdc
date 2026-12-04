/**
 * Typed environment for `realtime.api`.
 *
 * This Worker is the only one that runs on a schedule, which is why it carries
 * two bindings nobody else needs: `TRACKING` (to purge a rider's D1 location the
 * moment they go offline) and `NOTIFICATIONS` (to raise the data-only
 * `checkin_prompt`). Both are optional in the type, because a test must be able
 * to build `Env` without a Workers runtime — but `/health` reports them, and the
 * deploy smoke test refuses a `realtime` deploy where either is `missing`.
 */

export interface Env {
  /** PostgREST origin. */
  readonly SUPABASE_URL: string;
  /** Service role key: the sweeps run as the platform, not as a caller. */
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly FIREBASE_PROJECT_ID: string;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
  readonly SUPABASE_SCHEMA?: string;

  /**
   * Shared secret for `POST /watchdog/tick`.
   *
   * The Workers secret is named `CRON_SECRET`; the *Actions* secret that feeds it
   * is `UNDAL_CRON_SECRET`, which `undal-deploy.yml` pushes only when a Worker's
   * `wrangler.toml` names it. `wrangler.toml` therefore carries an empty
   * `UNDAL_CRON_SECRET` placeholder that nothing reads, and this field — the one
   * the code consults — is the pushed `CRON_SECRET`.
   *
   * Cloudflare's cron trigger does not need it — `scheduled()` is not reachable
   * over HTTP at all. It exists for the *external* caller: an uptime monitor or a
   * second scheduler in a different region, which must be able to run the tick on
   * demand and must not be able to run it without the secret.
   */
  readonly CRON_SECRET?: string;

  /** Guard against a mis-set clock in a manual tick. See `routes.ts`. */
  readonly REALTIME_MAX_TICK_SKEW_MINUTES?: string;

  /** Workers service bindings (wrangler.toml). Optional so tests can omit them. */
  readonly TRACKING?: Fetcher;
  readonly NOTIFICATIONS?: Fetcher;
  /**
   * `dispatch` — three calls a minute, not a dependency: the offer sweep (60 s
   * offers that expired), the re-dispatch of orders whose rider went quiet, and
   * `expire_unaccepted_orders()` for the vendor accept window. All three are
   * *work generation*, and a tick that could not reach dispatch must still cancel
   * the orders it can see.
   */
  readonly DISPATCH?: Fetcher;
  /**
   * The secret every service route expects. One name across `realtime`, `dispatch`
   * and `notifications`, matching the Actions secret, so a pushed value cannot end
   * up under a name the code does not read.
   */
  readonly UNDAL_INTERNAL_SECRET?: string;
}

/** The subset of the Workers `Fetcher` interface this Worker uses. */
export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
