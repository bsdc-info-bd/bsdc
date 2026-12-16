import { WORKER_ORIGINS } from '@undal/shared-config';

const uuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const storePath = new RegExp(`^/api/v1/stores/${uuid}/page$`);

/** A narrowly scoped public read proxy: never forwards cookies, bearer tokens or arbitrary URLs. */
export async function proxyCatalog(request: Request, send: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  if (path !== '/api/v1/categories' && path !== '/api/v1/stores' && !storePath.test(path)) {
    return new Response('Not found', { status: 404 });
  }
  const permitted = path === '/api/v1/stores' ? new Set(['categoryId', 'limit', 'offset']) : new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (!permitted.has(key) || url.searchParams.getAll(key).length !== 1) {
      return new Response('Invalid query', { status: 400 });
    }
  }
  const category = url.searchParams.get('categoryId');
  if (category && !/^(?:[a-z0-9]+(?:-[a-z0-9]+)*|[0-9a-f-]{36})$/.test(category)) {
    return new Response('Invalid category', { status: 400 });
  }
  for (const [name, max] of [['limit', 100], ['offset', 10000]] as const) {
    const raw = url.searchParams.get(name);
    if (raw !== null && (!/^\d+$/.test(raw) || Number(raw) > max || (name === 'limit' && Number(raw) < 1))) {
      return new Response('Invalid page', { status: 400 });
    }
  }
  const upstream = `${WORKER_ORIGINS.core}${path.slice(4)}${url.search}`;
  try {
    const response = await send(upstream, {
      method: 'GET', headers: { Accept: 'application/json' }, redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return new Response('Catalog unavailable', { status: response.status === 404 ? 404 : 502 });
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      return new Response('Catalog unavailable', { status: 502 });
    }
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > 1_000_000) return new Response('Catalog unavailable', { status: 502 });
    if (!response.body) return new Response('Catalog unavailable', { status: 502 });
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 1_000_000) {
        await reader.cancel();
        return new Response('Catalog unavailable', { status: 502 });
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    JSON.parse(text);
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return new Response('Catalog unavailable', { status: 502 });
  }
}
