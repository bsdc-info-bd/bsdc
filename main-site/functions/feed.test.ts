import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from './feed.json';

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

describe('JSON Feed endpoint', () => {
  it('publishes the shared public-post rows as JSON Feed 1.1', async () => {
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
          author_name: 'Ada',
          author_username: 'ada',
          tags: ['react', 'typescript'],
          comments_count: 2,
        },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await onRequestGet({
      request: new Request('https://site.example/feed.json'),
      env,
    } as Parameters<typeof onRequestGet>[0]);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/feed+json');

    const feed = (await response.json()) as {
      version: string;
      title: string;
      items: Record<string, unknown>[];
    };
    expect(feed.version).toBe('https://jsonfeed.org/version/1.1');
    expect(feed.items[0]?.['id']).toBe('https://site.example/p/hello-world');
    expect(feed.items[0]?.['title']).toBe('Hello & welcome');
    expect(feed.items[0]?.['content_text']).toBe('The complete body');
    expect(feed.items[0]?.['tags']).toEqual(['react', 'typescript']);
    const authors = feed.items[0]?.['authors'] as Record<string, unknown>[];
    expect(authors[0]?.['url']).toBe('https://site.example/@ada');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/rest/v1/rpc/rss_posts');
  });

  it('rejects an invalid tag instead of querying with it', async () => {
    const response = await onRequestGet({
      request: new Request('https://site.example/feed.json?tag=Not+A+Tag!'),
      env,
    } as Parameters<typeof onRequestGet>[0]);
    expect(response.status).toBe(400);
  });
});
