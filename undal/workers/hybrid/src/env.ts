/**
 * Typed environment for `hybrid.api`.
 *
 * The shortest `env.ts` in the platform, and that is the design: a gateway with a
 * database would eventually use it, and one with a session would eventually
 * authenticate. What it has instead is a **domain switch** — `UNDAL_HYBRID_DOMAIN`
 * is `badc.info.bd` or `bsdc.info.bd`, and the same build serves either
 * (05 §2) — plus a per-target override map so a staging deploy can point one
 * Worker at a preview URL without a code change.
 */
export interface Env {
  /** `badc.info.bd` today. One secret moves the whole routing table (05 §2). */
  readonly UNDAL_HYBRID_DOMAIN?: string;

  /**
   * JSON: `{ "core": "https://staging-core.example" }`.
   *
   * A string rather than fifteen bindings because a Worker has a hard limit on
   * `[vars]` per environment and this is configuration, not a dependency: nothing
   * here is called at boot, and a malformed map is reported on `/health` rather than
   * crashing every request.
   */
  readonly UNDAL_ROUTE_OVERRIDES?: string;

  /**
   * Enables `POST /compat/verify` — the endpoint that checks a legacy BSDC payload
   * against this gateway's parser without forwarding it. Not a secret: it changes
   * nothing, it only says whether that body would be accepted.
   */
  readonly UNDAL_PUBLIC_DIAGNOSTICS?: string;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
}
