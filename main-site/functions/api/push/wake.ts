/**
 * Cloudflare Pages Function — POST /api/push/wake
 *
 * Authenticated instant wake-up triggered by web or Android clients right after
 * committing a message, comment, reaction, order, or review. Verifies the
 * caller's Firebase ID token via unified `_jwt.ts`, applies per-IP and per-UID
 * rate limits (SEC-13), and triggers a bounded push flush using `PUSH_FLUSH_SECRET`.
 */
import { verifyFirebaseJwt } from '../../_jwt';
import { checkRateLimit, clientIpOf, rateLimitedResponse } from '../../_rate-limit';
import { bearerTokenOf } from '../../_secret';
import { corsHeadersFor, isLocalRequestUrl } from '../auth/claims-core';
import { executePushRun, type PushEnv } from './run';

const DEFAULT_WORKER_URL = 'https://push.api.bsdc.info.bd';

function wakeResponse(
  body: unknown,
  status: number,
  origin: string | null,
  allowLocalDev: boolean,
): Response {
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

export const onRequestOptions: PagesFunction<PushEnv> = async (context) => {
  const origin = context.request.headers.get('origin');
  return new Response(null, {
    status: 204,
    headers: corsHeadersFor(origin, { allowLocalDev: isLocalRequestUrl(context.request.url) }),
  });
};

export const onRequestPost: PagesFunction<PushEnv> = async (context) => {
  const { env, request } = context;
  const origin = request.headers.get('origin');
  const allowLocalDev = isLocalRequestUrl(request.url);

  const ipLimit = checkRateLimit('push-wake-ip', clientIpOf(request), 40, 60_000);
  if (!ipLimit.allowed) {
    return rateLimitedResponse(ipLimit.retryAfterSeconds, corsHeadersFor(origin, { allowLocalDev }));
  }

  const token = bearerTokenOf(request);
  if (token === null || token.length <= 20) {
    return wakeResponse({ error: 'unauthorized' }, 401, origin, allowLocalDev);
  }

  const allowedProjects = [
    (env.FB_PROJECT_ID ?? env.VITE_FB_PROJECT_ID ?? 'bsdc-bd').trim(),
    (env.FB2_PROJECT_ID ?? env.VITE_FB2_PROJECT_ID ?? 'bsdc-second').trim(),
  ].filter((p) => p.length > 0);

  let uid: string;
  try {
    const verified = await verifyFirebaseJwt(token, allowedProjects);
    uid = verified.uid;
  } catch {
    return wakeResponse({ error: 'unauthorized' }, 401, origin, allowLocalDev);
  }

  const userLimit = checkRateLimit('push-wake-uid', uid, 20, 60_000);
  if (!userLimit.allowed) {
    return wakeResponse({ ok: true, throttled: true }, 202, origin, allowLocalDev);
  }

  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) {
    return wakeResponse({ ok: false, skipped: 'unconfigured' }, 202, origin, allowLocalDev);
  }

  const outcome = await executePushRun(env, {
    limit: 60,
    fallbackWorkerUrl: DEFAULT_WORKER_URL,
    workerTimeoutMs: 4_500,
  });

  return wakeResponse(
    {
      ok: outcome.status >= 200 && outcome.status < 300,
      path: outcome.path,
      ...outcome.body,
      milliseconds: outcome.milliseconds,
    },
    outcome.status >= 500 ? 202 : outcome.status,
    origin,
    allowLocalDev,
  );
};

export const onRequestGet: PagesFunction<PushEnv> = async (context) =>
  wakeResponse(
    { error: 'method not allowed' },
    405,
    context.request.headers.get('origin'),
    isLocalRequestUrl(context.request.url),
  );
