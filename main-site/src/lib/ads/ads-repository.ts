import { getSupabase } from '@/lib/supabase/client';
import type { Json } from '@/lib/supabase/types';
import { toDataError } from '@/lib/supabase/errors';
import type {
  AdWalletHistoryRow,
  CampaignCreativeRow,
  CampaignDayRow,
  MyCampaignRow,
  ServedAdRow,
} from '@/lib/supabase/types';
import type {
  AdBiddingStrategy,
  AdCampaignSettingsPatch,
  AdDeliveryDiagnostics,
  AdDiagnosticCheck,
  AdEventKind,
  AdFeedbackReason,
  AdMatchReason,
  AdObjective,
  AdPaymentInstructions,
  AdPaymentRequest,
  AdPlacement,
  AdPlatform,
  AdReachEstimate,
  AdStatus,
  Campaign,
  CampaignCreative,
  CampaignDay,
  CreativeCopy,
  ServedAd,
  WalletEntry,
} from './ads-types';

const VALID_MATCH_REASONS = new Set<AdMatchReason>([
  'exact_targeted',
  'contextual_topic',
  'auto_placement',
  'cross_placement_fill',
  'broad_fill',
  'house_fill',
]);

const VALID_OBJECTIVES = new Set<AdObjective>([
  'awareness',
  'traffic',
  'engagement',
  'conversions',
  'app_installs',
]);

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNum(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function asNumberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map((item) => Number(item)).filter((n) => Number.isInteger(n))
    : [];
}

function toServed(row: ServedAdRow): ServedAd {
  const matchReason =
    row.match_reason && VALID_MATCH_REASONS.has(row.match_reason as AdMatchReason)
      ? (row.match_reason as AdMatchReason)
      : undefined;
  const objective =
    row.objective && VALID_OBJECTIVES.has(row.objective as AdObjective)
      ? (row.objective as AdObjective)
      : undefined;
  return {
    creativeId: row.creative_id,
    campaignId: row.campaign_id,
    headline: row.headline,
    body: row.body,
    imageUrl: row.image_url,
    ...(row.thumb_url ? { thumbUrl: row.thumb_url } : {}),
    ...(row.image_alt ? { imageAlt: row.image_alt } : {}),
    ctaLabel: row.cta_label,
    targetUrl: row.target_url,
    placement: row.placement,
    ...(row.layout ? { layout: row.layout } : {}),
    ...(row.accent_color ? { accentColor: row.accent_color } : {}),
    ...(row.badge_label ? { badgeLabel: row.badge_label } : {}),
    ...(matchReason ? { matchReason } : {}),
    ...(row.why_shown ? { whyShown: row.why_shown } : {}),
    ...(typeof row.quality_score === 'number' ? { qualityScore: row.quality_score } : {}),
    ...(typeof row.effective_ecpm === 'number' ? { effectiveEcpm: row.effective_ecpm } : {}),
    ...(typeof row.is_fallback === 'boolean' ? { isFallback: row.is_fallback } : {}),
    ...(objective ? { objective } : {}),
    ...(row.secondary_cta_label ? { secondaryCtaLabel: row.secondary_cta_label } : {}),
    ...(row.secondary_cta_url ? { secondaryCtaUrl: row.secondary_cta_url } : {}),
    ...(row.advertiser_name ? { advertiserName: row.advertiser_name } : {}),
    ...(row.verified_advertiser === true ? { verifiedAdvertiser: true } : {}),
    ...(row.sponsored_sublabel ? { sponsoredSublabel: row.sponsored_sublabel } : {}),
  };
}

function toCampaign(row: MyCampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    pricing: row.pricing,
    bid: row.bid,
    totalBudget: row.total_budget,
    dailyBudget: row.daily_budget,
    spent: row.spent,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    reviewNote: row.review_note,
    creativeCount: row.creative_count,
    impressions: row.impressions,
    clicks: row.clicks,
    spendToday: row.spend_today,
  };
}

function toCreative(row: CampaignCreativeRow): CampaignCreative {
  return {
    id: row.id,
    placement: row.placement,
    headline: row.headline,
    body: row.body,
    imageUrl: row.image_url,
    ...(row.thumb_url ? { thumbUrl: row.thumb_url } : {}),
    ...(row.image_alt ? { imageAlt: row.image_alt } : {}),
    ctaLabel: row.cta_label,
    targetUrl: row.target_url,
    ...(row.layout ? { layout: row.layout } : {}),
    ...(row.accent_color ? { accentColor: row.accent_color } : {}),
    ...(row.badge_label ? { badgeLabel: row.badge_label } : {}),
    ...(row.platforms ? { platforms: row.platforms } : {}),
    isEnabled: row.is_enabled,
    impressions: row.impressions,
    clicks: row.clicks,
    spend: row.spend,
  };
}

