/**
 * Enterprise 5-Role Admin RBAC Permission Matrix & Guard
 */
import type { UserRole, VerifiedSession } from '@undal/shared-types';

export type AdminPermission =
  | 'MAP_VIEW'
  | 'ORDER_INTERVENE'
  | 'GEOFENCE_WRITE'
  | 'KYC_APPROVE'
  | 'INVOICE_PAY'
  | 'COD_APPROVE'
  | 'WORM_READ'
  | 'SYSTEM_ADMIN';

const ROLE_PERMISSIONS: Record<UserRole, readonly AdminPermission[]> = {
  CUSTOMER: [],
  VENDOR_OWNER: [],
  RIDER: [],
  ADMIN_SUPER: [
    'MAP_VIEW', 'ORDER_INTERVENE', 'GEOFENCE_WRITE', 'KYC_APPROVE',
    'INVOICE_PAY', 'COD_APPROVE', 'WORM_READ', 'SYSTEM_ADMIN'
  ],
  ADMIN_FINANCE: ['MAP_VIEW', 'INVOICE_PAY', 'COD_APPROVE', 'WORM_READ'],
  ADMIN_DISPATCHER: ['MAP_VIEW', 'ORDER_INTERVENE', 'GEOFENCE_WRITE'],
  ADMIN_ONBOARDING: ['MAP_VIEW', 'KYC_APPROVE'],
  ADMIN_COMPLIANCE: ['MAP_VIEW', 'KYC_APPROVE', 'WORM_READ']
};

export function hasAdminPermission(role: UserRole, permission: AdminPermission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function assertAdminAuthorized(session: VerifiedSession, permission: AdminPermission): void {
  if (!session.totpVerified) {
    throw new Error('FORBIDDEN_TOTP_REQUIRED');
  }
  if (!hasAdminPermission(session.role, permission)) {
    throw new Error(`FORBIDDEN_RBAC:${permission}`);
  }
}
