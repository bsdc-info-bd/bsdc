import { WORKER_ORIGINS } from '../../../../packages/shared-config/src/constants';
import { TowerSchema } from './contracts';

const allowed = new Set(['/api/admin/rbac', '/api/admin/me', '/api/admin/overview', '/api/admin/tower']);
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (message: string, status: number) => new Response(message, { status, headers });

/** Forward only explicitly allowed authenticated reads. Never forward cookies or redirects. */
export async function proxyAdmin(request: Request, send: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const mfa = url.pathname === '/api/admin/mfa/verify';
  if (request.method !== (mfa ? 'POST' : 'GET')) return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: mfa ? 'POST' : 'GET' } });
  if (!mfa && !allowed.has(url.pathname)) return fail('Not found', 404);
  if (url.search) return fail('Invalid query', 400);
  const authorization = request.headers.get('Authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{1,8192}$/.test(authorization)) return fail('Authentication required', 401);
  let body: string | undefined;
  if (mfa) {
    if (request.headers.get('origin') !== url.origin) return fail('Origin refused', 403);
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return fail('Invalid request', 400);
    if (Number(request.headers.get('content-length') ?? 0) > 256 || !request.body) return fail('Invalid request', 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 256) { await reader.cancel(); return fail('Invalid request', 400); }
        chunks.push(part.value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1 || !('code' in parsed) || typeof parsed.code !== 'string' || !/^\d{6}$/.test(parsed.code)) return fail('Invalid request', 400);
      body = JSON.stringify({ code: parsed.code });
    } catch { return fail('Invalid request', 400); }
  }
  try {
    const upstream = await send(`${WORKER_ORIGINS.admin}/v1/admin/${mfa ? 'mfa/verify' : url.pathname.split('/').at(-1)}`, {
      method: mfa ? 'POST' : 'GET', headers: { Accept: 'application/json', Authorization: authorization, ...(mfa ? { 'Content-Type': 'application/json' } : {}) }, body,
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) return fail('Request refused', upstream.status === 401 || upstream.status === 403 || (mfa && upstream.status === 400) ? upstream.status : 502);
    if (!upstream.headers.get('content-type')?.toLowerCase().includes('application/json') || !upstream.body) return fail('Invalid response', 502);
    if (Number(upstream.headers.get('content-length') ?? 0) > 1_000_000) return fail('Invalid response', 502);
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 1_000_000) { await reader.cancel(); return fail('Invalid response', 502); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(text);
    // Strip sensitive fields at the server boundary, not merely in the component.
    const payload = url.pathname === '/api/admin/tower' ? JSON.stringify(TowerSchema.parse(parsed)) : text;
    return new Response(payload, { status: 200, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  } catch {
    return fail('Service unavailable', 502);
  }
}
