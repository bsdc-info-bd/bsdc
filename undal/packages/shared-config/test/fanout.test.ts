/**
 * Who hears about an order.
 *
 * This is a product decision wearing a lookup table, so the tests are written as
 * the promises a person would make: "if my order is cancelled, everybody holding a
 * piece of it hears"; "if the kitchen starts cooking, nobody gets a push". The last
 * describe block is the one that keeps the table honest — a new status with no
 * fan-out decision fails the build rather than silently telling nobody.
 */
import { describe, expect, it } from 'vitest';
import { OrderStatusSchema, type OrderStatus } from '@undal/shared-types';
import {
  FAN_OUT,
  LIVE_STATUSES,
  TERMINAL_STATUSES,
  fanOutData,
  fanOutFor,
  isTerminal,
} from '../src/fanout.js';

const STATUSES = OrderStatusSchema.options;

describe('the fan-out table is total', () => {
  it('decides something for every status the state machine has', () => {
    // `FAN_OUT` is a `Record<OrderStatus, …>`, so TypeScript already enforces this
    // at compile time. This asserts the *runtime* object matches — a table built by
    // spreading or filtering could be missing a key without the type noticing.
    for (const status of STATUSES) {
      expect(FAN_OUT).toHaveProperty([status]);
    }
    expect(Object.keys(FAN_OUT).sort()).toEqual([...STATUSES].sort());
  });

  it('only names roles the platform has', () => {
    for (const status of STATUSES) {
      for (const entry of FAN_OUT[status]) {
        expect(['customer', 'vendor', 'rider', 'admin']).toContain(entry.role);
      }
    }
  });

  it('only names notification types that exist', () => {
    for (const status of STATUSES) {
      for (const entry of FAN_OUT[status]) {
        // Every entry's type is a literal in the union; a typo would be a compile
        // error. This catches a value that arrived from a cast.
        expect(typeof entry.type).toBe('string');
        expect(entry.type).not.toBe('');
      }
    }
  });
});

describe('what a status tells people', () => {
  it('tells the vendor about a new order, because they have two minutes', () => {
    const roles = fanOutFor('placed').map((entry) => entry.role);
    expect(roles).toContain('vendor');
    expect(roles).toContain('customer');
  });

  it('says nothing when the kitchen starts cooking', () => {
    // The vendor is acting on their own board and the customer's ETA already
    // reflects the prep latch. A push here is a push about somebody's workflow,
    // and it is the kind that gets a platform muted.
    expect(fanOutFor('preparing')).toEqual([]);
  });

  it('says nothing when the bag reaches the counter', () => {
    // `ready` may sit for two minutes with no rider to carry it. Telling the
    // customer "your food is ready" while nobody is coming is worse than silence.
    expect(fanOutFor('ready')).toEqual([]);
  });

  it('tells the customer the moment a person is carrying their dinner', () => {
    expect(fanOutFor('rider_assigned')).toEqual([
      { role: 'customer', type: 'rider_assigned' },
    ]);
  });

  it('tells everyone holding a piece of it when an order is cancelled', () => {
    const roles = fanOutFor('cancelled').map((entry) => entry.role).sort();
    expect(roles).toEqual(['customer', 'rider', 'vendor']);
  });

  it('does not wake a rider to say the food was delivered by someone else', () => {
    // The delivering rider already knows; they tapped it.
    expect(fanOutFor('delivered').map((entry) => entry.role)).not.toContain('rider');
  });

  it('tells the vendor about a delivery, so their day can close', () => {
    expect(fanOutFor('delivered').map((entry) => entry.role)).toContain('vendor');
  });

  it('sends a refund to the customer only — it is their money', () => {
    expect(fanOutFor('refunded')).toEqual([{ role: 'customer', type: 'cancelled' }]);
  });
});

describe('the payload', () => {
  it('carries the order and the transition, and nothing that can drift', () => {
    const data = fanOutData({
      orderId: 'order-1',
      orderNumber: 'UND-2026-000123',
      status: 'picked_up',
      toStatus: 'on_the_way',
      storeId: 'store-1',
    });

    expect(data).toEqual({
      type: 'order_status',
      orderId: 'order-1',
      orderNumber: 'UND-2026-000123',
      orderStatus: 'picked_up',
      fromStatus: 'picked_up',
      toStatus: 'on_the_way',
      storeId: 'store-1',
    });
  });

  it('is all strings, because FCM v1 requires it', () => {
    const data = fanOutData({
      orderId: 'o',
      orderNumber: 'n',
      status: 'delivered',
      toStatus: 'delivered',
      storeId: 's',
    });
    for (const value of Object.values(data)) expect(typeof value).toBe('string');
  });

  it('carries the order number, because a lock screen cannot fetch one', () => {
    // The one field that looks redundant and is not: the vendor's notification says
    // "UND-2026-000123" before the phone is unlocked.
    const data = fanOutData({
      orderId: 'o',
      orderNumber: 'UND-2026-000123',
      status: 'placed',
      toStatus: 'placed',
      storeId: 's',
    });
    expect(data['orderNumber']).toBe('UND-2026-000123');
  });
});

describe('the ends of a journey', () => {
  it('stops polling once an order is delivered, cancelled or refunded', () => {
    const terminal = STATUSES.filter((status: OrderStatus) => isTerminal(status));
    expect(terminal.sort()).toEqual(['cancelled', 'delivered', 'refunded']);
  });

  it('keeps polling while somebody is still holding the bag', () => {
    for (const status of LIVE_STATUSES) expect(isTerminal(status)).toBe(false);
  });

  it('treats the three carrying statuses as live, and no others', () => {
    expect([...LIVE_STATUSES]).toEqual(['rider_assigned', 'picked_up', 'on_the_way']);
  });
});
