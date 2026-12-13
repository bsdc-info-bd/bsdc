/**
 * Typed environment for `admin.api`.
 *
 * Declared once, here, for the same reason `core` declares its own: a secret that is not in
 * this interface does not exist as far as the Worker is concerned, which is how a typo in a
 * `wrangler secret put` becomes a type error rather than a 500 at 2am.
 *
 * ### Why this is not `core`'s `Env` imported
 *
 * No Worker imports another — `scripts/audit-ops-exports.mjs` fails the build if one does —
 * so each declares the environment it is actually given. The list is shorter than `core`'s
 * on purpose, and the difference is the point of the split:
 *
 *   * **No `DISPATCH` binding.** This Worker never assigns a rider. Reassigning an order is
 *     `fleet.reassign`, which writes the order and lets `dispatch` pick it up on its own
 *     clock, so binding `dispatch` here would be a second path to the same decision — and
 *     `core/wrangler.toml` already records what a binding to a service that is not used
 *     costs: `wrangler deploy` refuses the Worker outright when the target does not exist.
 *   * **No cron secret.** The clocks live on `realtime`, `hybrid-core` and `tracking`. The
 *     three unauthenticated routes here — the invoice week close, the pending render and the
 *     fraud sweep — are called *by* those clocks and present `UNDAL_INTERNAL_SECRET`, so
 *     this Worker answers them without owning a schedule of its own. One clock per job is
 *     what `dispatch`'s own header argues for.
 *
 * The media credentials are here because an invoice PDF is rendered, uploaded to Cloudinary
 * and attached in one act, and the signature must be minted server-side.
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

  /**
   * Invoice-document credentials.
   *
   * The Cloudinary secret signs the upload of a rendered statement and must never reach a
   * browser, which is why the signature is minted here and the client receives a
   * short-lived one. `IMGBB_API_KEY` is declared because `vendor.signUpload` shares a route
   * factory with the operator's store decisions; it is client-visible by design, since imgbb
   * keys live in URLs.
   */
  readonly IMGBB_API_KEY?: string;
  readonly CLOUDINARY_CLOUD_NAME?: string;
  readonly CLOUDINARY_UPLOAD_PRESET?: string;
  readonly CLOUDINARY_API_KEY?: string;
  readonly CLOUDINARY_API_SECRET?: string;

  /**
   * The shared secret every service-to-service call presents.
   *
   * One name across `core`, `dispatch`, `tracking`, `notifications` and this Worker, so a
   * rotation cannot half-work. Optional because a unit test may not need it.
   */
  readonly UNDAL_INTERNAL_SECRET?: string;
}
