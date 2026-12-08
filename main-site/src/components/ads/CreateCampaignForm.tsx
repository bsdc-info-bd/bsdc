import { ArrowUpRight, Sparkles, TrendingUp } from 'lucide-react';
import { useState, type CSSProperties, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert, Badge, Button, Card, SelectField, TextField, TextareaField } from '@/design-system';
import { readableInkOn } from '@/design-system/color';
import { useAdBuilder } from '@/hooks/use-ad-builder';
import {
  BUILDER_LIMITS,
  EMPTY_BUILDER,
  takaToPoisha,
  toCreatePayload,
  validateNewCampaign,
  type BuilderErrorKey,
  type BuilderErrors,
  type NewCampaignInput,
} from '@/lib/ads/ads-builder';
import {
  AD_LAYOUTS,
  type AdBiddingStrategy,
  type AdLayout,
  type AdObjective,
  type AdPacingMode,
  type AdPlacement,
  type AdPlatform,
  type AdPricing,
  type AdReachEstimate,
} from '@/lib/ads/ads-types';
import { cn } from '@/lib/cn';
import { isConfigured } from '@/lib/env';
import { formatTaka } from '@/lib/mk/mk-logic';
import { dataErrorKey } from '@/lib/supabase/errors';

const PLACEMENTS: readonly AdPlacement[] = ['feed', 'article', 'shop', 'sidebar', 'search'];
const PLATFORMS: readonly AdPlatform[] = ['web', 'android'];

interface CreateCampaignFormProps {
  onCreated: (campaignId: string) => void;
  onCancel: () => void;
}

const INITIAL_STUDIO_STATE: NewCampaignInput = {
  ...EMPTY_BUILDER,
  autoPlacements: true,
  additionalPlacements: ['article', 'shop', 'sidebar', 'search'],
  objective: 'traffic',
  biddingStrategy: 'auto_ecpm',
  pacingMode: 'even',
  freqCapDaily: '8',
  badgeLabel: '',
  accentColor: '',
  advertiserName: '',
  sponsoredSublabel: '',
  secondaryCtaLabel: '',
  secondaryCtaUrl: '',
  citiesText: '',
  topicsText: '',
  utmCampaign: '',
};

function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,،\n]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * Self-service Enterprise Ad Studio (`0101` + `0207`).
 * Includes Advantage+ Smart Multi-Placements, real-time interactive Ad Preview,
 * algorithmic delivery controls (objective, bidding, PID pacing, frequency cap),
 * audience city/topic tags, dual CTA, and on-demand live auction forecasting.
 */
