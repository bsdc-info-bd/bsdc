/**
 * Roles and their capabilities.
 *
 * One table, consulted by Workers (to answer 403), by the apps (to decide what
 * to render) and by tests (to prove the matrix). The database enforces the same
 * split in RLS; this is the mirror that lets a screen say "you cannot do that"
 * before a request is even made.
 */

export const ROLES = ['customer', 'vendor', 'rider', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Narrow an untrusted string (a JWT claim, a DB value) to a Role. */
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export const CAPABILITIES = [
  // customer
  'catalog.read',
  'cart.write',
  'order.place',
  'order.read.own',
  'order.cancel.own',
  'review.write',
  'nudge.read',
  // vendor
  'store.read.own',
  'store.write.own',
  'menu.write.own',
  'order.read.store',
  'order.accept',
  'order.prepare',
  'order.ready',
  'prep.adjust',
  'promo.write.own',
  'invoice.read.own',
  'kyc.submit',
  // rider
  'shift.start',
  'shift.end',
  'offer.accept',
  'offer.reject',
  'tracking.write',
  'pickup.verify',
  'dropoff.verify',
  'remittance.submit',
  // admin
  'admin.overview',
  'admin.orders',
  'admin.zones',
  'admin.pricing',
  'admin.kyc.decide',
  'admin.invoices.decide',
  'admin.remittances.decide',
  'admin.disputes',
  'admin.audit',
  'admin.broadcast',
  'order.refund',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * Who holds what. `admin` is deliberately *not* a superset of every capability:
 * an admin cannot place an order as a customer or go on shift as a rider,
 * because those actions carry identity (a delivery rating, a COD remittance)
 * that an admin account cannot legitimately own.
 */
export const ROLE_CAPABILITIES: Readonly<Record<Role, readonly Capability[]>> = {
  customer: [
    'catalog.read',
    'cart.write',
    'order.place',
    'order.read.own',
    'order.cancel.own',
    'review.write',
    'nudge.read',
  ],
  vendor: [
    'catalog.read',
    'store.read.own',
    'store.write.own',
    'menu.write.own',
    'order.read.store',
    'order.accept',
    'order.prepare',
    'order.ready',
    'prep.adjust',
    'promo.write.own',
    'invoice.read.own',
    'kyc.submit',
  ],
  rider: [
    'catalog.read',
    'order.read.own',
    'shift.start',
    'shift.end',
    'offer.accept',
    'offer.reject',
    'tracking.write',
    'pickup.verify',
    'dropoff.verify',
    'remittance.submit',
    'invoice.read.own',
    'kyc.submit',
  ],
  admin: [
    'admin.overview',
    'admin.orders',
    'admin.zones',
    'admin.pricing',
    'admin.kyc.decide',
    'admin.invoices.decide',
    'admin.remittances.decide',
    'admin.disputes',
    'admin.audit',
    'admin.broadcast',
    'order.refund',
    'catalog.read',
  ],
};

/**
 * Capabilities that change what an account *is* rather than what it may do.
 * Only an admin holds any of them, and `rolesWith('account.manage')` returning
 * exactly `['admin']` is asserted in the tests.
 */
export const ACCOUNT_MANAGEMENT: readonly Capability[] = [
  'admin.audit',
  'admin.kyc.decide',
];

/** May this role change another account's role? */
export function canChangeRole(role: Role): boolean {
  return role === 'admin';
}

export function can(role: Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

/** Every role that can perform a capability — used to build RLS tests. */
export function rolesWith(capability: Capability): Role[] {
  return ROLES.filter((role) => can(role, capability));
}
