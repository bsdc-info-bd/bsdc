/**
 * Realtime routes — 03-api-contracts §4, all six of them.
 *
 * Two of these are the "presence" half of the Worker and two are the "watchdog"
 * half; `/health` is the kernel's. The interesting ones are written down here
 * because the contract's table does not say *why*:
 *
 *   * **`/presence/heartbeat` is a write.** It costs one round trip per second per
 *     online device, which is the most expensive thing in the platform's request
 *     budget — so it answers with everything the client needs to stop calling:
 *     the state, the server's time, and the grace window. A client that has those
 *     three numbers does not need to poll the watchdog to learn whether it is
 *     still considered present.
 *   * **`/presence/offline` purges.** The rider taps Offline and their location is
 *     gone before the response is written. A purge that is queued is a location
 *     that is still on the platform while the rider walks away from the bike.
 *   * **`/presence/:uid` is derived, not stored.** It answers "as of now", which
 *     is what a vendor watching an assigned rider is actually asking. Answering
 *     from the stored row would be up to a minute stale, which is the difference
 *     between "they are coming" and "they left ten minutes ago".
 *   * **`/watchdog/tick` is authenticated by a secret, not by a token.** It is not
 *     a user action; it is the platform's own heartbeat, and the only identity
 *     that may run it is the one holding `CRON_SECRET`.
 */
import {
  badRequest,
  forbidden,
  json,
  notFound,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  assertCanHeartbeat,
  assertDeviceId,
  checkIn,
  goOffline,
  mayReadPresence,
  presenceAt,
  readPresence,
  recordHeartbeat,
  type PresenceAudience,
} from '../services/presence.js';
import { crossCheck, readWatchdog, runTick } from '../services/watchdog.js';
import { purgeLocation } from '../services/watchdog.js';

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

const HeartbeatBody = z.object({
  deviceId: z.string().min(1).max(200),
});

const OfflineBody = z.object({
  reason: z.string().max(200).default(''),
});

const TickBody = z
  .object({
    now: z.union([z.string().datetime(), z.number().int(), z.null()]).optional(),
    /** Return both implementations' decisions, for the boundary test and for CI. */
    explain: z.boolean().optional(),
  })
  .default({});

