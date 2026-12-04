/**
 * Undal Worker #1: core.api.undal.bsdc.info.bd
 * Auth session verification, user/vendor/rider onboarding, KYC submissions,
 * 104-cuisine taxonomy, menu CRUD, ImgBB public upload proxy & PostGIS discovery.
 */
import { verifyFirebaseIdToken, UndalSupabaseClient } from '@undal/shared-auth';

export interface CoreEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  FIREBASE_PROJECT_ID: string;
  IMGBB_API_KEY: string;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization'
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  });
}

async function authenticate(request: Request, env: CoreEnv) {
  const auth = request.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) throw new Error('UNAUTHORIZED');
  return verifyFirebaseIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID);
}

export default {
  async fetch(request: Request, env: CoreEnv): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    try {
      if (url.pathname === '/health') {
        return json({ service: 'undal-core-api', status: 'ok', timestamp: new Date().toISOString() });
      }

      if (url.pathname === '/v1/cuisines' && request.method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const rows = await db.select<{ id: number; slug: string; name: string; parent_category: string }>(
          'cuisines',
          'select=id,slug,name,parent_category&order=sort_order.asc'
        );
        const filtered = q
          ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.parent_category.toLowerCase().includes(q))
          : rows;
        return json({ cuisines: filtered });
      }

      if (url.pathname === '/v1/discovery/vendors' && request.method === 'GET') {
        const lat = Number(url.searchParams.get('lat'));
        const lng = Number(url.searchParams.get('lng'));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return json({ error: 'Valid lat and lng query parameters are required' }, 400);
        }
        const zone = await db.rpc<unknown[]>('find_zone_for_point', { p_lat: lat, p_lng: lng });
        const vendors = await db.rpc<unknown[]>('discover_vendors_in_zone', {
          p_lat: lat,
          p_lng: lng,
          p_max_radius_meters: 10000
        });
        return json({ zone: zone[0] ?? null, vendors });
      }

      if (url.pathname === '/v1/auth/sync-profile' && request.method === 'POST') {
        const claims = await authenticate(request, env);
        const body = (await request.json()) as {
          full_name: string;
          phone?: string;
          default_address?: string;
          lat?: number;
          lng?: number;
          fcm_token?: string;
          fcm_platform?: 'android' | 'web';
        };
        const existing = await db.select<{ id: string }>('users', `firebase_uid=eq.${claims.sub}&select=id`);
        const locationWkt =
          Number.isFinite(body.lat) && Number.isFinite(body.lng) ? `POINT(${body.lng} ${body.lat})` : undefined;
        if (existing.length === 0) {
          const created = await db.insert('users', {
            firebase_uid: claims.sub,
            email: claims.email ?? null,
            phone: body.phone ?? null,
            full_name: body.full_name,
            default_address: body.default_address ?? null,
            default_location: locationWkt,
            fcm_token: body.fcm_token ?? null,
            fcm_platform: body.fcm_platform ?? 'web'
          });
          return json({ user: created[0] }, 201);
        }
        const updated = await db.update('users', `firebase_uid=eq.${claims.sub}`, {
          full_name: body.full_name,
          phone: body.phone,
          default_address: body.default_address,
          default_location: locationWkt,
          fcm_token: body.fcm_token,
          updated_at: new Date().toISOString()
        });
        return json({ user: updated[0] });
      }

      if (url.pathname === '/v1/vendors/onboard' && request.method === 'POST') {
        const claims = await authenticate(request, env);
        const users = await db.select<{ id: string }>('users', `firebase_uid=eq.${claims.sub}&select=id`);
        if (!users[0]) return json({ error: 'User profile not synced' }, 404);
        const body = (await request.json()) as Record<string, unknown>;
        const track = body.track === 'HOME_KITCHEN' ? 'HOME_KITCHEN' : 'RESTAURANT';
        const inserted = await db.insert('vendors', {
          owner_user_id: users[0].id,
          track,
          business_name: body.business_name,
          slug: body.slug,
          owner_legal_name: body.owner_legal_name,
          contact_phone: body.contact_phone,
          contact_email: body.contact_email,
          address_text: body.address_text,
          location: `POINT(${Number(body.lng)} ${Number(body.lat)})`,
          zone_id: body.zone_id,
          allow_pickup: track === 'HOME_KITCHEN' ? false : Boolean(body.allow_pickup ?? true),
          allow_preorder: false,
          kyc_status: 'SUBMITTED'
        });
        return json({ vendor: inserted[0] }, 201);
      }

      if (url.pathname === '/v1/riders/onboard' && request.method === 'POST') {
        const claims = await authenticate(request, env);
        const users = await db.select<{ id: string }>('users', `firebase_uid=eq.${claims.sub}&select=id`);
        if (!users[0]) return json({ error: 'User profile not synced' }, 404);
        const body = (await request.json()) as Record<string, unknown>;
        const inserted = await db.insert('riders', {
          user_id: users[0].id,
          vehicle_type: body.vehicle_type,
          date_of_birth: body.date_of_birth,
          zone_id: body.zone_id,
          bicycle_photo_url: body.bicycle_photo_url ?? null,
          payout_method: body.payout_method ?? 'BKASH',
          payout_account_name: body.payout_account_name,
          payout_account_number: body.payout_account_number,
          kyc_status: 'SUBMITTED'
        });
        return json({ rider: inserted[0] }, 201);
      }

      if (url.pathname === '/v1/media/imgbb' && request.method === 'POST') {
        await authenticate(request, env);
        const body = (await request.json()) as { imageBase64: string };
        const form = new FormData();
        form.append('image', body.imageBase64);
        const res = await fetch(`https://api.imgbb.com/1/upload?key=${env.IMGBB_API_KEY}`, {
          method: 'POST',
          body: form
        });
        const imgbb = (await res.json()) as { success: boolean; data?: { url: string; display_url: string } };
        if (!res.ok || !imgbb.success) return json({ error: 'ImgBB upload failed' }, 502);
        return json({ url: imgbb.data?.display_url ?? imgbb.data?.url });
      }

      return json({ error: 'Not Found' }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal Error';
      return json({ error: msg }, msg === 'UNAUTHORIZED' ? 401 : 500);
    }
  }
};
