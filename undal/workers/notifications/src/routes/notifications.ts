/**
 * Notification routes — 03-api-contracts §5.
 *
 * Four routes, and the interesting one is `/send`: it is the only route in the
 * platform that another Worker calls for every state change, so its contract has to
 * survive being called by a cron, by `dispatch`, and by `core` — and being called
 * twice for the same event, which happens whenever a retry meets a timeout.
 *
 * Idempotency is therefore *not* attempted here. A duplicate push is a nuisance;
 * suppressing a genuine one is a lost order. The delivery record is what makes a
 * duplicate visible after the fact.
 */
import { badRequest, forbidden, json, type RouteContext } from '@undal/shared-edge';
import { NOTIFICATION_TYPES, isNotificationType, type NotificationType } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { sendToUser } from '../services/dispatch.js';
import { assertCanBroadcast, broadcast, forgetToken, registerToken } from '../services/tokens.js';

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

function secretsMatch(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < presented.length; index += 1) {
    diff |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

const RegisterBody = z.object({
  token: z.string().min(10).max(4096),
  platform: z.enum(['android', 'web', 'ios']).default('android'),
});

const SendBody = z.object({
  uid: z.string().min(1).max(200),
  type: z.string().refine(isNotificationType, 'unknown notification type'),
  /**
   * `data` is deliberately loose: the payload differs per type, and a schema per
   * type would be thirteen schemas that drift from the clients that read them.
   * The one thing enforced is that it is an object and that `type` inside it is
   * not trusted — the Worker writes that key itself.
   */
  data: z.record(z.unknown()).default({}),
});

const BroadcastBody = z.object({
  role: z.enum(['customer', 'vendor', 'rider', 'admin']),
  type: z.string().refine(isNotificationType, 'unknown notification type'),
  data: z.record(z.unknown()).default({}),
});

export function notificationRoutes(deps: Deps) {
  return {
    /** `POST /tokens` — register (or re-register) this device for this account. */
    register: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = RegisterBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a device token the platform can use',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const result = await registerToken(deps.service, {
        uid,
        token: parsed.data.token,
        platform: parsed.data.platform,
      });
      // 200, not 201: registration is an upsert and the app calls it on every
      // launch. A 201 would suggest a resource was created each time.
      return json(result, { private: true });
    },

    /**
     * `DELETE /tokens/:token` — sign-out, or a client that knows its token died.
     *
     * The token is a path segment, so it is URL-decoded by the router. It is not a
     * secret in the sense that a password is — it identifies a device, not an
     * account — but it is still never echoed back in a response.
     */
    forget: async (context: RouteContext) => {
      uidOf(context);
      const token = context.params['token'];
      if (typeof token !== 'string' || token.length === 0) {
        throw badRequest('which token?');
      }
      return json(await forgetToken(deps.service, decodeURIComponent(token)), { private: true });
    },

    /**
     * `POST /send` — the platform's own path.
     *
     * Guarded by `UNDAL_INTERNAL_SECRET` even though every intended caller holds a
     * service binding: a route that can put arbitrary data on any user's phone is
     * worth more than the binding's convenience.
     */
    send: async (context: RouteContext) => {
      const secret = deps.env.UNDAL_INTERNAL_SECRET;
      if (!secret) throw forbidden('this Worker has no internal secret configured');
      const presented =
        context.request.headers.get('X-Internal-Secret') ??
        (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!secretsMatch(presented, secret)) throw forbidden('the internal secret is wrong');

      const parsed = SendBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a notification the platform sends',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const result = await sendToUser(
        {
          service: deps.service,
          signer: deps.signer,
          projectId: deps.env.FIREBASE_PROJECT_ID,
          now: deps.now(),
        },
        {
          uid: parsed.data.uid,
          type: parsed.data.type as NotificationType,
          data: parsed.data.data,
        },
      );

      // `delivered: 0` is not a 500: the platform did its job and the user has no
      // reachable device. The caller decides whether that matters — `dispatch`
      // ignores it, `checkin_prompt` does too. Answering 200 keeps that decision
      // where it belongs.
      return json(result, { private: true });
    },

    /** `POST /broadcast` — admin, to a whole role. */
    broadcast: async (context: RouteContext) => {
      assertCanBroadcast(context.auth?.role ?? null);

      const parsed = BroadcastBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a broadcast the platform sends',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const result = await broadcast(
        {
          service: deps.service,
          signer: deps.signer,
          projectId: deps.env.FIREBASE_PROJECT_ID,
        },
        deps.env,
        {
          role: parsed.data.role,
          type: parsed.data.type as NotificationType,
          data: parsed.data.data,
        },
      );
      return json(result, { private: true });
    },

    /**
     * `GET /tokens` — the caller's own registered devices.
     *
     * Not in the contract's table, added because a settings screen has to show
     * "this phone will receive order updates" and a user has to be able to see that
     * their old phone is still on the list. Read through the service client but
     * filtered by the caller's own uid, so no RLS-surfacing error can leak another
     * account's row.
     */
    list: async (context: RouteContext) => {
      const uid = uidOf(context);
      const { data } = await deps.service.select<
        Array<{ token: string; platform: string; updated_at: string; created_at: string }>
      >('undal_push_tokens', {
        columns: 'token,platform,updated_at,created_at',
        filter: { uid: `eq.${uid}` },
        order: 'updated_at.desc',
      });
      if (data.length === 0) {
        // An empty list is a real state, not a 404 — the contract's own rule.
        return json({ devices: [], empty: true }, { private: true });
      }
      return json(
        {
          devices: data.map((row) => ({
            // The token is truncated: a settings screen needs to recognise the
            // device, not to hold a credential it could be tricked into posting.
            token: `${row.token.slice(0, 8)}…${row.token.slice(-4)}`,
            platform: row.platform,
            registeredAt: row.created_at,
            lastSeenAt: row.updated_at,
          })),
          empty: false,
        },
        { private: true },
      );
    },

    /** `GET /types` — the thirteen types, so a client cannot invent a fourteenth. */
    types: async () => json({ types: NOTIFICATION_TYPES }, {}),
  };
}
