import type { BillboardServedRow } from '@/lib/supabase/types';

export const BILLBOARD_PLACEMENTS = [
  'sidebar_left_1',
  'sidebar_right_1',
  'sidebar_right_2',
  'feed_first',
  'feed_second',
  'post_comments_top',
  'post_footer',
  'mobile_pull',
  'mobile_popup',
  'mobile_slide',
] as const;

export type BillboardPlacement = (typeof BILLBOARD_PLACEMENTS)[number];
export type BillboardTemplate = 'plain' | 'hero' | 'inline';
export type BillboardBadge = 'Sponsored' | 'Announcement' | '';
export type BillboardEventKind = 'impression' | 'click' | 'dismiss';
export type BillboardStatus = 'active' | 'scheduled' | 'draft' | 'expired';

export interface ServedBillboard {
  readonly id: string;
  readonly placement: BillboardPlacement;
  readonly template: BillboardTemplate;
  readonly bodyMarkdown: string;
  readonly bodyHtml: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly badgeLabel: string;
  readonly accentColor: string;
  readonly dismissible: boolean;
  readonly priorityWeight: number;
}

export type BillboardRow = BillboardServedRow;

export interface BillboardDraft {
  readonly internalName: string;
  readonly placement: BillboardPlacement;
  readonly template: BillboardTemplate;
  readonly bodyMarkdown: string;
  readonly bodyHtml: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly badgeLabel: BillboardBadge;
  readonly accentColor: string;
  readonly displayTo: 'all' | 'member' | 'guest';
  readonly targetTags: string[];
  readonly audienceSegment: 'all' | 'new' | 'lurker' | 'trusted';
  readonly targetPlatforms: Array<'web' | 'android'>;
  readonly excludedPaths: string[];
  readonly priorityWeight: number;
  readonly freqCapDaily: number;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly dismissible: boolean;
}

export interface BillboardAdminRow {
  readonly id: string;
  readonly internal_name: string;
  readonly placement: BillboardPlacement;
  readonly template: BillboardTemplate;
  readonly body_markdown: string;
  readonly body_html: string;
  readonly image_url: string;
  readonly image_alt: string;
  readonly cta_label: string;
  readonly cta_url: string;
  readonly badge_label: string;
  readonly accent_color: string;
  readonly display_to: 'all' | 'member' | 'guest';
  readonly target_tags: string[];
  readonly audience_segment: 'all' | 'new' | 'lurker' | 'trusted';
  readonly target_platforms: string[];
  readonly excluded_paths: string[];
  readonly priority_weight: number;
  readonly freq_cap_daily: number;
  readonly starts_at: string | null;
  readonly ends_at: string | null;
  readonly dismissible: boolean;
  readonly is_published: boolean;
  readonly approved_at: string | null;
  readonly created_at: string;
}

export interface BillboardMetricRow {
  readonly id: string;
  readonly internal_name: string;
  readonly status: BillboardStatus;
  readonly impressions: number;
  readonly clicks: number;
  readonly dismissals: number;
  readonly ctr: number;
}

export function isBillboardPlacement(value: string): value is BillboardPlacement {
  return (BILLBOARD_PLACEMENTS as readonly string[]).includes(value);
}

export function hasUnsafeBillboardUrlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return character === '\\' || code < 32 || code === 127;
  });
}

export function safeBillboardUrl(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0 || hasUnsafeBillboardUrlCharacters(value)) return null;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function safeBillboardImage(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0 || hasUnsafeBillboardUrlCharacters(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function safeBillboardAccent(raw: string): string | undefined {
  return /^#[0-9a-fA-F]{6}$/.test(raw.trim()) ? raw.trim() : undefined;
}

/** Select from one shared delivery batch after applying durable suppression. */
export function selectBillboardSlot<T extends { id: string }>(
  items: readonly T[],
  slotIndex: number,
  hidden: ReadonlySet<string> = new Set<string>(),
): T | null {
  const candidates = items.filter((item) => !hidden.has(item.id));
  return candidates[Math.max(0, slotIndex)] ?? null;
}
