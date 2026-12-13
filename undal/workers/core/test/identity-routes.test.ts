import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { identityRoutes } from '@undal/shared-ops/routes/identity';

/**
 * Route tests against a scripted PostgREST.
 *
 * The interesting cases here are not the happy path. They are: can a brand-new
 * account create its own profile, can a customer reach an admin route, and does
 * a client that posts `role: "admin"` to a profile edit get an admin.
 */

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

interface Scripted {
  /** Dispatch on the method first: PostgREST puts `select=` before the filter,
   *  so a URL regex alone cannot tell a read from a write reliably. */
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Scripted[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({
        method,
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });

      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
}

const verifyAs = (uid: string, claims: Partial<TokenClaims> = {}) => async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: uid,
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
    ...claims,
  } as TokenClaims;
};

function buildApp(options: {
  uid?: string;
  role?: Role | null;
  claims?: Partial<TokenClaims>;
  script: Scripted[];
}) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );

  const role = options.role === undefined ? 'customer' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'uid-1', options.claims),
    loadRole: async () => role,
  });

  const identity = identityRoutes(deps);
  const router = new Router()
    .post('/auth/session', identity.session, { authenticated: true, profile: false })
    .get('/me', identity.me)
    .patch('/me', identity.updateMe)
    .get('/me/addresses', identity.listAddresses)
    .post('/me/addresses', identity.addAddress)
    .get('/serviceability', identity.serviceability, { authenticated: false })
    .get('/admin/users', identity.listUsers, { roles: ['admin'] })
    .post('/admin/users/:uid/role', identity.setRole, { roles: ['admin'] });

  return createWorker({
    name: 'core',
    version: '0.1.0',
    router,
    auth: deps.auth,
  });
}

const call = (
  app: { fetch: (request: Request) => Promise<Response> },
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
) =>
  app.fetch(
    new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.token === undefined ? { Authorization: 'Bearer good' } : { Authorization: `Bearer ${init.token}` }),
        'Content-Type': 'application/json',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

const profileRow = (overrides: Record<string, unknown> = {}) => ({
  uid: 'uid-1',
  role: 'customer',
  onboarding_step: 'account',
  onboarding_complete: false,
  display_name: '',
  phone: '',
  email: 'rina@example.com',
  avatar_url: '',
  home_lat: null,
  home_lng: null,
  home_address: '',
  location_source: null,
  location_set_at: null,
  last_seen_at: '2026-12-04T00:00:00Z',
  created_at: '2026-12-04T00:00:00Z',
  ...overrides,
});

