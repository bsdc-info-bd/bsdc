/**
 * Response helpers. Every response a Worker emits is built here, so the
 * security headers, the cache policy and the JSON shape cannot differ between
 * two routes written a month apart.
 */
import { ALLOWED_ORIGINS, API_VERSION, MAX_RESPONSE_BODY_BYTES } from '@undal/shared-config';
import { badRequest, payloadTooLarge } from './errors.js';

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
  /** JSON only: an API that can be rendered as HTML is an XSS foothold. */
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export interface JsonOptions {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  /** Asset/catalog reads may cache at the edge; orders and tracking never do. */
  readonly cacheSeconds?: number;
  /**
   * The response depends on who asked.
   *
   * `cacheSeconds` alone can only express a shared lifetime, and `max-age=0` on
   * a shared cache still permits storing the body — which for a personalised
   * ranking means serving one customer's ordering to the next visitor. Stage 7 of
   * the ranker reads the caller's own history, so its response has to say so.
   */
  readonly private?: boolean;
}

export function json(body: unknown, options: JsonOptions = {}): Response {
  const payload = JSON.stringify(body ?? null);
  if (payload.length > MAX_RESPONSE_BODY_BYTES) {
    // A response that large means a query returned something unbounded. Fail
    // loudly rather than spend the user's data plan on it.
    return json(
      {
        error: {
          code: 'INTERNAL',
          message: 'response too large',
          requestId: options.headers?.['X-Request-Id'] ?? 'unknown',
        },
      },
      { status: 500 },
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    ...options.headers,
  };

  headers['Cache-Control'] =
    options.cacheSeconds === undefined
      ? 'no-store'
      : options.private
        ? 'private, no-store'
        : `public, max-age=${options.cacheSeconds}, stale-while-revalidate=${options.cacheSeconds}`;

  return new Response(payload, { status: options.status ?? 200, headers });
}

export function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
  });
}

export function noContent(headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...headers } });
}

/**
 * CORS. Only the two first-party origins are allowed, and the allowlist is a
 * header — never `*`, because these endpoints accept a bearer token and a
 * wildcard would let any page on the internet read a signed-in user's orders.
 */
export function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return { Vary: 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

export function preflight(origin: string | null): Response {
  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders(origin) } });
}

/** `/v1/...` — the version prefix every public route carries. */
export function withVersion(path: string): string {
  return path.startsWith(`/${API_VERSION}/`) ? path : `/${API_VERSION}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Strip the version prefix so route tables can be written without it. */
export function stripVersion(pathname: string): string {
  const prefix = `/${API_VERSION}`;
  return pathname.startsWith(prefix) ? pathname.slice(prefix.length) || '/' : pathname;
}

/**
 * A request id: the client's if it sent one (so a mobile app can correlate its
 * own logs), otherwise a fresh one. Never trusted for anything but correlation.
 */
export function resolveRequestId(request: Request): string {
  const supplied = request.headers.get('X-Request-Id');
  const pattern = /^[A-Za-z0-9_-]{8,64}$/;
  if (supplied && pattern.test(supplied)) return supplied;
  return crypto.randomUUID();
}

/**
 * Read a JSON body with a size ceiling, and refuse anything that is not JSON.
 *
 * Every failure here is the caller's, so every failure is a `400` with a `fields`
 * entry naming the problem. This used to `throw new Error(...)`, which the envelope
 * turns into a `500 INTERNAL` — a client that sent `text/plain` by mistake was told
 * the server had broken, and a support ticket was the only way to learn otherwise.
 *
 * `raw.length` is characters and `Content-Length` is bytes, so a Bengali payload of
 * N characters can be 3N bytes: the ceiling is checked on the encoded size, after
 * reading, because the header can be absent on a chunked request.
 */
export async function readJson(request: Request, maxBytes = 256 * 1024): Promise<unknown> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && Number(declared) > maxBytes) {
    throw payloadTooLarge(maxBytes);
  }
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) {
    throw badRequest('expected application/json', [
      { path: 'headers.content-type', message: `got "${type || 'nothing'}"` },
    ]);
  }

  const raw = await request.text();
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > maxBytes) throw payloadTooLarge(maxBytes);
  if (raw.trim() === '') return {};

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // The parser's own message quotes the offending character, which is how a body
    // containing a token ends up in a log. The position is enough to fix it.
    throw badRequest('request body is not valid JSON', [
      { path: 'body', message: `unparseable at byte ${bytes}` },
    ]);
  }
}
