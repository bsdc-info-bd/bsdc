/**
 * Undal Worker #6: tracking.api.undal.bsdc.info.bd
 * Ephemeral Cloudflare D1 Rider GPS Telemetry (>= 100m Delta Filter),
 * Instant Hard-Delete on Offline/End-Shift & OSRM Route Polyline Proxy.
 */
import { shouldUploadGpsDelta } from '@undal/shared-math';
import type { VehicleType } from '@undal/shared-types';

interface D1Like {
  prepare(sql: string): {
    bind(...v: unknown[]): {
      run(): Promise<unknown>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

export interface TrackingEnv {
  UNDAL_D1: D1Like;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization'
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS }
  });
}

export default {
  async fetch(request: Request, env: TrackingEnv): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return json({ service: 'undal-tracking-api', d1_zero_bloat: true, status: 'ok' });
    }

    if (url.pathname === '/v1/tracking/online' && request.method === 'POST') {
      const b = (await request.json()) as {
        rider_id: string;
        zone_id: string;
        vehicle_type: VehicleType;
        lat: number;
        lng: number;
      };
      await env.UNDAL_D1.prepare(
        `INSERT OR REPLACE INTO rider_live_channels
         (rider_id, zone_id, vehicle_type, lat, lng, heading, speed_kmh, active_order_count, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)`
      ).bind(b.rider_id, b.zone_id, b.vehicle_type, b.lat, b.lng, Date.now()).run();
      return json({ online: true, rider_id: b.rider_id }, 201);
    }

    if (url.pathname === '/v1/tracking/ping' && request.method === 'POST') {
      const b = (await request.json()) as {
        rider_id: string;
        lat: number;
        lng: number;
        heading?: number;
        speed_kmh?: number;
      };
      const prev = await env.UNDAL_D1.prepare(
        `SELECT lat, lng FROM rider_live_channels WHERE rider_id = ?`
      ).bind(b.rider_id).first<{ lat: number; lng: number }>();

      if (!prev) return json({ error: 'Rider channel not active' }, 404);
      if (!shouldUploadGpsDelta(prev, { lat: b.lat, lng: b.lng })) {
        return json({ updated: false, reason: 'DISPLACEMENT_UNDER_100M' });
      }

      await env.UNDAL_D1.prepare(
        `UPDATE rider_live_channels SET lat = ?, lng = ?, heading = ?, speed_kmh = ?, updated_at = ? WHERE rider_id = ?`
      ).bind(b.lat, b.lng, b.heading ?? 0, b.speed_kmh ?? 0, Date.now(), b.rider_id).run();
      return json({ updated: true });
    }

    if (url.pathname === '/v1/tracking/offline' && request.method === 'POST') {
      const b = (await request.json()) as { rider_id: string };
      await env.UNDAL_D1.prepare(`DELETE FROM rider_live_channels WHERE rider_id = ?`).bind(b.rider_id).run();
      return json({ deleted: true, rider_id: b.rider_id });
    }

    if (url.pathname.startsWith('/v1/tracking/zone/') && request.method === 'GET') {
      const zoneId = url.pathname.replace('/v1/tracking/zone/', '');
      const { results } = await env.UNDAL_D1.prepare(
        `SELECT rider_id, vehicle_type, lat, lng, heading, speed_kmh, active_order_id, active_order_count, updated_at
         FROM rider_live_channels WHERE zone_id = ?`
      ).bind(zoneId).all();
      return json({ zone_id: zoneId, active_riders: results });
    }

    if (url.pathname === '/v1/tracking/osrm-route' && request.method === 'GET') {
      const coords = url.searchParams.get('coords'); // lng1,lat1;lng2,lat2
      if (!coords) return json({ error: 'coords query param required' }, 400);
      const osrmRes = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`
      );
      if (!osrmRes.ok) return json({ error: 'OSRM routing unavailable' }, 502);
      return json(await osrmRes.json());
    }

    return json({ error: 'Not Found' }, 404);
  }
};