describe('POST /auth/session', () => {
  it('creates a profile for a first sign-in and answers 201', async () => {
    const app = buildApp({
      uid: 'uid-new',
      role: null,
      claims: { email: 'new@example.com', name: 'New Person', firebase: { sign_in_provider: 'google.com' } },
      script: [
        { method: 'GET', match: /undal_profiles/, body: [] },
        {
          method: 'POST',
          match: /undal_profiles/,
          body: [profileRow({ uid: 'uid-new', email: 'new@example.com', onboarding_step: 'account' })],
        },
        { match: /undal_sign_in_methods/, body: [] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    const response = await call(app, '/auth/session', {
      method: 'POST',
      body: { provider: 'google.com' },
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as { profile: Record<string, unknown>; created: boolean };
    expect(body.created).toBe(true);
    expect(body.profile['role']).toBe('customer');

    const insert = requests.find(
      (request) => request.method === 'POST' && /undal_profiles/.test(request.url),
    );
    expect(insert).toBeDefined();
    const payload = insert?.body as Record<string, unknown>;
    // The role is never taken from the client.
    expect(payload['role']).toBe('customer');
    expect(payload['email']).toBe('new@example.com');
  });

  it('never lets a client choose its own role, even by asking', async () => {
    const app = buildApp({
      uid: 'uid-new',
      role: null,
      script: [
        { method: 'GET', match: /undal_profiles/, body: [] },
        { method: 'POST', match: /undal_profiles/, body: [profileRow({ uid: 'uid-new' })] },
        { match: /undal_sign_in_methods/, body: [] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    await call(app, '/auth/session', {
      method: 'POST',
      body: { role: 'admin', displayName: 'Mallory', provider: 'password' },
    });

    const insert = requests.find(
      (request) => request.method === 'POST' && /undal_profiles/.test(request.url),
    );
    expect((insert?.body as Record<string, unknown>)['role']).toBe('customer');
  });

  it('is idempotent: a second sign-in returns 200 and does not reset the profile', async () => {
    const app = buildApp({
      uid: 'uid-1',
      script: [
        {
          method: 'GET',
          match: /undal_profiles/,
          body: [profileRow({ display_name: 'Rina', onboarding_step: 'location' })],
        },
        { method: 'PATCH', match: /undal_profiles/, body: [] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    const response = await call(app, '/auth/session', { method: 'POST', body: {} });
    expect(response.status).toBe(200);

    const body = (await response.json()) as { created: boolean; profile: { displayName: string } };
    expect(body.created).toBe(false);
    expect(body.profile.displayName).toBe('Rina');

    // The update touches last_seen_at, not the name or the step.
    const patch = requests.find((request) => request.method === 'PATCH');
    const payload = patch?.body as Record<string, unknown>;
    expect(payload['last_seen_at']).toBeDefined();
    expect(payload['display_name']).toBeUndefined();
    expect(payload['onboarding_step']).toBeUndefined();
  });

  it('accepts an empty body, because a client may have nothing to send', async () => {
    const app = buildApp({
      uid: 'uid-1',
      script: [
        { method: 'GET', match: /undal_profiles/, body: [profileRow()] },
        { method: 'PATCH', match: /undal_profiles/, body: [] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    const response = await app.fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer good' },
      }),
    );
    expect(response.status).toBe(200);
  });

  it('rejects a request with no token', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, '/auth/session', { method: 'POST', body: {}, token: '' });
    expect(response.status).toBe(401);
  });

  it('records a provider the token reports, not one the body claims', async () => {
    const app = buildApp({
      uid: 'uid-1',
      claims: { firebase: { sign_in_provider: 'github.com' } },
      script: [
        { method: 'GET', match: /undal_profiles/, body: [profileRow()] },
        { method: 'GET', match: /undal_sign_in_methods/, body: [] },
        { method: 'POST', match: /undal_sign_in_methods/, body: [] },
        { method: 'PATCH', match: /undal_profiles/, body: [] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    await call(app, '/auth/session', { method: 'POST', body: { provider: 'password' } });

    const methodInsert = requests.find(
      (request) => request.method === 'POST' && /undal_sign_in_methods/.test(request.url),
    );
    expect((methodInsert?.body as Record<string, unknown>)['provider']).toBe('github');
  });
});

describe('GET /me', () => {
  it('returns the profile with its derived onboarding state', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_profiles/, body: [profileRow({ display_name: 'Rina', phone: '01712345678' })] },
        { match: /undal_addresses/, body: [{ id: 'a1', uid: 'uid-1', label: 'home', nickname: '', address: 'Sylhet', lat: 24.9, lng: 91.8, source: 'gps', is_default: true, created_at: '2026-12-04T00:00:00Z' }] },
      ],
    });

    const response = await call(app, '/me');
    expect(response.status).toBe(200);

    const body = (await response.json()) as Record<string, unknown>;
    expect(body['uid']).toBe('uid-1');
    expect(body['phoneVerified']).toBe(true);
    expect(body['addressCount']).toBe(1);
    expect((body['onboarding'] as Record<string, unknown>)['complete']).toBe(true);
  });

  it('403s PROFILE_REQUIRED when the token has no profile row', async () => {
    const app = buildApp({ role: null, script: [] });
    const response = await call(app, '/me');
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('PROFILE_REQUIRED');
  });
});

describe('PATCH /me', () => {
  it('accepts a name and phone', async () => {
    const app = buildApp({
      script: [
        { method: 'PATCH', match: /undal_profiles/, body: [profileRow({ display_name: 'Rina', phone: '01712345678' })] },
        { match: /undal_addresses/, body: [] },
      ],
    });

    const response = await call(app, '/me', {
      method: 'PATCH',
      body: { displayName: 'Rina', phone: '01712345678' },
    });

    expect(response.status).toBe(200);
    const patch = requests.find((request) => request.method === 'PATCH');
    const payload = patch?.body as Record<string, unknown>;
    expect(payload).toEqual({ display_name: 'Rina', phone: '01712345678' });
  });

  it('rejects a role in the body, because the schema is strict', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, '/me', {
      method: 'PATCH',
      body: { displayName: 'Rina', role: 'admin' },
    });
    expect(response.status).toBe(400);
  });

  it('rejects an empty patch rather than issuing a no-op write', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, '/me', { method: 'PATCH', body: {} });
    expect(response.status).toBe(400);
  });

  it('rejects an implausible phone before it reaches the database', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, '/me', { method: 'PATCH', body: { phone: '12345' } });
    expect(response.status).toBe(400);
  });
});

describe('admin routes', () => {
  it('403s a customer reaching the user list', async () => {
    const app = buildApp({ role: 'customer', script: [] });
    const response = await call(app, '/admin/users');
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('403s a vendor changing a role', async () => {
    const app = buildApp({ role: 'vendor', script: [] });
    const response = await call(app, '/admin/users/uid-2/role', {
      method: 'POST',
      body: { role: 'vendor', reason: 'approved application' },
    });
    expect(response.status).toBe(403);
  });

  it('lets an admin list users', async () => {
    const app = buildApp({
      role: 'admin',
      script: [
        { method: 'GET', match: /undal_profiles/, body: [profileRow({ display_name: 'Someone' })] },
      ],
    });

    const response = await call(app, '/admin/users?role=customer');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    expect(requests.some((request) => request.url.includes('role=eq.customer'))).toBe(true);
  });

  it('requires a reason, so the audit log is never empty', async () => {
    const app = buildApp({ role: 'admin', script: [] });
    const response = await call(app, '/admin/users/uid-2/role', {
      method: 'POST',
      body: { role: 'vendor' },
    });
    expect(response.status).toBe(400);
  });
});

describe('GET /serviceability', () => {
  it('requires coordinates', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/serviceability'),
    );
    expect(response.status).toBe(400);
  });

  it('answers a value, not an error, for an unserved point', async () => {
    const app = buildApp({
      script: [{ match: /undal_geofence_zones/, body: [
        { id: 'z1', name: 'Sylhet city', polygon: [
          { lat: 24.85, lng: 91.83 }, { lat: 24.85, lng: 91.92 }, { lat: 24.94, lng: 91.92 },
        ] },
      ] }],
    });

    const response = await app.fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/serviceability?lat=23.81&lng=90.41'),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['serviceable']).toBe(false);
    expect(body['zoneName']).toBeNull();
    expect(body['zonesConfigured']).toBe(1);
  });
});

describe('POST /me/addresses', () => {
  it('refuses an address outside every delivery zone', async () => {
    const app = buildApp({
      script: [{ match: /undal_geofence_zones/, body: [
        { id: 'z1', name: 'Sylhet city', polygon: [
          { lat: 24.85, lng: 91.83 }, { lat: 24.85, lng: 91.92 }, { lat: 24.94, lng: 91.92 },
        ] },
      ] }],
    });

    const response = await call(app, '/me/addresses', {
      method: 'POST',
      body: { source: 'pin', address: 'Somewhere far away', lat: 23.81, lng: 90.41 },
    });

    expect(response.status).toBe(409);
    expect(requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('accepts an address inside a zone and makes the first one default', async () => {
    const app = buildApp({
      script: [
        { match: /undal_geofence_zones/, body: [
          { id: 'z1', name: 'Sylhet city', polygon: [
            { lat: 24.85, lng: 91.83 }, { lat: 24.85, lng: 91.92 }, { lat: 24.94, lng: 91.92 },
          ] },
        ] },
        { method: 'GET', match: /undal_addresses/, body: [] },
        { method: 'POST', match: /undal_addresses/, body: [{
          id: 'a1', uid: 'uid-1', label: 'home', nickname: '', address: 'Zindabazar',
          lat: 24.89, lng: 91.87, source: 'gps', is_default: true, created_at: '2026-12-04T00:00:00Z',
        }] },
      ],
    });

    const response = await call(app, '/me/addresses', {
      method: 'POST',
      body: { source: 'gps', address: 'Zindabazar, Sylhet', lat: 24.89, lng: 91.87 },
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['isDefault']).toBe(true);

    const insert = requests.find(
      (request) => request.method === 'POST' && /undal_addresses/.test(request.url),
    );
    expect((insert?.body as Record<string, unknown>)['is_default']).toBe(true);
  });
});
