/**
 * The fraud queue over HTTP — R44h, `0200`.
 *
 *   GET  /admin/fraud              the queue, urgent first with its age          (admin)
 *   POST /admin/fraud/sweep        run every detector now                        (service)
 *   POST /admin/fraud/:id/decide   action or dismiss, with a note                (admin)
 *   GET  /admin/fraud/history      everything flagged about one subject          (admin)
 *
 * ### Four decisions
 *
 *   * **The sweep is a service route, not an admin one.** It is a cron's job every fifteen
 *     minutes, and an operator pressing it by hand is a debugging act rather than a product
 *     one — so it takes `X-Internal-Secret` and is listed in the rate-limit inventory like the
 *     substitution sweep.
 *   * **`decide` names the finding in the path and the outcome in the body.** A URL that said
 *     `?action=dismiss` would be a link somebody could click from an email; a `POST` with a
 *     body that requires a note is a decision somebody made.
 *   * **`history` is by subject, in the path.** It is the call an operator makes *while* on the
 *     phone with a customer, and the one number it must return is how many times this shape has
 *     been dismissed — because that is the detector being wrong, not the customer.
 *   * **Nothing here holds a list of uids in a query string.** A history request names one
 *     subject; a bulk read of findings for forty accounts is the leak this feature exists to
 *     prevent, in reverse.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { decide, history, queueView, sweep, translate } from '@undal/shared-ops/fraud';

const DecideBody = z.object({
  /** `true` acts, `false` dismisses. Never a third state: an open finding is open. */
  actioned: z.boolean(),
  note: z.string().trim().min(8, 'say what you did, in at least eight characters').max(500),
});

const QueueQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** A Postgres failure, translated once at this boundary rather than in every handler. */
async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    translate(error);
  }
}

export function fraudRoutes(deps: Deps) {
  // Read per handler: the registry builds this router against a sentinel deps to enumerate
  // routes, and touching a client here would make listing them need a database.
  const db = () => deps.service;

  return {
    /** The queue, with the headline that decides whether an operator starts now. */
    queue: async (context: RouteContext): Promise<Response> => {
      const parsed = QueueQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) throw badRequest('limit must be 1 to 200');
      const view = await guard(() => queueView(db(), parsed.data.limit));
      // Never cached by anything shared: a queue is a live operational list, and its contents
      // name customers and riders.
      return json(view, { headers: { 'cache-control': 'no-store' } });
    },

    /** The cron. `X-Internal-Secret` is its identity, like the substitution sweep. */
    sweep: async (context: RouteContext): Promise<Response> => {
      const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
      const presented = context.request.headers.get('X-Internal-Secret') ?? '';
      if (!expected || presented !== expected) throw forbidden('that is the platform’s job');
      const result = await guard(() => sweep(db()));
      return json(result, { private: true });
    },

    /** Decide one. The note is required by the schema *and* the SQL. */
    decide: async (context: RouteContext): Promise<Response> => {
      const parsed = DecideBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a decision needs an outcome and a note of at least eight characters',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const result = await guard(() =>
        decide(db(), {
          findingId: param(context, 'id'),
          actioned: parsed.data.actioned,
          note: parsed.data.note,
        }),
      );
      return json(result, { headers: { 'cache-control': 'no-store' } });
    },

    /** Everything about one subject, for the call that is happening now. */
    history: async (context: RouteContext): Promise<Response> => {
      const subject = new URL(context.request.url).searchParams.get('subject') ?? '';
      if (subject.trim().length === 0) throw badRequest('name the subject (?subject=)');
      const view = await guard(() => history(db(), subject));
      return json(view, { headers: { 'cache-control': 'no-store' } });
    },
  };
}

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}
