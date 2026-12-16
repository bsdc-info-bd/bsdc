/**
 * Retry with exponential backoff and jitter for transient upstream failures.
 *
 * Firebase Cloud Messaging answers `429` when a project exceeds its per-second
 * send quota and `5xx` when its own back end is having a minute. Neither says
 * anything about the device, so the row stays pending and the next run tries
 * again — but a run that fires the next attempt instantly makes a rate limit
 * worse, and a fleet of Workers all retrying at the same millisecond turns a
 * brief blip into a synchronized thundering herd.
 *
 * The delay is exponential (`base * 2^attempt`) capped at `maxDelayMs`, and
 * multiplied by a random factor in `[1 - jitter, 1]` so concurrent callers
 * spread out. A `Retry-After` header, when the upstream sent one, is honoured
 * up to `maxDelayMs` instead of guessing.
 */

export interface BackoffOptions {
  /** Delay before the first retry, in milliseconds. */
  baseDelayMs?: number;
  /** The longest any single delay may be. */
  maxDelayMs?: number;
  /** Fraction of the delay to randomize away (0–1). */
  jitter?: number;
  /** Injectable randomness for deterministic tests. */
  random?: () => number;
}

export const DEFAULT_BASE_DELAY_MS = 250;
export const DEFAULT_MAX_DELAY_MS = 4_000;
export const DEFAULT_JITTER = 0.5;

/**
 * The wait before retry number `attempt` (0-based), in milliseconds.
 *
 * `Retry-After` is interpreted as seconds (delta-seconds form); an HTTP-date is
 * ignored because the clock skew between schedules makes it less reliable than
 * the capped exponential delay. The result is always ≥ 0 and ≤ `maxDelayMs`.
 */
export function backoffDelayMs(
  attempt: number,
  options: BackoffOptions & { retryAfterSeconds?: number | null } = {},
): number {
  const base = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const cap = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitter = Math.min(Math.max(options.jitter ?? DEFAULT_JITTER, 0), 1);
  const random = options.random ?? Math.random;
  const exponent = Math.max(0, Math.min(Math.trunc(attempt), 16));
  const raw = base * 2 ** exponent;

  const retryAfter = options.retryAfterSeconds;
  let candidate = raw;
  if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0) {
    candidate = retryAfter * 1000;
  }
  const capped = Math.min(candidate, cap);
  const factor = 1 - jitter + jitter * Math.min(Math.max(random(), 0), 1);
  return Math.max(0, Math.round(capped * factor));
}

/** Parses the numeric `Retry-After` header, or null when absent/unusable. */
export function retryAfterSeconds(header: string | null | undefined): number | null {
  if (typeof header !== 'string') return null;
  const trimmed = header.trim();
  if (!/^\d{1,5}(\.\d+)?$/.test(trimmed)) return null;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** A promise that resolves after `ms`, used between retry attempts. */
export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions extends BackoffOptions {
  /** Total attempts, including the first. Must be ≥ 1. */
  attempts?: number;
  /** Test seam: the wait function. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * Runs `work` until it answers a non-retryable result or the attempts run out.
 *
 * `work` receives the 0-based attempt number and returns the value plus whether
 * it is worth retrying (and an optional server `Retry-After`). The last answer
 * is returned unchanged, so the caller classifies exactly as it would without
 * the loop.
 */
export async function withRetry<T>(
  work: (attempt: number) => Promise<{ value: T; retryable: boolean; retryAfter?: number | null }>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.trunc(options.attempts ?? 3));
  const wait = options.wait ?? sleep;
  let last: T | undefined;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const outcome = await work(attempt);
    last = outcome.value;
    if (!outcome.retryable || attempt === attempts - 1) return outcome.value;
    await wait(
      backoffDelayMs(attempt, {
        ...(options.baseDelayMs !== undefined ? { baseDelayMs: options.baseDelayMs } : {}),
        ...(options.maxDelayMs !== undefined ? { maxDelayMs: options.maxDelayMs } : {}),
        ...(options.jitter !== undefined ? { jitter: options.jitter } : {}),
        ...(options.random !== undefined ? { random: options.random } : {}),
        ...(outcome.retryAfter !== undefined ? { retryAfterSeconds: outcome.retryAfter } : {}),
      }),
    );
  }
  return last as T;
}
