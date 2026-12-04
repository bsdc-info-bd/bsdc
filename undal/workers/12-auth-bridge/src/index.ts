/**
 * BSDC Infrastructure Upgrade Worker #12: auth-bridge.api.bsdc.info.bd
 * Unified Firebase-to-Supabase HS256 JWT Claim Injector & Edge Accelerator.
 */
import { verifyFirebaseIdToken, UndalSupabaseClient } from '@undal/shared-auth';
import type { UserRole } from '@undal/shared-types';

export interface AuthBridgeEnv {
  FIREBASE_PROJECT_ID: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  UNDAL_JWT_SIGNING_SECRET: string;
}

function b64Url(input: Uint8Array): string {
  let s = '';
  for (let i = 0; i < input.length; i++) s += String.fromCharCode(input[i]!);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signHs256Jwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const header = b64Url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${b64Url(sig)}`;
}

export default {
  async fetch(request: Request, env: AuthBridgeEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ service: 'bsdc-auth-bridge', status: 'ok' });
    }

    if (url.pathname === '/v1/bridge/exchange' && request.method === 'POST') {
      try {
        const auth = request.headers.get('Authorization') ?? '';
        if (!auth.startsWith('Bearer ')) {
          return Response.json({ error: 'Missing Firebase Bearer token' }, { status: 401 });
        }
        const claims = await verifyFirebaseIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID);
        const db = new UndalSupabaseClient({
          url: env.SUPABASE_URL,
          serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY
        });
        const users = await db.select<{ id: string; role: UserRole }>(
          'users',
          `firebase_uid=eq.${claims.sub}&select=id,role`
        );
        const user = users[0];
        if (!user) return Response.json({ error: 'User profile not synced' }, { status: 404 });

        const now = Math.floor(Date.now() / 1000);
        const supabaseJwt = await signHs256Jwt(
          {
            role: 'authenticated',
            sub: user.id,
            undal_user_id: user.id,
            undal_role: user.role,
            iat: now,
            exp: now + 900
          },
          env.UNDAL_JWT_SIGNING_SECRET
        );
        return Response.json({ supabase_jwt: supabaseJwt, role: user.role, expires_in: 900 });
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : 'Exchange failed' }, { status: 401 });
      }
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};
