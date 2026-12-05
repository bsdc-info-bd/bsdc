/**
 * Issuing, deciding and attaching invoices — the document half of Response 23.
 *
 * `invoices.ts` (Response 16) answers "what is this vendor owed for that week" and is
 * read live by the vendor app's statement tab. This file is the other half: the **row**
 * that says the week was closed, what it was worth, who signed it off, and where the file
 * is. Both read the same ledger through the same SQL (`invoice_totals`), so a statement a
 * vendor looked at on Saturday and the invoice they were paid on Monday cannot disagree.
 *
 * Three rules, inherited from the database and restated here because the Worker is where
 * a client's mistake turns into a 400 rather than a 500:
 *
 *   1. **The total is never supplied by a caller.** There is no parameter for it anywhere
 *      in this file. A Worker that posts its own number is a second implementation of what
 *      a vendor is owed.
 *   2. **The week is the helper's, not the client's.** `invoicePeriodFor` decides the
 *      window from the issue date, so a client asks for "Friday the 27th" and cannot
 *      invent a period that starts on a Wednesday.
 *   3. **`paid` needs a `verified` first.** A payout with no name on the check is a payout
 *      nobody can explain, and the state machine refuses the shortcut in SQL as well.
 */
import {
  addDays,
  invoicePeriodFor,
  type InvoiceKind,
  type InvoicePeriod,
} from '@undal/shared-math';
import { SupabaseClient, badRequest, forbidden, notFound } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';

/** A row as the reads return it, with the JSON already coerced. */
export interface InvoiceRow {
  id: string;
  kind: InvoiceKind;
  storeId: string | null;
  storeName: string | null;
  periodStart: string;
  periodEnd: string;
  status: 'pending' | 'verified' | 'paid' | 'rejected';
  netPoisha: number;
  orderCount: number;
  pdfUrl: string;
  reason: string;
  /** The totals the invoice was issued with, carried on the document. */
  totals: Record<string, unknown>;
  createdAt: string;
  waitedSeconds?: number;
  hasDocument?: boolean;
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

/** Which day a kind's week ends on, in Asia/Dhaka. */
const ENDS_ON: Record<InvoiceKind, number> = {
  // `invoicePeriodFor` ends the week the day before issue: Thursday for a Friday invoice,
  // Friday for a Saturday one.
  rider_friday: 4,
  vendor_saturday: 5,
};

/**
 * The issue day a client means, checked against the kind.
 *
 * A rider invoice is *issued* on a Friday and a vendor invoice on a Saturday. Refusing the
 * wrong day here means the message names the day to ask for, rather than the SQLSTATE a
 * screen would have to translate.
 */
export function checkIssueDay(kind: InvoiceKind, issueDate: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
    throw badRequest('the issue date must be YYYY-MM-DD', [
      { path: 'issueDate', message: 'the issue date must be YYYY-MM-DD' },
    ]);
  }
  const dow = new Date(`${issueDate}T00:00:00Z`).getUTCDay();
  const wanted = kind === 'rider_friday' ? 5 : 6;
  if (dow !== wanted) {
    throw badRequest(
      kind === 'rider_friday'
        ? 'rider invoices are issued on a Friday'
        : 'vendor invoices are issued on a Saturday',
      [{ path: 'issueDate', message: 'pick the day the invoice is issued on' }],
    );
  }
  // And the period must end where the shipped helper says it ends, so this file and
  // `shared-math` cannot drift.
  const period = invoicePeriodFor(issueDate);
  const endDow = new Date(`${period.end}T00:00:00Z`).getUTCDay();
  if (endDow !== ENDS_ON[kind]) {
    throw badRequest('that week does not end on the day this kind of invoice covers', [
      { path: 'issueDate', message: 'the week ends on the wrong day' },
    ]);
  }
}

/** The week a kind and issue date describe. */
export function periodFor(kind: InvoiceKind, issueDate: string): InvoicePeriod {
  checkIssueDay(kind, issueDate);
  return invoicePeriodFor(issueDate);
}

/**
 * Issue one week's invoices for a kind.
 *
 * **Every owner with activity, in one call.** A payout run that takes a list of uids is a
 * run that misses somebody, and the person it misses is the one who rings on Sunday. The
 * database names the owners (`invoices_due`), refuses to duplicate a week, and sums the
 * ledger; this function only orders the calls and reports what happened to each, so one
 * bad row cannot abort a run of two hundred.
 */
