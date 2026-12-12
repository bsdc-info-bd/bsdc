/**
 * Invoice PDFs — rendering, uploading, attaching, and the queue that does all three.
 *
 * `0175` issues a week's invoice and `0202` freezes the lines it was made of. Neither of them
 * produces the document a partner downloads, and until this file existed the statement screen
 * said "no file yet" forever: `attach_invoice_document` had a route, a prefix check and no
 * renderer.
 *
 * ### Five decisions
 *
 *   1. **The PDF is built from the invoice row, never from a request.** Every number on the
 *      sheet comes from `undal_invoices.totals` and `undal_invoice_lines`; there is no
 *      parameter anywhere in this file that a caller could use to print a different amount.
 *   2. **Upload is unsigned to a fixed folder, and the folder is checked afterwards.** The
 *      brief asks for an unsigned preset; an unsigned preset can only write inside the folder
 *      it was made for, and `attach_invoice_document` (`0175`) refuses a URL outside
 *      `undal/invoice/`. The two together are the guarantee: the file is ours because the
 *      *prefix* says so, and the prefix check is in SQL where a Worker bug cannot skip it.
 *   3. **A render failure is per invoice and does not stop the run.** Fifty statements at
 *      Saturday 04:00 must not all fail because one has a name that is a wall of emoji. The
 *      queue reports `failed` with the id, and re-running renders the rest.
 *   4. **The bytes are checked before they are uploaded.** `INVOICE_PDF_MAX_BYTES` is the
 *      brief's 1 MB, and a document over it is not uploaded at all — an oversized PDF that
 *      lands in Cloudinary is one a partner cannot download on a 3G phone.
 *   5. **Nothing here trusts the client's clock.** The issue date is the invoice's own
 *      `created_at` in Asia/Dhaka, so a PDF rendered in March still says the Saturday it was
 *      issued on.
 */
