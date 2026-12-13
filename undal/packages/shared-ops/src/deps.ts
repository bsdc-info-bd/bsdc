/**
 * What an operations route factory needs, and nothing more.
 *
 * ### Why this type exists
 *
 * The route factories in `src/routes/` used to live in `workers/core/src/routes/` and took
 * core's own `Deps`. That was fine while one Worker served them. It stopped being fine when
 * the operator's surface needed a Worker of its own: `admin` cannot import `core`'s `Deps`
 * without importing `core`, and no Worker here imports another.
 *
 * So the factories take this interface instead, and each Worker supplies its own object that
 * satisfies it. TypeScript is structural, so `core`'s `Deps` — which carries `env`,
 * `service`, `as`, `auth` and `loadRole` — is assignable to `OpsDeps` without a cast and
 * without `core` changing shape. `admin`'s deps carries the same two fields and no router of
 * its own. Neither Worker knows the other exists.
 *
 * ### Why it is only two fields
 *
 * Measured, not guessed: across all twelve factories the only members touched are
 * `deps.service` (104 reads) and `deps.env` (17 reads). Nothing reads `deps.as`,
 * `deps.auth` or `deps.loadRole` — the kernel in `@undal/shared-edge` handles auth before a
 * handler runs, which is why a handler never needs the verifier. Adding a field here that no
 * factory reads would force every Worker to supply it for nothing.
 *
 * ### Why every `OpsEnv` field is optional
 *
 * Each one is already read defensively at its call site — `?? ''`, `!== undefined`, or a
 * truthiness check — because a missing media credential must degrade an upload path, not
 * crash the Worker that happens to also serve the catalogue. Declaring them required here
 * would make `Env` unassignable and would be a lie about what the code does.
 */
import type { SupabaseClient } from '@undal/shared-edge';

/**
 * The environment an operations route reads.
 *
 * A subset of every Worker's own `Env` by design: a factory that could read an arbitrary
 * environment variable would make the Worker's secret policy unauditable, because
 * `deploy-edge.py` decides what each Worker is given from a table nobody reads alongside the
 * code. Keeping the list here means adding a secret to an operations route is a change to
 * this file, which is a change a reviewer sees.
 */
export interface OpsEnv {
  /** The shared secret every service-to-service call presents. */
  readonly UNDAL_INTERNAL_SECRET?: string;
  /**
   * Upload credentials.
   *
   * `IMGBB_API_KEY` is client-visible by design — imgbb keys live in URLs — so it is a
   * secret only insofar as it stays out of the repository. The Cloudinary pair signs
   * invoice-document and KYC uploads and must never reach a browser, which is why the
   * signature is minted in the Worker and the client receives a short-lived one.
   */
  readonly IMGBB_API_KEY?: string;
  readonly CLOUDINARY_CLOUD_NAME?: string;
  readonly CLOUDINARY_UPLOAD_PRESET?: string;
  readonly CLOUDINARY_API_KEY?: string;
  readonly CLOUDINARY_API_SECRET?: string;
}

/** The two things an operations route factory is given. */
export interface OpsDeps {
  /** Service-role client: bypasses RLS, used only where the Worker re-checks itself. */
  readonly service: SupabaseClient;
  readonly env: OpsEnv;
}