export async function issueWeek(
  db: SupabaseClient,
  role: Role,
  input: { kind: InvoiceKind; issueDate: string; storeId?: string | null },
): Promise<{
  kind: InvoiceKind;
  period: InvoicePeriod;
  issued: Array<{ id: string; ownerUid: string; netPoisha: number }>;
  skipped: Array<{ ownerUid: string; reason: string }>;
  netPoisha: number;
}> {
  if (role !== 'admin') throw forbidden('only an operator may issue an invoice');

  const period = periodFor(input.kind, input.issueDate);

  const due = await db.rpc<Array<Record<string, unknown>> | null>('invoices_due', {
    p_kind: input.kind,
    p_end: period.end,
    p_store_id: input.storeId ?? null,
  });

  const issued: Array<{ id: string; ownerUid: string; netPoisha: number }> = [];
  const skipped: Array<{ ownerUid: string; reason: string }> = [];

  for (const row of due ?? []) {
    const ownerUid = String(row.owner_uid ?? '');
    if (row.already_issued === true) {
      // Not an error: a second run of the same week is a no-op, which is what a retried
      // Cron must be. Reporting it is what stops an operator believing they paid twice.
      skipped.push({ ownerUid, reason: 'this week already has an invoice' });
      continue;
    }
    try {
      const result = await db.rpc<Record<string, unknown> | null>('issue_invoice', {
        p_owner_uid: ownerUid,
        p_kind: input.kind,
        p_start: period.start,
        p_end: period.end,
        p_store_id: row.store_id ?? input.storeId ?? null,
      });
      if (!result) {
        skipped.push({ ownerUid, reason: 'the database returned nothing' });
        continue;
      }
      issued.push({
        id: String(result.id),
        ownerUid,
        netPoisha: num(result.netPoisha),
      });
    } catch (error) {
      // Per-owner isolation: a negative net, a missing store or a race on the unique index
      // are all one owner's problem, and aborting would leave the rest unpaid.
      skipped.push({
        ownerUid,
        reason: error instanceof Error ? error.message : 'the issue failed',
      });
    }
  }

  return {
    kind: input.kind,
    period,
    issued,
    skipped,
    netPoisha: issued.reduce((sum, row) => sum + row.netPoisha, 0),
  };
}

/** `pending → verified → paid`, or `→ rejected`, decided in SQL and reported here. */
export async function decideInvoice(
  db: SupabaseClient,
  role: Role,
  input: { id: string; status: 'verified' | 'paid' | 'rejected'; reason: string },
): Promise<{
  id: string;
  status: string;
  previousStatus: string;
  netPoisha: number;
  ownerUid: string;
}> {
  if (role !== 'admin') throw forbidden('only an operator may decide an invoice');
  if (input.status === 'rejected' && input.reason.trim().length < 8) {
    // The database refuses this too; saying it here gives the operator a field to fix.
    throw badRequest('a rejection needs a reason the owner can act on', [
      { path: 'reason', message: 'say what the owner has to do' },
    ]);
  }

  const row = await db.rpc<Record<string, unknown> | null>('decide_invoice', {
    p_invoice_id: input.id,
    p_status: input.status,
    p_reason: input.reason.trim(),
  });
  if (!row) throw notFound('no such invoice');

  return {
    id: String(row.id),
    status: String(row.status),
    previousStatus: String(row.previousStatus ?? ''),
    netPoisha: num(row.netPoisha),
    ownerUid: String(row.ownerUid ?? ''),
  };
}

/**
 * Attach the file.
 *
 * The URL has to be under our invoice folder. `attach_invoice_document` checks the prefix
 * it is given, and the prefix is built here rather than taken from the request — a client
 * that could send its own prefix would be able to send `''` and pass every URL.
 */
