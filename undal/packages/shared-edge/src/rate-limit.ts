/**
 * Rate limiting without a KV namespace.
 *
 * Durable Objects and KV both cost money outside the free tier's comfortable
 * range, and a per-isolate counter alone is useless (each isolate has its own).
 * So the limiter is a sliding window kept in an in-isolate Map, keyed by
 * uid-or-IP, with a hard cap on how many keys it will track. That is honest
 * about what it is: a burst absorber, not a billing-grade quota. RLS and the
 * per-account business rules are the real protection; this stops a runaway
 * client from melting a single isolate.
 *
 * The trade is documented in docs/undal/03-api-contracts.md §1.4, and the
 * limiter is injectable so a future Durable Object can replace it without
 * touching a route.
 */

export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Seconds until the window has room again; sent as `Retry-After`. */
  readonly retryAfterSeconds: number;
  readonly remaining: number;
}

export interface RateLimiterOptions {
  readonly limit: number;
  readonly windowMs: number;
  /** Above this many distinct keys, the limiter forgets the coldest ones. */
  readonly maxKeys?: number;
  readonly now?: () => number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(options: RateLimiterOptions) {
    if (options.limit < 1) throw new Error('a rate limit must allow at least one request');
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Count one request against a key and decide.
   *
   * `limitOverride` is how a reduced budget is expressed — App Check charges an
   * unattested caller a fraction of the same window rather than a second window, so the
   * bucket is shared and only the ceiling moves. It is clamped to the limiter's own
   * limit, because a caller must never be able to *raise* their budget by presenting a
   * header.
   */
  consume(key: string, limitOverride?: number): RateLimitDecision {
    const now = this.now();
    this.evictExpired(now);

    const limit =
      limitOverride === undefined || !Number.isFinite(limitOverride)
        ? this.limit
        : Math.max(1, Math.min(this.limit, Math.floor(limitOverride)));

    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (this.buckets.size >= this.maxKeys) this.evictOne();
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfterSeconds: 0, remaining: limit - 1 };
    }

    if (bucket.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
        remaining: 0,
      };
    }

    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, limit - bucket.count) };
  }

  /** For tests and for the health endpoint's own bookkeeping. */
  size(): number {
    return this.buckets.size;
  }

  private evictExpired(now: number): void {
    // The map is small (maxKeys), so a sweep is cheaper than a timer.
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  private evictOne(): void {
    // Map iteration order is insertion order, so the first key is the oldest.
    const oldest = this.buckets.keys().next();
    if (!oldest.done) this.buckets.delete(oldest.value);
  }
}

/**
 * The identity a limit is charged to: the signed-in uid when there is one,
 * otherwise the caller's IP. Both are opaque here — the IP is used as a key and
 * never logged or stored.
 */
export function rateLimitKey(uid: string | null, request: Request): string {
  if (uid) return `u:${uid}`;
  return `ip:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
}
