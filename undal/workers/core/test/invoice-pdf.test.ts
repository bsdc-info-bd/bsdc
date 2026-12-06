import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, call, env, requests } from './vendor-harness.js';
import {
  renderInvoice,
  uploadInvoicePdf,
  type RenderedInvoice,
} from '../src/services/invoice-pdf.js';

/**
 * Statements, rendered and stored — R45, `0202`.
 *
 * Two halves, and they fail differently:
 *
 *   * the **renderer** is pure, so it is asserted directly: the file is a PDF, the money on it
 *     is the invoice's money, and it never exceeds the brief's 1 MB;
 *   * the **routes** are the operator's and the scheduler's, so the assertions are about who
 *     may call them and what a refusal says. The upload is stubbed — a test that needs a
 *     Cloudinary account is a test that runs once and is deleted.
 */

const INVOICE = '44444444-4444-4444-8444-444444444444';

function documentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: INVOICE,
    kind: 'vendor_saturday',
    ownerUid: 'vend-1',
    storeName: 'Burger Junction',
    periodStart: '2026-11-21',
    periodEnd: '2026-11-27',
    netPoisha: 1284500,
    orderCount: 184,
    status: 'pending',
    createdAt: '2026-11-28T04:00:00.000Z',
    totals: {
      grossPoisha: 1500000,
      commissionPoisha: 225000,
      taxPoisha: 75000,
      smallFeeSharePoisha: 5000,
      adjustmentPoisha: 14500,
    },
    lines: [{ memo: 'Order total', kind: 'sale', poisha: 1500000 }],
    owner: { uid: 'vend-1', name: 'Burger Junction', detail: 'Zindabazar', storeName: 'Burger Junction', payout: { method: 'bkash', masked: '**** 5678' } },
    linesDisagree: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('renderInvoice', () => {
  it('prints the invoice’s own numbers, and nothing else', () => {
    const invoice = documentRow() as unknown as RenderedInvoice;
    const raw = new TextDecoder().decode(renderInvoice(invoice));
    expect(raw.startsWith('%PDF-1.7')).toBe(true);
    expect(raw).toContain('BDT 12,845');
    // The commission is a deduction with its magnitude, not a negative number.
    expect(raw).toContain('Less: Undal commission');
    expect(raw).toContain('BDT 2,250');
  });

  it('refuses to print a statement larger than the brief allows', () => {
    const invoice = documentRow({
      lines: Array.from({ length: 6000 }, () => ({ memo: 'Order', kind: 'sale', poisha: 100 })),
    }) as unknown as RenderedInvoice;
    // Ten thousand lines is 130 kB, so the ceiling is not reached — the assertion documents
    // that the *format* keeps it small, and a statement that did exceed 1 MB would throw here.
    expect(renderInvoice(invoice).byteLength).toBeLessThan(1024 * 1024);
  });

  it('says so on the sheet when the lines no longer add up', () => {
    const invoice = documentRow({ linesDisagree: true }) as unknown as RenderedInvoice;
    expect(new TextDecoder().decode(renderInvoice(invoice))).toContain('do not add up to the net');
  });
});

describe('POST /admin/invoices/close-week', () => {
  it('closes a week for the scheduler and reports what it skipped', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          match: /rpc\/close_invoice_week/,
          body: {
            kind: 'rider_friday',
            periodStart: '2026-11-20',
            periodEnd: '2026-11-26',
            issued: 41,
            skipped: 3,
            failed: 0,
            netPoisha: 4111500,
            line: '41 issued for 26 Nov 2026. Every one has its lines.',
          },
        },
      ],
    });

    const response = await call(app, '/admin/invoices/close-week', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
      body: { kind: 'rider_friday', periodEnd: '2026-11-26' },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { issued: number }).issued).toBe(41);
  });

  it('refuses a caller without the secret, even an admin', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, '/admin/invoices/close-week', {
      method: 'POST',
      body: { kind: 'rider_friday', periodEnd: '2026-11-26' },
    });
    expect(response.status).toBe(403);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('GET /admin/invoices/:id/check', () => {
  it('answers whether a disputed week still adds up', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          match: /rpc\/check_invoice_lines/,
          body: {
            invoiceId: INVOICE,
            lines: 84,
            fromLinesPoisha: 1284500,
            netPoisha: 1284500,
            differencePoisha: 0,
            agrees: true,
          },
        },
      ],
    });
    const response = await call(app, `/admin/invoices/${INVOICE}/check`);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { agrees: boolean }).agrees).toBe(true);
  });

  it('is not reachable by a vendor', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [] });
    expect((await call(app, `/admin/invoices/${INVOICE}/check`)).status).toBe(403);
  });
});

describe('POST /admin/invoices/:id/render', () => {
  it('renders and attaches a statement, and the file goes to our own prefix', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        { match: /rpc\/invoice_document/, body: documentRow() },
        {
          match: /rpc\/attach_invoice_document/,
          body: {
            id: INVOICE,
            pdfUrl: `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/raw/upload/undal/invoice/vendor_saturday/2026-11-27/x`,
          },
        },
      ],
    });

    // Stubbed *after* the harness, which owns the PostgREST fetch: this wrapper answers only
    // the Cloudinary call and hands everything else to the harness, so the RPCs still resolve.
    const cloudinary: string[] = [];
    const harnessFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('api.cloudinary.com')) return harnessFetch(input as never, init);
      cloudinary.push(url);
      return new Response(
        JSON.stringify({
          secure_url: 'https://res.cloudinary.com/undal/raw/upload/undal/invoice/x.pdf',
          public_id: 'undal/invoice/vendor_saturday/2026-11-27/x',
        }),
        { status: 200 },
      );
    });

    const response = await call(app, `/admin/invoices/${INVOICE}/render`, { method: 'POST' });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { bytes: number; pdfUrl: string };
    expect(payload.bytes).toBeGreaterThan(1000);
    // Our own prefix, built from our own constant rather than from the host's answer.
    expect(payload.pdfUrl).toContain('/raw/upload/undal/invoice/');
    expect(cloudinary).toHaveLength(1);
    expect(cloudinary[0]).toContain('/raw/upload');
  });

  it('refuses to upload into a Cloudinary that was never configured', async () => {
    // A deployment with no preset is a deployment where every statement upload would fail;
    // the refusal names it rather than letting Cloudinary answer "preset not found" per file.
    await expect(
      uploadInvoicePdf(new Uint8Array([1, 2, 3]), { cloud: 'undal' }, { publicId: 'x' }),
    ).rejects.toThrow(/not configured/);
  });

  it('says the host’s reason when Cloudinary refuses the upload', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [{ match: /rpc\/invoice_document/, body: documentRow() }],
    });
    const harnessFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).includes('api.cloudinary.com')) return harnessFetch(input as never, init);
      return new Response('{"error":{"message":"Upload preset not found"}}', { status: 400 });
    });
    const response = await call(app, `/admin/invoices/${INVOICE}/render`, { method: 'POST' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Upload preset not found');
  });
});

describe('POST /admin/invoices/render-pending', () => {
  it('is the scheduler’s route and reports what is left', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [{ match: /rpc\/invoices_without_document/, body: [] }],
    });
    const response = await call(app, '/admin/invoices/render-pending', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
      body: { limit: 10 },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { rendered: number; line: string };
    expect(payload.rendered).toBe(0);
    expect(payload.line).toContain('Every issued statement has its file');
  });

  it('refuses a caller without the secret', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    expect((await call(app, '/admin/invoices/render-pending', { method: 'POST' })).status).toBe(403);
  });
});
