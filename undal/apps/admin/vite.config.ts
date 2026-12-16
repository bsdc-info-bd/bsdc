import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { proxyAdmin } from './src/lib/proxy';
import type { IncomingMessage } from 'node:http';

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk as Uint8Array);
    size += bytes.byteLength;
    if (size > 256) return 'x'.repeat(257);
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// The preview uses the same allowlist as Pages, not a general-purpose admin proxy.
export default defineConfig({
  plugins: [react(), {
    name: 'restricted-admin-read-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) { next(); return; }
        const origin = req.headers.origin;
        let base = 'http://vite.invalid';
        try { if (origin && new URL(origin).host === req.headers.host) base = origin; } catch { /* reject malformed origin in proxy */ }
        const input = new Request(new URL(req.url, base), {
          method: req.method ?? 'GET',
          headers: { ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}), ...(req.headers.origin ? { Origin: req.headers.origin } : {}), ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] } : {}) },
          ...(req.method === 'POST' ? { body: await readBody(req) } : {}),
        });
        const result = await proxyAdmin(input);
        res.statusCode = result.status;
        result.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  }],
  server: { host: '0.0.0.0', allowedHosts: true },
});
