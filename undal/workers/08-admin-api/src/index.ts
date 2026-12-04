/**
 * Undal Worker #8: admin.api.undal.bsdc.info.bd
 * Enterprise Super Admin API: 5-Role RBAC, TOTP 2FA Verification,
 * Immutable WORM Audit Logging, Geofence CRUD, KYC & COD Approval.
 */
import {
  assertAdminAuthorized,
  verifyTotpCode,
  UndalSupabaseClient,
  type AdminPermission
} from '@undal/shared-auth';
import type { UserRole, VerifiedSession } from '@undal/shared-types';
import { handleAdminOperations } from './geofence-and-interventions.js';

export interface AdminEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Admin-User-Id,X-Admin-Role,X-Totp-Verified'
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS }
  });
}

function extractAdminSession(request: Request): VerifiedSession {
  const userId = request.headers.get('X-Admin-User-Id') ?? '';
  const role = (request.headers.get('X-Admin-Role') ?? 'CUSTOMER') as UserRole;
  const totpVerified = request.headers.get('X-Totp-Verified') === 'true';
  return { firebaseUid: userId, userId, role, totpVerified };
}

export default {
  async fetch(request: Request, env: AdminEnv): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });
    const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';

    try {
      if (url.pathname === '/health') {
        return json({ service: 'undal-admin-api', status: 'ok' });
      }

      if (url.pathname === '/v1/admin/totp/verify' && request.method === 'POST') {
        const b = (await request.json()) as { user_id: string; code: string };
        const sec = await db.select<{ totp_secret_encrypted: string }>(
          'admin_security',
          `user_id=eq.${b.user_id}&select=totp_secret_encrypted`
        );
        if (!sec[0]) return json({ verified: false, error: 'Admin security profile not found' }, 404);
        const ok = await verifyTotpCode(sec[0].totp_secret_encrypted, b.code);
        if (!ok) return json({ verified: false, error: 'Invalid TOTP 2FA code' }, 401);
        await db.update('admin_security', `user_id=eq.${b.user_id}`, {
          last_totp_verified_at: new Date().toISOString()
        });
        return json({ verified: true });
      }

      const session = extractAdminSession(request);
      const guard = (perm: AdminPermission) => assertAdminAuthorized(session, perm);

      if (url.pathname === '/v1/admin/kyc/vendor' && request.method === 'POST') {
        guard('KYC_APPROVE');
        const b = (await request.json()) as { vendor_id: string; status: 'APPROVED' | 'REJECTED'; reason?: string };
        const before = await db.select('vendors', `id=eq.${b.vendor_id}&select=id,kyc_status`);
        const after = await db.update('vendors', `id=eq.${b.vendor_id}`, {
          kyc_status: b.status,
          kyc_rejection_reason: b.reason ?? null
        });
        await db.writeWormAudit({
          admin_user_id: session.userId,
          admin_role: session.role,
          action: `VENDOR_KYC_${b.status}`,
          target_table: 'undal.vendors',
          target_id: b.vendor_id,
          ip_address: ip,
          before_json: before[0] ?? null,
          after_json: after[0] ?? null
        });
        return json({ vendor: after[0] });
      }

      if (url.pathname === '/v1/admin/cod/approve' && request.method === 'POST') {
        guard('COD_APPROVE');
        const b = (await request.json()) as { settlement_id: string; rider_id: string };
        const settled = await db.update('cod_settlements', `id=eq.${b.settlement_id}`, {
          status: 'APPROVED',
          reviewed_by: session.userId,
          reviewed_at: new Date().toISOString()
        });
        await db.update('riders', `id=eq.${b.rider_id}`, {
          cod_cash_held_paisa: 0,
          is_cod_locked: false
        });
        await db.writeWormAudit({
          admin_user_id: session.userId,
          admin_role: session.role,
          action: 'COD_SETTLEMENT_APPROVED',
          target_table: 'undal.cod_settlements',
          target_id: b.settlement_id,
          ip_address: ip,
          after_json: settled[0] ?? null
        });
        return json({ approved: true, rider_unlocked: true });
      }

      if (url.pathname === '/v1/admin/worm-logs' && request.method === 'GET') {
        guard('WORM_READ');
        const logs = await db.select('worm_audit_logs', 'order=created_at.desc&limit=100');
        return json({ logs });
      }

      const extended = await handleAdminOperations(request, url, db, session, ip);
      if (extended) return extended;

      return json({ error: 'Not Found' }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal Error';
      const status = msg.startsWith('FORBIDDEN') ? 403 : 500;
      return json({ error: msg }, status);
    }
  }
};
