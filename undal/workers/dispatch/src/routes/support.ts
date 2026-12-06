/**
 * The order thread's routes — R44.
 *
 * Eight routes over one conversation, mounted on the dispatch worker because the
 * rider is the person most often mid-thread (at a gate, in a lift, holding a bag)
 * and this is the worker the rider app already talks to. Customer and vendor reach
 * the same URL; the role is the token's, and the SQL decides what that role may do.
 *
 * ### Why the token is in the body and not a header
 *
 * `POST /orders/:id/messages` takes `clientToken`. It is the *sender's* retry key,
 * not an idempotency key on the route, and it travels with the sentence it belongs
 * to. A header would survive a retry loop with a fresh body and dedupe the wrong
 * message, which is the failure mode it exists to prevent.
 *
 * ### Why quick replies are a route
 *
 * The canned lines live in a table so a bad sentence can be retired without a
 * release. That only works if the app fetches them: a hard-coded list in the APK
 * would make the table decorative.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { translateDatabaseError } from '../services/assignment.js';
import {
  editHistory,
  editMessage,
  inboxFor,
  markRead,
  quickReplies,
  send,
  threadFor,
  unreadTotal,
} from '../services/support.js';

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
}

/** A message body, with the length rule stated before the database states it. */
const SendBody = z.object({
  body: z.string().trim().min(1, 'an empty message is not a message').max(500, 'a message is at most 500 characters'),
  quickKey: z.string().max(40).optional(),
  clientToken: z.string().min(8, 'a retry key is at least 8 characters').max(64).optional(),
});

const EditBody = z.object({
  body: z.string().trim().min(1, 'an empty message is not a message').max(500),
  reason: z.string().max(200).optional(),
});

const InboxQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/**
 * Run a service call, turning a database refusal into the sentence the screen shows.
 *
 * Without this a `42501` arrives as `supabase request failed (403)`, which tells a
 * rider nothing. `translateDatabaseError` is dispatch's existing translator and
 * reads the `message` out of the PostgREST body, so the sentence written in SQL —
 * "only support may edit a message" — is what the app displays.
 */
async function guard<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // A service-level refusal the database did not raise (no row, bad shape) keeps
    // its own Error: it is a fault in this worker, not a rule the caller broke.
    translateDatabaseError(error);
  }
}

export function supportRoutes(deps: Deps) {
  return {
    /**
     * `GET /orders/:id/messages` — the thread, as one of its people sees it.
     *
     * Marks the other side's messages read as a side effect. That is a write on a
     * `GET`, which is normally a smell; here it is the only place the app can be
     * sure the read happened, and the alternative — a second call after every open
     * — is a second call that gets skipped when the screen is backgrounded.
     */
    thread: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');

      const view = await guard(() => threadFor(deps.service, orderId, uid));
      // Best-effort: a failed stamp must not blank a conversation the caller is
      // entitled to read. The badge will be corrected on the next read.
      const marked = await markRead(deps.service, orderId, uid).catch(() => 0);

      return json({ ...view, markedRead: marked }, { private: true });
    },

    /** `GET /messages` — every conversation the caller has written in. */
    inbox: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = InboxQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) {
        throw badRequest('limit is a number from 1 to 50');
      }
      const rows = await guard(() => inboxFor(deps.service, uid, parsed.data.limit));
      return json({ conversations: rows, count: rows.length }, { private: true });
    },

    /** `GET /messages/unread` — the tab badge, without loading an inbox. */
    unread: async (context: RouteContext) => {
      const uid = uidOf(context);
      const total = await guard(() => unreadTotal(deps.service, uid));
      return json({ unread: total }, { private: true });
    },

    /**
     * `POST /orders/:id/messages` — say something.
     *
     * Returns 201 for a new message and 200 for a retry of one that already
     * landed. The distinction is what the app needs to stop showing a spinner
     * without showing a duplicate bubble; a route that always said 201 would make
     * the retry indistinguishable from a second message.
     */
    send: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');

      const parsed = SendBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'that message cannot be sent',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const result = await guard(() =>
        send(deps.service, {
          orderId,
          uid,
          body: parsed.data.body,
          ...(parsed.data.quickKey ? { quickKey: parsed.data.quickKey } : {}),
          ...(parsed.data.clientToken ? { clientToken: parsed.data.clientToken } : {}),
        }),
      );

      return json(result, { private: true, status: result.created ? 201 : 200 });
    },

    /** `POST /orders/:id/messages/read` — a badge the app cleared without a re-read. */
    read: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');
      const marked = await guard(() => markRead(deps.service, orderId, uid));
      return json({ marked }, { private: true });
    },

    /** `GET /messages/quick-replies?role=` — the canned lines, in the app's order. */
    quickReplies: async (context: RouteContext) => {
      uidOf(context);
      const role = new URL(context.request.url).searchParams.get('role') ?? '';
      if (!['customer', 'rider', 'vendor', 'support'].includes(role)) {
        throw badRequest('role is one of customer, rider, vendor or support');
      }
      const lines = await guard(() => quickReplies(deps.service, role));
      return json({ lines, count: lines.length }, { private: true });
    },

    /**
     * `PUT /messages/:id` — a moderator rewrites a message.
     *
     * Staff only, and the check is in SQL as well as here: an admin who reaches this
     * route without an active staff row gets a 403 from the database, not a message
     * silently rewritten.
     */
    edit: async (context: RouteContext) => {
      const uid = uidOf(context);
      const messageId = param(context, 'id');
      const parsed = EditBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'that edit cannot be saved');
      }
      const id = await guard(() =>
        editMessage(deps.service, {
          messageId,
          uid,
          body: parsed.data.body,
          ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
        }),
      );
      return json({ messageId: id, edited: true }, { private: true });
    },

    /** `GET /messages/:id/history` — what it said before each edit. Staff only. */
    history: async (context: RouteContext) => {
      const uid = uidOf(context);
      const messageId = param(context, 'id');
      const edits = await guard(() => editHistory(deps.service, messageId, uid));
      return json({ edits, count: edits.length }, { private: true });
    },
  };
}
