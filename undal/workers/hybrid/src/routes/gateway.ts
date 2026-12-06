/**
 * `hybrid.api`'s routes — five of them, and one that is really five.
 *
 * `/route/*` is answered for every verb because the gateway must not decide which
 * verbs a target supports: a `405` invented here would be a lie about a Worker that
 * does accept the method. `/compat/*` is the only place this Worker holds an
 * upstream response, and it is therefore the only place the fail-safe can exist.
 */
import {
  HttpError,
  badRequest,
  json,
  notFound,
  readJson,
  type RouteContext,
} from '@undal/shared-edge';
import { API_VERSION, type WorkerName } from '@undal/shared-config';
import type { Env } from '../env.js';
import {
  COMPAT_REQUEST_HEADER,
  COMPAT_RESPONSE_HEADER,
  COMPAT_VERSION,
  isCompatClient,
  legacyCodeForStatus,
  legacyErrorBody,
  upstreamHeaders,
} from '../services/compat.js';
import { parseOverrides, resolveTarget, withApiVersion, type Target } from '../services/gateway.js';

export interface GatewayDeps {
  readonly env: Env;
  /** Injected so the tests can resolve against a domain without an env var. */
  readonly domain?: string;
}

/** Paths the gateway answers itself. Everything else is somebody else's. */
const OWN_PATHS: readonly string[] = ['/health', '/version', '/compat'];

const PROXIED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * The retry the client is told to use when a target is unreachable.
 *
 * Five seconds is the number 03 §11 promised, and it is not arbitrary: it is longer
 * than a Worker cold start (a deploy in progress is the common cause) and shorter
 * than the shortest client timeout in the apps.
 */
const UPSTREAM_RETRY_AFTER = '5';

/**
 * The caller's path, with the gateway's own mount removed.
 *
 * `/route/*` and `/compat/*` are two prefixes over one routing table, so the thing
 * that gets resolved is the wildcard, not the URL. Reading `url.pathname` here
 * resolves `/route/v1/orders`, which matches nothing and answers a `404` for every
 * path the platform has — a gateway that routes only paths starting with its own
 * name.
 */
function mountedPath(context: RouteContext): string {
  const rest = context.params['*'] ?? '';
  return rest === '' ? '/' : `/${rest}`;
}

/**
 * Resolve a caller path against the table.
 *
 * The table is written in versioned paths because that is what a Worker serves, and a
 * legacy client arrives without the prefix. Normalising *before* the lookup is what
 * makes one table answer both dialects; normalising after it would mean a second
 * table for legacy clients, which is how the two halves of a gateway drift.
 */
function target(context: RouteContext, deps: GatewayDeps): Target {
  const overrides = parseOverrides(deps.env.UNDAL_ROUTE_OVERRIDES);
  const path = withApiVersion(mountedPath(context), API_VERSION);
  const found = resolveTarget(context.request.method, path, context.url.search, {
    ...(deps.domain !== undefined ? { domain: deps.domain } : {}),
    overrides: overrides.overrides,
  });
  if (found === null) {
    throw notFound(`the gateway does not route ${context.url.pathname}`);
  }
  return found;
}

/** A 503 in the one envelope, with the retry the blueprint promises. */
function upstreamDown(worker: WorkerName, detail: string): HttpError {
  return new HttpError('UPSTREAM_DOWN', `${worker} is not reachable right now: ${detail}`, {
    headers: { 'Retry-After': UPSTREAM_RETRY_AFTER },
  });
}

