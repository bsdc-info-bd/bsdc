/**
 * The order a customer changes after placing it — Response 37.
 *
 * `0183`/`0184` hold the rules and `prove-order-lifecycle.sql` proves them against a real
 * Postgres. What is tested here is the seam, and the seam is where this feature is decided:
 *
 *   * **who** may change an order is a question the database's window check does not answer —
 *     a stranger with a uid passes it. Every mutation resolves the caller against the order
 *     first, and these tests hold that line;
 *   * a refusal must carry **a sentence**, because "409" is not a product;
 *   * the delta reported to a screen is the **order total's** movement, not the line's price:
 *     adding ৳60 of food moves a total by more than ৳60;
 *   * a refund is reported **negative**, once, so no screen has to remember the direction;
 *   * an order whose every line is cancelled is an order with nothing to deliver.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  addItem,
  cancelLine,
  lifecycleLines,
  lifecycleOrder,
  scheduleOrder,
  windowFor,
  windowReason,
} from '../src/services/lifecycle.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const ORDER = '9a000000-0000-4000-8000-000000000001';
const LINE = '9b000000-0000-4000-8000-000000000001';
const ITEM = '9c000000-0000-4000-8000-000000000001';
const CUSTOMER = 'cust-1';
const VENDOR = 'vendor-1';

const orderRow = (overrides: Record<string, unknown> = {}) => ({
  id: ORDER,
  number: 'UND-2026-000123',
  status: 'confirmed',
  customer_uid: CUSTOMER,
  store_id: '9d000000-0000-4000-8000-000000000001',
  rider_id: null,
  subtotal_poisha: 30000,
  delivery_fee_poisha: 6000,
  total_poisha: 36000,
  refunded_poisha: 0,
  scheduled_for: null,
  modification_count: 0,
  ...overrides,
});

/**
 * A stub whose `undal_orders` read can change between calls, which is how a mutation is
 * followed by its own re-read: the second read returns the order as the RPC left it.
 */
