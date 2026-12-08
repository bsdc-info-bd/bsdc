/**
 * Cloudflare Pages Function — POST /api/auth/revoke-sessions (SEC-15)
 *
 * Implements real "Sign out everywhere" for both Web and Android clients:
 *   1. Verifies the caller's Firebase ID token (`bsdc-bd` or `bsdc-second`).
 *   2. Applies strict rate limiting (5 revocations / 15 min / account).
 *   3. Sets Firebase Identity Toolkit `validSince` to now, invalidating every
 *      outstanding refresh token across all browsers and phones.
 *   4. Calls Postgres `public.clear_my_push_devices()` with the caller's token
 *      to wipe all registered Web Push subscriptions and FCM device tokens and
 *      write a `security.sessions_revoked` audit log entry.
 */
import { base64UrlToBytes, bytesToBase64Url, verifyFirebaseJwt } from '../../_jwt';
import { checkRateLimit, clientIpOf, rateLimitedResponse } from '../../_rate-limit';
import { fetchWithTimeout, resolveSupabasePublic, supabaseAnonHeaders, type RpcEnv } from '../../_rpc';
import { bearerTokenOf } from '../../_secret';
import {
  corsHeadersFor,
  credentialsFor,
  isLocalRequestUrl,
  targetFromAudience,
  type ClaimsEnv,
  type ProjectCredentials,
} from './claims-core';

type RevokeEnv = ClaimsEnv & RpcEnv;

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IDENTITY_URL = 'https://identitytoolkit.googleapis.com/v1';
const textEncoder = new TextEncoder();

function json(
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

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64UrlToBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function getIdentityAccessToken(credentials: ProjectCredentials): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = bytesToBase64Url(
    textEncoder.encode(
      JSON.stringify({
        iss: credentials.clientEmail,
        scope: 'https://www.googleapis.com/auth/identitytoolkit',
        aud: TOKEN_URL,
        iat: now,
        exp: now + 300,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(credentials.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, textEncoder.encode(`${header}.${claim}`)),
  );
  const assertion = `${header}.${claim}.${bytesToBase64Url(signature)}`;

  const response = await fetchWithTimeout(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    },
    8_000,
  );
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('oauth-token-failed');
  }
  const data = (await response.json()) as { access_token?: unknown };
  if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
    throw new Error('oauth-token-empty');
  }
  return data.access_token;
}

async function clearPushDevices(env: RevokeEnv, idToken: string): Promise<boolean> {
  const target = resolveSupabasePublic(env);
  if (!target) return false;
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/rpc/clear_my_push_devices`,
      {
        method: 'POST',
        headers: {
          ...supabaseAnonHeaders(target.key),
          authorization: `Bearer ${idToken}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
      6_000,
    );
    void response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

export const onRequestOptions: PagesFunction<RevokeEnv> = ({ request }) =>
  new Response(null, {
    status: 204,
    headers: corsHeadersFor(request.headers.get('origin'), {
      allowLocalDev: isLocalRequestUrl(request.url),
    }),
  });

export const onRequestPost: PagesFunction<RevokeEnv> = async ({ request, env }) => {
  const origin = request.headers.get('origin');
  const allowLocalDev = isLocalRequestUrl(request.url);

  const ipVerdict = checkRateLimit('revoke-sessions-ip', clientIpOf(request), 15, 15 * 60_000);
  if (!ipVerdict.allowed) {
    return rateLimitedResponse(ipVerdict.retryAfterSeconds, corsHeadersFor(origin, { allowLocalDev }));
  }

  const token = bearerTokenOf(request);
  if (!token) {
    return json({ ok: false, error: 'unauthorized' }, 401, origin, allowLocalDev);
  }

  const allowedProjects = [
    (env.FB_PROJECT_ID ?? 'bsdc-bd').trim(),
    (env.FB2_PROJECT_ID ?? 'bsdc-second').trim(),
  ].filter((value) => value.length > 0);

  let uid: string;
  let audience: string;
  try {
    const verified = await verifyFirebaseJwt(token, allowedProjects);
    uid = verified.uid;
    audience = verified.audience;
  } catch {
    return json({ ok: false, error: 'unauthorized' }, 401, origin, allowLocalDev);
  }

  const uidVerdict = checkRateLimit('revoke-sessions-uid', uid, 5, 15 * 60_000);
  if (!uidVerdict.allowed) {
    return rateLimitedResponse(uidVerdict.retryAfterSeconds, corsHeadersFor(origin, { allowLocalDev }));
  }

  // Always wipe push devices regardless of whether Firebase service account
  // credentials are available in a preview/staging environment.
  const devicesCleared = await clearPushDevices(env, token);

  const target = targetFromAudience(env, audience);
  const credentials = target ? credentialsFor(env, target) : null;
  if (!credentials) {
    return json(
      { ok: devicesCleared, tokensRevoked: false, devicesCleared, reason: 'service-account-unconfigured' },
      devicesCleared ? 200 : 503,
      origin,
      allowLocalDev,
    );
  }

  const validSince = Math.floor(Date.now() / 1000);
  try {
    const accessToken = await getIdentityAccessToken(credentials);
    const response = await fetchWithTimeout(
      `${IDENTITY_URL}/projects/${credentials.projectId}/accounts:update`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          localId: uid,
          validSince,
        }),
      },
      8_000,
    );
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      return json(
        { ok: false, tokensRevoked: false, devicesCleared, error: 'revoke-failed' },
        502,
        origin,
        allowLocalDev,
      );
    }
  } catch {
    return json(
      { ok: false, tokensRevoked: false, devicesCleared, error: 'revoke-failed' },
      502,
      origin,
      allowLocalDev,
    );
  }

  return json(
    { ok: true, tokensRevoked: true, devicesCleared, revokedAt: validSince },
    200,
    origin,
    allowLocalDev,
  );
};

export const onRequestGet: PagesFunction<RevokeEnv> = ({ request }) =>
  json(
    { ok: false, error: 'method-not-allowed' },
    405,
    request.headers.get('origin'),
    isLocalRequestUrl(request.url),
  );
