import { BodyError, readJsonObject } from '../../_body';
import { corsHeadersFor, isLocalRequestUrl } from '../auth/claims-core';
import { observeVerifiedAccount, type EdgeIpEnv } from '../../_edge-ip-security';
import { checkRateLimit, clientIpOf, rateLimitedResponse } from '../../_rate-limit';

const MAX_SESSION_BODY_BYTES = 4 * 1024;

function json(body: unknown, status: number, origin: string | null, allowLocalDev: boolean): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, { allowLocalDev }),
    },
  });
}

export const onRequestOptions: PagesFunction<EdgeIpEnv> = ({ request }) =>
  new Response(null, {
    status: 204,
    headers: corsHeadersFor(request.headers.get('origin'), {
      allowLocalDev: isLocalRequestUrl(request.url),
    }),
  });

/** Validates account standing and records the trusted edge IP for this signed-in visit. */
export const onRequestPost: PagesFunction<EdgeIpEnv> = async ({ request, env }) => {
  const origin = request.headers.get('origin');
  const allowLocalDev = isLocalRequestUrl(request.url);
  const verdict = checkRateLimit('security-session', clientIpOf(request), 60, 60_000);
  if (!verdict.allowed) {
    return rateLimitedResponse(verdict.retryAfterSeconds, corsHeadersFor(origin, { allowLocalDev }));
  }

  let body: { checkOnly?: unknown } = {};
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength !== 0 || request.headers.get('content-type')?.includes('json')) {
    try {
      body = await readJsonObject(request, MAX_SESSION_BODY_BYTES);
    } catch (error) {
      if (error instanceof BodyError && error.status === 413) {
        return json({ error: 'Payload too large.' }, 413, origin, allowLocalDev);
      }
      body = {};
    }
  }

  const result = await observeVerifiedAccount(request, env, body.checkOnly !== true);
  if (!result) return json({ error: 'Sign in again to verify access.' }, 401, origin, allowLocalDev);
  if (!result.allowed) {
    return json(
      { blocked: true, reason: result.reason, legalNotice: result.legalNotice },
      451,
      origin,
      allowLocalDev,
    );
  }
  return json({ allowed: true, ipRecorded: result.ipRecorded }, 200, origin, allowLocalDev);
};
