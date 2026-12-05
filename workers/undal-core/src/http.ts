import { ApiFault, type ApiError, type Env } from './contracts';
import { getCatalog } from './catalog';
import { parseCatalogQuery } from './catalog-query';

const BASE_HEADERS: HeadersInit = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requestId(request: Request): string {
  const supplied = request.headers.get('x-request-id');
  return supplied && REQUEST_ID.test(supplied) ? supplied : crypto.randomUUID();
}

function json(body: unknown, status: number, id: string, origin?: string): Response {
  const headers = new Headers(BASE_HEADERS);
  headers.set('x-request-id', id);
  if (origin) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-methods', 'GET, OPTIONS');
    headers.set('access-control-allow-headers', 'content-type, x-request-id');
    headers.append('vary', 'Origin');
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function allowedOrigin(request: Request, env: Env): string | undefined {
  const origin = request.headers.get('origin');
  if (!origin) return undefined;
  const configuredOrigins = typeof env.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  const allowed = configuredOrigins
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.includes(origin) ? origin : '';
}

function faultResponse(
  error: unknown,
  id: string,
  origin?: string,
  extraHeaders?: HeadersInit,
): Response {
  const fault =
    error instanceof ApiFault
      ? error
      : new ApiFault(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.', true);
  const body: ApiError = {
    error: { code: fault.code, message: fault.message, request_id: id, retryable: fault.retryable },
  };
  const response = json(body, fault.status, id, origin);
  if (!extraHeaders) return response;
  const headers = new Headers(response.headers);
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
  return new Response(response.body, { status: response.status, headers });
}

export async function handleRequest(
  request: Request,
  env: Env,
  upstreamFetch: typeof fetch = fetch,
): Promise<Response> {
  const id = requestId(request);
  const origin = allowedOrigin(request, env);
  if (origin === '') {
    return faultResponse(
      new ApiFault(403, 'ORIGIN_NOT_ALLOWED', 'This website is not allowed to call the service.'),
      id,
    );
  }
  const corsOrigin = origin || undefined;
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') {
    const headers = new Headers(BASE_HEADERS);
    headers.set('x-request-id', id);
    if (corsOrigin) {
      headers.set('access-control-allow-origin', corsOrigin);
      headers.set('access-control-allow-methods', 'GET, OPTIONS');
      headers.set('access-control-allow-headers', 'content-type, x-request-id');
      headers.append('vary', 'Origin');
    }
    return new Response(null, { status: 204, headers });
  }
  if (url.pathname === '/health' && request.method === 'GET') {
    return json({ status: 'ok', service: 'undal-core', api_version: 'v1' }, 200, id, corsOrigin);
  }
  if (url.pathname === '/v1/catalog' && request.method === 'GET') {
    try {
      const query = parseCatalogQuery(url);
      return json(await getCatalog(env, query, upstreamFetch), 200, id, corsOrigin);
    } catch (error) {
      return faultResponse(error, id, corsOrigin);
    }
  }
  if (url.pathname === '/v1/catalog') {
    return faultResponse(
      new ApiFault(405, 'METHOD_NOT_ALLOWED', 'Use GET for catalog search.'),
      id,
      corsOrigin,
      { allow: 'GET, OPTIONS' },
    );
  }
  return faultResponse(
    new ApiFault(404, 'NOT_FOUND', 'The requested endpoint was not found.'),
    id,
    corsOrigin,
  );
}