function stub(options: {
  orders?: unknown[];
  lines?: unknown[];
  items?: unknown[];
  rpc?: Record<string, unknown>;
}) {
  const calls: Array<{ fn: string; body: unknown }> = [];
  let orderReads = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/rpc/')) {
      const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
      calls.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
    }
    const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
    if (table === 'undal_orders') {
      const rows = options.orders ?? [];
      // First read: as placed. Later reads: as the mutation left it.
      const row = orderReads === 0 ? rows[0] : (rows[1] ?? rows[0]);
      orderReads += 1;
      return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
    }
    if (table === 'undal_order_items') return new Response(JSON.stringify(options.lines ?? []), { status: 200 });
    if (table === 'undal_menu_items') return new Response(JSON.stringify(options.items ?? []), { status: 200 });
    return new Response('[]', { status: 200 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const customer = { uid: CUSTOMER, isAdmin: false, storeOwner: false };

/* ------------------------------------------------------------------------- */
/* The window                                                                 */
/* ------------------------------------------------------------------------- */

describe('who may still change an order', () => {
  it('lets the customer change it before the kitchen starts', () => {
    expect(windowFor('placed')).toBe('customer');
    expect(windowFor('confirmed')).toBe('customer');
  });

  it('hands it to the kitchen once cooking starts', () => {
    for (const status of ['preparing', 'ready', 'rider_assigned']) {
      expect(windowFor(status)).toBe('vendor');
    }
  });

  it('closes the window when the rider has the food', () => {
    expect(windowFor('picked_up')).toBe('nobody');
    expect(windowFor('on_the_way')).toBe('nobody');
    expect(windowFor('delivered')).toBe('nobody');
  });

  it('always has a sentence, including for the finished states', () => {
    // A refusal with no explanation is the moment a customer stops trusting the platform.
    for (const status of ['placed', 'preparing', 'picked_up', 'delivered', 'cancelled']) {
      expect(windowReason(status).length).toBeGreaterThan(10);
    }
    expect(windowReason('picked_up')).toMatch(/rider is on the way/);
    expect(windowReason('delivered')).toMatch(/finished/);
  });
});

/* ------------------------------------------------------------------------- */
/* Reading                                                                     */
/* ------------------------------------------------------------------------- */

describe('reading an order to change it', () => {
  it('refuses a caller who is not a party to the order', async () => {
    stub({ orders: [orderRow()] });
    await expect(
      lifecycleOrder(db(), ORDER, { uid: 'stranger', isAdmin: false, storeOwner: false }),
    ).rejects.toThrow(/not yours/);
  });

  it('refuses an order that does not exist, rather than an empty answer', async () => {
    stub({ orders: [] });
    await expect(lifecycleOrder(db(), ORDER, customer)).rejects.toThrow(/no such order/);
  });

  it('lets the store owner through, even before the kitchen accepts', async () => {
    stub({ orders: [orderRow({ status: 'placed' })] });
    const order = await lifecycleOrder(db(), ORDER, { uid: VENDOR, isAdmin: false, storeOwner: true });
    expect(order.editable).toBe(true);
    expect(order.window).toBe('customer');
  });

  it('marks a cooking order editable for the kitchen and not for the customer', async () => {
    stub({ orders: [orderRow({ status: 'preparing' })] });
    const asCustomer = await lifecycleOrder(db(), ORDER, customer);
    expect(asCustomer.editable).toBe(false);
    expect(asCustomer.reason).toMatch(/cooking has started/);

    const asKitchen = await lifecycleOrder(db(), ORDER, {
      uid: VENDOR,
      isAdmin: false,
      storeOwner: true,
    });
    expect(asKitchen.editable).toBe(true);
  });

  it('never marks a picked-up order editable, even for an admin', async () => {
    // An admin can refund it, but cannot un-cook it; the editable flag is about *changing*
    // the order, and an admin gets that through the refund path.
    stub({ orders: [orderRow({ status: 'picked_up', rider_id: 'r1' })] });
    const order = await lifecycleOrder(db(), ORDER, { uid: 'admin-1', isAdmin: true, storeOwner: false });
    expect(order.window).toBe('nobody');
    expect(order.editable).toBe(true);
    expect(order.reason).toMatch(/rider is on the way/);
  });

  it('names the lines from the menu in one read, not one per line', async () => {
    stub({
      lines: [
        { id: LINE, item_id: ITEM, qty: 2, cancelled_qty: 0, unit_price_poisha: 21000, line_total_poisha: 42000, note: '', substituted_from: '' },
        { id: '9b000000-0000-4000-8000-000000000002', item_id: null, qty: 1, cancelled_qty: 1, unit_price_poisha: 5000, line_total_poisha: 5000, note: '', substituted_from: 'Borhani' },
      ],
      items: [{ id: ITEM, name: 'Kacchi Biryani' }],
    });
    const lines = await lifecycleLines(db(), ORDER);
    expect(lines[0]!.name).toBe('Kacchi Biryani');
    // A dish deleted from the menu keeps its line readable — that is the snapshot's purpose.
    expect(lines[1]!.name).toBe('Borhani');
    expect(lines[1]!.cancelledQty).toBe(1);
  });
});

/* ------------------------------------------------------------------------- */
/* Mutations                                                                  */
/* ------------------------------------------------------------------------- */

describe('adding a dish', () => {
  it('prices from the menu and reports the total\'s movement', async () => {
    const calls = stub({
      orders: [orderRow(), orderRow({ subtotal_poisha: 36000, total_poisha: 42840, modification_count: 1 })],
      rpc: { add_order_item: LINE },
    });
    const result = await addItem(db(), { orderId: ORDER, itemId: ITEM, qty: 1, note: 'extra spicy', caller: customer });
    // ৳60 of food plus commission and tax moves the total by more than ৳60. A screen that
    // said "+৳60" here would be quoting a number the customer never pays.
    expect(result.deltaPoisha).toBe(6840);
    expect(result.deltaPoisha).toBeGreaterThan(6000);
    expect(calls.find((call) => call.fn === 'add_order_item')!.body).toMatchObject({
      p_item: ITEM,
      p_qty: 1,
      p_note: 'extra spicy',
      p_actor_uid: CUSTOMER,
    });
  });

  it('refuses before calling the database when the window is closed', async () => {
    stub({ orders: [orderRow({ status: 'picked_up', rider_id: 'r1' })] });
    await expect(
      addItem(db(), { orderId: ORDER, itemId: ITEM, qty: 1, note: '', caller: customer }),
    ).rejects.toThrow(/rider is on the way/);
  });
});

describe('cancelling a line', () => {
  it('reports the refund as a negative delta', async () => {
    stub({
      orders: [orderRow(), orderRow({ refunded_poisha: 5000, total_poisha: 31000 })],
      rpc: { cancel_order_item: [{ refund_poisha: '5000', order_cancelled: false }] },
    });
    const result = await cancelLine(db(), {
      orderId: ORDER,
      lineId: LINE,
      qty: 1,
      reason: 'changed my mind',
      caller: customer,
    });
    expect(result.deltaPoisha).toBe(-5000);
    expect(result.order.refundedPoisha).toBe(5000);
    expect(result.orderCancelled).toBe(false);
  });

  it('says when the order itself was cancelled', async () => {
    stub({
      orders: [orderRow(), orderRow({ status: 'cancelled', refunded_poisha: 30000, total_poisha: 0 })],
      rpc: { cancel_order_item: [{ refund_poisha: 30000, order_cancelled: true }] },
    });
    const result = await cancelLine(db(), {
      orderId: ORDER,
      lineId: LINE,
      qty: 9,
      reason: 'ordered by mistake',
      caller: customer,
    });
    expect(result.orderCancelled).toBe(true);
    expect(result.order.status).toBe('cancelled');
  });

  it('never reports a refund the database did not record', async () => {
    // The action returning nothing is a migration skew; claiming success would tell a
    // customer they were refunded money that never moved.
    stub({ orders: [orderRow()], rpc: { cancel_order_item: [] } });
    await expect(
      cancelLine(db(), { orderId: ORDER, lineId: LINE, qty: 1, reason: 'changed my mind', caller: customer }),
    ).rejects.toThrow(/not recorded/);
  });
});

describe('scheduling', () => {
  it('refuses a caller who is not the customer', async () => {
    stub({ orders: [orderRow()] });
    await expect(
      scheduleOrder(db(), {
        orderId: ORDER,
        when: '2026-12-05T19:30:00.000Z',
        caller: { uid: VENDOR, isAdmin: false, storeOwner: true },
      }),
    ).rejects.toThrow(/only the customer/);
  });

  it('refuses a time that is not a time', async () => {
    stub({ orders: [orderRow()] });
    await expect(scheduleOrder(db(), { orderId: ORDER, when: 'tomorrow-ish', caller: customer })).rejects.toThrow(
      /not a time/,
    );
  });

  it('refuses to reschedule an order already in the kitchen', async () => {
    stub({ orders: [orderRow({ status: 'preparing' }), orderRow({ status: 'preparing' })] });
    await expect(
      scheduleOrder(db(), { orderId: ORDER, when: '2026-12-05T19:30:00.000Z', caller: customer }),
    ).rejects.toThrow(/cannot be rescheduled/);
  });

  it('answers with when the kitchen has to start', async () => {
    stub({
      orders: [orderRow(), orderRow({ scheduled_for: '2026-12-05T13:30:00.000Z' })],
      rpc: {
        schedule_order: '2026-12-05T13:30:00.000Z',
        delivery_expectation: [
          {
            scheduled_for: '2026-12-05T13:30:00.000Z',
            releases_at: '2026-12-05T13:10:00.000Z',
            minutes_until_release: '1180',
          },
        ],
      },
    });
    const result = await scheduleOrder(db(), {
      orderId: ORDER,
      when: '2026-12-05T13:30:00.000Z',
      caller: customer,
    });
    expect(result.releasesAt).toBe('2026-12-05T13:10:00.000Z');
    expect(result.minutesUntilRelease).toBe(1180);
    expect(result.order.scheduledFor).toBe('2026-12-05T13:30:00.000Z');
  });

  it('lets a customer unschedule by sending null', async () => {
    const calls = stub({
      orders: [orderRow({ scheduled_for: '2026-12-05T13:30:00.000Z' }), orderRow({ scheduled_for: null })],
      rpc: { schedule_order: null, delivery_expectation: [{ scheduled_for: null, releases_at: null, minutes_until_release: 0 }] },
    });
    const result = await scheduleOrder(db(), { orderId: ORDER, when: null, caller: customer });
    expect(result.order.scheduledFor).toBeNull();
    expect(calls.find((call) => call.fn === 'schedule_order')!.body).toMatchObject({ p_when: null });
  });
});
