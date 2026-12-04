/**
 * Super Admin Command Center API Client (TOTP 2FA + RBAC Headers)
 */
const BASE_DOMAIN = import.meta.env.VITE_UNDAL_BASE_DOMAIN || 'undal.bsdc.info.bd';

export const ADMIN_API = {
  admin: `https://admin.api.${BASE_DOMAIN}`,
  tracking: `https://tracking.api.${BASE_DOMAIN}`
};

export interface AdminSessionHeaders {
  userId: string;
  role: string;
  totpVerified: boolean;
}

export async function verifyAdminTotp(userId: string, code: string): Promise<boolean> {
  const res = await fetch(`${ADMIN_API.admin}/v1/admin/totp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, code })
  });
  return res.ok;
}

export async function fetchWormAuditLogs(session: AdminSessionHeaders): Promise<unknown[]> {
  const res = await fetch(`${ADMIN_API.admin}/v1/admin/worm-logs`, {
    headers: {
      'X-Admin-User-Id': session.userId,
      'X-Admin-Role': session.role,
      'X-Totp-Verified': String(session.totpVerified)
    }
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { logs: unknown[] };
  return data.logs ?? [];
}

export async function fetchLiveRidersInZone(zoneId: string): Promise<unknown[]> {
  const res = await fetch(`${ADMIN_API.tracking}/v1/tracking/zone/${encodeURIComponent(zoneId)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { active_riders: unknown[] };
  return data.active_riders ?? [];
}
