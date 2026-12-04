/**
 * BSDC Infrastructure Upgrade Worker #11: edge-router.api.bsdc.info.bd
 * Smart Edge Request Router, Sliding-Window Rate Limiter & Dynamic Domain Proxy.
 */

export interface EdgeRouterEnv {
  UNDAL_BASE_DOMAIN: string;
  BSDC_BASE_DOMAIN: string;
}

const ipBuckets = new Map<string, { count: number; resetAtMs: number }>();
const RATE_LIMIT_PER_MIN = 180;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = ipBuckets.get(ip);
  if (!bucket || now > bucket.resetAtMs) {
    ipBuckets.set(ip, { count: 1, resetAtMs: now + 60_000 });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_PER_MIN) return false;
  bucket.count += 1;
  return true;
}

function resolveUpstream(pathname: string, env: EdgeRouterEnv): { host: string; restPath: string } | null {
  const u = env.UNDAL_BASE_DOMAIN || 'undal.bsdc.info.bd';
  const b = env.BSDC_BASE_DOMAIN || 'bsdc.info.bd';
  const routes: Array<[string, string]> = [
    ['/core/', `core.api.${u}`],
    ['/brain/', `brain.api.${u}`],
    ['/realtime/', `realtime.api.${u}`],
    ['/notifications/', `notifications.api.${u}`],
    ['/dispatch/', `dispatch.api.${u}`],
    ['/tracking/', `tracking.api.${u}`],
    ['/orders/', `hybrid-core.api.${u}`],
    ['/admin/', `admin.api.${u}`],
    ['/ai/', `advanced-brain-ai.api.${b}`],
    ['/hybrid/', `hybrid.api.${u}`]
  ];
  for (const [prefix, host] of routes) {
    if (pathname.startsWith(prefix)) {
      return { host, restPath: '/' + pathname.slice(prefix.length) };
    }
  }
  return null;
}

export default {
  async fetch(request: Request, env: EdgeRouterEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ service: 'bsdc-edge-router', status: 'ok', domain: env.UNDAL_BASE_DOMAIN });
    }

    const ip = request.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
    if (!checkRateLimit(ip)) {
      return Response.json({ error: 'RATE_LIMIT_EXCEEDED' }, { status: 429 });
    }

    const target = resolveUpstream(url.pathname, env);
    if (!target) {
      return Response.json({ error: 'UNKNOWN_SERVICE_ROUTE' }, { status: 404 });
    }

    const upstreamUrl = `https://${target.host}${target.restPath}${url.search}`;
    const proxied = new Request(upstreamUrl, request);
    const response = await fetch(proxied);
    const out = new Response(response.body, response);
    out.headers.set('X-BSDC-Edge-Router', target.host);
    return out;
  }
};