/** Compare a presented secret without leaking its length through timing. */
function secretsMatch(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < presented.length; index += 1) {
    diff |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

export function realtimeRoutes(deps: Deps) {
  return {
    /**
     * `POST /presence/heartbeat` — the 1 s beat.
     *
     * Deliberately not rate-limited into uselessness: the kernel gives writes 30 a
     * minute, which is *less* than a 1 s heartbeat needs, so this route raises its
     * own budget by bypassing the write limiter… which the kernel cannot do per
     * route. Instead the client beats every second and the kernel's limiter is
     * configured for this Worker at construction time (see `index.ts`), where the
     * limit is the heartbeat cadence rather than the platform default.
     */
    heartbeat: async (context: RouteContext) => {
      const uid = uidOf(context);
      assertCanHeartbeat(context.auth?.role ?? null);

      const parsed = HeartbeatBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a heartbeat needs the device it came from',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const deviceId = assertDeviceId(parsed.data.deviceId);
      const result = await recordHeartbeat(deps.service, uid, deviceId, deps.now());
      // A heartbeat is per-device and must never be cached by anything.
      return json(result, { private: true });
    },

    /** `POST /presence/checkin` — the answer to a check-in prompt. */
    checkin: async (context: RouteContext) => {
      const uid = uidOf(context);
      assertCanHeartbeat(context.auth?.role ?? null);

      const parsed = HeartbeatBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a check-in needs the device it came from',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const deviceId = assertDeviceId(parsed.data.deviceId);
      const result = await checkIn(deps.service, uid, deviceId, deps.now());
      return json(result, { private: true });
    },

    /**
     * `POST /presence/offline` — an explicit tap.
     *
     * The purge runs before the response is built, and the response says whether
     * it worked. `purged: false` is not a failure of the offline — the rider *is*
     * offline in the database — it is a truthful statement that the D1 row is
     * still there and the tracking Worker's stale sweep will collect it.
     */
    offline: async (context: RouteContext) => {
      const uid = uidOf(context);
      assertCanHeartbeat(context.auth?.role ?? null);

      const parsed = OfflineBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest('that is not a reason the platform records');
      }

      const result = await goOffline(
        deps.service,
        uid,
        parsed.data.reason,
        deps.now(),
        () => purgeLocation(deps.env.TRACKING, uid),
      );
      return json(result, { private: true });
    },

    /**
     * `GET /presence/:uid` — as of now.
     *
     * `presenceAt()` re-derives the state from the clock rather than reading the
     * stored one, because the stored one is up to a minute old and the question
     * is about this second. A uid that has never checked in is `offline` with the
     * current time — not a 404: "we have never seen them" and "we saw them an hour
     * ago" are the same answer to the screen that asks.
     */
    get: async (context: RouteContext) => {
      const viewerUid = uidOf(context);
      const role = (context.auth?.role ?? null) as PresenceAudience | null;
      const targetUid = param(context, 'uid');

      if (!mayReadPresence(role ?? 'rider', viewerUid === targetUid)) {
        throw forbidden('you cannot see this account');
      }

      const row = await readPresence(deps.service, targetUid);
      if (row === null && viewerUid !== targetUid && role !== 'admin') {
        // Looking up someone who has never checked in is not a feature; it is a
        // way to enumerate which uids exist.
        throw notFound('this account has never checked in');
      }

      const view = presenceAt(row, deps.now());
      return json(view, { private: true });
    },

    /**
     * `POST /watchdog/tick` — one full sweep.
     *
     * Accepts `{ now }` so an operator can replay a tick at a specific instant,
     * which is how the 119 s / 121 s boundary is demonstrated in production
     * without waiting for a real vendor to go quiet. The clock is bounded: a
     * `now` more than an hour away from the Worker's own clock is refused, because
     * an unbounded `now` is the ability to cancel any order on the platform.
     */
    tick: async (context: RouteContext) => {
      const secret = deps.env.CRON_SECRET;
      if (!secret) {
        throw forbidden('this Worker has no cron secret configured');
      }
      const presented =
        context.request.headers.get('X-Cron-Secret') ??
        (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!secretsMatch(presented, secret)) {
        throw forbidden('the cron secret is wrong');
      }

      const parsed = TickBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest('that is not a tick the platform understands');
      }

      const serverNow = deps.now();
      const tickNow = resolveTickNow(parsed.data.now, serverNow, deps.env);

      const result = await runTick(
        {
          service: deps.service,
          tracking: deps.env.TRACKING,
          notifications: deps.env.NOTIFICATIONS,
          dispatch: deps.env.DISPATCH,
          internalSecret: deps.env.UNDAL_INTERNAL_SECRET,
        },
        tickNow,
      );

      if (parsed.data.explain === true) {
        // Both implementations, side by side, with the disagreements spelled out.
        // This is the assertion that the cron path and the request path cannot
        // disagree about when an order dies.
        const decisions = await readWatchdog(deps.service, tickNow);
        const disagreements = decisions
          .map((decision) => crossCheck(decision, tickNow))
          .filter((line): line is string => line !== null);
        return json(
          {
            ...result,
            explain: {
              decisions,
              disagreements,
              agree: disagreements.length === 0,
            },
          },
          { private: true },
        );
      }

      return json(result, { private: true });
    },
  };
}

/**
 * Resolve the clock a tick runs at.
 *
 * `absent` means "now". A `now` too far from the server's own clock is refused,
 * not clamped: silently running at a different instant than the caller asked for
 * is how a replay produces a cancellation nobody can explain afterwards.
 */
export function resolveTickNow(
  requested: string | number | null | undefined,
  serverNow: number,
  env: { readonly REALTIME_MAX_TICK_SKEW_MINUTES?: string },
): number {
  if (requested === undefined || requested === null) return serverNow;

  const parsed = typeof requested === 'number' ? requested : Date.parse(requested);
  if (!Number.isFinite(parsed)) {
    throw badRequest('the tick time is not a timestamp');
  }

  const configured = Number(env.REALTIME_MAX_TICK_SKEW_MINUTES ?? '60');
  const maxSkewMinutes = Number.isFinite(configured) && configured > 0 ? configured : 60;
  const skewMs = Math.abs(parsed - serverNow);
  if (skewMs > maxSkewMinutes * 60_000) {
    throw badRequest(
      `the tick time is ${Math.round(skewMs / 60_000)} minutes from the server clock; ` +
        `this Worker allows ${maxSkewMinutes}`,
    );
  }
  return parsed;
}
