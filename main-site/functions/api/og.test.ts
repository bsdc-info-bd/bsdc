import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, renderOgSvg, wrapOgText } from './og';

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

describe('dynamic OG card', () => {
  it('renders a 1200x630 branded SVG and escapes hostile titles', () => {
    const svg = renderOgSvg({
      title: '<script>alert(1)</script> Hello',
      description: 'A & B <b>bold</b>',
      badge: 'job',
      footer: 'site.example',
    });
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).toContain('viewBox="0 0 1200 630"');
    expect(svg).not.toContain('<script>alert(1)</script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('JOB');
    expect(svg).toContain('BSDC DEVELOPER COMMUNITY');
  });

  it('wraps long titles without losing words', () => {
    const lines = wrapOgText(
      'one two three four five six seven eight nine ten eleven twelve',
      12,
      3,
    );
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines[0]).toContain('one');
  });

  it('serves the site card when no parameters are given', async () => {
    const response = await onRequestGet({
      request: new Request('https://site.example/api/og'),
      env,
    } as Parameters<typeof onRequestGet>[0]);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await response.text();
    expect(svg).toContain('BSDC DEVELOPER COMMUNITY');
  });

  it('reads the title from seo_for_path when only a path is given', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        json([{ title: 'Deep Dive Into Edge SEO', description: 'Everything about previews.' }]),
      );
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequestGet({
      request: new Request('https://site.example/api/og?path=/p/deep-dive'),
      env,
    } as Parameters<typeof onRequestGet>[0]);
    const svg = await response.text();
    expect(svg).toContain('Deep Dive Into Edge SEO');
    expect(svg).toContain('Everything about previews.');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/rest/v1/rpc/seo_for_path');
  });
});
