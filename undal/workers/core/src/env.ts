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

  /**
   * Upload credentials.
   *
   * `IMGBB_API_KEY` is a client-visible key by design (imgbb keys live in URLs),
   * so it is a *secret* in this Worker only insofar as it stays out of the
   * repository. The Cloudinary secret signs KYC-document uploads and must never
   * reach a browser — that is why the signature is minted here and the client
   * receives a short-lived one.
   */
  readonly IMGBB_API_KEY?: string;
  readonly CLOUDINARY_CLOUD_NAME?: string;
  readonly CLOUDINARY_UPLOAD_PRESET?: string;
  readonly CLOUDINARY_API_KEY?: string;
  readonly CLOUDINARY_API_SECRET?: string;

  /**
   * The shared secret every service-to-service call presents.
   *
   * One name across `dispatch`, `tracking`, `notifications` and this Worker, so a
   * rotation cannot half-work. Optional because a unit test may not need it.
   */
  readonly UNDAL_INTERNAL_SECRET?: string;

  /**
   * Service bindings (see wrangler.toml). Optional so tests can omit them.
   *
   * Only what the Worker actually binds. `BRAIN` used to be listed here for a
   * ranker Worker that was never written — the brain runs in `services/brain.ts`
   * inside this Worker — and a binding Cloudflare cannot resolve fails the whole
   * deploy, so the type is gone with the binding.
   */
  readonly DISPATCH?: Fetcher;
}

/** The subset of the Workers `Fetcher` interface this Worker uses. */
export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
