import { corsHeadersFor, isLocalRequestUrl } from '../auth/claims-core';

/**
 * Public client version manifest (`GET /api/app/version`).
 *
 * Powers Play In-App Update advisory prompts on Android (`PLAY-01`) alongside
 * the web stale-build recovery banner, using Cloudflare env overrides so
 * operators can bump recommended/minimum versions without redeploying code.
 */
export interface AppVersionEnv {
  ANDROID_MIN_VERSION_CODE?: string;
  ANDROID_LATEST_VERSION_CODE?: string;
  ANDROID_LATEST_VERSION_NAME?: string;
  ANDROID_PLAY_STORE_URL?: string;
  ANDROID_RELEASE_NOTES_URL?: string;
  WEB_APP_VERSION?: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const onRequestOptions = ({ request }: { request: Request }): Response =>
  new Response(null, {
    status: 204,
    headers: corsHeadersFor(request.headers.get('origin'), {
      allowLocalDev: isLocalRequestUrl(request.url),
    }),
  });

export const onRequestGet = ({
  request,
  env,
}: {
  request: Request;
  env: AppVersionEnv;
}): Response => {
  const origin = request.headers.get('origin');
  const allowLocalDev = isLocalRequestUrl(request.url);
  const minCode = parsePositiveInt(env.ANDROID_MIN_VERSION_CODE, 1);
  const latestCode = Math.max(minCode, parsePositiveInt(env.ANDROID_LATEST_VERSION_CODE, 1));
  const latestName = (env.ANDROID_LATEST_VERSION_NAME ?? '1.0.0').trim() || '1.0.0';

  const body = {
    ok: true,
    checkedAt: new Date().toISOString(),
    android: {
      packageId: 'bd.info.bsdc.app',
      minSupportedVersionCode: minCode,
      latestVersionCode: latestCode,
      latestVersionName: latestName,
      storeUrl:
        (env.ANDROID_PLAY_STORE_URL ?? '').trim() ||
        'https://play.google.com/store/apps/details?id=bd.info.bsdc.app',
      releaseNotesUrl:
        (env.ANDROID_RELEASE_NOTES_URL ?? '').trim() ||
        'https://github.com/bsdc-info-bd/bsdc/releases',
    },
    web: {
      version: (env.WEB_APP_VERSION ?? '2026.10').trim() || '2026.10',
    },
  };

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300, stale-while-revalidate=600',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, { allowLocalDev }),
    },
  });
};
