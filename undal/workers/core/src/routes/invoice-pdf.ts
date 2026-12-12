/**
 * The statement document over HTTP — R45, `0202`.
 *
 *   POST /admin/invoices/close-week   issue every invoice due for a week-end   (service)
 *   GET  /admin/invoices/:id/check    do this statement's lines still add up?   (admin)
 *   POST /admin/invoices/:id/render   render, upload and attach its PDF         (admin + service)
 *   POST /admin/invoices/render-pending  the run: everything with no file yet   (service)
 *
 * ### Four decisions
 *
 *   * **Closing a week and rendering its documents are two acts.** A week can close with
 *     Cloudinary unreachable — the numbers are the contract and the file is a copy — and a
 *     run that insisted on both would leave a Friday unpaid because an image host was slow.
 *     The second act is resumable, which is what makes it safe to press twice.
 *   * **Both cron routes take `X-Internal-Secret`.** They are the only writes in the platform
 *     that touch every partner at once; an operator pressing them by hand is a debugging act,
 *     and an admin session is not the same thing as the scheduler's identity.
 *   * **`check` is a read and is admin-only.** It answers whether frozen lines match the net,
 *     which is the first question on a disputed week and not something a partner needs to be
 *     told before support has looked.
 *   * **`render` accepts an admin *or* the secret.** The per-invoice path is the one an
 *     operator uses when a single statement failed at 04:00, and it is also what the run loops
 *     over, so it is reachable both ways.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  issuePdf,
  loadInvoice,
  renderPending,
  type PdfCloud,
} from '@undal/shared-ops/invoice-pdf';
import { translate } from '@undal/shared-ops/onboarding';

const CloseBody = z.object({
  kind: z.enum(['rider_friday', 'vendor_saturday']),
  /** The last day of the window: a Thursday for riders, a Friday for vendors. */
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'the period end must be YYYY-MM-DD'),
});

const RenderRunBody = z.object({
  kind: z.enum(['rider_friday', 'vendor_saturday']).nullish(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    translate(error);
  }
}

/** Constant-time-ish comparison: the secret is short and this is not a password oracle. */
function isService(context: RouteContext, deps: Deps): boolean {
  const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
  const presented = context.request.headers.get('X-Internal-Secret') ?? '';
  if (expected.length === 0 || presented.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ presented.charCodeAt(index);
  }
  return difference === 0;
}

function cloudOf(deps: Deps): PdfCloud {
  return {
    ...(deps.env.CLOUDINARY_CLOUD_NAME !== undefined
      ? { cloud: deps.env.CLOUDINARY_CLOUD_NAME }
      : {}),
    ...(deps.env.CLOUDINARY_UPLOAD_PRESET !== undefined
      ? { preset: deps.env.CLOUDINARY_UPLOAD_PRESET }
      : {}),
  };
}

export function invoicePdfRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    /** Every invoice due for a week-end, with its lines frozen. Safe to run twice. */
    closeWeek: async (context: RouteContext): Promise<Response> => {
      if (!isService(context, deps)) throw forbidden('that is the platform’s job');
      const parsed = CloseBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('a week needs a kind and a period end');
      const result = await guard(() =>
        db().rpc<Record<string, unknown>>('close_invoice_week', {
          p_kind: parsed.data.kind,
          p_end: parsed.data.periodEnd,
        }),
      );
      return json(result ?? {});
    },

    /** Does this statement's frozen arithmetic still add up? */
    check: async (context: RouteContext): Promise<Response> => {
      const result = await guard(() =>
        db().rpc<Record<string, unknown>>('check_invoice_lines', {
          p_invoice: param(context, 'id'),
        }),
      );
      return json(result ?? {});
    },

    /** Render one statement's PDF, upload it and attach it. */
    render: async (context: RouteContext): Promise<Response> => {
      const id = param(context, 'id');
      const result = await guard(() => issuePdf(db(), id, cloudOf(deps)));
      return json(result);
    },

    /** The run: everything issued with no file yet. Sequential, resumable, never partial. */
    renderPending: async (context: RouteContext): Promise<Response> => {
      if (!isService(context, deps)) throw forbidden('that is the platform’s job');
      const parsed = RenderRunBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the run needs at most a kind and a limit');
      const result = await guard(() =>
        renderPending(db(), cloudOf(deps), {
          ...(parsed.data.kind !== null && parsed.data.kind !== undefined
            ? { kind: parsed.data.kind }
            : {}),
          limit: parsed.data.limit,
        }),
      );
      return json(result);
    },

    /** One invoice as the renderer sees it — the operator's view of a disputed statement. */
    document: async (context: RouteContext): Promise<Response> => {
      const invoice = await guard(() => loadInvoice(db(), param(context, 'id')));
      return json(invoice);
    },
  };
}
