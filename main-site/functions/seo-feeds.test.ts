import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as rssGet } from './rss.xml';
import { onRequestGet as sitemapIndexGet } from './sitemap.xml';
import { onRequestGet as sitemapFileGet } from './sitemaps/[file]';

const env = {
  SUPABASE_URL: 'https://db.example',
  SUPABASE_ANON_KEY: 'sb_publishable_test_key',
  SITE_URL: 'https://site.example',
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('detailed RSS edge feed', () => {
  it('renders full content, author, categories, comments and media from the RPC', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json([
        {
          slug: 'hello-world',
          title: 'Hello & welcome',
          excerpt: 'A summary',
          body: 'The complete body',
          cover_url: 'https://img.example/cover.jpg',
          published_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T00:00:00Z',
          language: 'en',
          author_name: 'A & B',
          author_username: 'ab',
          tags: ['react', 'typescript'],
          comments_count: 2,
        },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await rssGet({
      request: new Request('https://site.example/rss.xml'),
      env,
    } as Parameters<typeof rssGet>[0]);
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(xml).toContain('<content:encoded>The complete body</content:encoded>');
    expect(xml).toContain('<dc:creator>A &amp; B</dc:creator>');
    expect(xml).toContain('<category>react</category>');
    expect(xml).toContain('<comments>https://site.example/p/hello-world#comments</comments>');
    expect(xml).toContain('media:content url="https://img.example/cover.jpg"');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/rest/v1/rpc/rss_posts'),
      expect.anything(),
    );
  });

  it('keeps a tag-filtered feed when the detailed RPC is not deployed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'missing function' }, 404))
      .mockResolvedValueOnce(
        json([
          {
            slug: 'legacy-post',
            title: 'Legacy post',
            excerpt: 'Legacy summary',
            published_at: '2026-12-25T00:00:00Z',
            updated_at: '2026-12-25T00:00:00Z',
            post_tags: [{ tag_slug: 'react' }],
          },
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const response = await rssGet({
      request: new Request('https://site.example/rss.xml?tag=react'),
      env,
    } as Parameters<typeof rssGet>[0]);
    const xml = await response.text();
    const legacyUrl = String(fetchMock.mock.calls[1]?.[0]);

    expect(legacyUrl).toContain('post_tags!inner(tag_slug)');
    expect(legacyUrl).toContain('post_tags.tag_slug=eq.react');
    expect(xml).toContain('<title>#react — BSDC DEVELOPER COMMUNITY</title>');
    expect(xml).toContain('<link>https://site.example/p/legacy-post</link>');
    expect(xml).toContain('<category>react</category>');
  });
});

describe('tag sitemap compatibility', () => {
  it('retains the old tag section when the dedicated section RPC is unavailable', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rpc/sitemap_sections')) {
        return Promise.resolve(
          json([
            { section: 'posts', urls: 1, pages: 1, lastmod: null },
            { section: 'tags', urls: 1, pages: 1, lastmod: null },
          ]),
        );
      }
      if (url.includes('/rpc/comment_sitemap_sections')) return Promise.resolve(json([]));
      if (url.includes('/rpc/tag_sitemap_sections')) {
        return Promise.resolve(json({ message: 'missing function' }, 404));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await sitemapIndexGet({
      request: new Request('https://site.example/sitemap.xml'),
      env,
    } as Parameters<typeof sitemapIndexGet>[0]);
    const xml = await response.text();

    expect(xml).toContain('https://site.example/sitemaps/tags-1.xml');
    expect(xml.match(/sitemaps\/tags-1\.xml/g)).toHaveLength(1);
  });

  it('falls back to the old tag URL query for an individual sitemap file', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'missing function' }, 404))
      .mockResolvedValueOnce(
        json([{ loc: '/tag/react', lastmod: null, changefreq: 'weekly', priority: 0.4 }]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const response = await sitemapFileGet({
      request: new Request('https://site.example/sitemaps/tags-1.xml'),
      env,
      params: { file: 'tags-1.xml' },
    } as Parameters<typeof sitemapFileGet>[0]);
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(xml).toContain('<loc>https://site.example/tag/react</loc>');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('/rest/v1/rpc/sitemap_urls');
  });
});