export function CreateCampaignForm({ onCreated, onCancel }: CreateCampaignFormProps) {
  const { t, i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const lang = bn ? 'bn' : 'en';
  const { createCampaign, isCreating } = useAdBuilder();
  const [values, setValues] = useState<NewCampaignInput>(INITIAL_STUDIO_STATE);
  const [errors, setErrors] = useState<BuilderErrors>({});
  const [failed, setFailed] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [previewSurface, setPreviewSurface] = useState<'article' | 'feed' | 'shop'>('article');
  const [forecast, setForecast] = useState<AdReachEstimate | null>(null);
  const [forecasting, setForecasting] = useState(false);

  function set<K extends keyof NewCampaignInput>(key: K, value: NewCampaignInput[K]): void {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function togglePlatform(platform: AdPlatform, on: boolean): void {
    const next = on
      ? [...values.platforms, platform]
      : values.platforms.filter((item) => item !== platform);
    set(
      'platforms',
      PLATFORMS.filter((item) => next.includes(item)),
    );
  }

  function toggleExtraPlacement(placement: AdPlacement, on: boolean): void {
    const current = values.additionalPlacements ?? [];
    const next = on ? [...current, placement] : current.filter((item) => item !== placement);
    set(
      'additionalPlacements',
      PLACEMENTS.filter((item) => item !== values.placement && next.includes(item)),
    );
  }

  async function runLiveForecast(): Promise<void> {
    if (!isConfigured.supabase) return;
    const bidPoisha = takaToPoisha(values.bidTaka) ?? 200;
    const dailyPoisha =
      values.dailyCapTaka.trim() === ''
        ? Math.min(20000, takaToPoisha(values.budgetTaka) ?? 10000)
        : (takaToPoisha(values.dailyCapTaka) ?? 10000);
    setForecasting(true);
    try {
      const mod = await import('@/lib/ads/ads-repository');
      const result = await mod.estimateAdReach({
        placement: values.placement,
        autoPlacements: values.autoPlacements === true,
        platforms: values.platforms,
        language: values.language,
        cities: splitCsv(values.citiesText),
        topics: splitCsv(values.topicsText),
        pricing: values.pricing,
        bidPoisha,
        dailyBudgetPoisha: dailyPoisha,
      });
      setForecast(result);
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    } finally {
      setForecasting(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailed(false);
    const found = validateNewCampaign(values, new Date());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      const id = await createCampaign(toCreatePayload(values, new Date()));
      toast.success(t('ads.builder.saved'));
      onCreated(id);
    } catch (error) {
      setFailed(true);
      toast.error(t(dataErrorKey(error)));
    }
  }

  const errorText = (key: BuilderErrorKey): string | undefined =>
    errors[key] ? t(`ads.builder.errors.${key}`) : undefined;

  const rawAccent = (values.accentColor ?? '').trim();
  const validAccent = /^#[0-9a-fA-F]{6}$/.test(rawAccent) ? rawAccent : undefined;
  const previewBorder: CSSProperties | undefined = validAccent
    ? { borderColor: validAccent }
    : undefined;
  const previewCtaStyle: CSSProperties | undefined = validAccent
    ? { backgroundColor: validAccent, color: readableInkOn(validAccent) }
    : undefined;
  const previewImg = /^https:\/\/(i\.)?ibb\.co(\.com)?\/\S+$/i.test(values.imageUrl.trim())
    ? values.imageUrl.trim()
    : '';

  // Instant zero-latency audience breadth indicator (before clicking live server auction check)
  const localBid = takaToPoisha(values.bidTaka) ?? 200;
  const localBudget = takaToPoisha(values.budgetTaka) ?? 50000;
  const localEstClicks =
    values.pricing === 'cpc'
      ? Math.max(1, Math.round(localBudget / Math.max(100, localBid)))
      : Math.max(1, Math.round((localBudget / Math.max(100, localBid)) * 16));
  const localEstImps =
    values.pricing === 'cpm'
      ? Math.max(100, Math.round((localBudget / Math.max(100, localBid)) * 1000))
      : Math.max(200, Math.round(localEstClicks / 0.017));

  return (
    <Card as="section" aria-labelledby="ad-builder-title" className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ad-builder-title" className="text-lg font-semibold">
            {t('ads.builder.formTitle')}
          </h2>
          <p className="mt-1 text-sm text-muted">{t('ads.builder.formIntro')}</p>
        </div>
        <Badge tone="green">{bn ? 'স্মার্ট অকশন ইঞ্জিন ২.০' : 'Smart Auction Engine 2.0'}</Badge>
      </div>

      <form className="grid gap-5" onSubmit={onSubmit} noValidate>
        <fieldset className="grid gap-4">
          <legend className="text-sm font-semibold">{t('ads.builder.sectionCampaign')}</legend>
          <TextField
            label={t('ads.builder.name')}
            value={values.name}
            maxLength={BUILDER_LIMITS.nameMax}
            onChange={(event) => set('name', event.target.value)}
            error={errorText('name')}
            required
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label={bn ? 'ক্যাম্পেইনের লক্ষ্য' : 'Campaign objective'}
              value={values.objective ?? 'traffic'}
              onChange={(event) => set('objective', event.target.value as AdObjective)}
              options={[
                { value: 'traffic', label: bn ? 'ওয়েব ট্রাফিক' : 'Website traffic' },
                { value: 'awareness', label: bn ? 'ব্র্যান্ড সচেতনতা' : 'Brand awareness' },
                { value: 'engagement', label: bn ? 'এনগেজমেন্ট' : 'Engagement' },
                { value: 'conversions', label: bn ? 'কনভার্সন / লিড' : 'Conversions & leads' },
                { value: 'app_installs', label: bn ? 'অ্যাপ ইনস্টল' : 'App installs' },
              ]}
            />
            <SelectField
              label={bn ? 'বিডিং কৌশল' : 'Bidding strategy'}
              value={values.biddingStrategy ?? 'auto_ecpm'}
              onChange={(event) => set('biddingStrategy', event.target.value as AdBiddingStrategy)}
              options={[
                {
                  value: 'auto_ecpm',
                  label: bn ? 'অটো eCPM (সুপারিশকৃত)' : 'Auto eCPM (Recommended)',
                },
                { value: 'maximize_clicks', label: bn ? 'সর্বাধিক ক্লিক' : 'Maximize clicks' },
                { value: 'target_cpc', label: bn ? 'টার্গেট CPC' : 'Target CPC' },
                { value: 'manual', label: bn ? 'ম্যানুয়াল বিড' : 'Manual bid' },
              ]}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label={t('ads.builder.pricing')}
              value={values.pricing}
              onChange={(event) => set('pricing', event.target.value as AdPricing)}
              options={[
                { value: 'cpc', label: t('ads.builder.pricingCpc') },
                { value: 'cpm', label: t('ads.builder.pricingCpm') },
              ]}
            />
            <TextField
              label={t('ads.builder.bid')}
              inputMode="decimal"
              value={values.bidTaka}
              hint={t('ads.builder.bidHint')}
              onChange={(event) => set('bidTaka', event.target.value)}
              error={errorText('bid')}
              required
            />
          </div>
        </fieldset>

        <fieldset className="grid gap-4">
          <legend className="text-sm font-semibold">{t('ads.builder.sectionSchedule')}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('ads.builder.budget')}
              inputMode="decimal"
              value={values.budgetTaka}
              hint={t('ads.builder.budgetHint')}
              onChange={(event) => set('budgetTaka', event.target.value)}
              error={errorText('budget')}
              required
            />
            <TextField
              label={t('ads.builder.dailyCap')}
              inputMode="decimal"
              value={values.dailyCapTaka}
              hint={t('ads.builder.dailyCapHint')}
              onChange={(event) => set('dailyCapTaka', event.target.value)}
              error={errorText('dailyCap')}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('ads.builder.startsOn')}
              type="date"
              value={values.startsOn}
              hint={t('ads.builder.startsHint')}
              onChange={(event) => set('startsOn', event.target.value)}
              error={errorText('schedule')}
            />
            <TextField
              label={t('ads.builder.endsOn')}
              type="date"
              value={values.endsOn}
              onChange={(event) => set('endsOn', event.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label={t('ads.builder.language')}
              value={values.language}
              onChange={(event) =>
                set('language', event.target.value as NewCampaignInput['language'])
              }
              options={[
                { value: 'any', label: t('ads.builder.languageAny') },
                { value: 'bn', label: t('ads.builder.languageBn') },
                { value: 'en', label: t('ads.builder.languageEn') },
              ]}
            />
            <SelectField
              label={bn ? 'ডেলিভারি পেসিং' : 'Budget pacing'}
              value={values.pacingMode ?? 'even'}
              onChange={(event) => set('pacingMode', event.target.value as AdPacingMode)}
              options={[
                { value: 'even', label: bn ? 'সুষম (সারাদিন PID)' : 'Even (24h PID smooth)' },
                { value: 'accelerated', label: bn ? 'দ্রুত (সম্ভাব্য সর্বোচ্চ)' : 'Accelerated' },
              ]}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={bn ? 'টার্গেট শহর (ঐচ্ছিক)' : 'Target cities (optional)'}
              value={values.citiesText ?? ''}
              placeholder="Dhaka, Sylhet, Chattogram"
              onChange={(event) => set('citiesText', event.target.value)}
            />
            <TextField
              label={bn ? 'টার্গেট টপিক / ট্যাগ (ঐচ্ছিক)' : 'Target topics / tags (optional)'}
              value={values.topicsText ?? ''}
              placeholder="react, kotlin, ai, career"
              onChange={(event) => set('topicsText', event.target.value)}
            />
          </div>
        </fieldset>

        <fieldset className="grid gap-4">
          <legend className="text-sm font-semibold">{t('ads.builder.sectionCreative')}</legend>

          <div className="flex items-start gap-2.5 rounded-xl border border-primary/30 bg-surface-2 p-3 text-sm">
            <input
              id="ad-builder-auto-placements"
              type="checkbox"
              checked={values.autoPlacements === true}
              onChange={(event) => set('autoPlacements', event.target.checked)}
              className="mt-1 accent-primary"
            />
            <label htmlFor="ad-builder-auto-placements" className="cursor-pointer">
              <span className="inline-flex items-center gap-1.5 font-semibold text-text">
                <Sparkles size={14} className="text-primary" aria-hidden="true" />
                {bn
                  ? 'Advantage+ স্মার্ট অটো-প্লেসমেন্ট (সব স্লটে স্বয়ংক্রিয় ডেলিভারি)'
                  : 'Advantage+ Smart Auto-Placements (Recommended)'}
              </span>
              <span className="mt-0.5 block text-xs text-muted">
                {bn
                  ? 'একটি ক্যাম্পেইন থেকেই আর্টিকেল, ফিড, শপ, সাইডবার এবং সার্চে সর্বোত্তম eCPM অনুযায়ী বিজ্ঞাপন দেখানো হবে।'
                  : 'Deliver automatically across Articles, Feed, Marketplace Shop, Sidebar, and Search with unified eCPM ranking.'}
              </span>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField
              label={t('ads.builder.placement')}
              value={values.placement}
              onChange={(event) => set('placement', event.target.value as AdPlacement)}
              options={PLACEMENTS.map((placement) => ({
                value: placement,
                label: t(`ads.builder.placements.${placement}`),
              }))}
            />
            <SelectField
              label={bn ? 'ক্রিয়েটিভ লেআউট' : 'Creative layout'}
              value={values.layout}
              onChange={(event) => set('layout', event.target.value as AdLayout)}
              options={AD_LAYOUTS.map((layout) => ({
                value: layout,
                label:
                  layout === 'inline_article'
                    ? bn
                      ? 'ইন-আর্টিকেল এডিটোরিয়াল'
                      : 'Inline article'
                    : layout === 'spotlight'
                      ? bn
                        ? 'স্পটলাইট হিরো'
                        : 'Spotlight hero'
                      : layout.charAt(0).toUpperCase() + layout.slice(1),
              }))}
            />
            <fieldset className="grid gap-1.5">
              <legend className="text-sm font-medium">{t('ads.builder.platforms')}</legend>
              <div className="flex flex-wrap gap-3 pt-1">
                {PLATFORMS.map((platform) => (
                  <label key={platform} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={values.platforms.includes(platform)}
                      onChange={(event) => togglePlatform(platform, event.target.checked)}
                      className="accent-primary"
                    />
                    {t(`ads.builder.platform.${platform}`)}
                  </label>
                ))}
              </div>
              {errorText('platforms') ? (
                <p className="text-xs text-danger">{errorText('platforms')}</p>
              ) : null}
            </fieldset>
          </div>

          {!values.autoPlacements ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-muted">
                {bn ? 'অতিরিক্ত প্লেসমেন্ট:' : 'Additional placements:'}
              </span>
              {PLACEMENTS.filter((item) => item !== values.placement).map((place) => (
                <label
                  key={place}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 font-medium"
                >
                  <input
                    type="checkbox"
                    checked={(values.additionalPlacements ?? []).includes(place)}
                    onChange={(event) => toggleExtraPlacement(place, event.target.checked)}
                    className="accent-primary"
                  />
                  {place}
                </label>
              ))}
            </div>
          ) : null}

          <TextField
            label={t('ads.builder.headline')}
            value={values.headline}
            maxLength={BUILDER_LIMITS.headlineMax}
            onChange={(event) => set('headline', event.target.value)}
            error={errorText('headline')}
            required
          />
          <TextareaField
            label={t('ads.builder.body')}
            value={values.body}
            hint={t('ads.builder.bodyHint')}
            counterMax={BUILDER_LIMITS.bodyMax}
            onChange={(event) => set('body', event.target.value)}
            error={errorText('body')}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('ads.builder.ctaLabel')}
              value={values.ctaLabel}
              maxLength={BUILDER_LIMITS.ctaMax}
              onChange={(event) => set('ctaLabel', event.target.value)}
              error={errorText('cta')}
            />
            <TextField
              label={t('ads.builder.targetUrl')}
              type="url"
              inputMode="url"
              value={values.targetUrl}
              onChange={(event) => set('targetUrl', event.target.value)}
              error={errorText('targetUrl')}
              required
            />
          </div>
          <TextField
            label={t('ads.builder.imageUrl')}
            type="url"
            inputMode="url"
            value={values.imageUrl}
            hint={t('ads.builder.imageHint')}
            onChange={(event) => set('imageUrl', event.target.value)}
            error={errorText('imageUrl')}
          />

          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((open) => !open)}
            >
              {showAdvanced
                ? bn
                  ? 'অ্যাডভান্সড ব্র্যান্ডিং ও ক্যাপ লুকান'
                  : 'Hide advanced branding & caps'
                : bn
                  ? 'অ্যাডভান্সড ব্র্যান্ডিং, ডুয়াল CTA ও UTM'
                  : 'Advanced branding, dual CTA & UTM'}
            </Button>
          </div>

          {showAdvanced ? (
            <div className="grid gap-4 rounded-xl border border-border bg-surface-2 p-3.5 sm:grid-cols-2">
              <TextField
                label={bn ? 'ব্র্যান্ড / বিজ্ঞাপনদাতার নাম' : 'Brand / advertiser name'}
                value={values.advertiserName ?? ''}
                maxLength={64}
                onChange={(event) => set('advertiserName', event.target.value)}
              />
              <TextField
                label={bn ? 'সাব-লেবেল / ক্যাটাগরি' : 'Sponsored sub-label'}
                value={values.sponsoredSublabel ?? ''}
                maxLength={64}
                onChange={(event) => set('sponsoredSublabel', event.target.value)}
              />
              <TextField
                label={bn ? 'কাস্টম ব্যাজ' : 'Custom badge label'}
                value={values.badgeLabel ?? ''}
                maxLength={32}
                placeholder={bn ? 'ফিচার্ড' : 'Featured'}
                onChange={(event) => set('badgeLabel', event.target.value)}
              />
              <TextField
                label={bn ? 'অ্যাকসেন্ট রঙ (৬-ডিজিট হেক্স)' : 'Accent color (6-digit hex)'}
                value={values.accentColor ?? ''}
                maxLength={7}
                onChange={(event) => set('accentColor', event.target.value)}
              />
              <TextField
                label={bn ? 'দ্বিতীয় বাটন লেবেল (ঐচ্ছিক)' : 'Secondary CTA label (optional)'}
                value={values.secondaryCtaLabel ?? ''}
                maxLength={32}
                onChange={(event) => set('secondaryCtaLabel', event.target.value)}
              />
              <TextField
                label={bn ? 'দ্বিতীয় লিংক (https://)' : 'Secondary link (https://)'}
                type="url"
                value={values.secondaryCtaUrl ?? ''}
                onChange={(event) => set('secondaryCtaUrl', event.target.value)}
              />
              <TextField
                label={bn ? 'দৈনিক ফ্রিকোয়েন্সি ক্যাপ (১–৫০)' : 'Daily frequency cap (1–50)'}
                inputMode="numeric"
                value={values.freqCapDaily ?? '8'}
                onChange={(event) => set('freqCapDaily', event.target.value)}
              />
              <TextField
                label={bn ? 'UTM ক্যাম্পেইন ট্যাগ' : 'UTM campaign tag'}
                value={values.utmCampaign ?? ''}
                maxLength={64}
                placeholder="spring_promo_2026"
                onChange={(event) => set('utmCampaign', event.target.value)}
              />
            </div>
          ) : null}
        </fieldset>

        {/* Live Reach Forecaster & Interactive Multi-Surface Preview */}
        <div className="grid gap-4 rounded-xl border border-border bg-surface-2 p-4 lg:grid-cols-2">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                <TrendingUp size={14} className="text-primary" aria-hidden="true" />
                {bn ? 'রিচ ও অকশন পূর্বাভাস' : 'Reach & auction forecast'}
              </span>
              {isConfigured.supabase ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={forecasting}
                  onClick={() => void runLiveForecast()}
                >
                  {bn ? 'লাইভ অকশন যাচাই' : 'Check live auction'}
                </Button>
              ) : null}
            </div>
            {forecast ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">{bn ? 'দৈনিক ইমপ্রেশন' : 'Est. daily impressions'}</p>
                  <p className="font-semibold text-text">
                    {forecast.estDailyImpressionsLow.toLocaleString()}–
                    {forecast.estDailyImpressionsHigh.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">{bn ? 'দৈনিক ক্লিক' : 'Est. daily clicks'}</p>
                  <p className="font-semibold text-text">
                    {forecast.estDailyClicksLow}–{forecast.estDailyClicksHigh}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">
                    {bn ? 'উইন রেট / প্রতিযোগিতা' : 'Win rate / competition'}
                  </p>
                  <p className="font-semibold text-text">
                    {forecast.winRatePct}% · {forecast.competition}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">{bn ? 'প্রস্তাবিত বিড' : 'Suggested bid'}</p>
                  <p className="font-semibold text-text">
                    {formatTaka(forecast.recommendedBidMinPoisha, lang)}–
                    {formatTaka(forecast.recommendedBidMaxPoisha, lang)}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">{bn ? 'মোট সম্ভাব্য ভিউ' : 'Total est. impressions'}</p>
                  <p className="font-semibold text-text">~{localEstImps.toLocaleString()}</p>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="text-muted">{bn ? 'মোট সম্ভাব্য ক্লিক' : 'Total est. clicks'}</p>
                  <p className="font-semibold text-text">~{localEstClicks.toLocaleString()}</p>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                {bn ? 'লাইভ প্রিভিউ' : 'Live preview'}
              </span>
              <div className="flex gap-1">
                {(['article', 'feed', 'shop'] as const).map((surface) => (
                  <button
                    key={surface}
                    type="button"
                    onClick={() => setPreviewSurface(surface)}
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-medium transition',
                      previewSurface === surface
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface text-muted hover:text-text',
                    )}
                  >
                    {surface}
                  </button>
                ))}
              </div>
            </div>
            <div
              style={previewBorder}
              className={cn(
                'rounded-card border border-border bg-surface p-3 shadow-sm',
                previewSurface === 'article' && 'border-s-4 border-s-primary',
              )}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span className="rounded-full bg-surface-2 px-2 py-0.5 font-semibold uppercase tracking-wider">
                  {t('ads.sponsored')}
                </span>
                {values.badgeLabel?.trim() ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                    {values.badgeLabel.trim()}
                  </span>
                ) : null}
                {values.advertiserName?.trim() ? (
                  <span className="font-medium text-text">{values.advertiserName.trim()}</span>
                ) : null}
              </div>
              {previewImg ? (
                <img
                  src={previewImg}
                  alt={values.headline || 'Ad preview'}
                  className="mt-2 h-24 w-full rounded-lg object-cover"
                />
              ) : null}
              <p className="mt-2 text-sm font-semibold text-text">
                {values.headline.trim() ||
                  (bn ? 'আপনার বিজ্ঞাপনের শিরোনাম এখানে দেখাবে' : 'Your ad headline appears here')}
              </p>
              <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                {values.body.trim() ||
                  (bn
                    ? 'আর্টিকেল, ফিড ও মার্কেটপ্লেসে পাঠকদের জন্য পরিষ্কার বিবরণ।'
                    : 'Clear supporting message rendered natively on Articles, Feed & Shop.')}
              </p>
              <span
                style={previewCtaStyle}
                className={cn(
                  'mt-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold',
                  !validAccent && 'bg-primary text-on-primary',
                )}
              >
                {values.ctaLabel.trim() || t('ads.defaultCta')}
                <ArrowUpRight size={12} aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>

        {failed ? <Alert tone="danger" title={t('ads.builder.genericError')} /> : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('ads.builder.cancel')}
          </Button>
          <Button type="submit" loading={isCreating} disabled={isCreating}>
            {isCreating ? t('ads.builder.saving') : t('ads.builder.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
