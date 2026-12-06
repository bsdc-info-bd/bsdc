/**
 * App Check: proving a request came from *our* app.
 *
 * A verified ID token proves *who is asking*, not *what is asking*. A token lifted from a
 * rooted phone, or from a browser's local storage, works from `curl` exactly as it works
 * from the app — and against an API whose expensive paths are database functions, that is
 * the abuse the rate limiter alone cannot stop, because the attacker has a hundred
 * accounts.
 *
 * Firebase App Check closes that by attaching a header Firebase's own edge validates
 * before the request reaches a Worker. This module reads the verdict rather than
 * re-implementing attestation:
 *
 *   * `VERIFIED`   — a real app, on a device that can attest. Full budget.
 *   * `UNKNOWN`    — a valid token whose verdict is not rated yet (a new install, a
 *                    device Firebase has not seen). One third of the budget, and it
 *                    allows the first launch rather than refusing it.
 *   * `UNVERIFIED` — an attestation Firebase looked at and rejected. One third, same as
 *                    `UNKNOWN`: the two are indistinguishable to this Worker and the
 *                    honest reading is "not proven", not "proven bad".
 *   * `NONE`       — no header. Half the budget. Half, not zero, because the web pages
 *                    sign in through Firebase JS with no App Check provider registered
 *                    until one is configured, and a hard refusal would take the
 *                    storefront offline the day this ships.
 *
 * The point is not to lock anybody out. It is that a stolen token gets *one third* of a
 * minute's requests, so a scripted attack becomes slow enough for the per-account rules
 * to see it, while a customer on a new phone notices nothing.
 */
import { APP_CHECK_NONE_FACTOR, APP_CHECK_UNKNOWN_FACTOR } from '@undal/shared-config';

/** The header Firebase's edge sets. Never trusted from the client's own bundle. */
export const VERDICT_HEADER = 'X-Firebase-AppCheck';

export type AppCheckVerdict = 'VERIFIED' | 'UNKNOWN' | 'UNVERIFIED' | 'NONE';

export interface AppCheckDecision {
  readonly verdict: AppCheckVerdict;
  /** Divisor for this request's budget. 1 when the app is attested. */
  readonly factor: number;
}

/** The verdict on a request, normalised. An absent header is `NONE`. */
export function verdictOf(request: Request): AppCheckVerdict {
  const raw = (request.headers.get(VERDICT_HEADER) ?? '').trim().toUpperCase();
  switch (raw) {
    case 'VERIFIED':
      return 'VERIFIED';
    case 'UNKNOWN':
      return 'UNKNOWN';
    case 'UNVERIFIED':
      return 'UNVERIFIED';
    default:
      // Anything else — including a client setting the header itself — is treated as no
      // attestation. Firebase's edge overwrites the header on its way in, so a forged
      // value cannot survive; this branch is for a direct `curl`, which is honest.
      return 'NONE';
  }
}

export function decide(request: Request): AppCheckDecision {
  const verdict = verdictOf(request);
  switch (verdict) {
    case 'VERIFIED':
      return { verdict, factor: 1 };
    case 'UNKNOWN':
    case 'UNVERIFIED':
      return { verdict, factor: APP_CHECK_UNKNOWN_FACTOR };
    case 'NONE':
      return { verdict, factor: APP_CHECK_NONE_FACTOR };
  }
}

/**
 * The effective ceiling for one caller.
 *
 * Charging a reduced budget means the limiter has to be asked about a *smaller* limit for
 * that key, not merely told "deny more often" — a per-key override keeps the sliding
 * window honest. `RateLimiter.consume(key, limitOverride)` is the mechanism; this
 * function is the arithmetic, kept separate so the arithmetic is testable alone.
 */
export function effectiveLimit(base: number, factor: number): number {
  if (!Number.isFinite(factor) || factor < 1) return base;
  // At least one request, always: a reduced budget that rounds to zero turns a first
  // launch into a 429 and reads as an outage.
  return Math.max(1, Math.floor(base / factor));
}
