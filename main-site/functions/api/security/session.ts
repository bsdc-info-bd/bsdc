import { corsHeadersFor } from '../auth/claims-core';
import { observeVerifiedAccount, type EdgeIpEnv } from '../../_edge-ip-security';

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeadersFor(origin),
    },
  });
}

export const onRequestOptions: PagesFunction<EdgeIpEnv> = ({ request }) =>
  new Response(null, { status: 204, headers: corsHeadersFor(request.headers.get('origin')) });

/** Validates account standing and records the trusted edge IP for this signed-in visit. */
export const onRequestPost: PagesFunction<EdgeIpEnv> = async ({ request, env }) => {
  const origin = request.headers.get('origin');
  const body = (await request.json().catch(() => ({}))) as { checkOnly?: unknown };
  const result = await observeVerifiedAccount(request, env, body.checkOnly !== true);
  if (!result) return json({ error: 'Sign in again to verify access.' }, 401, origin);
  if (!result.allowed) {
    return json(
      { blocked: true, reason: result.reason, legalNotice: result.legalNotice },
      451,
      origin,
    );
  }
  return json({ allowed: true, ipRecorded: result.ipRecorded }, 200, origin);
};
