/**
 * A small router, written rather than imported.
 *
 * Hono would do this, and does more — but every dependency in a Worker is paid
 * for in bundle size, cold start and licence review, and the whole of what
 * Undal needs fits in this file: method + path pattern with typed params, a
 * middleware chain, and a 404 that cannot be confused with a 200.
 *
 * Patterns are compiled once per Worker instance. `:param` captures one
 * segment; `*` captures the rest. Nothing else, because a router that silently
 * accepts a regex is a router that silently mis-routes.
 */
import { MAX_REQUEST_BODY_BYTES } from '@undal/shared-config';
import type { Role } from '@undal/shared-types';


export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';

export interface RouteContext<P extends Record<string, string> = Record<string, string>> {
  readonly request: Request;
  readonly url: URL;
  readonly params: P;
  readonly requestId: string;
  /** Resolved by the auth middleware; null on a public route. */
  readonly auth: AuthContext | null;
}

export interface AuthContext {
  /** Firebase uid from a verified ID token. */
  readonly uid: string;
  /**
   * Platform role, read from `undal_profiles`; null before onboarding.
   *
   * Typed as the union rather than `string` so a handler that switches on it is
   * exhaustive and a service that demands a `Role` cannot be handed a value the
   * database would never store. The auth layer is the only thing that sets it,
   * and it only ever copies what `undal_profiles.role` says — which a check
   * constraint limits to these four.
   */
  readonly role: Role | null;
  /** Raw token, forwarded to PostgREST so RLS sees the same caller. */
  readonly token: string;
  readonly claims: Readonly<Record<string, unknown>>;
}

export type Handler<P extends Record<string, string> = Record<string, string>> = (
  context: RouteContext<P>,
) => Promise<Response> | Response;

/**
 * Read a path parameter, or fail loudly.
 *
 * Routes are matched by pattern, so a parameter that the pattern promises is
 * always present — but the router's type cannot prove that for every handler,
 * and `params.id!` would hide a genuine routing bug behind a non-null assertion.
 * This throws instead, which turns a mis-wired route into a 500 in tests rather
 * than an `undefined` in a database query.
 */
export function param(context: RouteContext, name: string): string {
  const value = context.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`route parameter "${name}" is missing; the pattern does not match the handler`);
  }
  return value;
}

export interface RouteOptions {
  /**
   * True when the route requires a verified Firebase token. Default true.
   *
   * An authenticated route also requires an `undal_profiles` row unless
   * `profile: false`. The one route that needs that exception is sign-in: it
   * creates the profile, so it cannot demand one.
   */
  readonly authenticated?: boolean;
  /** Require a profile row (and so a role) before the handler runs. Default true. */
  readonly profile?: boolean;
  /**
   * Roles allowed to call the route. Anything not listed gets `403 FORBIDDEN`
   * before the handler runs, so a handler never has to start by checking.
   * An empty array means "any signed-in role", which is rarely what you want.
   */
  readonly roles?: readonly Role[];
  /**
   * Never look at the `Authorization` header — not even to populate `auth` for a
   * public route.
   *
   * This exists for exactly one Worker: the gateway, which forwards a request's
   * token to a target Worker and must not consume it. Verifying a token here would
   * make the gateway a second implementation of authentication, and a `401` from a
   * redirector is indistinguishable to a client from an expired session. A route
   * marked `anonymous` receives `auth: null` whatever the caller sends.
   */
  readonly anonymous?: boolean;
  /**
   * The largest body this route will read, in bytes. Default
   * `MAX_REQUEST_BODY_BYTES`, which is what every form is expected to fit inside.
   *
   * This is a transport decision and belongs with the route rather than in the
   * handler: a handler that reads `request.json()` before checking the size has
   * already buffered the body, so the only place the limit can be enforced without
   * paying for it is here.
   */
  readonly maxBodyBytes?: number;
}

export interface RouteDefinition<P extends Record<string, string> = Record<string, string>>
  extends RouteOptions {
  readonly method: Method;
  readonly path: string;
  readonly handler: Handler<P>;
}

interface CompiledRoute {
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly string[];
  readonly handler: Handler<never>;
  readonly authenticated: boolean;
  readonly profile: boolean;
  readonly roles: readonly Role[] | null;
  readonly anonymous: boolean;
  readonly maxBodyBytes: number;
}

export class Router {
  private readonly routes: CompiledRoute[] = [];

