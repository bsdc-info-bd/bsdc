/**
 * Invoice routes — the owner's history, and the operator's Sunday run.
 *
 *   GET   /me/invoices                    a rider's Fridays or a vendor's Saturdays
 *   POST  /me/invoices/:id/document       attach the rendered file
 *   GET   /admin/invoices                 the queue, oldest unpaid week first
 *   POST  /admin/invoices/issue           issue one week, for everyone with activity
 *   POST  /admin/invoices/:id/decide      verified | paid | rejected
 *
 * The owner routes take no uid: the history is the session's own, and a vendor narrows by
 * store because a shopkeeper may own two kitchens. The operator routes are `admin` at the
 * router *and* re-checked in the service, because a router-only check is one refactor away
 * from being the only check.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  attachDocument,
  decideInvoice,
  invoiceQueue,
  issueWeek,
  ownerInvoices,
} from '@undal/shared-ops/invoice-documents';

const DocumentInput = z.object({
  pdfUrl: z.string().trim().min(1).max(600),
  publicId: z.string().trim().max(200).default(''),
});

const IssueInput = z.object({
  kind: z.enum(['rider_friday', 'vendor_saturday']),
  /** The day the invoice is issued on: a Friday for riders, a Saturday for vendors. */
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'the issue date must be YYYY-MM-DD'),
  storeId: z.string().uuid().nullish(),
});

const DecideInput = z.object({
  status: z.enum(['verified', 'paid', 'rejected']),
  reason: z.string().trim().max(500).default(''),
});

const KindInput = z.enum(['rider_friday', 'vendor_saturday']);

async function body(context: RouteContext): Promise<unknown> {
  try {
    return await context.request.json();
  } catch {
    throw badRequest('the request body is not JSON');
  }
}

function caller(context: RouteContext): { uid: string; role: string } {
  const uid = context.auth?.uid;
  if (!uid) throw badRequest('sign in first');
  return { uid, role: context.auth?.role ?? '' };
}

export function invoiceRoutes(deps: Deps) {
  return {
    /** The caller's own invoices, newest week first. */
    mine: async (context: RouteContext) => {
      const { uid } = caller(context);
      const url = new URL(context.request.url);

      const kindRaw = url.searchParams.get('kind');
      const kind = kindRaw === null ? null : KindInput.safeParse(kindRaw);
      if (kind !== null && !kind.success) {
        throw badRequest('kind is rider_friday or vendor_saturday', [
          { path: 'kind', message: 'kind is rider_friday or vendor_saturday' },
        ]);
      }
      const storeId = url.searchParams.get('storeId');

      const data = await ownerInvoices(deps.service, uid, {
        kind: kind === null ? null : kind.data,
        storeId,
      });

      /*
       * `kind` travels alongside `data` so an empty list still knows which
       * sentence to show: a rider's first invoice arrives on Friday and a
       * kitchen's on Saturday, and a page that guessed from the role would be
       * wrong for the one account that is both.
       *
       * The caller's own invoices are therefore the caller's *newest* kind when
       * they have one, and their role's kind when they do not — never a guess
       * made by the client.
       */
      const fallbackKind = context.auth?.role === 'vendor' ? 'vendor_saturday' : 'rider_friday';
      return json({ data, kind: data[0]?.kind ?? kind?.data ?? fallbackKind });
    },

    /** Attach the rendered PDF. The prefix is the Worker's, never the client's. */
    attach: async (context: RouteContext) => {
      const { uid, role } = caller(context);
      const parsed = DocumentInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the document is incomplete',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await attachDocument(
          deps.service,
          uid,
          role as never,
          { id: param(context, 'id'), ...parsed.data },
          deps.env.CLOUDINARY_CLOUD_NAME,
        ),
      );
    },

    /** The operator's queue. `?status=` defaults to `pending`. */
    queue: async (context: RouteContext) => {
      const { role } = caller(context);
      const url = new URL(context.request.url);
      const raw = url.searchParams.get('status') ?? 'pending';
      const parsed = z
        .enum(['pending', 'verified', 'paid', 'rejected'])
        .safeParse(raw);
      if (!parsed.success) {
        throw badRequest('status is pending, verified, paid or rejected', [
          { path: 'status', message: 'unknown status' },
        ]);
      }
      return json({ data: await invoiceQueue(deps.service, role as never, parsed.data) });
    },

    /**
     * Issue a week.
     *
     * A POST with the kind and the issue date, and nothing else: the period and every total
     * are the server's. The answer reports `issued` and `skipped` separately so a retried
     * run reads as "nothing to do" rather than as a failure.
     */
    issue: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = IssueInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the run is incomplete',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await issueWeek(deps.service, role as never, {
          kind: parsed.data.kind,
          issueDate: parsed.data.issueDate,
          storeId: parsed.data.storeId ?? null,
        }),
      );
    },

    decide: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = DecideInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the decision is invalid',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await decideInvoice(deps.service, role as never, {
          id: param(context, 'id'),
          status: parsed.data.status,
          reason: parsed.data.reason,
        }),
      );
    },
  };
}
