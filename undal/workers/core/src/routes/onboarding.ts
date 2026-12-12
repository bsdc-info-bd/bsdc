/**
 * Onboarding over HTTP — R44f, `0198`.
 *
 *   GET  /onboarding                    where the applicant stands, and the next step
 *   GET  /onboarding/requirements       what a kind must provide  (?kind=)
 *   GET  /onboarding/kinds              every kind, for a picker
 *   PUT  /onboarding/draft              save what the form has so far
 *   POST /onboarding/submit             vendor (or existing applicant) sends the paperwork
 *   PUT  /onboarding/rider              vehicle, area, radius, hours
 *   POST /onboarding/rider/submit       the rider's one act: application plus documents
 *   POST /admin/applications/:id/decide support's decision
 *   POST /onboarding/onboard            the approved applicant's last step
 *   GET  /admin/kyc/queue               pending paperwork, oldest first, with its age
 *
 * ### Three decisions
 *
 *   * **`PUT` for the draft and the application, `POST` for the two submits.** The draft and
 *     the application are whole values that get rewritten; the submits are events that can
 *     only happen once, and a retried `POST` is refused by the SQL with the sentence
 *     "your application is being reviewed". That is the difference a method should carry.
 *   * **There is no `uid` anywhere.** Every one of these is the caller's own record, read from
 *     the session. An admin looking at somebody else's application uses the admin routes,
 *     which are constructed against a staff check.
 *   * **The two submits are separate.** A vendor's paperwork and a rider's paperwork happen to
 *     share one table, but a vendor has no application and a rider has no store; a single
 *     endpoint that guessed which one it was looking at would be the place the two journeys
 *     got confused.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  APPLICATION_KINDS,
  decideApplication,
  fieldsFor,
  kinds,
  onboard,
  queue,
  requirements,
  saveDraft,
  saveRiderApplication,
  status,
  submitApplication,
  submitRiderApplication,
  translate,
} from '@undal/shared-ops/onboarding';

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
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

const KindQuery = z.object({
  kind: z.enum(APPLICATION_KINDS),
});

const DraftBody = z.object({
  kind: z.enum(APPLICATION_KINDS),
  /**
   * The document fields uploaded so far.
   *
   * `record(string)` and not a fixed shape: a partial form is the normal state, and a schema
   * that demanded all four fields would make the draft endpoint the submit endpoint.
   */
  documents: z.record(z.string().trim().max(2048)).default({}),
  note: z.string().trim().max(500).default(''),
  vehicle: z.enum(['motorbike', 'bicycle', 'none']).nullable().default(null),
});

const RiderBody = z.object({
  vehicle: z.enum(['motorbike', 'bicycle']),
  area: z.string().trim().max(120).default(''),
  radiusKm: z.coerce.number().min(0.5).max(60).default(8),
  hoursPerWeek: z.coerce.number().int().min(0).max(90).default(20),
  zoneId: z.string().uuid().nullable().default(null),
  ridingElsewhere: z.boolean().default(false),
});

const DecideBody = z.object({
  approve: z.boolean(),
  /** Ignored when approving; required, with eight characters, when rejecting. */
  reason: z.string().trim().max(500).default(''),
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

export function onboardingRoutes(deps: Deps) {
  // Read inside each handler: the feature registry builds this router against a sentinel deps
  // to enumerate routes, and touching a client here would need a database to list them.
  const db = () => deps.service;

  return {
    /** Where this account stands. Never 404: a new account is a state, not a missing row. */
    status: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const view = await guard(() => status(db()));
      return json(view, { headers: { 'cache-control': 'private, max-age=15' } });
    },

    /** The form's fields for one kind, with the order they are asked in. */
    requirements: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const parsed = KindQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) throw badRequest('name an application kind (?kind=)');
      const requirement = await guard(() => requirements(db(), parsed.data.kind));
      if (!requirement) throw badRequest('that is not an application we accept');
      return json(
        { ...requirement, fields: fieldsFor(requirement) },
        { headers: { 'cache-control': 'private, max-age=3600' } },
      );
    },

    /** Every kind. Long-lived cache: the regulator's list changes yearly, not hourly. */
    kinds: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const all = await guard(() => kinds(db()));
      return json(
        { kinds: all.map((kind) => ({ ...kind, fields: fieldsFor(kind) })), count: all.length },
        { headers: { 'cache-control': 'private, max-age=3600' } },
      );
    },

    /** Save the draft. Returns the next step, so the form does not have to recompute it. */
    saveDraft: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const parsed = DraftBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that draft is not valid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const saved = await guard(() => saveDraft(db(), parsed.data));
      return json(saved, { headers: { 'cache-control': 'no-store' } });
    },

    /** Send it. One live submission per person, enforced by the SQL. */
    submit: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const submitted = await guard(() => submitApplication(db()));
      return json(submitted, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    /** The rider application's own facts. Rewritable until it is submitted. */
    saveRider: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const parsed = RiderBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that application is not valid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const saved = await guard(() => saveRiderApplication(db(), parsed.data));
      return json(saved, { headers: { 'cache-control': 'no-store' } });
    },

    /** The rider's one act: the application and its documents move together. */
    submitRider: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const submitted = await guard(() => submitRiderApplication(db()));
      return json(submitted, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    /** The last step, by the rider themselves once approved. */
    onboard: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const parsed = z
        .object({ applicationId: z.string().uuid() })
        .safeParse(await body(context));
      if (!parsed.success) throw badRequest('which application?');
      const rider = await guard(() => onboard(db(), parsed.data.applicationId));
      return json(rider, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    /** Support's decision. The route is `admin`-guarded; the SQL checks it again. */
    decide: async (context: RouteContext): Promise<Response> => {
      uidOf(context);
      const parsed = DecideBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say whether to approve, and why if not');
      const decided = await guard(() =>
        decideApplication(db(), {
          applicationId: param(context, 'id'),
          approve: parsed.data.approve,
          reason: parsed.data.reason,
        }),
      );
      return json(decided, { headers: { 'cache-control': 'no-store' } });
    },

    /**
     * The queue.
     *
     * `slow` counts the rows older than two days, and the count travels with the list so the
     * screen can say "3 have been waiting more than two days" without a second pass the client
     * would have to remember to do.
     */
    queue: async (context: RouteContext): Promise<Response> => {
      const parsed = QueueQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) throw badRequest('limit must be 1 to 200');
      const rows = await guard(() => queue(db(), parsed.data.limit));
      const slow = rows.filter((row) => row.slow).length;
      return json(
        {
          rows,
          count: rows.length,
          slow,
          oldestDays: rows.reduce((max, row) => Math.max(max, row.daysWaiting), 0),
          line:
            rows.length === 0
              ? 'Nothing is waiting for review.'
              : slow > 0
                ? `${rows.length} waiting, ${slow} for more than two days.`
                : `${rows.length} waiting.`,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },
  };
}