  add(definition: RouteDefinition): this {
    // `anonymous` and `authenticated` contradict each other: one says the token is
    // never read, the other that one is required. A route that silently picked a
    // side would leave a protected endpoint open, so the contradiction is a throw.
    if (definition.anonymous === true && definition.authenticated === true) {
      throw new Error(`route ${definition.method} ${definition.path} cannot be anonymous and authenticated`);
    }
    this.routes.push({
      method: definition.method,
      path: definition.path,
      segments: splitPath(definition.path),
      handler: definition.handler as Handler<never>,
      authenticated: definition.authenticated ?? true,
      profile: definition.profile ?? true,
      roles: definition.roles ?? null,
      anonymous: definition.anonymous ?? false,
      maxBodyBytes: definition.maxBodyBytes ?? MAX_REQUEST_BODY_BYTES,
    });
    return this;
  }

  get(path: string, handler: Handler, options: RouteOptions = {}): this {
    return this.add({ method: 'GET', path, handler, ...options });
  }

  post(path: string, handler: Handler, options: RouteOptions = {}): this {
    return this.add({ method: 'POST', path, handler, ...options });
  }

  patch(path: string, handler: Handler, options: RouteOptions = {}): this {
    return this.add({ method: 'PATCH', path, handler, ...options });
  }

  put(path: string, handler: Handler, options: RouteOptions = {}): this {
    return this.add({ method: 'PUT', path, handler, ...options });
  }

  delete(path: string, handler: Handler, options: RouteOptions = {}): this {
    return this.add({ method: 'DELETE', path, handler, ...options });
  }

  /**
   * Every route this Worker serves, as data.
   *
   * The handover registry (`13-feature-registry.md`) is generated from this rather than
   * typed by hand: a list of endpoints maintained beside the endpoints is a list that is
   * right on the day it is written. `auth` reports what the router will *enforce*, not
   * what the handler hopes: a route registered `authenticated: true` with no role list
   * accepts any signed-in caller, and one registered `anonymous` never reads a token.
   *
   * The order is registration order, which is the order the Worker's own `index.ts`
   * reads in — so a diff against the previous release shows what moved.
   */
  describe(): Array<{
    method: Method;
    path: string;
    auth: 'anonymous' | 'optional' | 'session' | 'role';
    roles: readonly Role[] | null;
    profile: boolean;
    maxBodyBytes: number;
  }> {
    return this.routes.map((route) => ({
      method: route.method,
      path: route.path,
      // The three questions the kernel asks, in order, from `app.ts`: is the token never
      // read (gateway), is a token *optional* (a personalised catalogue), is one required,
      // and does it have to carry a role. Reporting `authenticated` as "public" was wrong
      // in the first draft of this method — a public route still authenticates when a
      // token is present, and a registry that hides that would mislead the reader about
      // what an anonymous request sees.
      auth: route.anonymous
        ? 'anonymous'
        : route.authenticated
          ? route.roles !== null
            ? 'role'
            : 'session'
          : 'optional',
      roles: route.roles,
      profile: route.profile,
      maxBodyBytes: route.maxBodyBytes,
    }));
  }

  /**
   * Find the route for a request.
   *
   * Returns `null` for no match, and a `methodNotAllowed` marker when the path
   * exists under another verb — so a client that POSTs to a GET route gets 405
   * and a useful `Allow` header instead of a confusing 404.
   */
  match(
    method: Method,
    pathname: string,
  ): { route: CompiledRoute; params: Record<string, string> } | { methodNotAllowed: Method[] } | null {
    const pathSegments = splitPath(pathname);
    const allowed = new Set<Method>();

    for (const route of this.routes) {
      const params = matchSegments(route.segments, pathSegments);
      if (params === null) continue;
      if (route.method === method) return { route, params };
      allowed.add(route.method);
    }

    return allowed.size > 0 ? { methodNotAllowed: [...allowed] } : null;
  }
}

export function splitPath(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

function matchSegments(
  pattern: readonly string[],
  actual: readonly string[],
): Record<string, string> | null {
  const params: Record<string, string> = {};

  for (let index = 0; index < pattern.length; index += 1) {
    const expected = pattern[index];
    if (expected === undefined) return null;

    if (expected === '*') {
      // A trailing wildcard absorbs everything that is left, including nothing.
      params['*'] = actual.slice(index).join('/');
      return params;
    }

    const segment = actual[index];
    if (segment === undefined) return null;

    if (expected.startsWith(':')) {
      const name = expected.slice(1);
      if (name.length === 0 || segment.length === 0) return null;
      params[name] = decodeURIComponent(segment);
      continue;
    }

    if (expected !== segment) return null;
  }

  return pattern.length === actual.length ? params : null;
}
