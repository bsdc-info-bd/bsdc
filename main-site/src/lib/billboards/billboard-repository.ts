import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type { Json } from '@/lib/supabase/types';
import type {
  BillboardAdminRow,
  BillboardDraft,
  BillboardEventKind,
  BillboardMetricRow,
  BillboardPlacement,
  BillboardRow,
  ServedBillboard,
} from './billboard-types';

const VIEWER_KEY = 'bsdc_billboard_viewer_v1';
let memoryViewerToken = '';
let pageSessionPath = '';
let pageSessionKey = '';
const PAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;

/** One opaque key shared by every billboard slot on the current page view. */
export function billboardPageKey(path?: string): string {
  // Display paths can differ between a rail and an inline slot. In a browser,
  // the actual location is the page-session boundary; path is only an SSR fallback.
  const cleanPath = typeof window === 'undefined' ? path?.trim() || '/' : window.location.pathname;
  if (pageSessionPath !== cleanPath || !PAGE_KEY_PATTERN.test(pageSessionKey)) {
    pageSessionPath = cleanPath;
    pageSessionKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : billboardEventKey(cleanPath, 'impression', '', String(Date.now()));
  }
  return pageSessionKey;
}

/** Accept only keys understood by the SQL RPC; otherwise use the page default. */
export function resolveBillboardPageKey(explicitKey: string | undefined, path?: string): string {
  const candidate = explicitKey?.trim() ?? '';
  return PAGE_KEY_PATTERN.test(candidate) ? candidate : billboardPageKey(path);
}

function viewerToken(): string {
  if (memoryViewerToken.length >= 16) return memoryViewerToken;
  try {
    const existing = window.localStorage.getItem(VIEWER_KEY)?.trim() ?? '';
    if (/^[A-Za-z0-9_-]{16,80}$/.test(existing)) {
      memoryViewerToken = existing;
      return existing;
    }
    const next = crypto.randomUUID().replace(/-/g, '');
    window.localStorage.setItem(VIEWER_KEY, next);
    memoryViewerToken = next;
    return next;
  } catch {
    memoryViewerToken = crypto.randomUUID().replace(/-/g, '');
    return memoryViewerToken;
  }
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function toServedBillboard(row: BillboardRow): ServedBillboard {
  return {
    id: row.id,
    placement: row.placement,
    template: row.template,
    bodyMarkdown: row.body_markdown ?? '',
    bodyHtml: row.body_html ?? '',
    imageUrl: row.image_url ?? '',
    imageAlt: row.image_alt ?? '',
    ctaLabel: row.cta_label ?? '',
    ctaUrl: row.cta_url ?? '',
    badgeLabel: row.badge_label ?? '',
    accentColor: row.accent_color ?? '',
    dismissible: boolean(row.dismissible, true),
    priorityWeight: number(row.priority_weight, 5),
  };
}

export async function fetchBillboards(
  placement: BillboardPlacement,
  options: { path?: string; tags?: readonly string[]; limit?: number; pageKey?: string } = {},
): Promise<ServedBillboard[]> {
  const path = options.path ?? (typeof window === 'undefined' ? '/' : window.location.pathname);
  const { data, error } = await getSupabase()
    .rpc('serve_billboards', {
      p_path: path,
      p_tags: [...new Set((options.tags ?? []).map((tag) => tag.trim()).filter(Boolean))].slice(
        0,
        16,
      ),
      p_placement: placement,
      p_limit: Math.max(1, Math.min(6, options.limit ?? 1)),
      p_viewer_token: viewerToken(),
      p_platform: 'web',
      p_page_key: options.pageKey ?? billboardPageKey(path),
    })
    .returns<BillboardRow[]>();
  if (error) throw toDataError(error);
  return (data ?? []).map(toServedBillboard);
}

// Billboards and ads are part of the page and are never dismissable. Readers
// who hid units under the old dismissable policy must see every unit again,
// so every persisted hide state is erased on boot: the localStorage and
// sessionStorage keys any earlier build used, and the IndexedDB stores the
// offline layer may hold. Nothing writes these keys anymore.
const LEGACY_HIDDEN_KEY = 'bsdc:billboards:hidden:v1';
const LEGACY_HIDDEN_PATTERNS = [
  'bsdc:billboards:hidden',
  'bsdc.billboards.hidden',
  'bsdc_ads:hidden',
  'bsdc:hiddenAds',
  'dismissed_ads',
  'hidden_billboards',
];
function purgeLegacyHiddenStates(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_HIDDEN_KEY);
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index);
      if (key === null) continue;
      if (LEGACY_HIDDEN_PATTERNS.some((pattern) => key.toLowerCase().includes(pattern))) {
        window.localStorage.removeItem(key);
      }
    }
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key === null) continue;
      if (LEGACY_HIDDEN_PATTERNS.some((pattern) => key.toLowerCase().includes(pattern))) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Storage unavailable: nothing to clean up.
  }
  const idb = window.indexedDB;
  if (idb === undefined) return;
  try {
    const open = idb.open('bsdc-offline');
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onsuccess = () => {
      const db = open.result;
      for (const name of ['billboard-hidden', 'dismissed-ads', 'hidden-ads']) {
        if (![...db.objectStoreNames].includes(name)) continue;
        try {
          db.transaction(name, 'readwrite').objectStore(name).clear();
        } catch {
          // The store is owned by another version; skip it.
        }
      }
      db.close();
    };
  } catch {
    // IndexedDB blocked: the local storage sweep already ran.
  }
}
purgeLegacyHiddenStates();

