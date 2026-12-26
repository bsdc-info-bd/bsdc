#!/usr/bin/env node
/* global document, innerWidth, localStorage */
/** Real composer and comment-permalink routes with mocked PostgREST responses. */
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright-core';
import bundled from '@sparticuz/chromium';
import { createServer } from 'vite';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(process.env.BROWSER_REPORT_DIR ?? join(root, '.browser-evidence'));
await mkdir(output, { recursive: true });
const require = createRequire(import.meta.url);
let libraryPath = process.env.LD_LIBRARY_PATH ?? '';
let extractedLibraries = null;
if (!process.env.CHROMIUM_EXECUTABLE_PATH && process.platform === 'linux') {
  const bin = resolve(dirname(require.resolve('@sparticuz/chromium')), '../bin');
  extractedLibraries = await mkdtemp(join(tmpdir(), 'bsdc-composer-browser-libs-'));
  const tar = join(extractedLibraries, 'libs.tar');
  await writeFile(tar, brotliDecompressSync(await readFile(join(bin, 'al2023.tar.br'))));
  assert.equal(spawnSync('tar', ['-xf', tar, '-C', extractedLibraries]).status, 0);
  libraryPath = `${join(extractedLibraries, 'lib')}:${libraryPath}`;
}

process.env.VITE_FB_API_KEY = '';
process.env.VITE_FB_PROJECT_ID = '';
process.env.VITE_SUPABASE_URL = 'https://browser-api.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'browser-test-public-key';
const server = await createServer({
  root,
  server: { host: '0.0.0.0', port: 0, strictPort: false, allowedHosts: true },
  logLevel: 'error',
});
await server.listen();
const origin = `http://localhost:${server.httpServer.address().port}`;
const postId = '20000000-0000-4000-8000-000000000001';
const rootId = '10000000-0000-4000-8000-000000000001';
const deepId = '10000000-0000-4000-8000-000000000002';
const profile = {
  uid: 'browser-alice',
  username: 'alice',
  display_name: 'Alice',
  avatar_url: '',
  verified_until: null,
};
const post = {
  id: postId,
  author_uid: profile.uid,
  kind: 'post',
  status: 'published',
  visibility: 'public',
  slug: 'browser-post',
  title: 'Browser discussion',
  body: 'A post used by the real permalink component.',
  excerpt: 'A post used by the real permalink component.',
  cover_url: '',
  language: 'en',
  code: '',
  code_language: '',
  reading_time: 1,
  views_count: 1,
  likes_count: 0,
  comments_count: 2,
  is_pinned: false,
  is_sensitive: false,
  allow_comments: true,
  channel_id: null,
  published_at: '2026-01-01T00:00:00.000Z',
  edited_at: null,
  deleted_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  profiles: profile,
  channels: null,
  post_tags: [],
  poll_options: [],
  post_media: [],
};
function comment(id, body, parentId = null, depth = 0) {
  return {
    id,
    post_id: postId,
    author_uid: profile.uid,
    parent_id: parentId,
    root_id: parentId ?? null,
    depth,
    body,
    status: 'published',
    likes_count: 0,
    replies_count: 0,
    is_answer: false,
    edited_at: null,
    deleted_at: null,
    created_at: '2026-01-02T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    image_url: '',
    image_thumb_url: '',
    image_alt: '',
    image_width: null,
    image_height: null,
    profiles: profile,
  };
}
const rootComment = comment(rootId, 'Root discussion');
// Deliberately absent from the thread response: only the direct permalink
// query can resolve this row, just as it can beyond a 500-row display window.
const deepComment = comment(deepId, 'Deep permalink body', rootId, 1);
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'content-type': 'application/json',
};
let activePage;
let browser;
async function routeHandler(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.hostname !== 'browser-api.invalid') return route.continue();
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  let body = [];
  if (url.pathname === '/rest/v1/posts') {
    body = post;
  } else if (url.pathname === '/rest/v1/comments') {
    const id = url.searchParams.get('id');
    body = id?.startsWith('eq.') ? deepComment : [rootComment];
  } else if (url.pathname === '/rest/v1/comment_reactions') {
    const id = url.searchParams.get('comment_id');
    body = id?.startsWith('eq.') ? null : [];
  }
  return route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
}
async function check(name, fn) {
  await fn();
  console.log(`PASS ${name}`);
}
try {
  for (const [name, options] of [
    ['desktop', { viewport: { width: 1280, height: 900 } }],
    ['Pixel 7', devices['Pixel 7']],
  ]) {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH ?? (await bundled.executablePath()),
      args: bundled.args.filter(
        (arg) =>
          !arg.includes('disable-web-security') &&
          !arg.includes('allow-running-insecure-content') &&
          !arg.includes('disable-site-isolation-trials'),
      ),
      env: { ...process.env, LD_LIBRARY_PATH: libraryPath },
      headless: true,
    });
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    await context.addInitScript(() => {
      if (!localStorage.getItem('bsdc.language')) localStorage.setItem('bsdc.language', 'en');
    });
    await context.route('**/*', routeHandler);
    const page = await context.newPage();
    activePage = page;
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(`${origin}/scripts/browser/fixtures/composer-permalink.html?path=/compose`, {
      waitUntil: 'domcontentloaded',
    });
    const title = page.locator('#compose-title');
    await title.waitFor({ timeout: 20000 });
    await check(
      `${name}: composer suggests real draft tags and adds one without duplication`,
      async () => {
        await title.fill('A Kotlin and Supabase discussion');
        await page
          .getByLabel('Body', { exact: true })
          .fill('Shipping #Compose with Kotlin and Supabase Postgres');
        const android = page.getByRole('button', { name: '#android', exact: true });
        await android.waitFor({ timeout: 10000 });
        await android.click();
        await page.getByRole('button', { name: 'Close: android', exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: '#android', exact: true }).count(), 0);
        assert.equal(
          await page.locator('#compose-title').inputValue(),
          'A Kotlin and Supabase discussion',
        );
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'composer must not overflow horizontally',
        );
      },
    );

    await page.screenshot({
      path: join(output, `composer-${name.replaceAll(' ', '-')}.png`),
      fullPage: true,
    });

    await page.goto(
      `${origin}/scripts/browser/fixtures/composer-permalink.html?path=/p/browser-post/comments/${deepId}`,
      { waitUntil: 'domcontentloaded' },
    );
    const focused = page.locator(`#comment-${deepId}`);
    await focused.waitFor({ timeout: 20000 });
    await check(
      `${name}: deep permalink renders, focuses, and emits comment metadata`,
      async () => {
        await focused.getByText('Deep permalink body', { exact: true }).waitFor();
        assert.equal(await focused.getAttribute('tabindex'), '-1');
        const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
        assert.equal(canonical, `https://www.bsdc.info.bd/p/browser-post/comments/${deepId}`);
        const jsonLd = (
          await page.locator('script[type="application/ld+json"]').allTextContents()
        ).join('\n');
        assert(jsonLd.includes('"@type":"Comment"'), 'permalink must emit Comment JSON-LD');
        assert(jsonLd.includes(deepId), 'Comment JSON-LD must identify the permalink');
        assert.equal(
          await page.getByText('This comment is not available', { exact: true }).count(),
          0,
        );
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'permalink must not overflow horizontally',
        );
      },
    );
    await check(`${name}: no uncaught browser exceptions`, async () =>
      assert.deepEqual(errors, []),
    );
    await page.screenshot({
      path: join(output, `composer-permalink-${name.replaceAll(' ', '-')}.png`),
      fullPage: true,
    });

    // Closing a discussion must not hide the selected comment or leave a new
    // reply path on its permalink. The unit regression covers the live prop
    // transition; this covers the actual PostPage route with a closed post.
    post.allow_comments = false;
    await page.goto(
      `${origin}/scripts/browser/fixtures/composer-permalink.html?path=/p/browser-post/comments/${deepId}`,
      { waitUntil: 'domcontentloaded' },
    );
    await focused.waitFor({ timeout: 20000 });
    await check(`${name}: closed permalink keeps the comment but not the reply composer`, async () => {
      await page.getByText('Comments are closed on this post.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Reply', exact: true }).count(), 0);
      assert.equal(await page.getByRole('textbox', { name: 'Write a reply' }).count(), 0);
      assert(
        await focused.getByText('Deep permalink body', { exact: true }).isVisible(),
        'the selected comment must remain readable',
      );
    });
    post.allow_comments = true;

    await context.close();
    await browser.close();
    browser = undefined;
  }
  console.log(
    'Composer/permalink smoke uses mocked providers; it does not prove live Supabase or Android rendering.',
  );
} catch (error) {
  if (activePage) {
    await activePage
      .screenshot({ path: join(output, 'composer-permalink-failure.png'), fullPage: true })
      .catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
  if (extractedLibraries !== null) await rm(extractedLibraries, { recursive: true, force: true });
}
