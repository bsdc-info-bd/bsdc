/**
 * Cloudflare Pages Function — GET /api/push/config
 *
 * Exposes ONLY public Web Push client configuration (`vapidPublicKey`) so the
 * browser can subscribe via PushManager even if `VITE_PUSH_VAPID_PUBLIC_KEY` was
 * rotated in Cloudflare Pages Secrets or stored in `bsdc.push_settings` without
 * rebuilding the static bundle. Never exposes private keys or `PUSH_FLUSH_SECRET`.
 */
import { rpc, type RpcEnv } from '../../_rpc';
import { corsHeadersFor, corsOptionsForRequest } from '../auth/claims-core';

export interface PushConfigEnv extends RpcEnv {
  PUSH_VAPID_PUBLIC_KEY?: string;
  VITE_PUSH_VAPID_PUBLIC_KEY?: string;
}

interface PublicPushConfigRow {
  enabled?: boolean;
  vapid_public_key?: string | null;
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  requestUrl: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, corsOptionsForRequest(requestUrl)),
    },
  });
}

export const onRequestGet: PagesFunction<PushConfigEnv> = async (context) => {
  const origin = context.request.headers.get('origin');
  let key = (
    context.env.PUSH_VAPID_PUBLIC_KEY ??
    context.env.VITE_PUSH_VAPID_PUBLIC_KEY ??
    ''
  ).trim();

  if (key.length === 0) {
    const dbConfig = await rpc<PublicPushConfigRow>(context.env, 'push_public_config', {});
    const fromDb = typeof dbConfig?.vapid_public_key === 'string' ? dbConfig.vapid_public_key : '';
    key = fromDb.trim();
  }

  return jsonResponse(
    { enabled: key.length > 0, vapidPublicKey: key || null },
    200,
    origin,
    context.request.url,
  );
};

export const onRequestOptions: PagesFunction<PushConfigEnv> = async (context) => {
  const origin = context.request.headers.get('origin');
  return new Response(null, {
    status: 204,
    headers: corsHeadersFor(origin, corsOptionsForRequest(context.request.url)),
  });
};