export function gatewayRoutes(deps: GatewayDeps) {
  /**
   * `ANY /route/*` — a 307 to the Worker that owns the path.
   *
   * **307, not 301.** A permanent redirect is cached by browsers and by anything
   * between the client and us, and a cached route is a domain move nobody can undo.
   * 307 also preserves the method and the body, which is the only correct choice for
   * a `POST /v1/orders` that must not arrive as a `GET`.
   *
   * A redirector cannot observe whether the target is up — that is the whole point
   * of answering without a request — so this route never claims a `503`. The
   * fail-safe lives on `/compat/*`, which does hold the upstream response. Pretending
   * otherwise would mean probing every target before every redirect, which doubles
   * the latency of the one path the platform has that adds no work.
   */
  const route = (context: RouteContext): Response => {
    const found = target(context, deps);
    const path = found.path;
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${found.origin}${path}`,
        'Cache-Control': 'no-store',
        'X-Undal-Routed-To': found.worker,
      },
    });
  };

  /**
   * `ANY /compat/*` — the proxy, for clients that need the body rewritten.
   *
   * The request body is forwarded **as a stream**, never buffered: the free tier's
   * 128 MB isolate and a 256 MB daily budget do not permit holding an upload, and a
   * body the gateway has read is a body it can corrupt. Only an error response is
   * read, because only an error is rewritten.
   */
  const compatProxy = async (context: RouteContext): Promise<Response> => {
    const found = target(context, deps);
    const compat = isCompatClient(context.request);
    const path = found.path;

    const init: RequestInit & { duplex?: 'half' } = {
      method: context.request.method,
      headers: upstreamHeaders(context.request, compat),
      redirect: 'manual',
    };
    if (context.request.method !== 'GET' && context.request.body !== null) {
      init.body = context.request.body;
      init.duplex = 'half';
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${found.origin}${path}`, init);
    } catch (error) {
      // A DNS failure, a refused connection, a TLS error: the target is not
      // answering, and a bare 500 would tell the client to retry later without
      // saying how much later.
      throw upstreamDown(found.worker, error instanceof Error ? error.message : 'no answer');
    }

    if (!compat) return upstream;

    const headers = new Headers(upstream.headers);
    headers.set(COMPAT_RESPONSE_HEADER, COMPAT_VERSION);
    headers.delete('content-length');

    if (upstream.status < 400) {
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    const body = await legacyErrorBody(upstream, legacyCodeForStatus(upstream.status));
    return json(body, { status: upstream.status, headers: Object.fromEntries(headers) });
  };

  /**
   * `POST /compat/verify` — "would this body be accepted, and by whom?"
   *
   * Legacy clients cannot see a `Location` header, and a support engineer cannot see
   * a phone's request. This answers both from one call: the target a path resolves
   * to, whether the caller would be treated as a compat client, and which headers the
   * gateway would strip. It is a *description*, not a request — nothing is forwarded,
   * which is why it can be enabled in production without becoming an open proxy.
   */
  const verify = async (context: RouteContext): Promise<Response> => {
    if (deps.env.UNDAL_PUBLIC_DIAGNOSTICS !== '1') {
      throw notFound('compat diagnostics are not enabled on this deployment');
    }

    const parsed = await readJson(context.request).catch(() => null);
    const body = parsed as { path?: unknown; compat?: unknown } | null;
    if (body === null || typeof body.path !== 'string' || !body.path.startsWith('/')) {
      throw badRequest('send { path: "/v1/orders" }');
    }

    const overrides = parseOverrides(deps.env.UNDAL_ROUTE_OVERRIDES);
    const normalized = withApiVersion(body.path, API_VERSION);
    const found = resolveTarget('GET', normalized, '', {
      ...(deps.domain !== undefined ? { domain: deps.domain } : {}),
      overrides: overrides.overrides,
    });

    return json({
      path: body.path,
      routed: found !== null,
      worker: found?.worker ?? null,
      target: found === null ? null : `${found.origin}${found.path}`,
      /** True when the version prefix had to be added — the legacy-client tell. */
      versionAdded: withApiVersion(body.path, API_VERSION) !== body.path,
      compat: body.compat === true || isCompatClient(context.request),
      overridesProblem: overrides.problem,
      header: COMPAT_REQUEST_HEADER,
    });
  };

  return { route, compatProxy, verify, PROXIED_METHODS, OWN_PATHS };
}
