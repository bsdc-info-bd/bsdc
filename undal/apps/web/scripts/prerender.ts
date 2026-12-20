import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { App } from '../src/App';

const dist = join(process.cwd(), 'dist');
const template = readFileSync(join(dist, 'index.html'), 'utf8');
const entries = [
  { path: '/', file: 'index.html', lang: 'bn' },
  { path: '/en/', file: 'en/index.html', lang: 'en' },
  { path: '/store/', file: 'store/index.html', lang: 'bn' },
  { path: '/en/store/', file: 'en/store/index.html', lang: 'en' },
];
for (const entry of entries) {
  const markup = renderToString(createElement(App, { path: entry.path }));
  if (!markup.includes('<main')) throw new Error(`Empty render for ${entry.path}`);
  const html = template.replace('lang="bn"', `lang="${entry.lang}"`).replace('<div id="root"></div>', `<div id="root" data-prerender-path="${entry.path}">${markup}</div>`);
  if (!html.includes('data-prerender-path=') || !html.includes(markup)) throw new Error(`Failed to render ${entry.path}`);
  const output = join(dist, entry.file);
  mkdirSync(join(output, '..'), { recursive: true });
  writeFileSync(output, html);
}
// No indexing until the new app achieves SEO parity with the existing site.
writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
writeFileSync(join(dist, '_redirects'), '/store/* /store/index.html 200\n/en/store/* /en/store/index.html 200\n');
console.log(`Prerendered ${entries.length} pages; indexing disabled pending parity.`);
