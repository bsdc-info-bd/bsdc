import type * as ReactI18Next from 'react-i18next';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdSlot } from '@/components/ads/AdSlot';
import { CampaignDiagnosticsPanel } from '@/components/ads/CampaignDiagnosticsPanel';
import { EMPTY_BUILDER, toCreatePayload } from '@/lib/ads/ads-builder';
import {
  estimateAdReach,
  fetchAdDiagnostics,
  fetchAds,
  recordEvent,
  submitAdFeedback,
  updateAdCampaignSettings,
} from '@/lib/ads/ads-repository';
import type { AdDeliveryDiagnostics, ServedAd } from '@/lib/ads/ads-types';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  ad: null as ServedAd | null,
  onClick: vi.fn(),
  hideAd: vi.fn(),
  ref: vi.fn(),
  diag: undefined as AdDeliveryDiagnostics | undefined,
  mutateAsync: vi.fn(),
}));

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof ReactI18Next>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({ rpc: mocks.rpc }),
}));

vi.mock('@/lib/supabase/errors', () => ({
  toDataError: (error: unknown) => new Error(`database:${String(error)}`),
  dataErrorKey: () => 'errors.generic',
}));

vi.mock('@/hooks/use-ads', () => ({
  useAdSlot: () => ({
    ad: mocks.ad,
    isLoading: false,
    ref: mocks.ref,
    onClick: mocks.onClick,
    hideAd: mocks.hideAd,
  }),
  useAdDiagnostics: () => ({
    data: mocks.diag,
    isLoading: false,
    isError: false,
  }),
  useUpdateAdCampaignSettings: () => ({
    mutateAsync: mocks.mutateAsync,
    isPending: false,
  }),
}));

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.onClick.mockReset();
  mocks.hideAd.mockReset();
  mocks.ref.mockReset();
  mocks.mutateAsync.mockReset().mockResolvedValue(undefined);
  mocks.ad = null;
  mocks.diag = undefined;
});

