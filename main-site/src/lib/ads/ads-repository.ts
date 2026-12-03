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
  AdEventKind,
  AdPaymentInstructions,
  AdPaymentRequest,
  AdPlacement,
  AdStatus,
  Campaign,
  CampaignCreative,
  CampaignDay,
  CreativeCopy,
  ServedAd,
  WalletEntry,
} from './ads-types';

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toServed(row: ServedAdRow): ServedAd {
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

export interface ServeAdsOptions {
  language?: 'bn' | 'en';
  topic?: string;
  city?: string;
}

/** Ads for one slot. Guests are served too; the function leaks no bids. */
export async function fetchAds(
  placement: AdPlacement,
  limit = 1,
  options: ServeAdsOptions = {},
): Promise<ServedAd[]> {
  const args: {
    p_placement: AdPlacement;
    p_limit: number;
    p_platform: 'web';
    p_language?: string;
    p_topic?: string;
    p_city?: string;
  } = {
    p_placement: placement,
    p_limit: limit,
    p_platform: 'web',
  };
  if (options.language) args.p_language = options.language;
  if (options.topic && options.topic.trim().length > 0) args.p_topic = options.topic.trim();
  if (options.city && options.city.trim().length > 0) args.p_city = options.city.trim();

  const { data, error } = await getSupabase().rpc('serve_ads', args).returns<ServedAdRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map(toServed);
}

/**
 * Report a viewed or clicked ad. The database decides whether it counts, so
 * a repeated call is harmless and never charges twice.
 */
export async function recordEvent(creativeId: string, kind: AdEventKind): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('record_ad_event', {
    p_creative_id: creativeId,
    p_kind: kind,
    p_viewer_token: getOrCreateAdViewerToken(),
  });
  if (error) throw toDataError(error);
  return data === true;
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
