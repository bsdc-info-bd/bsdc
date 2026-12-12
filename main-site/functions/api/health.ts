/**
 * Cloudflare Pages Function — GET /api/health
 *
 * Used by the status app and by uptime checks. It reports only whether the
 * deployment can answer and boolean readiness flags — never any secret value.
 */
import { isPreviewOrLocalHost, type EdgeIpEnv } from '../_edge-ip-security';
import { availabilityOf, type MediaEnv } from '../_media';
import { resolveSupabasePublic } from '../_rpc';
import { corsHeadersFor, corsOptionsForRequest } from './auth/claims-core';

interface Env extends MediaEnv, EdgeIpEnv {
  CF_PAGES_COMMIT_SHA?: string;
  CF_PAGES_BRANCH?: string;
}

export const onRequestGet: PagesFunction<Env> = (context) => {
  const media = availabilityOf(context.env);
  const secretConfigured = (context.env.EDGE_IP_SIGNING_SECRET ?? '').trim().length > 0;
  const supabaseConfigured = resolveSupabasePublic(context.env) !== null;
  const isPreview = isPreviewOrLocalHost(new URL(context.request.url).hostname);
  const edgeIpConfigured = secretConfigured && supabaseConfigured;
  const origin = context.request.headers.get('origin');

  const body = {
    app: 'bsdc-main-site',
    status: 'ok',
    time: new Date().toISOString(),
    commit: context.env.CF_PAGES_COMMIT_SHA ?? null,
    branch: context.env.CF_PAGES_BRANCH ?? null,
    // Whether this deployment can accept a picture upload. A boolean, never a
    // key: it is the difference between "uploads are broken" and "uploads were
    // never configured", and only one of those is a code problem.
    media: {
      upload: media.imgbb,
      host: media.imgbb ? 'imgbb' : null,
    },
    // Non-secret readiness of edge IP ban verification (true when both signing
    // secret and public Supabase runtime bindings are present).
    edgeIp: {
      configured: edgeIpConfigured,
      supabaseConfigured,
      mode: edgeIpConfigured ? 'enforced' : isPreview ? 'preview-deferred' : 'unconfigured',
    },
  };

  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, corsOptionsForRequest(context.request.url)),
    },
  });
};
