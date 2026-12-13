/**
 * The invoice surface, mounted as the Worker mounts it.
 *
 * What a client sees: who may call, what a refusal looks like, and that a repeated run
 * answers "skipped" with a 200 rather than failing a Cron that is doing exactly the right
 * thing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { invoiceDocumentPrefix } from '@undal/shared-ops/invoice-documents';
import { invoiceRoutes } from '@undal/shared-ops/routes/invoices';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  CLOUDINARY_CLOUD_NAME: 'undal',
};

const CLOUD = 'undal';
const PREFIX = invoiceDocumentPrefix(CLOUD);

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH';
  match: RegExp;
  body: unknown;
  status?: number;
}

let requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Scripted[]) {
  requests = [];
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

const verifyAs = (uid: string) => async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: uid,
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  } as TokenClaims;
};

function buildApp(
  options: { role?: Role | null; script?: Scripted[]; uid?: string } = {},
) {
  stub(options.script ?? []);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'admin' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'staff-1'),
    loadRole: async () => role,
  });

  const billing = invoiceRoutes(deps);
  const router = new Router()
    .get('/me/invoices', billing.mine, { roles: ['rider', 'vendor', 'admin'] })
    .post('/me/invoices/:id/document', billing.attach, { roles: ['rider', 'vendor', 'admin'] })
    .get('/admin/invoices', billing.queue, { roles: ['admin'] })
    .post('/admin/invoices/issue', billing.issue, { roles: ['admin'] })
    .post('/admin/invoices/:id/decide', billing.decide, { roles: ['admin'] });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth, startedAt: 0 });
}

function call(path: string, init: RequestInit = {}): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: 'Bearer good',
    },
  });
}

const issued = (over: Record<string, unknown> = {}) => ({
  id: 'e3000000-0000-4000-8000-000000000001',
  kind: 'rider_friday',
  storeId: null,
  periodStart: '2026-11-13',
  periodEnd: '2026-11-19',
  status: 'pending',
  netPoisha: 12400,
  totals: { netPoisha: 12400, orderCount: 3 },
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the invoice surface', () => {
  it('answers the caller’s own history, newest first', async () => {
    const app = buildApp({
      role: 'rider',
      uid: 'rider-1',
      script: [
        {
          match: /rpc\/owner_invoices/,
          body: [
            {
              id: issued().id,
              kind: 'rider_friday',
              store_id: null,
              period_start: '2026-11-13',
              period_end: '2026-11-19',
              status: 'pending',
              net_poisha: '12400',
              order_count: '3',
              pdf_url: '',
              reason: '',
              totals: { orderCount: 3 },
              created_at: '2026-11-20T09:00:00Z',
            },
          ],
        },
      ],
    });
    const response = await app.fetch(call('/me/invoices?kind=rider_friday'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ netPoisha: number }> };
    expect(body.data[0]?.netPoisha).toBe(12400);
    // The owner is the session's, never a query parameter.
    const rpc = requests.find((request) => request.url.includes('owner_invoices'));
    expect((rpc?.body as Record<string, unknown>).p_owner_uid).toBe('rider-1');
  });

  it('refuses an unknown kind rather than ignoring it', async () => {
    const app = buildApp({ role: 'rider' });
    const response = await app.fetch(call('/me/invoices?kind=friday_maybe'));
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('issues a week and reports what was issued and what was skipped', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/invoices_due/,
          body: [
            { owner_uid: 'rider-1', already_issued: false },
            { owner_uid: 'rider-2', already_issued: true },
          ],
        },
        {
          method: 'POST',
          match: /rpc\/issue_invoice/,
          body: { id: issued().id, netPoisha: 12400 },
        },
      ],
    });
    const response = await app.fetch(
      call('/admin/invoices/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'rider_friday', issueDate: '2026-11-20' }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      issued: unknown[];
      skipped: Array<{ reason: string }>;
      period: { start: string; end: string };
    };
    expect(body.issued).toHaveLength(1);
    expect(body.skipped[0]?.reason).toContain('already');
    expect(body.period).toEqual({ start: '2026-11-13', end: '2026-11-19' });
  });

  it('refuses a rider issuing their own week', async () => {
    const app = buildApp({ role: 'rider' });
    const response = await app.fetch(
      call('/admin/invoices/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'rider_friday', issueDate: '2026-11-20' }),
      }),
    );
    expect(response.status).toBe(403);
    expect(requests).toEqual([]);
  });

  it('refuses an issue date that is not the kind’s day', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/admin/invoices/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'rider_friday', issueDate: '2026-11-19' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('refuses a malformed issue date at the schema', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/admin/invoices/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'rider_friday', issueDate: '20/11/2026' }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it('moves an invoice to verified', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/decide_invoice/,
          body: {
            id: issued().id,
            status: 'verified',
            previousStatus: 'pending',
            netPoisha: 12400,
            ownerUid: 'rider-1',
          },
        },
      ],
    });
    const response = await app.fetch(
      call(`/admin/invoices/${issued().id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ status: 'verified' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'verified' });
  });

  it('refuses a rejection with no reason, naming the field', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call(`/admin/invoices/${issued().id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ status: 'rejected', reason: '' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('refuses a status the state machine does not have', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call(`/admin/invoices/${issued().id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ status: 'cancelled' }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it('attaches a document from our folder', async () => {
    const app = buildApp({
      role: 'vendor',
      uid: 'vendor-1',
      script: [
        {
          match: /rpc\/attach_invoice_document/,
          body: { id: issued().id, pdfUrl: `${PREFIX}2026-11-20.json`, status: 'pending' },
        },
      ],
    });
    const response = await app.fetch(
      call(`/me/invoices/${issued().id}/document`, {
        method: 'POST',
        body: JSON.stringify({ pdfUrl: `${PREFIX}2026-11-20.json`, publicId: 'undal/invoice/2026-11-20' }),
      }),
    );
    expect(response.status).toBe(200);
    const rpc = requests.find((request) => request.url.includes('attach_invoice_document'));
    // The prefix is the Worker's, not the client's.
    expect((rpc?.body as Record<string, unknown>).p_prefix).toBe(PREFIX);
  });

  it('refuses a document from elsewhere', async () => {
    const app = buildApp({ role: 'vendor' });
    const response = await app.fetch(
      call(`/me/invoices/${issued().id}/document`, {
        method: 'POST',
        body: JSON.stringify({ pdfUrl: 'https://example.com/x.json' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('lists the queue for an operator, oldest week first', async () => {
    const app = buildApp({
      script: [
        {
          match: /rpc\/admin_invoices/,
          body: [
            {
              id: issued().id,
              owner_uid: 'vendor-1',
              kind: 'vendor_saturday',
              store_id: 'e2000000-0000-4000-8000-000000000001',
              store_name: 'Iv Kitchen',
              period_start: '2026-11-14',
              period_end: '2026-11-20',
              status: 'pending',
              net_poisha: 96500,
              order_count: 2,
              has_document: false,
              reason: '',
              waited_seconds: 900,
            },
          ],
        },
      ],
    });
    const response = await app.fetch(call('/admin/invoices'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ storeName: string }> };
    expect(body.data[0]?.storeName).toBe('Iv Kitchen');
  });

  it('refuses an unknown queue status', async () => {
    const app = buildApp();
    const response = await app.fetch(call('/admin/invoices?status=waiting'));
    expect(response.status).toBe(400);
  });

  it('refuses a customer: invoices are the owner’s and the operator’s', async () => {
    const app = buildApp({ role: 'customer' });
    const response = await app.fetch(call('/me/invoices'));
    expect(response.status).toBe(403);
  });

  it('refuses a caller with no token', async () => {
    const app = buildApp();
    const response = await app.fetch(new Request('https://api.test/me/invoices'));
    expect(response.status).toBe(401);
  });
});
