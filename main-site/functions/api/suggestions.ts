/**
 * Cloudflare Pages Function — GET /api/suggestions
 *
 * Returns the caller's personalized recommendations in one round trip:
 * recommended posts, suggested tags, suggested developers, and suggested
 * opportunities. Wraps the Supabase `get_personalized_suggestions` RPC,
 * which is backed by the hybrid affinity-scoring engine (zero external ML
 * servers — all ranking happens in PostgreSQL).
 *
 * The response is never cached at the edge (`cache-control: no-store`) because
 * affinity scores decay and recommendations must be fresh for each member.
 */
import { rpc, type RpcEnv } from '../_rpc';
import { corsHeadersFor, corsOptionsForRequest } from './auth/claims-core';

export interface SuggestionsEnv extends RpcEnv {}

interface SuggestionsResponse {
  posts: Array<{
    post_id: string;
    slug: string;
    title: string;
    excerpt: string;
    author_name: string;
    tags: string[];
    score: number;
    reason: string;
  }> | null;
  tags: Array<{ tag_slug: string; reason: string; score: number }> | null;
  developers: Array<{
    uid: string;
    username: string;
    display_name: string;
    avatar_url: string;
    location: string;
    skills: string[];
    reason: string;
    score: number;
  }> | null;
  opportunities: Array<{
    opportunity_id: string;
    opportunity_type: string;
    title: string;
    company: string;
    location: string;
    skills: string[];
    level: string;
    reason: string;
    score: number;
  }> | null;
  generated_at: string;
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

function parseLimit(raw: string | null): number {
  if (!raw) return 10;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 10;
  return Math.min(Math.max(1, parsed), 30);
}

/**
 * Extracts the member's uid from the JWT bearer token, so the endpoint can
 * pass it to the RPC. The token is verified by the Supabase gateway on the
 * RPC call; we only need the uid claim here.
 */
function extractUid(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  if (token.length === 0) return null;
  try {
    // The JWT payload is the middle segment.
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof payload.uid === 'string' && payload.uid.length > 0) return payload.uid;
    if (typeof payload.sub === 'string' && payload.sub.length > 0) return payload.sub;
    return null;
  } catch {
    return null;
  }
}

export const onRequestOptions = ({ request }: { request: Request }): Response =>
  new Response(null, {
    status: 204,
    headers: corsHeadersFor(request.headers.get('origin'), corsOptionsForRequest(request.url)),
  });

export const onRequestGet: PagesFunction<SuggestionsEnv> = async (context) => {
  const origin = context.request.headers.get('origin');
  const uid = extractUid(context.request);
  if (uid === null) {
    return jsonResponse(
      { error: 'authentication required' },
      401,
      origin,
      context.request.url,
    );
  }

  const url = new URL(context.request.url);
  const limit = parseLimit(url.searchParams.get('limit'));

  try {
    const data = await rpc<SuggestionsResponse>(
      context.env,
      'get_personalized_suggestions',
      { p_uid: uid, p_limit: limit },
    );
    if (!data) {
      return jsonResponse(
        { error: 'suggestions unavailable' },
        503,
        origin,
        context.request.url,
      );
    }
    return jsonResponse(data, 200, origin, context.request.url);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? 'suggestions unavailable' : 'suggestions unavailable' },
      500,
      origin,
      context.request.url,
    );
  }
};
