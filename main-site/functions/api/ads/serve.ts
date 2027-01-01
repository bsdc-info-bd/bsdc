import {
  fetchWithTimeout,
  resolveSupabasePublic,
  supabaseAnonHeaders,
  type RpcEnv,
} from '../../_rpc';

/**
 * Cloudflare Pages Function — `GET /api/ads/serve`
 *
 * The edge twin of the browser's `serve_ads` RPC read (`fetchAds` in
 * `src/lib/ads/ads-repository.ts`). One small same-origin GET instead of a
 * cross-origin RPC round trip, with the pre-0207 signature fallback handled
 * here, once, server-side: an extended-argument call that PostgREST answers
 * with PGRST202 is retried with the legacy argument set, exactly as the
 * client does today.
 *
 * Query contract (all optional except `placement`):
 *   placement        feed | sidebar | shop | search | article
 *   limit            1..20 (default 1)
 *   language, topic, city, content_language, slot_context   context strings
 *   topics           comma-separated, max 16 kept
 *   viewer_token     frequency-cap identity; presence makes the answer
 *                    personal, so the response is never shared-cached
 *   exclude          comma-separated creative UUIDs, max 40 kept
 *   allow_fallback   "true" | "false"
 *
 * Enum validation mirrors `AD_PLACEMENTS` in `src/lib/ads/ads-types.ts`;
 * `serve.test.ts` pins the two lists together. The response is the raw
 * `ServedAdRow[]` under `ads` — row shaping stays client-side in `toServed`
 * so the web app and this endpoint can never disagree about field names.
 *
 * Failure posture: an unreachable database answers `[]` with 200. Ads are
 * decoration on the page, never a reason for the page (or this endpoint) to
 * error — the client also keeps its direct-RPC path as a fallback if this
 * endpoint itself is unavailable.
 */

const PLACEMENTS: ReadonlySet<string> = new Set(['feed', 'sidebar', 'shop', 'search', 'article']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIMIT = 20;

type Args = Record<string, unknown>;

function jsonResponse(body: string, status: number, cacheControl: string): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
    },
  });
}

function cleanList(raw: string | null, max: number, pattern?: RegExp): string[] {
  if (raw === null) return [];
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '' && (pattern === undefined || pattern.test(part)));
  return [...new Set(parts)].slice(0, max);
}

/** PostgREST PGRST202 / Postgres 42883 — the extended signature is absent. */
function isMissingSignature(status: number, body: string): boolean {
  return (
    status === 404 &&
    (body.includes('PGRST202') ||
      body.includes('42883') ||
      body.includes('Could not find the function'))
  );
}

async function callServeAds(
  env: RpcEnv,
  args: Args,
): Promise<{ readonly status: number; readonly body: string }> {
  const target = resolveSupabasePublic(env);
  if (target === null) return { status: 0, body: '' };
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/rpc/serve_ads`,
      {
        method: 'POST',
        headers: {
          ...supabaseAnonHeaders(target.key),
          'content-type': 'application/json',
        },
        body: JSON.stringify(args),
      },
      4_000,
    );
    const body = await response.text();
    return { status: response.status, body };
  } catch {
    return { status: 0, body: '' };
  }
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const url = new URL(context.request.url);
  const placement = (url.searchParams.get('placement') ?? '').trim();
  if (!PLACEMENTS.has(placement)) {
    return jsonResponse(JSON.stringify({ error: 'Unknown placement', ads: [] }), 400, 'no-store');
  }

  const rawLimit = Number(url.searchParams.get('limit') ?? '1');
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(Math.floor(rawLimit), MAX_LIMIT) : 1;

  const viewerToken = (url.searchParams.get('viewer_token') ?? '').trim();
  const cacheControl =
    viewerToken === '' ? 'public, s-maxage=60, stale-while-revalidate=300' : 'private, no-store';

  const baseArgs: Args = { p_placement: placement, p_limit: limit, p_platform: 'web' };
  const language = (url.searchParams.get('language') ?? '').trim();
  if (language !== '') baseArgs.p_language = language;
  const topic = (url.searchParams.get('topic') ?? '').trim();
  if (topic !== '') baseArgs.p_topic = topic.slice(0, 80);
  const city = (url.searchParams.get('city') ?? '').trim();
  if (city !== '') baseArgs.p_city = city.slice(0, 80);
  const topics = cleanList(url.searchParams.get('topics'), 16);
  if (topics.length > 0) baseArgs.p_topics = topics;
  if (viewerToken !== '') baseArgs.p_viewer_token = viewerToken;

  const extendedArgs: Args = { ...baseArgs };
  let hasExtended = false;
  const exclude = cleanList(url.searchParams.get('exclude'), 40, UUID_PATTERN);
  if (exclude.length > 0) {
    extendedArgs.p_exclude_creatives = exclude;
    hasExtended = true;
  }
  const allowFallback = url.searchParams.get('allow_fallback');
  if (allowFallback === 'true' || allowFallback === 'false') {
    extendedArgs.p_allow_fallback = allowFallback === 'true';
    hasExtended = true;
  }
  const contentLanguage = (url.searchParams.get('content_language') ?? '').trim();
  if (contentLanguage !== '') {
    extendedArgs.p_content_language = contentLanguage;
    hasExtended = true;
  }
  const slotContext = (url.searchParams.get('slot_context') ?? '').trim();
  if (slotContext !== '') {
    extendedArgs.p_slot_context = slotContext.slice(0, 48);
    hasExtended = true;
  }

  let result = await callServeAds(context.env, extendedArgs);
  if (hasExtended && isMissingSignature(result.status, result.body)) {
    result = await callServeAds(context.env, baseArgs);
  }

  if (result.status !== 200) {
    return jsonResponse(JSON.stringify({ ads: [] }), 200, cacheControl);
  }
  let rows: unknown;
  try {
    rows = JSON.parse(result.body) as unknown;
  } catch {
    return jsonResponse(JSON.stringify({ ads: [] }), 200, cacheControl);
  }
  if (!Array.isArray(rows)) {
    return jsonResponse(JSON.stringify({ ads: [] }), 200, cacheControl);
  }
  return jsonResponse(JSON.stringify({ ads: rows }), 200, cacheControl);
};
