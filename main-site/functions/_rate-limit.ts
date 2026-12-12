/**
 * Memory-bounded sliding-window rate limiter for Cloudflare Pages Functions (SEC-13).
 *
 * Provides immediate per-isolate flood control across unauthenticated and costly
 * endpoints (`/api/vitals`, `/api/geo/reverse`, `/api/push/wake`, `/api/media/upload`,
 * `/api/auth/revoke-sessions`). Pair with Cloudflare WAF Rate Limiting Rules in
 * production for global multi-PoP ceilings.
 */

interface BucketEntry {
  count: number;
  resetAt: number;
}

const MAX_KEYS_PER_BUCKET = 4096;
const buckets = new Map<string, Map<string, BucketEntry>>();

export interface RateLimitVerdict {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export function clientIpOf(request: Request): string {
  const ip = (request.headers.get('cf-connecting-ip') ?? '').trim();
  if (ip.length > 0 && ip.length <= 128) return ip;
  return 'unknown';
}

export function checkRateLimit(
  bucketName: string,
  key: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now(),
): RateLimitVerdict {
  let bucket = buckets.get(bucketName);
  if (!bucket) {
    bucket = new Map();
    buckets.set(bucketName, bucket);
  }

  // Opportunistic sweep when the map reaches capacity to prevent unbounded growth.
  if (bucket.size >= MAX_KEYS_PER_BUCKET) {
    for (const [entryKey, entry] of bucket) {
      if (entry.resetAt <= nowMs) bucket.delete(entryKey);
    }
    if (bucket.size >= MAX_KEYS_PER_BUCKET) {
      const oldest = bucket.keys().next().value;
      if (oldest !== undefined) bucket.delete(oldest);
    }
  }

  const current = bucket.get(key);
  if (!current || current.resetAt <= nowMs) {
    bucket.set(key, { count: 1, resetAt: nowMs + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)),
    };
  }

  current.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - current.count),
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)),
  };
}

export function rateLimitedResponse(
  retryAfterSeconds: number,
  extraHeaders: Record<string, string> = {},
  body: Record<string, unknown> = { ok: false, error: 'Too many requests. Please slow down.' },
): Response {
  return new Response(JSON.stringify(body), {
    status: 429,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': String(Math.max(1, retryAfterSeconds)),
      ...extraHeaders,
    },
  });
}

/** Resets all in-isolate rate-limit counters (tests only). */
export function resetRateLimitsForTests(): void {
  buckets.clear();
}
