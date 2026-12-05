/**
 * `createWorker` — the request lifecycle every Undal Worker shares.
 *
 *   OPTIONS → preflight with the allowlist
 *   rate limit → 429 with Retry-After
 *   match route → 404 / 405 with Allow
 *   authenticate (when the route says so) → 401
 *   handler → 200/201
 *   any throw → the one error envelope
 *
 * Every response carries the request id, the security headers and the CORS
 * decision, so no individual route has to remember any of them.
 */
import { RATE_LIMIT_READS_PER_MINUTE, RATE_LIMIT_WRITES_PER_MINUTE } from '@undal/shared-config';
import { authenticate, type AuthOptions } from './auth.js';
import { envelopeFor, HttpError, payloadTooLarge } from './errors.js';
import { corsHeaders, json, preflight, resolveRequestId, stripVersion } from './http.js';
import { decide as decideAppCheck, effectiveLimit } from './app-check.js';
import { RateLimiter, rateLimitKey, type RateLimiterOptions } from './rate-limit.js';
import { Router, type Handler, type Method } from './router.js';

export interface WorkerOptions {
  readonly name: string;
  readonly version: string;
  readonly router: Router;
  readonly auth: AuthOptions;
  /** Bindings to report on `/health`. */
  readonly bindings?: () => Record<string, unknown>;
  readonly readLimit?: Omit<RateLimiterOptions, 'now'>;
  readonly writeLimit?: Omit<RateLimiterOptions, 'now'>;
  readonly startedAt?: number;
  readonly now?: () => number;
}

/**
 * A cron entry point.
 *
 * Only some Workers need one — `realtime` sweeps presence and the vendor
 * watchdog every minute, and Cloudflare delivers that as `scheduled()`, not as a
 * request. Optional on the app so the eight request-only Workers are not made to
 * carry an empty method.
 */