describe('BSDC Ads Engine 2.0 (0207) repository contracts', () => {
  it('forwards contextual topics, dual contentLanguage, fallback, and viewer token to serve_ads', async () => {
    mocks.rpc.mockReturnValue({
      returns: () =>
        Promise.resolve({
          data: [
            {
              creative_id: '11111111-1111-1111-1111-111111111111',
              campaign_id: '22222222-2222-2222-2222-222222222222',
              headline: 'Sylhet React Cohort',
              body: 'Weekend engineering track.',
              image_url: 'https://i.ibb.co/demo/cohort.webp',
              cta_label: 'Enroll',
              target_url: 'https://www.bsdc.info.bd/learn',
              placement: 'article',
              layout: 'inline_article',
              match_reason: 'contextual_topic',
              why_shown: 'Matched article topics and region',
              quality_score: 91,
              effective_ecpm: 4200,
              is_fallback: false,
              objective: 'conversions',
              secondary_cta_label: 'Syllabus',
              secondary_cta_url: 'https://www.bsdc.info.bd/docs',
              advertiser_name: 'BSDC Academy',
              verified_advertiser: true,
              sponsored_sublabel: 'Sylhet · Live',
            },
          ],
          error: null,
        }),
    });

    const rows = await fetchAds('article', 4, {
      language: 'bn',
      contentLanguage: 'en',
      topics: ['react', 'typescript', 'react'],
      excludeCreatives: ['33333333-3333-3333-3333-333333333333', 'not-a-uuid'],
      includeViewerToken: true,
      allowFallback: true,
      slotContext: 'article_inline',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      matchReason: 'contextual_topic',
      whyShown: 'Matched article topics and region',
      qualityScore: 91,
      effectiveEcpm: 4200,
      isFallback: false,
      objective: 'conversions',
      secondaryCtaLabel: 'Syllabus',
      advertiserName: 'BSDC Academy',
      verifiedAdvertiser: true,
      sponsoredSublabel: 'Sylhet · Live',
    });

    const call = mocks.rpc.mock.calls[0];
    expect(call?.[0]).toBe('serve_ads');
    expect(call?.[1]).toMatchObject({
      p_placement: 'article',
      p_limit: 4,
      p_platform: 'web',
      p_language: 'bn',
      p_content_language: 'en',
      p_topics: ['react', 'typescript'],
      p_exclude_creatives: ['33333333-3333-3333-3333-333333333333'],
      p_allow_fallback: true,
      p_slot_context: 'article_inline',
    });
    expect(typeof (call?.[1] as Record<string, unknown>).p_viewer_token).toBe('string');
  });

  it('sends slotPlacement, dwellMs, and viewable flag to record_ad_event', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    await expect(
      recordEvent('11111111-1111-1111-1111-111111111111', 'impression', {
        slotPlacement: 'article',
        dwellMs: 1320,
        viewable: true,
      }),
    ).resolves.toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'record_ad_event',
      expect.objectContaining({
        p_creative_id: '11111111-1111-1111-1111-111111111111',
        p_kind: 'impression',
        p_slot_placement: 'article',
        p_dwell_ms: 1320,
        p_viewable: true,
      }),
    );
  });

  it('wires ad_submit_feedback, ad_delivery_diagnostics, ad_update_campaign_settings, and ad_estimate_reach', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(
      submitAdFeedback('11111111-1111-1111-1111-111111111111', 'not_relevant'),
    ).resolves.toBe(true);

    mocks.rpc.mockResolvedValueOnce({
      data: {
        campaign_id: 'cmp-1',
        health_score: 94,
        status_verdict: 'delivering',
        auto_placements: true,
        covered_placements: ['article', 'feed', 'shop', 'sidebar', 'search'],
        avg_quality_score: 86,
        predicted_ctr_bps: 195,
        effective_ecpm_poisha: 3400,
        checks: [{ code: 'status', level: 'pass', label: 'Campaign is active' }],
        recommendations: [],
      },
      error: null,
    });
    const diag = await fetchAdDiagnostics('cmp-1');
    expect(diag.healthScore).toBe(94);
    expect(diag.coveredPlacements).toContain('article');

    mocks.rpc.mockResolvedValueOnce({ data: {}, error: null });
    await updateAdCampaignSettings('cmp-1', { auto_placements: true, freq_cap_daily: 6 });
    expect(mocks.rpc).toHaveBeenLastCalledWith('ad_update_campaign_settings', {
      p_campaign_id: 'cmp-1',
      p: { auto_placements: true, freq_cap_daily: 6 },
    });

    mocks.rpc.mockResolvedValueOnce({
      data: {
        audience_band: 'broad',
        competition: 'medium',
        win_rate_pct: 74,
        est_daily_impressions_low: 800,
        est_daily_impressions_high: 1450,
        est_daily_clicks_low: 14,
        est_daily_clicks_high: 28,
        recommended_bid_min_poisha: 180,
        recommended_bid_max_poisha: 360,
      },
      error: null,
    });
    const est = await estimateAdReach({
      placement: 'article',
      autoPlacements: true,
      platforms: ['web', 'android'],
      language: 'any',
      cities: ['Sylhet'],
      topics: ['react'],
      pricing: 'cpc',
      bidPoisha: 300,
      dailyBudgetPoisha: 15000,
    });
    expect(est.winRatePct).toBe(74);
    expect(est.estDailyImpressionsHigh).toBe(1450);
  });
});

