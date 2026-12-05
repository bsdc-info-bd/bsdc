/**
 * Throughput over HTTP — R44, `0195`.
 *
 *   GET  /stores/:id/capacity            the sign on the door, public
 *   GET  /vendor/stores/:id/throughput   the kitchen's board        (vendor, admin)
 *   PUT  /vendor/stores/:id/capacity     limit, pause or resume     (vendor, admin)
 *   POST /capacity/sweep                 the cron                    (service token)
 *
 * `capacity` is public on purpose and it is the only one: a store card that cannot say "not
 * taking orders until 20:40" makes a customer build a basket the database will refuse on the
 * last screen. It exposes a state word and a count — never an order, never a customer —
 * which is the same information a shop's window gives somebody standing on the pavement.
 *
 * The sweep is `authenticated: false` and guarded by the same shared secret as every other
 * cron in this repo; the guard is inside the handler, and `audit-rate-limits.mjs` records it
 * in the unmetered inventory.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { capacity, setCapacity, sweepCapacity, throughput } from '../services/throughput.js';

const CapacityBody = z.object({
  liveLimit: z.number().int().min(1).max(200).optional(),
  pauseMinutes: z.number().int().min(5).max(240).optional(),
  pause: z.boolean().optional(),
  reason: z.string().trim().max(200).default(''),
});

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw badRequest('sign in first');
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

function serviceCall(context: RouteContext, deps: Deps): void {
  const presented = context.request.headers.get('X-Internal-Secret') ?? '';
  const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
  if (expected.length === 0 || presented.length !== expected.length) {
    throw badRequest('this route is for the platform, not a phone');
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) throw badRequest('this route is for the platform, not a phone');
}

export function throughputRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    /** The door sign. Cached for thirty seconds: a pause is not a stock ticker. */
    async capacity(context: RouteContext): Promise<Response> {
      const picture = await capacity(db(), param(context, 'id'));
      return json(
        {
          ...picture,
          // The sentence the store card shows, chosen here so the app, the web and the
          // marketplace all say the same thing about the same shop.
          message: picture.canOrderNow
            ? picture.line
            : picture.state === 'paused' && picture.pausedUntil
              ? `Not taking orders until ${clock(picture.pausedUntil)}.`
              : picture.line,
        },
        { headers: { 'cache-control': 'public, max-age=30' } },
      );
    },

    async throughput(context: RouteContext): Promise<Response> {
      const picture = await throughput(db(), param(context, 'id'));
      return json(picture, { headers: { 'cache-control': 'no-store' } });
    },

    async setCapacity(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = CapacityBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('give a limit, a pause or a resume');
      const result = await setCapacity(db(), {
        storeId: param(context, 'id'),
        actorUid: uid,
        liveLimit: parsed.data.liveLimit,
        pauseMinutes: parsed.data.pauseMinutes,
        pause: parsed.data.pause,
        reason: parsed.data.reason,
      });
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },

    async sweep(context: RouteContext): Promise<Response> {
      serviceCall(context, deps);
      const result = await sweepCapacity(db());
      return json(
        {
          ...result,
          line:
            result.paused === 0 && result.resumed === 0
              ? 'Every shop is within its limit.'
              : `${result.paused} paused, ${result.resumed} resumed.`,
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    },
  };
}

/**
 * An ISO instant as a Dhaka wall clock, `HH:MM`.
 *
 * The pause's end is the one number a customer plans around, and it must be read in the
 * timezone they are standing in. A UTC time on a Sylhet storefront is an hour and a half of
 * confusion at exactly the moment somebody is deciding whether to wait.
 */
function clock(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return 'later';
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(new Date(at));
}
