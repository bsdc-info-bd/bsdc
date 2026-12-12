/**
 * Cloudflare Pages Function — GET /api/diag/jwks
 *
 * Read-only in-situ diagnosis of the member-token verifier's outbound path.
 * It fetches Google's published secure-token JWKS from inside this Pages
 * runtime under three redirect policies and reports status, timing and key
 * counts — never key material, never a secret. The member verifier uses
 * `redirect: 'error'`; when that strictness disagrees with Google's answers
 * from Cloudflare's network, every real member token 401s while the rest of
 * the platform looks healthy, and this endpoint is what tells the two apart.
 *
 * Rate-limited because each answer costs three outbound fetches.
 */
import { checkRateLimit, clientIpOf, rateLimitedResponse } from '../../_rate-limit';
import { corsHeadersFor, corsOptionsForRequest } from '../auth/claims-core';

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const FETCH_TIMEOUT_MS = 5_000;

interface AttemptResult {
  mode: string;
  ok: boolean;
  status?: number;
  ms: number;
  keys?: number;
  location?: string | null;
  error?: string;
}

async function attempt(mode: 'error' | 'manual' | 'follow'): Promise<AttemptResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(JWKS_URL, {
      method: 'GET',
      redirect: mode,
      signal: controller.signal,
    });
    const ms = Date.now() - started;
    const location = response.headers.get('location');
    if (!response.ok || (mode === 'manual' && response.status >= 300 && response.status < 400)) {
      void response.body?.cancel().catch(() => undefined);
      return { mode, ok: false, status: response.status, ms, location };
    }
    const body = (await response.json().catch(() => null)) as { keys?: unknown } | null;
    return {
      mode,
      ok: true,
      status: response.status,
      ms,
      keys: Array.isArray(body?.keys) ? body.keys.length : 0,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    return { mode, ok: false, ms: Date.now() - started, error: message.slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const origin = request.headers.get('origin');
  const corsOptions = corsOptionsForRequest(request.url);

  const verdict = checkRateLimit('diag-jwks', clientIpOf(request), 12, 60_000);
  if (!verdict.allowed) {
    return rateLimitedResponse(verdict.retryAfterSeconds, corsHeadersFor(origin, corsOptions));
  }

  const results = [await attempt('error'), await attempt('manual'), await attempt('follow')];
  const body = { time: new Date().toISOString(), results };

  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeadersFor(origin, corsOptions),
    },
  });
};
