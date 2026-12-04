/**
 * Super Admin Operations Module:
 * - PostGIS Polygon Geofence CRUD & Pricing/Weather Matrix
 * - Manual Order Intervention (Force Reassign / Unassign / Cancel)
 * - Weekly Invoice VERIFIED -> PAID Transitions with Payout Reference
 * Every mutation is RBAC-guarded and writes an append-only WORM audit log.
 */
import {
  assertAdminAuthorized,
  UndalSupabaseClient,
  type AdminPermission
} from '@undal/shared-auth';
import type { VerifiedSession } from '@undal/shared-types';

export async function handleAdminOperations(
  request: Request,
  url: URL,
  db: UndalSupabaseClient,
  session: VerifiedSession,
  ip: string
): Promise<Response | null> {
  const guard = (perm: AdminPermission) => assertAdminAuthorized(session, perm);

  // 1. Create / Update PostGIS Delivery Zone & Pricing Matrix
  if (url.pathname === '/v1/admin/zones' && request.method === 'POST') {
    guard('GEOFENCE_WRITE');
    const b = (await request.json()) as {
      name: string;
      template_type?: 'CITY_CORE' | 'UNIVERSITY_BELT' | 'SUBURBAN_RING' | 'CUSTOM';
      polygon_wkt: string;
      center_wkt: string;
      current_weather?: 'clear' | 'rain' | 'storm' | 'extreme_heat';
      base_fare_motorbike_paisa?: number;
      base_fare_bicycle_paisa?: number;
      per_km_motorbike_paisa?: number;
      per_km_bicycle_paisa?: number;
      traffic_step_paisa?: number;
      max_orders_per_rider?: number;
    };
    const created = await db.insert('delivery_zones', {
      name: b.name,
      template_type: b.template_type ?? 'CUSTOM',
      boundary: b.polygon_wkt,
      center_point: b.center_wkt,
      current_weather: b.current_weather ?? 'clear',
      base_fare_motorbike_paisa: b.base_fare_motorbike_paisa ?? 3000,
      base_fare_bicycle_paisa: b.base_fare_bicycle_paisa ?? 2500,
      per_km_motorbike_paisa: b.per_km_motorbike_paisa ?? 1200,
      per_km_bicycle_paisa: b.per_km_bicycle_paisa ?? 800,
      traffic_step_paisa: b.traffic_step_paisa ?? 500,
      max_orders_per_rider: b.max_orders_per_rider ?? 2
    });
    await db.writeWormAudit({
      admin_user_id: session.userId,
      admin_role: session.role,
      action: 'DELIVERY_ZONE_CREATED',
      target_table: 'undal.delivery_zones',
      target_id: b.name,
      ip_address: ip,
      after_json: created[0] ?? null
    });
    return Response.json({ zone: created[0] }, { status: 201 });
  }

  // 2. Manual Order Intervention (Reassign / Unassign / Cancel)
  if (url.pathname === '/v1/admin/orders/intervene' && request.method === 'POST') {
    guard('ORDER_INTERVENE');
    const b = (await request.json()) as {
      order_id: string;
      action: 'REASSIGN' | 'UNASSIGN' | 'CANCEL';
      new_rider_id?: string;
      reason: string;
    };
    const before = await db.select('orders', `id=eq.${b.order_id}&select=id,status,rider_id`);
    const patch: Record<string, unknown> =
      b.action === 'REASSIGN'
        ? { rider_id: b.new_rider_id, status: 'RIDER_ASSIGNED' }
        : b.action === 'UNASSIGN'
          ? { rider_id: null, status: 'READY_FOR_PICKUP' }
          : { status: 'CANCELLED', cancel_reason: 'ADMIN_INTERVENTION', cancelled_at: new Date().toISOString() };

    const after = await db.update('orders', `id=eq.${b.order_id}`, patch);
    await db.writeWormAudit({
      admin_user_id: session.userId,
      admin_role: session.role,
      action: `ORDER_INTERVENTION_${b.action}`,
      target_table: 'undal.orders',
      target_id: b.order_id,
      ip_address: ip,
      before_json: before[0] ?? null,
      after_json: { ...(after[0] as object), reason: b.reason }
    });
    return Response.json({ order: after[0] });
  }

  // 3. Weekly Invoice VERIFIED -> PAID Transition
  if (url.pathname === '/v1/admin/invoices/status' && request.method === 'POST') {
    guard('INVOICE_PAY');
    const b = (await request.json()) as {
      invoice_id: string;
      status: 'VERIFIED' | 'PAID' | 'DISPUTED';
      payout_reference?: string;
    };
    const before = await db.select('weekly_invoices', `id=eq.${b.invoice_id}&select=id,status,payout_reference`);
    const after = await db.update('weekly_invoices', `id=eq.${b.invoice_id}`, {
      status: b.status,
      payout_reference: b.payout_reference ?? null,
      verified_by: session.userId,
      paid_at: b.status === 'PAID' ? new Date().toISOString() : null
    });
    await db.writeWormAudit({
      admin_user_id: session.userId,
      admin_role: session.role,
      action: `INVOICE_${b.status}`,
      target_table: 'undal.weekly_invoices',
      target_id: b.invoice_id,
      ip_address: ip,
      before_json: before[0] ?? null,
      after_json: after[0] ?? null
    });
    return Response.json({ invoice: after[0] });
  }

  return null;
}