/** Stable, opaque idempotency keys: retries do not inflate metrics. */
export function billboardEventKey(
  id: string,
  kind: BillboardEventKind,
  token: string,
  nonce = '',
): string {
  const bucket = nonce || (kind === 'impression' ? new Date().toISOString().slice(0, 10) : 'event');
  const input = `${id}:${kind}:${token}:${bucket}`;
  let a = 2166136261;
  let b = 2246822519;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    a = Math.imul(a ^ code, 16777619) >>> 0;
    b = Math.imul(b ^ code, 3266489917) >>> 0;
  }
  const hex = `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** A fresh key for a real viewing/action; callers retain it across retries. */
export function createBillboardEventKey(id: string, kind: BillboardEventKind): string {
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return billboardEventKey(id, kind, '', nonce);
}

export async function recordBillboardEvent(
  id: string,
  kind: BillboardEventKind,
  dwellMs = 0,
  viewable = true,
  eventKey?: string,
  pageKey?: string,
): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('record_billboard_event', {
    p_billboard_id: id,
    p_kind: kind,
    p_viewer_token: viewerToken(),
    p_event_key: eventKey ?? createBillboardEventKey(id, kind),
    p_dwell_ms: Math.max(0, Math.min(3_600_000, Math.round(dwellMs))),
    p_viewable: viewable,
    p_page_key: pageKey ?? billboardPageKey(),
  });
  if (error) throw toDataError(error);
  return data === true;
}

export interface BillboardDraftPayload {
  p_id: string | null;
  p_data: Json;
}

export function billboardDraftPayload(
  id: string | null,
  draft: BillboardDraft,
): BillboardDraftPayload {
  return {
    p_id: id,
    p_data: {
      internal_name: draft.internalName,
      placement: draft.placement,
      template: draft.template,
      body_markdown: draft.bodyMarkdown,
      body_html: draft.bodyHtml,
      image_url: draft.imageUrl,
      image_alt: draft.imageAlt,
      cta_label: draft.ctaLabel,
      cta_url: draft.ctaUrl,
      badge_label: draft.badgeLabel,
      accent_color: draft.accentColor,
      display_to: draft.displayTo,
      target_tags: draft.targetTags,
      audience_segment: draft.audienceSegment,
      target_platforms: draft.targetPlatforms,
      excluded_paths: draft.excludedPaths,
      priority_weight: draft.priorityWeight,
      freq_cap_daily: draft.freqCapDaily,
      starts_at: draft.startsAt || null,
      ends_at: draft.endsAt || null,
      dismissible: draft.dismissible,
    },
  };
}

export async function saveBillboard(id: string | null, draft: BillboardDraft): Promise<string> {
  const payload = billboardDraftPayload(id, draft);
  const { data, error } = await getSupabase().rpc('admin_billboard_upsert', payload);
  if (error) throw toDataError(error);
  return text(data);
}

export async function listBillboards(): Promise<BillboardAdminRow[]> {
  const { data, error } = await getSupabase().rpc('admin_billboard_list', { p_limit: 200 });
  if (error) throw toDataError(error);
  return (data ?? []) as unknown as BillboardAdminRow[];
}

export async function reviewBillboard(
  id: string,
  approved: boolean,
  published: boolean,
): Promise<void> {
  const { error } = await getSupabase().rpc('admin_billboard_review', {
    p_id: id,
    p_approved: approved,
    p_published: published,
  });
  if (error) throw toDataError(error);
}

export async function deleteBillboard(id: string): Promise<void> {
  const { error } = await getSupabase().rpc('admin_billboard_delete', { p_id: id });
  if (error) throw toDataError(error);
}

export async function fetchBillboardMetrics(): Promise<BillboardMetricRow[]> {
  const { data, error } = await getSupabase().rpc('admin_billboard_metrics');
  if (error) throw toDataError(error);
  const rows = (data ?? []) as unknown as BillboardMetricRow[];
  return rows.map((row) => ({
    ...row,
    impressions: number(row.impressions),
    clicks: number(row.clicks),
    dismissals: number(row.dismissals),
    ctr: number(row.ctr),
  }));
}
