/**
 * Undal Worker #4: notifications.api.undal.bsdc.info.bd
 * FCM HTTP v1 High-Priority DATA-ONLY Alarm Dispatcher.
 * Mints Google OAuth2 tokens via Web Crypto RS256 JWT (zero legacy server key)
 * and NEVER includes a `notification` block so killed/locked Android devices wake up.
 */
import type { FcmDataOnlyAlarmMessage } from '@undal/shared-types';

export interface NotificationsEnv {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_SERVICE_ACCOUNT_JSON: string;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedToken: { accessToken: string; expiresAtMs: number } | null = null;

function base64UrlEncode(input: Uint8Array): string {
  let str = '';
  for (let i = 0; i < input.length; i++) str += String.fromCharCode(input[i]!);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function getGoogleAccessToken(sa: ServiceAccount): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAtMs) {
    return cachedToken.accessToken;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: sa.token_uri ?? 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600
      })
    )
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claim}`))
  );
  const jwt = `${header}.${claim}.${base64UrlEncode(sig)}`;
  const res = await fetch(sa.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    })
  });
  if (!res.ok) throw new Error(`Google OAuth2 token exchange failed: ${res.status}`);
  const tokenBody = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = {
    accessToken: tokenBody.access_token,
    expiresAtMs: Date.now() + (tokenBody.expires_in - 120) * 1000
  };
  return cachedToken.accessToken;
}

export function buildDataOnlyAlarmPayload(
  token: string,
  data: Record<string, string>,
  ttl = '60s'
): FcmDataOnlyAlarmMessage {
  return {
    message: {
      token,
      android: { priority: 'HIGH', ttl },
      data
    }
  };
}

export default {
  async fetch(request: Request, env: NotificationsEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ service: 'undal-notifications-api', fcm_api: 'v1-data-only', status: 'ok' });
    }

    if (url.pathname === '/v1/fcm/alarm' && request.method === 'POST') {
      try {
        const body = (await request.json()) as { token: string; data: Record<string, string>; ttl?: string };
        if (!body.token || !body.data) {
          return Response.json({ error: 'token and data are required' }, 400);
        }
        const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount;
        const accessToken = await getGoogleAccessToken(sa);
        const payload = buildDataOnlyAlarmPayload(body.token, body.data, body.ttl ?? '60s');
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
          }
        );
        const result = await fcmRes.json();
        return Response.json({ ok: fcmRes.ok, fcm: result }, { status: fcmRes.ok ? 200 : 502 });
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : 'FCM dispatch failed' }, { status: 500 });
      }
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};
