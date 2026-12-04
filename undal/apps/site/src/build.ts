/**
 * Writes the prerendered site to `dist/`.
 *
 * Kept separate from `pages.ts` so the page builders are importable by tests
 * without touching the filesystem.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PUBLIC_ORIGIN, WORKER_ORIGINS } from '@undal/shared-config';
import { LOCALES } from '@undal/shared-ui';
import { NOT_FOUND, SITE_CSS, page } from './pages.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, '..', 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'en'), { recursive: true });

writeFileSync(join(dist, 'index.html'), page({ locale: 'bn' }));
writeFileSync(join(dist, 'en', 'index.html'), page({ locale: 'en' }));
writeFileSync(join(dist, '404.html'), NOT_FOUND('bn'));
writeFileSync(join(dist, 'site.css'), SITE_CSS);

// The token file is copied verbatim: one source of truth for the palette.
// `here` is `apps/site/src/`; up three levels reaches the `undal/` root.
const tokens = readFileSync(
  fileURLToPath(new URL('../../../packages/shared-ui/src/tokens.css', import.meta.url)),
  'utf8',
);
writeFileSync(join(dist, 'tokens.css'), tokens);

writeFileSync(
  join(dist, 'robots.txt'),
  ['User-agent: *', 'Allow: /', 'Disallow: /api/', `Sitemap: ${PUBLIC_ORIGIN}/sitemap.xml`, ''].join('\n'),
);

writeFileSync(
  join(dist, 'sitemap.xml'),
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${PUBLIC_ORIGIN}/</loc></url>`,
    `  <url><loc>${PUBLIC_ORIGIN}/en/</loc></url>`,
    '</urlset>',
    '',
  ].join('\n'),
);

// Cloudflare Pages reads `_headers`. The site is static, so the only things that
// need stating are that nothing may be sniffed, framed, or fetched from a third
// party — the visitor's location is never sent to anyone but `core`.
writeFileSync(
  join(dist, '_headers'),
  [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: geolocation=(self), camera=(), microphone=()',
    `  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ${WORKER_ORIGINS.core}`,
    '',
  ].join('\n'),
);

console.log(`site: built ${LOCALES.length} locales into ${dist}`);
