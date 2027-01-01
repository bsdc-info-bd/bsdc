import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAds, recordEvent, resetAdSignatureFallbackForTests } from './ads-repository';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/supabase/errors', () => ({
  toDataError: (error: unknown) => new Error(`database:${String(error)}`),
}));

const row = {
  creative_id: 'creative-1',
  campaign_id: 'campaign-1',
  headline: 'Community meetup',
  body: 'Join us this Friday.',
  image_url: 'https://i.ibb.co/full.webp',
  thumb_url: 'https://i.ibb.co/thumb.webp',
  image_alt: 'People at a meetup',
  cta_label: 'Register',
  target_url: 'https://www.bsdc.info.bd/events',
  placement: 'feed' as const,
  layout: 'banner' as const,
  accent_color: '#15803d',
  badge_label: 'This week',
};

beforeEach(() => {
  mocks.rpc.mockReset();
  resetAdSignatureFallbackForTests();
});

describe('fetchAds delivery RPC', () => {
  it('requests the website placement with optional targeting and maps the creative', async () => {
    mocks.rpc.mockReturnValue({
      returns: () => Promise.resolve({ data: [row], error: null }),
    });

    await expect(
      fetchAds('feed', 1, { language: 'bn', topic: 'community', city: 'Sylhet' }),
    ).resolves.toEqual([
      {
        creativeId: 'creative-1',
        campaignId: 'campaign-1',
        headline: 'Community meetup',
        body: 'Join us this Friday.',
        imageUrl: 'https://i.ibb.co/full.webp',
        thumbUrl: 'https://i.ibb.co/thumb.webp',
        imageAlt: 'People at a meetup',
        ctaLabel: 'Register',
        targetUrl: 'https://www.bsdc.info.bd/events',
        placement: 'feed',
        layout: 'banner',
        accentColor: '#15803d',
        badgeLabel: 'This week',
      },
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith('serve_ads', {
      p_placement: 'feed',
      p_limit: 1,
      p_platform: 'web',
      p_language: 'bn',
      p_topic: 'community',
      p_city: 'Sylhet',
    });
  });

  it('returns an empty slot for a clean no-inventory response', async () => {
    mocks.rpc.mockReturnValue({
      returns: () => Promise.resolve({ data: null, error: null }),
    });
    await expect(fetchAds('feed')).resolves.toEqual([]);
  });

  it('surfaces delivery RPC errors for query retry and observability', async () => {
    mocks.rpc.mockReturnValue({
      returns: () => Promise.resolve({ data: null, error: 'serve_ads unavailable' }),
    });
    await expect(fetchAds('feed')).rejects.toThrow('database:serve_ads unavailable');
  });

  it('transparently downgrades serve_ads to the pre-0207 signature on PGRST202', async () => {
    mocks.rpc
      .mockReturnValueOnce({
        returns: () =>
          Promise.resolve({
            data: null,
            error: { code: 'PGRST202', message: 'Could not find the function public.serve_ads' },
          }),
      })
      .mockReturnValue({
        returns: () => Promise.resolve({ data: [row], error: null }),
      });

    const ads = await fetchAds('feed', 1, {
      language: 'en',
      allowFallback: true,
      contentLanguage: 'en',
      slotContext: 'home-top',
    });
    expect(ads).toHaveLength(1);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'serve_ads', {
      p_placement: 'feed',
      p_limit: 1,
      p_platform: 'web',
      p_language: 'en',
    });

    // Subsequent calls reuse the cached pre-0207 signature without a wasted 404 round-trip.
    await fetchAds('feed', 1, { language: 'en', allowFallback: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
  });

  it('transparently downgrades record_ad_event to the pre-0207 3-arg signature on PGRST202', async () => {
    mocks.rpc
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.record_ad_event' },
      })
      .mockResolvedValueOnce({ data: true, error: null });

    await expect(
      recordEvent('creative-1', 'impression', {
        slotPlacement: 'feed',
        dwellMs: 1200,
        viewable: true,
      }),
    ).resolves.toBe(true);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(
      2,
      'record_ad_event',
      expect.objectContaining({
        p_creative_id: 'creative-1',
        p_kind: 'impression',
      }),
    );
    expect(mocks.rpc.mock.calls[1]?.[1]).not.toHaveProperty('p_slot_placement');
  });
});

describe('fetchAds edge endpoint first', () => {
  it('uses /api/ads/serve rows without touching the RPC', async () => {
    const fetchMock = vi.fn((input: unknown) => {
      expect(String(input)).toContain('/api/ads/serve?placement=feed');
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ ads: [row] }),
        body: null,
      } as Response);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const ads = await fetchAds('feed', 1, { topic: 'community' });
      expect(ads[0]?.creativeId).toBe('creative-1');
      expect(mocks.rpc).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls through to the RPC when the endpoint answers non-ok', async () => {
    mocks.rpc.mockReturnValue({
      returns: () => Promise.resolve({ data: [row], error: null }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          json: () => Promise.resolve({ error: 'down' }),
          body: { cancel: () => Promise.resolve() },
        } as unknown as Response),
      ),
    );
    try {
      const ads = await fetchAds('feed', 1);
      expect(ads[0]?.creativeId).toBe('creative-1');
      expect(mocks.rpc).toHaveBeenCalledWith('serve_ads', expect.anything());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
