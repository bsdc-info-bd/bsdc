/**
 * Undal Worker #2: brain.api.undal.bsdc.info.bd
 * Undal AI Engine #1: 10-Stage Meritocratic Geo-Personalized Ranking,
 * Behavioral Rails ("Order Again", "Try New") & Prep-Time/ETA Predictor (200m cap).
 */
import { UndalSupabaseClient } from '@undal/shared-auth';
import { predictPrepMinutes } from '@undal/shared-math';
import type { WeatherCondition } from '@undal/shared-types';

export interface BrainEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

interface DiscoveredVendor {
  vendor_id: string;
  business_name: string;
  slug: string;
  track: string;
  logo_url: string | null;
  cover_url: string | null;
  is_open: boolean;
  is_device_online: boolean;
  avg_prep_minutes: number;
  rating_avg: number;
  rating_count: number;
  distance_meters: number;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization'
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS }
  });
}

function scoreVendor(v: DiscoveredVendor, orderedVendorIds: Set<string>): number {
  const distKm = v.distance_meters / 1000;
  const sDist = Math.exp(-distKm / 3.5);
  const m = 10;
  const c = 4.2;
  const sRating = ((v.rating_count * Number(v.rating_avg) + m * c) / (v.rating_count + m)) / 5.0;
  const sSla = 0.6 * (1 - Math.min(v.avg_prep_minutes, 60) / 60) + 0.4 * 0.92;
  const sAffinity = orderedVendorIds.has(v.vendor_id) ? 1.0 : 0.35;
  const sCtx = 0.7;
  const sVal = 0.5;
  const sExp = v.rating_count < 20 ? 0.08 : 0.0;
  return 0.25 * sDist + 0.25 * sRating + 0.2 * sSla + 0.15 * sAffinity + 0.08 * sCtx + 0.07 * sVal + sExp;
}

export default {
  async fetch(request: Request, env: BrainEnv): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    try {
      if (url.pathname === '/health') {
        return json({ service: 'undal-brain-api', status: 'ok' });
      }

      if (url.pathname === '/v1/rank/feed' && request.method === 'GET') {
        const lat = Number(url.searchParams.get('lat'));
        const lng = Number(url.searchParams.get('lng'));
        const customerId = url.searchParams.get('customer_id');
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return json({ error: 'lat and lng are required' }, 400);
        }

        const discovered = await db.rpc<DiscoveredVendor[]>('discover_vendors_in_zone', {
          p_lat: lat,
          p_lng: lng,
          p_max_radius_meters: 10000
        });

        const orderedSet = new Set<string>();
        if (customerId) {
          const past = await db.select<{ vendor_id: string }>(
            'orders',
            `customer_id=eq.${customerId}&status=eq.DELIVERED&select=vendor_id&limit=50`
          );
          past.forEach((p) => orderedSet.add(p.vendor_id));
        }

        const openNow = discovered
          .filter((v) => v.is_open && v.is_device_online)
          .map((v) => ({ ...v, ai_score: Number(scoreVendor(v, orderedSet).toFixed(4)) }))
          .sort((a, b) => b.ai_score - a.ai_score);

        const closed = discovered.filter((v) => !(v.is_open && v.is_device_online));

        return json({
          ranked_open_vendors: openNow,
          order_again: openNow.filter((v) => orderedSet.has(v.vendor_id)).slice(0, 10),
          try_new: openNow.filter((v) => !orderedSet.has(v.vendor_id)).slice(0, 10),
          currently_closed: closed
        });
      }

      if (url.pathname === '/v1/predict/prep-time' && request.method === 'POST') {
        const body = (await request.json()) as {
          vendor_hist_minutes: number;
          active_vendor_orders: number;
          item_count: number;
          weather?: WeatherCondition;
        };
        const prepMinutes = predictPrepMinutes(
          body.vendor_hist_minutes ?? 20,
          body.active_vendor_orders ?? 0,
          body.item_count ?? 1,
          body.weather ?? 'clear'
        );
        return json({ predicted_prep_minutes: prepMinutes, max_allowed_minutes: 200 });
      }

      return json({ error: 'Not Found' }, 404);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Internal Error' }, 500);
    }
  }
};
