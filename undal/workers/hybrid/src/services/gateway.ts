/**
 * Where a path goes.
 *
 * The gateway has one job and this is it: turn a public URL into a target origin,
 * and do it from a table rather than a chain of `if`s. Two rules make it safe.
 *
 * **Whole segments, never substrings.** `/v1/orders` matches `orders` and
 * `orders/9f2c`; it does not match `orders-archive`. A prefix compared with
 * `startsWith` on the raw string is the classic routing bug where one route
 * silently captures its neighbour, and a capture here means a request for one
 * service is answered by another.
 *
 * **The query string survives.** A redirect that drops `?status=ready` sends the
 * caller to a different question, so the search string is carried across verbatim.
 */
import {
  GATEWAY_ROUTES,
  UNDAL_WORKER_HOST_SUFFIX,
  WORKER_ORIGINS,
  type WorkerName,
} from '@undal/shared-config';

export interface Target {
  readonly worker: WorkerName;
  readonly origin: string;
  /** The path with the version prefix intact, plus the original query string. */
  readonly path: string;
}

/** Parse `UNDAL_ROUTE_OVERRIDES`. A malformed value is reported, never thrown. */
export function parseOverrides(
  raw: string | undefined,
): { overrides: Partial<Record<WorkerName, string>>; problem: string | null } {
  if (raw === undefined || raw.trim() === '') return { overrides: {}, problem: null };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { overrides: {}, problem: 'UNDAL_ROUTE_OVERRIDES is not valid JSON' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { overrides: {}, problem: 'UNDAL_ROUTE_OVERRIDES must be an object of worker → origin' };
  }

  const overrides: Partial<Record<WorkerName, string>> = {};
  const known = new Set<string>(Object.keys(WORKER_ORIGINS));
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!known.has(key)) {
      return { overrides: {}, problem: `UNDAL_ROUTE_OVERRIDES names an unknown worker: ${key}` };
    }
    if (typeof value !== 'string' || !/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(value)) {
      return { overrides: {}, problem: `UNDAL_ROUTE_OVERRIDES has a non-https origin for ${key}` };
    }
    overrides[key as WorkerName] = value.replace(/\/+$/, '');
  }
  return { overrides, problem: null };
}

/**
 * The origin for a Worker under the configured domain.
 *
 * The default table in `shared-config` is what a request uses when nothing is
 * configured; the domain switch rewrites the host **only**, keeping the
 * `*.api.<domain>` shape. Rewriting the whole hostname would mean this function
 * knows every Worker's subdomain twice, which is how the two drift apart.
 */
export function originFor(
  worker: WorkerName,
  domain: string | undefined,
  overrides: Partial<Record<WorkerName, string>>,
): string {
  const override = overrides[worker];
  if (override !== undefined) return override;

  const built = WORKER_ORIGINS[worker];
  if (domain === undefined || domain === '') return built;

  const url = new URL(built);
  // `core.api.undal.bsdc.info.bd` → `core` + `api.undal.<domain>`. Only the domain
  // moves (05 §2); `api.undal` is part of every Worker's name and stays. The suffix
  // is named rather than counted because `bsdc.info.bd` is three labels where
  // `example.com` is two, and arithmetic that fits one domain mangles the other.
  const suffix = `.${UNDAL_WORKER_HOST_SUFFIX}`;
  if (!url.hostname.endsWith(suffix)) return built;
  const head = url.hostname.slice(0, -suffix.length);
  return `${url.protocol}//${head}.api.undal.${domain}`;
}

/**
 * Resolve a request path to a target, or `null`.
 *
 * A path matches when its segments begin with the route's segments. Matching stops
 * at the longer of the two, so `POST /v1` alone is unrouted rather than sent to
 * whichever Worker happens to be first in the table.
 */
export function resolveTarget(
  method: string,
  pathname: string,
  search: string,
  options: {
    readonly domain?: string;
    readonly overrides?: Partial<Record<WorkerName, string>>;
  } = {},
): Target | null {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);

  for (const route of GATEWAY_ROUTES) {
    const wanted = route.prefix.split('/').filter((segment) => segment.length > 0);
    if (wanted.length > segments.length) continue;

    let matched = true;
    for (let index = 0; index < wanted.length; index += 1) {
      if (segments[index] !== wanted[index]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    const origin = originFor(route.target, options.domain, options.overrides ?? {});

    // A trailing slash is preserved: `/v1/orders` and `/v1/orders/` reach the same
    // handler, but a caller that signed a URL for one form and got the other is a
    // bug report about the gateway rather than about its own code.
    const base = pathname;
    return {
      worker: route.target,
      origin,
      path: search === '' ? base : `${base}${search}`,
    };
  }

  return null;
}

/**
 * The version prefix is load-bearing and easy to lose.
 *
 * A caller on the legacy domain reaching `/orders` is a client written against
 * BSDC's unversioned API, and forwarding it unversioned gives it a `404` from a
 * Worker that does have the route. The rewrite is explicit and only ever adds the
 * prefix — a path that already carries `/v1` is untouched, because stripping one
 * would turn an API call into a site lookup.
 */
export function withApiVersion(pathname: string, version: string): string {
  if (pathname === `/${version}` || pathname.startsWith(`/${version}/`)) return pathname;
  return `/${version}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}
