/**
 * Undal Worker #7: hybrid-core.api.undal.bsdc.info.bd
 * Order Lifecycle FSM, Exact BIGINT Paisa Ledger, QR Pickup Handshake
 * & COD Cash-Collection Liability Accounting.
 */
import { calculateOrderLedger, type OrderItemInput } from '@undal/shared-math';
import { UndalSupabaseClient } from '@undal/shared-auth';
import { ALLOWED_ORDER_TRANSITIONS, type OrderStatus } from '@undal/shared-types';

export interface HybridCoreEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

function generateSecureToken(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex.toUpperCase()}`;
}

export default {
  async fetch(request: Request, env: HybridCoreEnv): Promise<Response> {
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    if (url.pathname === '/health') {
      return Response.json({ service: 'undal-hybrid-core-api', status: 'ok' });
    }

    if (url.pathname === '/v1/orders' && request.method === 'POST') {
      const b = (await request.json()) as {
        customer_id: string;
        vendor_id: string;
        zone_id: string;
        is_pickup?: boolean;
        delivery_address: string;
        lat: number;
        lng: number;
        items: OrderItemInput[];
        delivery_fee_paisa: number;
        rider_base_fare_with_surge_paisa: number;
        rider_bundle_bonus_paisa?: number;
      };

      const ledger = calculateOrderLedger({
        items: b.items,
        deliveryFeePaisa: b.is_pickup ? 0 : b.delivery_fee_paisa,
        riderBaseFareWithSurgePaisa: b.is_pickup ? 0 : b.rider_base_fare_with_surge_paisa,
        riderBundleBonusPaisa: b.rider_bundle_bonus_paisa ?? 0
      });

      const orderCode = generateSecureToken('UND').slice(0, 14);
      const pickupQrToken = generateSecureToken('QR');

      const created = await db.insert('orders', {
        order_code: orderCode,
        customer_id: b.customer_id,
        vendor_id: b.vendor_id,
        zone_id: b.zone_id,
        is_pickup: Boolean(b.is_pickup),
        status: 'PENDING',
        delivery_address: b.delivery_address,
        delivery_location: `POINT(${b.lng} ${b.lat})`,
        pickup_qr_token: pickupQrToken,
        item_subtotal_paisa: ledger.itemSubtotalPaisa,
        small_order_fee_paisa: ledger.smallOrderFeePaisa,
        small_order_vendor_share_paisa: ledger.smallOrderVendorSharePaisa,
        small_order_rider_share_paisa: ledger.smallOrderRiderSharePaisa,
        small_order_platform_share_paisa: ledger.smallOrderPlatformSharePaisa,
        delivery_fee_paisa: ledger.deliveryFeePaisa,
        rider_base_payout_paisa: ledger.riderBasePayoutPaisa,
        rider_bundle_bonus_paisa: ledger.riderBundleBonusPaisa,
        rider_tax_bonus_paisa: ledger.riderTaxBonusPaisa,
        vendor_commission_paisa: ledger.vendorCommissionPaisa,
        vendor_tax_paisa: ledger.vendorTaxPaisa,
        vendor_promo_deduction_paisa: ledger.vendorPromoDeductionPaisa,
        customer_total_cod_paisa: ledger.customerTotalCodPaisa,
        vendor_net_payout_paisa: ledger.vendorNetPayoutPaisa,
        rider_net_payout_paisa: ledger.riderNetPayoutPaisa
      });

      return Response.json({ order: created[0], ledger }, { status: 201 });
    }

    if (url.pathname === '/v1/orders/transition' && request.method === 'POST') {
      const b = (await request.json()) as {
        order_id: string;
        to_status: OrderStatus;
        actor_user_id: string;
        prep_minutes_assigned?: number;
        note?: string;
      };
      const rows = await db.select<{ id: string; status: OrderStatus; rider_id: string | null; customer_total_cod_paisa: number }>(
        'orders',
        `id=eq.${b.order_id}&select=id,status,rider_id,customer_total_cod_paisa`
      );
      const order = rows[0];
      if (!order) return Response.json({ error: 'Order not found' }, { status: 404 });

      if (!ALLOWED_ORDER_TRANSITIONS[order.status].includes(b.to_status)) {
        return Response.json({ error: `Invalid transition ${order.status} -> ${b.to_status}` }, 409);
      }

      const patch: Record<string, unknown> = { status: b.to_status };
      if (b.to_status === 'ACCEPTED') {
        patch.accepted_at = new Date().toISOString();
        if (b.prep_minutes_assigned) {
          patch.prep_minutes_assigned = Math.min(200, Math.max(1, b.prep_minutes_assigned));
        }
      }
      if (b.to_status === 'DELIVERED') {
        patch.delivered_at = new Date().toISOString();
        if (order.rider_id) {
          const riders = await db.select<{ cod_cash_held_paisa: number; cod_limit_paisa: number }>(
            'riders',
            `id=eq.${order.rider_id}&select=cod_cash_held_paisa,cod_limit_paisa`
          );
          if (riders[0]) {
            const nextCash = riders[0].cod_cash_held_paisa + order.customer_total_cod_paisa;
            await db.update('riders', `id=eq.${order.rider_id}`, {
              cod_cash_held_paisa: nextCash,
              is_cod_locked: nextCash >= riders[0].cod_limit_paisa
            });
          }
        }
      }

      const updated = await db.update('orders', `id=eq.${b.order_id}`, patch);
      await db.insert('order_status_logs', {
        order_id: b.order_id,
        from_status: order.status,
        to_status: b.to_status,
        actor_user_id: b.actor_user_id,
        note: b.note ?? null
      });
      return Response.json({ order: updated[0] });
    }

    if (url.pathname === '/v1/orders/verify-qr' && request.method === 'POST') {
      const b = (await request.json()) as { order_id: string; rider_id: string; qr_token: string };
      const rows = await db.select<{ id: string; rider_id: string; pickup_qr_token: string; status: OrderStatus }>(
        'orders',
        `id=eq.${b.order_id}&select=id,rider_id,pickup_qr_token,status`
      );
      const order = rows[0];
      if (!order) return Response.json({ error: 'Order not found' }, { status: 404 });
      if (order.rider_id !== b.rider_id || order.pickup_qr_token !== b.qr_token) {
        return Response.json({ verified: false, error: 'QR_TOKEN_OR_RIDER_MISMATCH' }, 403);
      }
      const now = new Date().toISOString();
      const updated = await db.update('orders', `id=eq.${b.order_id}`, {
        status: 'PICKED_UP',
        pickup_qr_verified_at: now,
        picked_up_at: now
      });
      return Response.json({ verified: true, order: updated[0] });
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};
