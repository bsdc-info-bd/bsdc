/**
 * Vendor order board routes.
 *
 * Six endpoints, all shaped around the board a kitchen actually looks at:
 *
 *   GET  /vendor/orders              the board, oldest first, with the clock
 *   GET  /vendor/orders/:id          one order
 *   GET  /vendor/orders/:id/prep     the suggested prep time (smart default)
 *   POST /vendor/orders/:id/accept   placed → confirmed
 *   POST /vendor/orders/:id/start    confirmed → preparing, with the promise
 *   POST /vendor/orders/:id/ready    preparing → ready
 *   PATCH /vendor/orders/:id/prep    shorten the promise while cooking
 *   GET  /vendor/stores/:id/prep-stats  on-time ratio, for the vendor's own screen
 *
 * Only the three kitchen moves are here. `rider_assigned` and everything after it
 * belong to dispatch and the rider app; a route that let a vendor mark an order
 * delivered would be a way to close an order without handing it over.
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
import { assignOrder } from '../services/dispatch.js';
import {
  getPrepStats,
  getVendorOrder,
  listVendorOrders,
  shortenPrep,
  stepPrep,
  suggestPrepMinutes,
  vendorTransition,
  type VendorOrderStatus,
} from '../services/vendor-orders.js';

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
}

/** Forward the verified caller, not the service key, to identity-checking RPCs. */
function callerDb(deps: Deps, context: RouteContext) {
  const token = context.auth?.token;
  if (!token) throw forbidden('sign in first');
  return deps.as(token);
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

/** `?storeId=` is required: a vendor may own up to five stores. */
function storeIdOf(context: RouteContext): string {
  const url = new URL(context.request.url);
  const storeId = url.searchParams.get('storeId');
  if (!storeId) throw badRequest('storeId is required — a vendor can own more than one store');
  return storeId;
}

const VALID_BOARD_STATUSES: readonly VendorOrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'ready',
  'rider_assigned',
  'picked_up',
  'on_the_way',
  'delivered',
  'cancelled',
  'refunded',
];

/**
 * `?status=placed,confirmed` narrows the board.
 *
 * Unknown values are refused rather than ignored: a board that silently drops a
 * filter shows a vendor orders they did not ask for, and "why is this here" is a
 * worse question than a 400.
 */
function statusesOf(context: RouteContext): VendorOrderStatus[] | undefined {
  const raw = new URL(context.request.url).searchParams.get('status');
  if (!raw) return undefined;

  const wanted = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const unknown = wanted.filter((value) => !VALID_BOARD_STATUSES.includes(value as VendorOrderStatus));
  if (unknown.length > 0) {
    throw badRequest(`unknown order status: ${unknown.join(', ')}`);
  }
  return wanted as VendorOrderStatus[];
}

const StartBody = z.object({
  /**
   * Required. The brief's "smart default" is a *suggestion* the vendor confirms,
   * so an omission is a bug in the client rather than a licence to guess on the
   * customer's behalf. `GET .../prep` is where the suggestion comes from.
   */
  prepMinutes: z.number().int().min(5).max(200),
});

const PrepPatchBody = z.object({
  minutes: z.number().int().min(5).max(200),
  reason: z.string().trim().max(200).optional(),
});

/** `POST .../prep/step` — the `+`/`−` control, resolved on the server. */
const StepBody = z.object({
  from: z.number().int().min(5).max(200),
  delta: z.union([z.literal(1), z.literal(-1)]),
});

export function vendorOrderRoutes(deps: Deps) {
  return {
    board: async (context: RouteContext) => {
      const uid = uidOf(context);
      const storeId = storeIdOf(context);
      const url = new URL(context.request.url);
      const includeClosed = url.searchParams.get('all') === '1';

      const orders = await listVendorOrders(
        deps.service,
        uid,
        storeId,
        {
          ...(statusesOf(context) ? { statuses: statusesOf(context) } : {}),
          includeClosed,
        },
      );
      return json({ data: orders, count: orders.length });
    },

    get: async (context: RouteContext) => {
      const uid = uidOf(context);
      return json(await getVendorOrder(deps.service, uid, param(context, 'id')));
    },

    /**
     * The smart default, and the same number moved by one minute.
     *
     * Both live on one endpoint because the vendor's `+`/`−` and the initial
     * suggestion must come from the same function; two implementations would
     * disagree on the first tap and the vendor would see the number jump.
     */
    prepSuggestion: async (context: RouteContext) => {
      const uid = uidOf(context);
      const order = await getVendorOrder(deps.service, uid, param(context, 'id'));

      // Counting the lines is the size factor's only input. It is read here
      // rather than sent by the client so a basket cannot be made to look small.
      const items = await countLines(deps, order.id);
      const suggested = await suggestPrepMinutes(deps.service, order.store_id, items);

      return json({
        suggested,
        current: order.prep_minutes,
        itemCount: items,
        min: 5,
        max: 200,
      });
    },

    step: async (context: RouteContext) => {
      const parsed = StepBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a step moves the time by one minute',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      // No database read: the stepper is arithmetic, and the result is re-validated
      // when the vendor presses Start.
      return json({ minutes: stepPrep(parsed.data.from, parsed.data.delta) });
    },

    accept: async (context: RouteContext) => {
      const uid = uidOf(context);
      const order = await vendorTransition(deps.service, uid, {
        orderId: param(context, 'id'),
        to: 'confirmed',
      }, callerDb(deps, context));
      return json(order);
    },

    start: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = StartBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'say how long it will take, between 5 and 200 minutes',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      const order = await vendorTransition(deps.service, uid, {
        orderId: param(context, 'id'),
        to: 'preparing',
        prepMinutes: parsed.data.prepMinutes,
      }, callerDb(deps, context));
      return json(order);
    },

    /**
     * `preparing → ready`, and then the bag needs a person.
     *
     * The transition happens first and its result is what the kitchen is owed; the
     * dispatch call is a *consequence* (see `services/dispatch.ts` for why it cannot
     * fail this request). Response 15 wires it, closing the gap Response 7 left: the
     * order reached `ready` and nothing offered it to anybody until the sweep ran.
     */
    ready: async (context: RouteContext) => {
      const uid = uidOf(context);
      const order = await vendorTransition(deps.service, uid, {
        orderId: param(context, 'id'),
        to: 'ready',
      }, callerDb(deps, context));

      const dispatched = await assignOrder(deps, { orderId: param(context, 'id') });
      return json({ order, dispatched });
    },

    shortenPrep: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = PrepPatchBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give a new time between 5 and 200 minutes',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await shortenPrep(
          deps.service,
          uid,
          param(context, 'id'),
          parsed.data.minutes,
          parsed.data.reason ?? '',
          callerDb(deps, context),
        ),
      );
    },

    prepStats: async (context: RouteContext) => {
      const uid = uidOf(context);
      return json(await getPrepStats(deps.service, uid, param(context, 'id')));
    },
  };
}

/** How many units are in this order. Read from the snapshot, not the menu. */
async function countLines(deps: Deps, orderId: string): Promise<number> {
  const { data } = await deps.service.select<Array<{ qty: number }>>('undal_order_items', {
    columns: 'qty',
    filter: { order_id: `eq.${orderId}` },
    limit: 100,
  });
  if (data.length === 0) throw notFound('this order has no lines');
  return data.reduce((total, line) => total + (Number(line.qty) || 0), 0);
}
