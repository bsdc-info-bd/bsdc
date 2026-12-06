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

/* -------------------------------------------------------------------------- */
/* R39: staff roles, narrower than `admin`                                     */
/* -------------------------------------------------------------------------- */

/**
 * The four narrow staff roles `07` §4.4 A7 asks for, plus the two that are not narrow.
 *
 * A `Role` is what an *account* is: customer, vendor, rider, admin. A `StaffRole` is what a
 * *colleague* is: the finance lead is still an `admin` account (she signs into the panel), and
 * the panel decides what she may do from this. Keeping the two vocabularies apart is what lets
 * `is_admin()` stay true for her at the database level while `has_scope('fares.write')` is
 * false — which is the whole of the RBAC change.
 */
export const STAFF_ROLES = ['owner', 'admin', 'finance', 'dispatch', 'onboarding', 'compliance'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Narrow an untrusted string to a staff role. */
export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value);
}

/**
 * The scopes each staff role holds.
 *
 * **This table is mirrored in `0186`'s `undal.has_scope()`**, and the test that matters asserts
 * the two agree row for row. They are two implementations of one decision because one runs in
 * a Worker (to refuse a request) and one in Postgres (to refuse a row) — and a platform where
 * the page offers a button the database refuses is a platform whose refusals lie.
 *
 * `owner` and `admin` hold `*`, which is a wildcard and not a list: adding a scope should not
 * require remembering to add it to two roles.
 */
export const STAFF_SCOPES: Readonly<Record<StaffRole, readonly string[]>> = {
  owner: ['*'],
  admin: ['*'],
  finance: ['payouts.read', 'payouts.approve', 'payouts.pay', 'ledger.read', 'invoices.read'],
  dispatch: ['fleet.read', 'fleet.reassign', 'orders.read', 'batching.write'],
  onboarding: ['kyc.decide', 'stores.decide', 'catalog.read', 'menu.review'],
  // R41: `reconciliation.read` is the finance/ops view of the general ledger and the
  // settlement runs. It is a read scope on purpose — reconciliation *finds* a discrepancy;
  // only `move_payout` and the refund route may act on one.
  compliance: ['audit.read', 'orders.read', 'fleet.read', 'payouts.read', 'ledger.read', 'kyc.read', 'reconciliation.read'],
};

/** Every scope a staff role holds, wildcard expanded by the caller's question, not here. */
export function scopesFor(role: StaffRole | null): readonly string[] {
  if (!role) return [];
  return STAFF_SCOPES[role] ?? [];
}

/**
 * Does a staff role hold a scope? `*` matches everything, deliberately.
 *
 * A wildcard is a hole in a permission table if it is written by hand, so it is worth saying
 * why this one is not: `owner` and `admin` are the two roles that already pass every database
 * `is_admin()` check, so a narrower JS list would be a *second* opinion about what an admin may
 * do — and the refusing one is the database.
 */
export function hasScope(role: StaffRole | null, scope: string): boolean {
  const held = scopesFor(role);
  return held.includes('*') || held.includes(scope);
}

/**
 * The four-eyes rule, as code: nobody approves their own payout, and nobody pays one they
 * approved. `0186` enforces it with constraints; this is the sentence a screen shows first.
 */
export function mayDecidePayout(
  actor: { role: StaffRole | null; uid: string },
  payout: { requestedBy: string; approvedBy: string; status: string },
  action: 'approve' | 'pay' | 'reject',
): { ok: boolean; reason: string } {
  if (action === 'approve' || action === 'reject') {
    if (!hasScope(actor.role, 'payouts.approve')) {
      return { ok: false, reason: 'only finance may decide a payout' };
    }
    if (payout.status !== 'pending') {
      // An approved payout is not re-decided and a paid one is history. Offering a button on
      // either is offering an operator an action whose only outcome is an error.
      return { ok: false, reason: `this payout is already ${payout.status}` };
    }
    if (payout.requestedBy === actor.uid) {
      return { ok: false, reason: 'you raised this payout; somebody else must approve it' };
    }
    return { ok: true, reason: '' };
  }

  if (!hasScope(actor.role, 'payouts.pay')) {
    return { ok: false, reason: 'only finance may pay a payout' };
  }
  if (payout.status !== 'approved') {
    return { ok: false, reason: 'a payout must be approved before it is paid' };
  }
  if (payout.approvedBy === actor.uid) {
    return { ok: false, reason: 'you approved this payout; somebody else must pay it' };
  }
  return { ok: true, reason: '' };
}