describe('AdSlot transparency popover, feedback, and spotlight layout', () => {
  it('renders verified branding, dual CTA, transparency popover, and hide callback', () => {
    mocks.ad = {
      creativeId: '11111111-1111-1111-1111-111111111111',
      campaignId: '22222222-2222-2222-2222-222222222222',
      headline: 'BSDC AI Summit',
      body: 'Two days of practical workshops.',
      imageUrl: 'https://i.ibb.co/demo/ai.webp',
      ctaLabel: 'Book seat',
      targetUrl: 'https://www.bsdc.info.bd/events',
      placement: 'article',
      layout: 'spotlight',
      advertiserName: 'BSDC Events',
      verifiedAdvertiser: true,
      whyShown: 'Matched article topics and region',
      secondaryCtaLabel: 'See speakers',
      secondaryCtaUrl: 'https://www.bsdc.info.bd/news',
    };

    render(<AdSlot placement="article" variant="editorial" />);
    expect(screen.getByText('BSDC Events')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See speakers' })).toHaveAttribute(
      'href',
      'https://www.bsdc.info.bd/news',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Why am I seeing this ad' }));
    expect(screen.getByText('Matched article topics and region')).toBeInTheDocument();

    // Sponsored units are part of the page: the popover explains placement but
    // offers no hide control and no feedback-hide actions.
    expect(screen.queryByRole('button', { name: 'Hide this ad' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Not relevant to me' })).toBeNull();
    expect(
      screen.getByText(/Sponsored content is part of the page and is not removable/),
    ).toBeInTheDocument();
  });
});

describe('CampaignDiagnosticsPanel & builder enterprise payload', () => {
  it('enables Advantage+ Auto-Placements in one click from diagnostics', async () => {
    mocks.diag = {
      campaignId: 'cmp-7',
      healthScore: 82,
      statusVerdict: 'delivering',
      objective: 'traffic',
      biddingStrategy: 'auto_ecpm',
      pacingMode: 'even',
      pacingMultiplier: 1,
      autoPlacements: false,
      freqCapDaily: 8,
      abRotation: 'bandit',
      daypartHours: [],
      utmCampaign: '',
      targetLanguage: 'any',
      targetCities: [],
      targetTopics: [],
      coveredPlacements: ['feed'],
      coveredPlatforms: ['web', 'android'],
      enabledCreatives: 1,
      totalCreatives: 1,
      avgQualityScore: 80,
      predictedCtrBps: 165,
      effectiveEcpmPoisha: 2800,
      walletBalancePoisha: 50000,
      budgetRemainingPoisha: 40000,
      spendTodayPoisha: 1200,
      impressions24h: 420,
      clicks24h: 7,
      hidesTotal: 0,
      spamRejections24h: 2,
      checks: [
        { code: 'placements', level: 'warn', label: 'Not targeting article slots directly' },
      ],
      recommendations: ['Enable Advantage+ Smart Placements to reach Article slots.'],
    };

    render(<CampaignDiagnosticsPanel campaignId="cmp-7" canOptimize />);
    expect(screen.getByText('Not targeting article slots directly')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Enable Auto-Placements/i }));
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        campaignId: 'cmp-7',
        patch: {
          auto_placements: true,
          additional_placements: ['feed', 'sidebar', 'shop', 'search', 'article'],
        },
      }),
    );
  });

  it('serializes enterprise targeting & Advantage+ options in toCreatePayload', () => {
    const payload = toCreatePayload(
      {
        ...EMPTY_BUILDER,
        name: 'Winter Campaign',
        headline: 'Learn TypeScript',
        targetUrl: 'https://www.bsdc.info.bd/learn',
        placement: 'article',
        layout: 'inline_article',
        autoPlacements: true,
        additionalPlacements: ['article', 'feed', 'shop'],
        objective: 'conversions',
        biddingStrategy: 'maximize_clicks',
        pacingMode: 'even',
        freqCapDaily: '6',
        citiesText: 'Dhaka, Sylhet',
        topicsText: 'react, typescript',
        utmCampaign: 'winter_2026!',
      },
      new Date('2026-12-07T06:00:00Z'),
    );
    expect(payload.auto_placements).toBe(true);
    expect(payload.additional_placements).toEqual(['feed', 'shop']);
    expect(payload.objective).toBe('conversions');
    expect(payload.freq_cap_daily).toBe(6);
    expect(payload.cities).toEqual(['Dhaka', 'Sylhet']);
    expect(payload.topics).toEqual(['react', 'typescript']);
    expect(payload.utm_campaign).toBe('winter_2026');
  });
});