const VIEWER_TOKEN_KEY = 'bsdc_ad_viewer_v1';
let sessionViewerToken = '';

function createViewerToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}`;
}

export function getOrCreateAdViewerToken(): string {
  if (sessionViewerToken.length >= 16) return sessionViewerToken;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(VIEWER_TOKEN_KEY)?.trim() ?? '';
      if (/^[A-Za-z0-9_-]{16,80}$/.test(existing)) {
        sessionViewerToken = existing;
        return sessionViewerToken;
      }
      const next = createViewerToken();
      window.localStorage.setItem(VIEWER_TOKEN_KEY, next);
      sessionViewerToken = next;
      return next;
    }
  } catch {
    // Storage blocked: fall back to per-tab token below.
  }
  sessionViewerToken = createViewerToken();
  return sessionViewerToken;
}

const HIDDEN_ADS_KEY = 'bsdc:ads:hidden:v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const memoryHidden = new Set<string>();

/** Locally hidden creative IDs (valid UUIDs only) so hides work immediately for guests & members. */
export function getHiddenCreativeIds(): string[] {
  const merged = new Set<string>(memoryHidden);
  if (typeof window === 'undefined') return [...merged].slice(-40);
  try {
    const raw = window.localStorage.getItem(HIDDEN_ADS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && UUID_RE.test(item)) merged.add(item);
        }
      }
    }
  } catch {
    // Storage blocked: rely on in-memory set.
  }
  return [...merged].slice(-40);
}

export function rememberHiddenCreative(creativeId: string): void {
  if (!UUID_RE.test(creativeId)) return;
  memoryHidden.add(creativeId);
  try {
    const next = [...new Set([...getHiddenCreativeIds(), creativeId])].slice(-40);
    window.localStorage.setItem(HIDDEN_ADS_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: ignore.
  }
}

export interface ServeAdsOptions {
  language?: 'bn' | 'en';
  contentLanguage?: 'bn' | 'en';
  topic?: string;
  topics?: readonly string[];
  city?: string;
  includeViewerToken?: boolean;
  excludeCreatives?: readonly string[];
  allowFallback?: boolean;
  slotContext?: string;
}

let useLegacyServeAdsSignature = false;
let useLegacyRecordAdEventSignature = false;

/** Detects PostgREST PGRST202 / Postgres 42883 when a preview or rolling deploy runs against a pre-0207 schema. */
function isMissingRpcSignature(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === 'PGRST202' || candidate.code === '42883') return true;
  return (
    typeof candidate.message === 'string' &&
    candidate.message.includes('Could not find the function')
  );
}

/** Resets cached RPC-signature downgrade flags (deterministic unit tests only). */
export function resetAdSignatureFallbackForTests(): void {
  useLegacyServeAdsSignature = false;
  useLegacyRecordAdEventSignature = false;
}

/** Ads for one slot. Guests are served too; the function leaks no bids. */
/**
 * The same-origin edge read (`GET /api/ads/serve`, `functions/api/ads/serve.ts`).
 *
 * The endpoint runs the identical `serve_ads` RPC with the identical
 * argument cleaning and signature fallback, one hop from the reader instead
 * of a cross-origin round trip. Any failure — endpoint down, malformed
 * payload, timeout — returns null and the caller falls through to the
 * direct RPC path below, unchanged. Signature-downgrade learning stays
 * client-side for that path; the endpoint does its own per-request.
 */
async function fetchAdsFromEdge(
  placement: AdPlacement,
  limit: number,
  options: ServeAdsOptions,
): Promise<ServedAd[] | null> {
  if (typeof fetch !== 'function') return null;
  const params = new URLSearchParams({ placement, limit: String(limit) });
  if (options.language) params.set('language', options.language);
  if (options.topic && options.topic.trim().length > 0) params.set('topic', options.topic.trim());
  if (options.city && options.city.trim().length > 0) params.set('city', options.city.trim());
  if (options.topics && options.topics.length > 0) {
    const clean = [
      ...new Set(options.topics.map((item) => item.trim()).filter((item) => item.length > 0)),
    ].slice(0, 16);
    if (clean.length > 0) params.set('topics', clean.join(','));
  }
  if (options.includeViewerToken) params.set('viewer_token', getOrCreateAdViewerToken());
  if (options.excludeCreatives && options.excludeCreatives.length > 0) {
    const cleanIds = [...new Set(options.excludeCreatives.filter((id) => UUID_RE.test(id)))].slice(
      0,
      40,
    );
    if (cleanIds.length > 0) params.set('exclude', cleanIds.join(','));
  }
  if (typeof options.allowFallback === 'boolean') {
    params.set('allow_fallback', String(options.allowFallback));
  }
  if (options.contentLanguage) params.set('content_language', options.contentLanguage);
  if (options.slotContext && options.slotContext.trim().length > 0) {
    params.set('slot_context', options.slotContext.trim().slice(0, 48));
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller === null ? null : setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(`/api/ads/serve?${params.toString()}`, {
      headers: { accept: 'application/json' },
      ...(controller === null ? {} : { signal: controller.signal }),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const payload = (await response.json()) as { ads?: unknown };
    if (!Array.isArray(payload.ads)) return null;
    const rows = payload.ads;
    if (!rows.every((row) => row !== null && typeof row === 'object')) return null;
    return (rows as ServedAdRow[]).map(toServed);
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function fetchAds(
  placement: AdPlacement,
  limit = 1,
  options: ServeAdsOptions = {},
): Promise<ServedAd[]> {
  const fromEdge = await fetchAdsFromEdge(placement, limit, options);
  if (fromEdge !== null) return fromEdge;
  const baseArgs: {
    p_placement: AdPlacement;
    p_limit: number;
    p_platform: 'web';
    p_language?: string;
    p_topic?: string;
    p_city?: string;
    p_topics?: string[];
    p_viewer_token?: string;
  } = {
    p_placement: placement,
    p_limit: limit,
    p_platform: 'web',
  };
  if (options.language) baseArgs.p_language = options.language;
  if (options.topic && options.topic.trim().length > 0) baseArgs.p_topic = options.topic.trim();
  if (options.city && options.city.trim().length > 0) baseArgs.p_city = options.city.trim();
  if (options.topics && options.topics.length > 0) {
    const clean = [
      ...new Set(options.topics.map((item) => item.trim()).filter((item) => item.length > 0)),
    ].slice(0, 16);
    if (clean.length > 0) baseArgs.p_topics = clean;
  }
  if (options.includeViewerToken) {
    baseArgs.p_viewer_token = getOrCreateAdViewerToken();
  }

  const extendedArgs: typeof baseArgs & {
    p_exclude_creatives?: string[];
    p_allow_fallback?: boolean;
    p_content_language?: string;
    p_slot_context?: string;
  } = { ...baseArgs };
  let hasExtended = false;
  if (options.excludeCreatives && options.excludeCreatives.length > 0) {
    const cleanIds = [...new Set(options.excludeCreatives.filter((id) => UUID_RE.test(id)))].slice(
      0,
      40,
    );
    if (cleanIds.length > 0) {
      extendedArgs.p_exclude_creatives = cleanIds;
      hasExtended = true;
    }
  }
  if (typeof options.allowFallback === 'boolean') {
    extendedArgs.p_allow_fallback = options.allowFallback;
    hasExtended = true;
  }
  if (options.contentLanguage) {
    extendedArgs.p_content_language = options.contentLanguage;
    hasExtended = true;
  }
  if (options.slotContext && options.slotContext.trim().length > 0) {
    extendedArgs.p_slot_context = options.slotContext.trim().slice(0, 48);
    hasExtended = true;
  }

  const primaryArgs = useLegacyServeAdsSignature ? baseArgs : extendedArgs;
  const first = await getSupabase().rpc('serve_ads', primaryArgs).returns<ServedAdRow[]>();
  if (!first.error) {
    return (first.data ?? []).map(toServed);
  }
  if (!useLegacyServeAdsSignature && hasExtended && isMissingRpcSignature(first.error)) {
    useLegacyServeAdsSignature = true;
    const fallback = await getSupabase().rpc('serve_ads', baseArgs).returns<ServedAdRow[]>();
    if (fallback.error) throw toDataError(fallback.error);
    return (fallback.data ?? []).map(toServed);
  }
  throw toDataError(first.error);
}

export interface RecordAdEventOptions {
  slotPlacement?: AdPlacement;
  dwellMs?: number;
  viewable?: boolean;
}

/**
 * Report a viewed or clicked ad. The database decides whether it counts, so
 * a repeated call is harmless and never charges twice.
 */
export async function recordEvent(
  creativeId: string,
  kind: AdEventKind,
  options: RecordAdEventOptions = {},
): Promise<boolean> {
  const baseArgs = {
    p_creative_id: creativeId,
    p_kind: kind,
    p_viewer_token: getOrCreateAdViewerToken(),
  };
  const extendedArgs: typeof baseArgs & {
    p_slot_placement?: AdPlacement;
    p_dwell_ms?: number;
    p_viewable?: boolean;
  } = { ...baseArgs };
  let hasExtended = false;
  if (options.slotPlacement) {
    extendedArgs.p_slot_placement = options.slotPlacement;
    hasExtended = true;
  }
  if (typeof options.dwellMs === 'number' && Number.isFinite(options.dwellMs)) {
    extendedArgs.p_dwell_ms = Math.max(0, Math.min(3_600_000, Math.round(options.dwellMs)));
    hasExtended = true;
  }
  if (typeof options.viewable === 'boolean') {
    extendedArgs.p_viewable = options.viewable;
    hasExtended = true;
  }

  const primaryArgs = useLegacyRecordAdEventSignature ? baseArgs : extendedArgs;
  const first = await getSupabase().rpc('record_ad_event', primaryArgs);
  if (!first.error) return first.data === true;
  if (!useLegacyRecordAdEventSignature && hasExtended && isMissingRpcSignature(first.error)) {
    useLegacyRecordAdEventSignature = true;
    const fallback = await getSupabase().rpc('record_ad_event', baseArgs);
    if (fallback.error) throw toDataError(fallback.error);
    return fallback.data === true;
  }
  throw toDataError(first.error);
}

/** Submit signed-in viewer feedback (hide / not relevant / report) feeding into quality score. */
export async function submitAdFeedback(
  creativeId: string,
  reason: AdFeedbackReason = 'hide',
): Promise<boolean> {
  rememberHiddenCreative(creativeId);
  const { data, error } = await getSupabase().rpc('ad_submit_feedback', {
    p_creative_id: creativeId,
    p_reason: reason,
  });
  if (error) throw toDataError(error);
  return data === true;
}

/** Live delivery health diagnostics for one advertiser campaign (`ad_delivery_diagnostics`). */
export async function fetchAdDiagnostics(campaignId: string): Promise<AdDeliveryDiagnostics> {
  const { data, error } = await getSupabase().rpc('ad_delivery_diagnostics', {
    p_campaign_id: campaignId,
  });
  if (error) throw toDataError(error);
  const raw = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<
    string,
    unknown
  >;
  const checksRaw = Array.isArray(raw.checks) ? raw.checks : [];
  const checks: AdDiagnosticCheck[] = checksRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      code: asText(item.code),
      level:
        item.level === 'pass' || item.level === 'warn' || item.level === 'fail'
          ? item.level
          : 'warn',
      label: asText(item.label),
    }));
  const verdictRaw = asText(raw.status_verdict, 'pending');
  const statusVerdict: AdDeliveryDiagnostics['statusVerdict'] =
    verdictRaw === 'delivering' ||
    verdictRaw === 'limited' ||
    verdictRaw === 'blocked' ||
    verdictRaw === 'paused' ||
    verdictRaw === 'pending'
      ? verdictRaw
      : 'pending';
  const langRaw = asText(raw.target_language, 'any');
  return {
    campaignId: asText(raw.campaign_id, campaignId),
    healthScore: asNum(raw.health_score, 0),
    statusVerdict,
    objective: (VALID_OBJECTIVES.has(asText(raw.objective) as AdObjective)
      ? asText(raw.objective)
      : 'traffic') as AdObjective,
    biddingStrategy: asText(raw.bidding_strategy, 'auto_ecpm') as AdBiddingStrategy,
    pacingMode: raw.pacing_mode === 'accelerated' ? 'accelerated' : 'even',
    pacingMultiplier: asNum(raw.pacing_multiplier, 1),
    autoPlacements: raw.auto_placements === true,
    freqCapDaily: asNum(raw.freq_cap_daily, 8),
    abRotation:
      raw.ab_rotation === 'even' || raw.ab_rotation === 'weighted' ? raw.ab_rotation : 'bandit',
    daypartHours: asNumberArray(raw.daypart_hours),
    utmCampaign: asText(raw.utm_campaign),
    targetLanguage: langRaw === 'bn' || langRaw === 'en' ? langRaw : 'any',
    targetCities: asStringArray(raw.target_cities),
    targetTopics: asStringArray(raw.target_topics),
    coveredPlacements: asStringArray(raw.covered_placements) as AdPlacement[],
    coveredPlatforms: asStringArray(raw.covered_platforms) as AdPlatform[],
    enabledCreatives: asNum(raw.enabled_creatives, 0),
    totalCreatives: asNum(raw.total_creatives, 0),
    avgQualityScore: asNum(raw.avg_quality_score, 75),
    predictedCtrBps: asNum(raw.predicted_ctr_bps, 140),
    effectiveEcpmPoisha: asNum(raw.effective_ecpm_poisha, 0),
    walletBalancePoisha: asNum(raw.wallet_balance_poisha, 0),
    budgetRemainingPoisha: asNum(raw.budget_remaining_poisha, 0),
    spendTodayPoisha: asNum(raw.spend_today_poisha, 0),
    impressions24h: asNum(raw.impressions_24h, 0),
    clicks24h: asNum(raw.clicks_24h, 0),
    hidesTotal: asNum(raw.hides_total, 0),
    spamRejections24h: asNum(raw.spam_rejections_24h, 0),
    checks,
    recommendations: asStringArray(raw.recommendations),
  };
}

/** Update live delivery & optimization settings for a campaign (`ad_update_campaign_settings`). */
export async function updateAdCampaignSettings(
  campaignId: string,
  patch: AdCampaignSettingsPatch,
): Promise<void> {
  const { error } = await getSupabase().rpc('ad_update_campaign_settings', {
    p_campaign_id: campaignId,
    p: patch as unknown as Json,
  });
  if (error) throw toDataError(error);
}

/** Live auction reach, win-rate & recommended bid estimator (`ad_estimate_reach`). */
export async function estimateAdReach(params: {
  placement: AdPlacement;
  autoPlacements: boolean;
  platforms: readonly AdPlatform[];
  language: 'any' | 'bn' | 'en';
  cities: readonly string[];
  topics: readonly string[];
  pricing: 'cpm' | 'cpc';
  bidPoisha: number;
  dailyBudgetPoisha: number;
}): Promise<AdReachEstimate> {
  const { data, error } = await getSupabase().rpc('ad_estimate_reach', {
    p_placement: params.placement,
    p_auto_placements: params.autoPlacements,
    p_platforms: [...params.platforms],
    p_language: params.language,
    p_cities: [...params.cities],
    p_topics: [...params.topics],
    p_pricing: params.pricing,
    p_bid: Math.max(100, Math.round(params.bidPoisha)),
    p_daily_budget: Math.max(0, Math.round(params.dailyBudgetPoisha)),
  });
  if (error) throw toDataError(error);
  const raw = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<
    string,
    unknown
  >;
  const band = asText(raw.audience_band, 'balanced');
  const comp = asText(raw.competition, 'low');
  return {
    audienceBand: band === 'narrow' || band === 'broad' ? band : 'balanced',
    competition: comp === 'high' || comp === 'medium' ? comp : 'low',
    activeCompetitors: asNum(raw.active_competitors, 0),
    winRatePct: asNum(raw.win_rate_pct, 50),
    predictedCtrBps: asNum(raw.predicted_ctr_bps, 140),
    yourEcpmPoisha: asNum(raw.your_ecpm_poisha, 0),
    medianEcpmPoisha: asNum(raw.median_ecpm_poisha, 2400),
    recommendedBidMinPoisha: asNum(raw.recommended_bid_min_poisha, 150),
    recommendedBidMaxPoisha: asNum(raw.recommended_bid_max_poisha, 400),
    estDailyImpressionsLow: asNum(raw.est_daily_impressions_low, 0),
    estDailyImpressionsHigh: asNum(raw.est_daily_impressions_high, 0),
    estDailyClicksLow: asNum(raw.est_daily_clicks_low, 0),
    estDailyClicksHigh: asNum(raw.est_daily_clicks_high, 0),
  };
}

export async function fetchCampaigns(limit = 50): Promise<Campaign[]> {
  const { data, error } = await getSupabase()
    .rpc('my_campaigns', { p_limit: limit })
    .returns<MyCampaignRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map(toCampaign);
}

export async function fetchCreatives(campaignId: string): Promise<CampaignCreative[]> {
  const { data, error } = await getSupabase()
    .rpc('campaign_creatives', { p_campaign_id: campaignId })
    .returns<CampaignCreativeRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map(toCreative);
}

export async function fetchDaily(campaignId: string, days = 14): Promise<CampaignDay[]> {
  const { data, error } = await getSupabase()
    .rpc('campaign_daily', { p_campaign_id: campaignId, p_days: days })
    .returns<CampaignDayRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map((row) => ({
    day: row.day,
    impressions: row.impressions,
    clicks: row.clicks,
    spend: row.spend,
  }));
}

export async function fetchWalletBalance(): Promise<number> {
  const { data, error } = await getSupabase().rpc('ad_wallet_balance');
  if (error) throw toDataError(error);
  return data ?? 0;
}

export async function fetchWalletHistory(limit = 50): Promise<WalletEntry[]> {
  const { data, error } = await getSupabase()
    .rpc('ad_wallet_history', { p_limit: limit })
    .returns<AdWalletHistoryRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    kind: row.kind,
    amount: row.amount,
    memo: row.memo,
    reference: row.reference,
    createdAt: row.created_at,
  }));
}

/** Copy only: placement, image and destination remain a staff decision. */
export async function editCreativeCopy(creativeId: string, copy: CreativeCopy): Promise<void> {
  const { error } = await getSupabase().rpc('edit_campaign_creative', {
    p_creative_id: creativeId,
    p_headline: copy.headline.trim(),
    p_body: copy.body,
    p_cta_label: copy.ctaLabel,
  });
  if (error) throw toDataError(error);
}

export async function setCampaignPaused(campaignId: string, paused: boolean): Promise<AdStatus> {
  const { data, error } = await getSupabase().rpc('set_campaign_paused', {
    p_campaign_id: campaignId,
    p_paused: paused,
  });
  if (error) throw toDataError(error);
  return data;
}

// --- Self-service campaigns and bKash payments (0101) ----------------------

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toPaymentRequest(row: unknown): AdPaymentRequest {
  const r = asObject(row);
  const status = r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending';
  return {
    id: asText(r.id),
    campaignId: asText(r.campaign_id),
    amountPoisha: Number(r.amount_poisha ?? 0),
    txnId: asText(r.txn_id),
    status,
    reviewNote: asText(r.review_note),
    createdAt: asText(r.created_at),
    decidedAt: typeof r.decided_at === 'string' ? r.decided_at : null,
  };
}

export async function fetchPaymentInstructions(): Promise<AdPaymentInstructions> {
  const { data, error } = await getSupabase().rpc('ad_payment_instructions');
  if (error) throw toDataError(error);
  const r = asObject(data);
  const bikash =
    typeof r.bikash_number === 'string' && r.bikash_number.trim() !== '' ? r.bikash_number : null;
  return {
    bikashNumber: bikash,
    minBudgetPoisha: Number(r.min_budget_poisha ?? 10000),
    maxBudgetPoisha: Number(r.max_budget_poisha ?? 10000000),
    minBidPoisha: Number(r.min_bid_poisha ?? 100),
    maxBidPoisha: Number(r.max_bid_poisha ?? 1000000),
    dailyCapMinPoisha: Number(r.daily_cap_min_poisha ?? 1000),
  };
}

/** Builds a draft campaign with its one creative. Returns the new campaign id. */
export async function createCampaign(payload: Json): Promise<string> {
  const { data, error } = await getSupabase().rpc('ad_create_campaign', { p: payload });
  if (error) throw toDataError(error);
  const id = asObject(data).campaign_id;
  if (typeof id !== 'string' || id === '') throw new Error('ads/no-campaign-id');
  return id;
}

export async function submitPayment(
  campaignId: string,
  input: { sender: string; account: string; txn: string },
): Promise<void> {
  const { error } = await getSupabase().rpc('ad_submit_payment', {
    p_campaign_id: campaignId,
    p_sender: input.sender,
    p_account: input.account.trim(),
    p_txn: input.txn.trim(),
  });
  if (error) throw toDataError(error);
}

export async function fetchPaymentRequests(limit = 30): Promise<AdPaymentRequest[]> {
  const { data, error } = await getSupabase().rpc('ad_my_payment_requests', { p_limit: limit });
  if (error) throw toDataError(error);
  return Array.isArray(data) ? data.map(toPaymentRequest) : [];
}

export async function sendForReview(campaignId: string): Promise<void> {
  const { error } = await getSupabase().rpc('ad_owner_submit_campaign', {
    p_campaign_id: campaignId,
  });
  if (error) throw toDataError(error);
}

// ---------------------------- advertising credits ----------------------------
//
// 1 credit = 1 taka, minimum 500, paid by bKash, reviewed by staff.
// See migration 0115. The price is computed on the server from the credit
// count, so nothing here sends a price — only a count and the payment proof.

/** The bKash transaction an advertiser paid with, and what they are owed. */
export interface AdCreditRequest {
  id: string;
  credits: number;
  pricePoisha: number;
  method: 'bkash';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reviewNote: string;
  createdAt: string;
  decidedAt: string | null;
}

export interface MyAdCredits {
  balancePoisha: number;
  requests: AdCreditRequest[];
}

/** One row of the staff review queue, with the advertiser's name attached. */
export interface AdCreditQueueRow {
  id: string;
  uid: string;
  displayName: string;
  username: string;
  credits: number;
  pricePoisha: number;
  method: 'bkash';
  senderNumber: string;
  txnId: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reviewNote: string;
  createdAt: string;
  decidedAt: string | null;
}

function toCreditRequest(r: Record<string, unknown>): AdCreditRequest {
  return {
    id: asText(r.id),
    credits: Number(r.credits ?? 0),
    pricePoisha: Number(r.price_poisha ?? 0),
    method: 'bkash',
    status: (typeof r.status === 'string' ? r.status : 'pending') as AdCreditRequest['status'],
    reviewNote: asText(r.review_note),
    createdAt: asText(r.created_at),
    decidedAt: typeof r.decided_at === 'string' ? r.decided_at : null,
  };
}

/** The advertiser's wallet balance and their credit request history. */
export async function fetchMyAdCredits(limit = 50): Promise<MyAdCredits> {
  const { data, error } = await getSupabase().rpc('my_ad_credit_requests', { p_limit: limit });
  if (error) throw toDataError(error);
  const r = asObject(data);
  return {
    balancePoisha: Number(r.balance_poisha ?? 0),
    requests: Array.isArray(r.requests)
      ? r.requests.map((row) => toCreditRequest(asObject(row)))
      : [],
  };
}

/** Asks for credits after a bKash payment. Returns the request the server recorded. */
export async function requestAdCredits(input: {
  credits: number;
  senderNumber: string;
  txnId: string;
}): Promise<AdCreditRequest> {
  const { data, error } = await getSupabase().rpc('request_ad_credits', {
    p_credits: input.credits,
    p_sender_number: input.senderNumber.trim(),
    p_txn_id: input.txnId.trim(),
  });
  if (error) throw toDataError(error);
  return toCreditRequest(asObject(data));
}

/** The staff review queue, oldest request first so the backlog drains in order. */
export async function fetchAdCreditQueue(
  status: 'pending' | 'approved' | 'rejected' = 'pending',
  limit = 100,
): Promise<AdCreditQueueRow[]> {
  const { data, error } = await getSupabase().rpc('ad_credit_queue', {
    p_status: status,
    p_limit: limit,
  });
  if (error) throw toDataError(error);
  return Array.isArray(data)
    ? data.map((row) => {
        const r = asObject(row);
        return {
          id: asText(r.id),
          uid: asText(r.uid),
          displayName: asText(r.display_name, 'Member'),
          username: asText(r.username),
          credits: Number(r.credits ?? 0),
          pricePoisha: Number(r.price_poisha ?? 0),
          method: 'bkash' as const,
          senderNumber: asText(r.sender_number),
          txnId: asText(r.txn_id),
          status: (typeof r.status === 'string'
            ? r.status
            : 'pending') as AdCreditQueueRow['status'],
          reviewNote: asText(r.review_note),
          createdAt: asText(r.created_at),
          decidedAt: typeof r.decided_at === 'string' ? r.decided_at : null,
        };
      })
    : [];
}

export async function decideAdCreditRequest(
  id: string,
  decision: 'approve' | 'reject',
  note = '',
): Promise<void> {
  const { error } = await getSupabase().rpc('decide_ad_credit_request', {
    p_purchase_id: id,
    p_decision: decision,
    p_note: note.trim(),
  });
  if (error) throw toDataError(error);
}