import {
  buildInvoiceDocument,
  INVOICE_PDF_MAX_BYTES,
  type InvoiceLine,
} from '@undal/shared-math';
import { badRequest, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export interface InvoiceOwner {
  readonly uid: string;
  readonly name: string;
  readonly detail: string;
  readonly storeName: string | null;
  readonly payout: { readonly method: string; readonly masked: string } | null;
}

export interface RenderedInvoice {
  readonly id: string;
  readonly kind: 'rider_friday' | 'vendor_saturday';
  readonly ownerUid: string;
  readonly storeName: string | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly netPoisha: number;
  readonly orderCount: number;
  readonly status: 'pending' | 'verified' | 'paid' | 'rejected';
  readonly createdAt: string;
  readonly totals: Record<string, number | string | undefined>;
  readonly lines: readonly InvoiceLine[];
  readonly owner: InvoiceOwner;
  readonly linesDisagree: boolean;
}

/** The environment this service needs: one Cloudinary cloud and one unsigned preset. */
export interface PdfCloud {
  readonly cloud?: string;
  readonly preset?: string;
  /** Injected so the tests do not need a network. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * The folder every invoice PDF lives in. Duplicated from `invoice-documents.ts`'s
 * `invoiceDocumentPrefix` on purpose: that one is the *check* and this one is the *write*, and
 * a single constant used for both would make a wrong prefix pass its own test.
 */
export const INVOICE_FOLDER = 'undal/invoice';

/** Where Cloudinary says the file landed, ready to be attached. */
export function invoicePdfUrl(cloud: string, publicId: string): string {
  return `https://res.cloudinary.com/${cloud}/raw/upload/${INVOICE_FOLDER}/${publicId}`;
}

/**
 * One invoice's lines, as `0202` froze them.
 *
 * Read through RPC rather than a table select so the app's client keeps one shape: the Worker
 * asks the database for "the lines of this invoice", and whether they come from a snapshot or
 * a live query is the database's business.
 */
export async function loadInvoice(
  db: SupabaseClient,
  id: string,
): Promise<RenderedInvoice> {
  const row = await db.rpc<RenderedInvoice | null>('invoice_document', { p_invoice_id: id });
  if (!row) throw notFound('no such invoice');
  return { ...row, lines: row.lines ?? [] };
}

/** The renderer, pure: an invoice row in, a PDF out, and never a byte over the ceiling. */
export function renderInvoice(invoice: RenderedInvoice): Uint8Array {
  const bytes = buildInvoiceDocument({
    kind: invoice.kind,
    invoiceId: invoice.id,
    ownerName: invoice.owner.name,
    ownerDetail: invoice.owner.detail,
    storeName: invoice.storeName,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    issuedOn: invoice.createdAt.slice(0, 10),
    status: invoice.status,
    totals: {
      netPoisha: invoice.netPoisha,
      grossPoisha: Number(invoice.totals['grossPoisha'] ?? 0),
      commissionPoisha: Number(invoice.totals['commissionPoisha'] ?? 0),
      taxPoisha: Number(invoice.totals['taxPoisha'] ?? 0),
      smallFeeSharePoisha: Number(invoice.totals['smallFeeSharePoisha'] ?? 0),
      adjustmentsPoisha: Number(invoice.totals['adjustmentPoisha'] ?? 0),
      deliveryPayoutPoisha: Number(invoice.totals['deliveryPayoutPoisha'] ?? 0),
      bonusPoisha: Number(invoice.totals['bonusPoisha'] ?? 0),
      penaltyPoisha: Number(invoice.totals['penaltyPoisha'] ?? 0),
      orderCount: invoice.orderCount,
    },
    lines: invoice.lines,
    ...(invoice.owner.payout !== null ? { payout: invoice.owner.payout } : {}),
    linesDisagree: invoice.linesDisagree,
  });

  if (bytes.byteLength > INVOICE_PDF_MAX_BYTES) {
    throw badRequest(
      `that statement is ${Math.round(bytes.byteLength / 1024)} KB; the limit is ${Math.round(
        INVOICE_PDF_MAX_BYTES / 1024,
      )} KB`,
    );
  }
  return bytes;
}

/**
 * Upload the bytes to Cloudinary with the unsigned preset.
 *
 * Cloudinary's unsigned endpoint takes a `FormData` with `file` and `upload_preset`; the
 * response's `secure_url` and `public_id` are what `attach_invoice_document` needs. The
 * *server* does the upload rather than the partner's phone, because the partner has no reason
 * to hold the bytes and every reason not to: the file has their whole week in it.
 */
export async function uploadInvoicePdf(
  bytes: Uint8Array,
  cloud: PdfCloud,
  options: { readonly publicId: string; readonly filename?: string },
): Promise<{ url: string; publicId: string }> {
  if (!cloud.cloud || !cloud.preset) throw forbidden('invoice documents are not configured');

  const form = new FormData();
  form.append('upload_preset', cloud.preset);
  form.append('folder', INVOICE_FOLDER);
  form.append('public_id', options.publicId);
  form.append(
    'file',
    new Blob([bytes], { type: 'application/pdf' }),
    options.filename ?? `${options.publicId}.pdf`,
  );

  const send = cloud.fetchImpl ?? fetch;
  const response = await send(`https://api.cloudinary.com/v1_1/${cloud.cloud}/raw/upload`, {
    method: 'POST',
    body: form,
  });
  if (!response.ok) {
    // The body carries Cloudinary's reason; it is worth surfacing rather than swallowing,
    // because "preset not found" and "file too large" want different fixes.
    const detail = await response.text().catch(() => '');
    throw badRequest(`the document could not be stored${detail ? `: ${detail.slice(0, 180)}` : ''}`);
  }

  const payload = (await response.json()) as { secure_url?: string; public_id?: string };
  const publicId = String(payload.public_id ?? '');
  if (publicId.length === 0) throw badRequest('the document host did not return a file id');

  // The URL is built from our own prefix rather than taken from the response: Cloudinary can
  // be configured to deliver from another hostname, and the prefix check in `0175` is what
  // makes the file *ours*. Taking their URL would silently move the goalposts.
  return { url: invoicePdfUrl(cloud.cloud, publicId), publicId };
}

/**
 * Render, upload and attach one invoice.
 *
 * `0175`'s `attach_invoice_document` does the writing and the prefix check; this function's
 * job is to produce the two things it needs and nothing else.
 */
export async function issuePdf(
  db: SupabaseClient,
  id: string,
  cloud: PdfCloud,
): Promise<{ id: string; pdfUrl: string; bytes: number }> {
  const invoice = await loadInvoice(db, id);
  if (invoice.status === 'rejected') {
    throw badRequest('a rejected invoice has nothing to send');
  }

  const bytes = renderInvoice(invoice);
  const uploaded = await uploadInvoicePdf(bytes, cloud, {
    publicId: `${invoice.kind}/${invoice.periodEnd}/${invoice.id}`,
    filename: `undal-${invoice.kind}-${invoice.periodEnd}.pdf`,
  });

  const attached = await db.rpc<{ id: string; pdfUrl: string } | null>('attach_invoice_document', {
    p_invoice_id: id,
    p_pdf_url: uploaded.url,
    p_public_id: uploaded.publicId,
    p_prefix: `https://res.cloudinary.com/${cloud.cloud}/raw/upload/${INVOICE_FOLDER}/`,
  });
  if (!attached) throw notFound('no such invoice');

  return { id: attached.id, pdfUrl: attached.pdfUrl, bytes: bytes.byteLength };
}

export interface RenderRun {
  readonly rendered: number;
  readonly failed: number;
  readonly remaining: number;
  readonly failedIds: readonly string[];
  readonly line: string;
}

/**
 * The run: every issued invoice with no document yet.
 *
 * Deliberately sequential. Fifty parallel Cloudinary uploads from one Worker isolate is a rate
 * limit and a memory spike; the whole run is a Saturday morning job that nobody is waiting on,
 * and the timeouts it would save are timeouts on a cron. `p_limit` keeps one call under the
 * Worker's own subrequest budget, and the loop is *resumable* by simply calling it again.
 */
export async function renderPending(
  db: SupabaseClient,
  cloud: PdfCloud,
  options: { kind?: 'rider_friday' | 'vendor_saturday'; limit?: number } = {},
): Promise<RenderRun> {
  const pending = await db.rpc<Array<{ invoice_id: string }> | null>('invoices_without_document', {
    p_kind: options.kind ?? null,
    p_limit: options.limit ?? 25,
  });
  const rows = pending ?? [];

  let rendered = 0;
  let failed = 0;
  const failedIds: string[] = [];

  for (const row of rows) {
    try {
      await issuePdf(db, row.invoice_id, cloud);
      rendered += 1;
    } catch {
      failed += 1;
      failedIds.push(row.invoice_id);
    }
  }

  const remaining = Math.max(0, rows.length - rendered);
  return {
    rendered,
    failed,
    remaining,
    failedIds,
    line:
      rows.length === 0
        ? 'Every issued statement has its file.'
        : failed === 0
          ? `${rendered} statement${rendered === 1 ? '' : 's'} rendered and stored.`
          : `${rendered} rendered, ${failed} could not be. Run it again; the rest are kept.`,
  };
}