export interface CronContext {
  readonly cron: string;
  readonly scheduledTime: number;
  /** Workers allows `waitUntil` so a slow sweep does not delay the trigger. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

export interface WorkerApp {
  fetch(request: Request): Promise<Response>;
  scheduled?(context: CronContext): Promise<void>;
}

/**
 * Re-expose a request whose body cannot exceed `limit` bytes.
 *
 * The stream is counted as it is read, not buffered, so a handler that stops early
 * still stops early. A `Content-Length` is rewritten to the ceiling so a handler that
 * reads the header sees what it is now entitled to receive rather than a number that
 * is a lie about a stream the proxy already truncated.
 */
function withBodyLimit(request: Request, limit: number): Request {
  if (request.body === null) return request;

  const reader = request.body.getReader();
  let seen = 0;

  const counted = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      seen += value.byteLength;
      if (seen > limit) {
        // Cancelling the reader propagates the stop to the client rather than
        // draining a body nobody will use.
        await reader.cancel('body exceeded the route limit').catch(() => {});
        controller.error(payloadTooLarge(limit));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  const headers = new Headers(request.headers);
  headers.set('Content-Length', String(Math.min(Number(headers.get('Content-Length') ?? limit), limit)));

  return new Request(request, { body: counted, headers, duplex: 'half' } as RequestInit);
}

export function createWorker(options: WorkerOptions): WorkerApp {
  const { router } = options;
  const now = options.now ?? (() => Date.now());
  const startedAt = options.startedAt ?? now();

  // Two limiter instances per isolate: reads are cheap and frequent, writes are
  // rare and expensive, so they get different budgets.
  const readLimiter = new RateLimiter({
    limit: options.readLimit?.limit ?? RATE_LIMIT_READS_PER_MINUTE,
    windowMs: options.readLimit?.windowMs ?? 60_000,
    now,
  });
  const writeLimiter = new RateLimiter({
    limit: options.writeLimit?.limit ?? RATE_LIMIT_WRITES_PER_MINUTE,
    windowMs: options.writeLimit?.windowMs ?? 60_000,
    now,
  });

  /** The budgets App Check divides; kept beside the limiters so they cannot drift. */
  const readLimit = options.readLimit?.limit ?? RATE_LIMIT_READS_PER_MINUTE;
  const writeLimit = options.writeLimit?.limit ?? RATE_LIMIT_WRITES_PER_MINUTE;

  return {
    async fetch(request: Request): Promise<Response> {
      const requestId = resolveRequestId(request);
      const origin = request.headers.get('Origin');
      const cors = corsHeaders(origin);

      if (request.method === 'OPTIONS') return preflight(origin);

      const url = new URL(request.url);
      const method = request.method as Method;

      const baseHeaders = { ...cors, 'X-Request-Id': requestId };

      try {
        const matched = router.match(method, stripVersion(url.pathname));
        if (matched === null) {
          throw new HttpError('NOT_FOUND', `no route for ${method} ${url.pathname}`);
        }
        if ('methodNotAllowed' in matched) {
          return json(
            {
              error: {
                code: 'VALIDATION_FAILED',
                message: `${method} is not allowed here`,
                requestId,
              },
            },
            {
              status: 405,
              headers: { ...baseHeaders, Allow: matched.methodNotAllowed.join(', ') },
            },
          );
        }

        const { route, params } = matched;

        // Authenticate before charging the limiter against an identity, so a
        // signed-in user is limited by uid rather than by shared IP (much of
        // Bangladesh is behind carrier NAT).
        let auth = null as Awaited<ReturnType<typeof authenticate>>;
        if (route.anonymous) {
          // The gateway's routes. The `Authorization` header belongs to the caller
          // and is forwarded verbatim; reading it here would verify a token twice
          // and refuse a redirect for a reason the target would never give.
          auth = null;
        } else if (route.authenticated) {
          auth = await authenticate(request, options.auth, true);
        } else {
          // A public route may still carry a token (personalised catalog).
          auth = await authenticate(request, options.auth, false);
        }

        // Authorisation, in this order: signed in, has a profile, has a role the
        // route allows. Checking it here rather than in each handler is what
        // makes "forgot to check the role" impossible for a new route.
        if (route.authenticated && auth) {
          if (route.profile && auth.role === null) {
            return json(
              {
                error: {
                  code: 'PROFILE_REQUIRED',
                  message: 'finish setting up your Undal profile first',
                  requestId,
                },
              },
              { status: 403, headers: baseHeaders },
            );
          }

          if (route.roles && auth.role !== null && !route.roles.includes(auth.role)) {
            return json(
              {
                error: {
                  code: 'FORBIDDEN',
                  message: 'your account does not have access to this',
                  requestId,
                },
              },
              { status: 403, headers: baseHeaders },
            );
          }
        }

        /**
         * Refuse an oversized body before anything reads it.
         *
         * `Content-Length` is the cheap check and covers every real client. A chunked
         * request has no length, so it is held to the same ceiling by *wrapping* the
         * body rather than by trusting the header — Cloudflare caps a Worker's request
         * at 100 MB, which is four hundred times what any Undal form needs and a
         * perfectly reasonable way to spend a Worker's memory.
         */
        const declared = Number(request.headers.get('Content-Length') ?? '0');
        if (Number.isFinite(declared) && declared > route.maxBodyBytes) {
          throw payloadTooLarge(route.maxBodyBytes);
        }

        /**
         * App Check first, because it changes *how much* this caller may do rather
         * than *whether* they may do it. A `curl` holding a valid token is an
         * authenticated caller; it is simply not a demonstrated app, and it gets the
         * reduced budget on the same sliding window.
         */
        const appCheck = decideAppCheck(request);
        const isWrite = method !== 'GET';
        const limiter = isWrite ? writeLimiter : readLimiter;
        const decision = limiter.consume(
          rateLimitKey(auth?.uid ?? null, request),
          effectiveLimit(isWrite ? writeLimit : readLimit, appCheck.factor),
        );
        if (!decision.allowed) {
          return json(
            {
              error: {
                code: 'RATE_LIMITED',
                message: 'too many requests; slow down for a moment',
                requestId,
              },
            },
            {
              status: 429,
              headers: {
                ...baseHeaders,
                'Retry-After': String(decision.retryAfterSeconds),
                'X-RateLimit-Remaining': '0',
              },
            },
          );
        }

        const handler = route.handler as Handler<Record<string, string>>;
        const response = await handler({
          request: request.body === null ? request : withBodyLimit(request, route.maxBodyBytes),
          url,
          params,
          requestId,
          auth,
        });

        // Merge the shared headers into whatever the handler built, without
        // overwriting a header the handler set deliberately.
        const merged = new Headers(response.headers);
        for (const [key, value] of Object.entries(baseHeaders)) {
          if (!merged.has(key)) merged.set(key, value);
        }
        merged.set('X-RateLimit-Remaining', String(decision.remaining));
        merged.set('X-App-Check', appCheck.verdict);

        return new Response(response.body, { status: response.status, headers: merged });
      } catch (error) {
        const { envelope, status, headers } = envelopeFor(error, requestId);
        return json(envelope, {
          status,
          // `X-App-Check` is on every response, not just a refusal: it is the only way
          // to see from a bug report that a client in the field is unattested.
          headers: { ...baseHeaders, 'X-App-Check': decideAppCheck(request).verdict, ...headers },
        });
      }
    },
  };
}
