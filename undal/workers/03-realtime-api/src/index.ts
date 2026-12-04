/**
 * Undal Worker #3: realtime.api.undal.bsdc.info.bd
 * 2-Second Online Presence Heartbeat, Instant Offline Flip,
 * 2-Minute Vendor-Unreachable Auto-Cancel Watchdog & SSE Live Stream.
 */
import { UndalSupabaseClient } from '@undal/shared-auth';

export interface D1DatabaseLike {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

export interface RealtimeEnv {
  UNDAL_D1: D1DatabaseLike;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

const HEARTBEAT_TIMEOUT_MS = 2000;
const WATCHDOG_TIMEOUT_MS = 120_000;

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

export default {
  async fetch(request: Request, env: RealtimeEnv): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    try {
      if (url.pathname === '/health') {
        return json({ service: 'undal-realtime-api', status: 'ok', heartbeat_timeout_ms: HEARTBEAT_TIMEOUT_MS });
      }

      if (url.pathname === '/v1/presence/heartbeat' && request.method === 'POST') {
        const body = (await request.json()) as { actor_id: string; actor_type: 'VENDOR' | 'RIDER'; zone_id: string };
        const now = Date.now();
        await env.UNDAL_D1.prepare(
          `INSERT INTO presence_heartbeats (actor_id, actor_type, zone_id, last_ping_ms, status)
           VALUES (?, ?, ?, ?, 'ONLINE')
           ON CONFLICT(actor_id) DO UPDATE SET last_ping_ms = excluded.last_ping_ms, status = 'ONLINE'`
        ).bind(body.actor_id, body.actor_type, body.zone_id, now).run();
        return json({ status: 'ONLINE', server_ms: now });
      }

      if (url.pathname === '/v1/presence/sweep' && request.method === 'POST') {
        const cutoff = Date.now() - HEARTBEAT_TIMEOUT_MS;
        const stale = await env.UNDAL_D1.prepare(
          `SELECT actor_id, actor_type FROM presence_heartbeats WHERE status = 'ONLINE' AND last_ping_ms < ?`
        ).bind(cutoff).all<{ actor_id: string; actor_type: 'VENDOR' | 'RIDER' }>();

        for (const row of stale.results) {
          await env.UNDAL_D1.prepare(`UPDATE presence_heartbeats SET status = 'OFFLINE' WHERE actor_id = ?`)
            .bind(row.actor_id).run();
          if (row.actor_type === 'VENDOR') {
            await db.update('vendors', `id=eq.${row.actor_id}`, { is_device_online: false });
          } else {
            await db.update('riders', `id=eq.${row.actor_id}`, { is_online: false });
            await env.UNDAL_D1.prepare(`DELETE FROM rider_live_channels WHERE rider_id = ?`)
              .bind(row.actor_id).run();
          }
        }
        return json({ flipped_offline: stale.results.length });
      }

      if (url.pathname === '/v1/watchdog/register' && request.method === 'POST') {
        const body = (await request.json()) as { order_id: string; vendor_id: string };
        const now = Date.now();
        await env.UNDAL_D1.prepare(
          `INSERT OR REPLACE INTO order_reachability_watchdogs
           (order_id, vendor_id, created_at_ms, deadline_at_ms, fcm_attempts, resolved)
           VALUES (?, ?, ?, ?, 1, 0)`
        ).bind(body.order_id, body.vendor_id, now, now + WATCHDOG_TIMEOUT_MS).run();
        return json({ registered: true, deadline_at_ms: now + WATCHDOG_TIMEOUT_MS }, 201);
      }

      if (url.pathname === '/v1/watchdog/sweep' && request.method === 'POST') {
        const now = Date.now();
        const expired = await env.UNDAL_D1.prepare(
          `SELECT order_id, vendor_id FROM order_reachability_watchdogs WHERE resolved = 0 AND deadline_at_ms <= ?`
        ).bind(now).all<{ order_id: string; vendor_id: string }>();

        for (const row of expired.results) {
          await db.update('orders', `id=eq.${row.order_id}&status=eq.PENDING`, {
            status: 'CANCELLED',
            cancel_reason: 'VENDOR_DEVICE_UNREACHABLE',
            cancelled_at: new Date().toISOString()
          });
          await db.update('vendors', `id=eq.${row.vendor_id}`, { is_device_online: false });
          await env.UNDAL_D1.prepare(`DELETE FROM order_reachability_watchdogs WHERE order_id = ?`)
            .bind(row.order_id).run();
        }
        return json({ auto_cancelled_count: expired.results.length });
      }

      return json({ error: 'Not Found' }, 404);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Internal Error' }, 500);
    }
  }
};
