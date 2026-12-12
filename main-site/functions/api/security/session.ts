import { BodyError, readJsonObject } from '../../_body';
import {
  isPreviewOrLocalHost,
  observeVerifiedAccountDetailed,
  type EdgeIpEnv,
} from '../../_edge-ip-security';
import { checkRateLimit, clientIpOf, rateLimitedResponse } from '../../_rate-limit';
import { corsHeadersFor, corsOptionsForRequest } from '../auth/claims-core';

const MAX_SESSION_BODY_BYTES = 4 * 1024;

function json(
  body: unknown,
  status: number,
  origin: string | null,
  requestUrl: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, corsOptionsForRequest(requestUrl)),
      ...extraHeaders,
    },
  });
}

export const onRequestOptions: PagesFunction<EdgeIpEnv> = ({ request }) =>
  new Response(null, {
    status: 204,
    headers: corsHeadersFor(request.headers.get('origin'), corsOptionsForRequest(request.url)),
  });

/** Validates account standing and records the trusted edge IP for this signed-in visit. */
export const onRequestPost: PagesFunction<EdgeIpEnv> = async ({ request, env }) => {
  const origin = request.headers.get('origin');
  const corsOptions = corsOptionsForRequest(request.url);
  // A signed-in dashboard verifies standing at session cadence (the client
  // caches a positive check for five minutes), but shared NATs — a school or
  // office full of members — still burst through this on every page load, so
  // the ceiling is flood control, not session policy.
  const verdict = checkRateLimit('security-session', clientIpOf(request), 600, 60_000);
  if (!verdict.allowed) {
    return rateLimitedResponse(verdict.retryAfterSeconds, corsHeadersFor(origin, corsOptions));
  }

  let body: { checkOnly?: unknown } = {};
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength !== 0 || request.headers.get('content-type')?.includes('json')) {
    try {
      body = await readJsonObject(request, MAX_SESSION_BODY_BYTES);
    } catch (error) {
      if (error instanceof BodyError && error.status === 413) {
        return json({ error: 'Payload too large.' }, 413, origin, request.url);
      }
      body = {};
    }
  }

  const outcome = await observeVerifiedAccountDetailed(request, env, body.checkOnly !== true);
  if (outcome.status === 'unauthenticated') {
    return json({ error: 'Sign in again to verify access.' }, 401, origin, request.url);
  }
  if (outcome.status === 'unconfigured' || outcome.status === 'unavailable') {
    const hostname = new URL(request.url).hostname;
    // Preview deployments isolate runtime secrets from Production. Only after
    // the caller's Firebase ID token passed cryptographic RS256 verification
    // may a preview/local host defer the standing check to Postgres RLS
    // (`bsdc.current_uid()` still blocks banned emails on every DB request).
    if (outcome.status === 'unconfigured' && isPreviewOrLocalHost(hostname)) {
      return json(
        { allowed: true, ipRecorded: false, edgeDeferred: true },
        200,
        origin,
        request.url,
        { 'x-bsdc-edge-ip': 'preview-unconfigured' },
      );
    }
    // Reaching this point means the caller's identity is already
    // cryptographically verified; only the standing *lookup* is blind (database
    // blip, replica lag, or an empty answer). Standing is still enforced where
    // it actually binds — Postgres RLS rejects banned members on every single
    // row read, and the middleware's edge IP ban check runs on every request —
    // so a blind lookup degrades to a deferred answer instead of locking every
    // signed-in member out of their own feed. A hard 503 here turned a database
    // hiccup into a platform-wide "could not sync your profile" wall.
    return json(
      { allowed: true, ipRecorded: false, standingDeferred: true },
      200,
      origin,
      request.url,
      { 'x-bsdc-edge-ip': `standing-${outcome.status}`, 'retry-after': '15' },
    );
  }
  if (!outcome.allowed) {
    return json(
      { blocked: true, reason: outcome.reason, legalNotice: outcome.legalNotice },
      451,
      origin,
      request.url,
    );
  }
  return json({ allowed: true, ipRecorded: outcome.ipRecorded }, 200, origin, request.url);
};