export async function attachDocument(
  db: SupabaseClient,
  uid: string,
  role: Role,
  input: { id: string; pdfUrl: string; publicId: string },
  cloud: string | undefined,
): Promise<{ id: string; pdfUrl: string; status: string }> {
  if (!cloud) throw forbidden('invoice documents are not configured');
  if (input.pdfUrl.trim().length === 0) {
    throw badRequest('there is no document to attach', [
      { path: 'pdfUrl', message: 'upload the file first' },
    ]);
  }

  const prefix = invoiceDocumentPrefix(cloud);
  if (!input.pdfUrl.trim().startsWith(prefix)) {
    throw badRequest('that document was not uploaded through Undal', [
      { path: 'pdfUrl', message: 'upload the file through the app' },
    ]);
  }

  const row = await db.rpc<Record<string, unknown> | null>('attach_invoice_document', {
    p_invoice_id: input.id,
    p_pdf_url: input.pdfUrl.trim(),
    p_public_id: input.publicId.trim(),
    p_prefix: prefix,
  });
  if (!row) throw notFound('no such invoice');

  void uid;
  void role;
  return {
    id: String(row.id),
    pdfUrl: String(row.pdfUrl ?? ''),
    status: String(row.status ?? ''),
  };
}

/** Where an invoice PDF lives, so the prefix check has one definition. */
export function invoiceDocumentPrefix(cloud: string): string {
  return `https://res.cloudinary.com/${cloud}/raw/upload/undal/invoice/`;
}

/** One owner's history — the rider's Fridays, or a vendor's Saturdays for one store. */
export async function ownerInvoices(
  db: SupabaseClient,
  uid: string,
  input: { kind?: InvoiceKind | null; storeId?: string | null } = {},
): Promise<InvoiceRow[]> {
  const rows = await db.rpc<Array<Record<string, unknown>> | null>('owner_invoices', {
    p_owner_uid: uid,
    p_kind: input.kind ?? null,
    p_store_id: input.storeId ?? null,
    p_limit: 60,
  });

  return (rows ?? []).map((row) => ({
    id: String(row.id),
    kind: row.kind as InvoiceKind,
    storeId: (row.store_id as string | null) ?? null,
    storeName: null,
    periodStart: String(row.period_start),
    periodEnd: String(row.period_end),
    status: row.status as InvoiceRow['status'],
    netPoisha: num(row.net_poisha),
    orderCount: num(row.order_count),
    pdfUrl: String(row.pdf_url ?? ''),
    reason: String(row.reason ?? ''),
    totals: (row.totals as Record<string, unknown>) ?? {},
    createdAt: String(row.created_at ?? ''),
  }));
}

/** The operator's queue: oldest unpaid week first. */
export async function invoiceQueue(
  db: SupabaseClient,
  role: Role,
  status: 'pending' | 'verified' | 'paid' | 'rejected' = 'pending',
): Promise<InvoiceRow[]> {
  if (role !== 'admin') throw forbidden('only an operator may read the invoice queue');

  const rows = await db.rpc<Array<Record<string, unknown>> | null>('admin_invoices', {
    p_status: status,
    p_limit: 100,
  });

  return (rows ?? []).map((row) => ({
    id: String(row.id),
    kind: row.kind as InvoiceKind,
    storeId: (row.store_id as string | null) ?? null,
    storeName: (row.store_name as string | null) ?? null,
    periodStart: String(row.period_start),
    periodEnd: String(row.period_end),
    status: row.status as InvoiceRow['status'],
    netPoisha: num(row.net_poisha),
    orderCount: num(row.order_count),
    pdfUrl: '',
    reason: String(row.reason ?? ''),
    totals: {},
    createdAt: String(row.period_end),
    waitedSeconds: num(row.waited_seconds),
    hasDocument: row.has_document === true,
  }));
}

/**
 * The issue dates a run on [today] should consider, newest first.
 *
 * The Cron asks "what is due today"; an operator catching up asks for the last fortnight.
 * Both are the same function with a different count, and neither computes a period itself.
 */
export function recentIssueDates(kind: InvoiceKind, today: string, weeks = 2): string[] {
  // Walk back to the most recent issue day for the kind, then step a week at a time.
  const wanted = kind === 'rider_friday' ? 5 : 6;
  let cursor = today;
  for (let guard = 0; guard < 7; guard += 1) {
    if (new Date(`${cursor}T00:00:00Z`).getUTCDay() === wanted) break;
    cursor = addDays(cursor, -1);
  }
  const dates: string[] = [];
  for (let index = 0; index < Math.max(1, weeks); index += 1) {
    dates.push(cursor);
    cursor = addDays(cursor, -7);
  }
  return dates;
}
