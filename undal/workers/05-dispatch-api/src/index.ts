/**
 * Undal Worker #5: dispatch.api.undal.bsdc.info.bd
 * Autonomous Rider Assignment, Vehicle-Radius Enforcement (Bicycle <= 4km),
 * Multi-Order Bundling & Zero-Backup Rider Rejection Guard.
 */
import { haversineMeters, BICYCLE_MAX_RADIUS_KM } from '@undal/shared-math';
import { UndalSupabaseClient } from '@undal/shared-auth';
import type { VehicleType } from '@undal/shared-types';

interface D1Like {
  prepare(sql: string): {
    bind(...v: unknown[]): {
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

export interface DispatchEnv {
  UNDAL_D1: D1Like;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

interface LiveRiderRow {
  rider_id: string;
  zone_id: string;
  vehicle_type: VehicleType;
  lat: number;
  lng: number;
  active_order_count: number;
}

export default {
  async fetch(request: Request, env: DispatchEnv): Promise<Response> {
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    if (url.pathname === '/health') {
      return Response.json({ service: 'undal-dispatch-api', status: 'ok' });
    }

    if (url.pathname === '/v1/dispatch/assign' && request.method === 'POST') {
      const body = (await request.json()) as {
        order_id: string;
        zone_id: string;
        vendor_lat: number;
        vendor_lng: number;
        delivery_distance_km: number;
        max_orders_per_rider?: number;
        exclude_rider_ids?: string[];
      };

      const maxLoad = body.max_orders_per_rider ?? 2;
      const excluded = new Set(body.exclude_rider_ids ?? []);
      const { results } = await env.UNDAL_D1.prepare(
        `SELECT rider_id, zone_id, vehicle_type, lat, lng, active_order_count
         FROM rider_live_channels
         WHERE zone_id = ? AND active_order_count < ?`
      ).bind(body.zone_id, maxLoad).all<LiveRiderRow>();

      const candidates = results
        .filter((r) => !excluded.has(r.rider_id))
        .filter((r) => (r.vehicle_type === 'BICYCLE' ? body.delivery_distance_km <= BICYCLE_MAX_RADIUS_KM : true))
        .map((r) => ({
          ...r,
          pickupDistanceM: haversineMeters({ lat: r.lat, lng: r.lng }, { lat: body.vendor_lat, lng: body.vendor_lng })
        }))
        .sort((a, b) => a.active_order_count - b.active_order_count || a.pickupDistanceM - b.pickupDistanceM);

      const chosen = candidates[0];
      if (!chosen) {
        return Response.json({ assigned: false, reason: 'NO_ELIGIBLE_RIDER_IN_ZONE' }, { status: 404 });
      }

      const isBatched = chosen.active_order_count > 0;
      await db.update('orders', `id=eq.${body.order_id}`, {
        rider_id: chosen.rider_id,
        status: 'RIDER_ASSIGNED'
      });
      await env.UNDAL_D1.prepare(
        `UPDATE rider_live_channels
         SET active_order_id = ?, active_order_count = active_order_count + 1
         WHERE rider_id = ?`
      ).bind(body.order_id, chosen.rider_id).run();

      return Response.json({
        assigned: true,
        rider_id: chosen.rider_id,
        vehicle_type: chosen.vehicle_type,
        is_batched_secondary: isBatched,
        backup_riders_available: candidates.length - 1
      });
    }

    if (url.pathname === '/v1/dispatch/reject' && request.method === 'POST') {
      const body = (await request.json()) as {
        order_id: string;
        rider_id: string;
        zone_id: string;
        reason: string;
      };
      if (!body.reason || body.reason.trim().length < 3) {
        return Response.json({ error: 'Structured rejection reason is required' }, { status: 400 });
      }
      const { results } = await env.UNDAL_D1.prepare(
        `SELECT rider_id FROM rider_live_channels WHERE zone_id = ? AND rider_id <> ? AND active_order_count < 2`
      ).bind(body.zone_id, body.rider_id).all<{ rider_id: string }>();

      if (results.length === 0) {
        return Response.json(
          {
            allowed: false,
            error: 'REJECTION_BLOCKED_ZERO_BACKUP_RIDERS',
            message: 'Zero backup riders are currently available in your zone.'
          },
          { status: 409 }
        );
      }

      await env.UNDAL_D1.prepare(
        `UPDATE rider_live_channels
         SET active_order_count = MAX(0, active_order_count - 1)
         WHERE rider_id = ?`
      ).bind(body.rider_id).run();

      return Response.json({ allowed: true, backup_riders_available: results.length });
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};
