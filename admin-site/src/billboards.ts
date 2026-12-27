export const BILLBOARD_ALLOWED_MARKUP = new Set([
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'code',
  'pre',
  'span',
  'div',
  'h2',
  'h3',
  'h4',
  'img',
]);

const RAW_HTML_TAG = /<\s*\/?\s*([a-zA-Z][a-zA-Z0-9]*)(?=\s|\/?>)/g;

/** Raw HTML in either authoring field must use the same safe element subset. */
export function hasDisallowedBillboardMarkup(value: string): boolean {
  for (const match of value.matchAll(RAW_HTML_TAG)) {
    const tag = match[1]?.toLowerCase();
    if (!tag || !BILLBOARD_ALLOWED_MARKUP.has(tag)) return true;
  }
  return false;
}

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
export type BillboardStatus = 'active' | 'scheduled' | 'draft' | 'expired';

import type { AspectPreset } from './ad-media';

/** Billboard image upload limits, shared by the editor field and its tests. */
export const BILLBOARD_IMAGE_LIMITS = { maxBytes: 10 * 1024 * 1024 } as const;

/** Crop presets matched to the reader templates (hero banner, plain card, inline). */
export const BILLBOARD_ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'hero', label: 'Hero 1000:420', ratio: 1000 / 420 },
  { id: 'plain', label: 'Card 16:9', ratio: 16 / 9 },
  { id: 'inline', label: 'Inline 1:1', ratio: 1 },
];

export interface BillboardDraft {
  internalName: string;
  placement: BillboardPlacement;
  template: BillboardTemplate;
  bodyMarkdown: string;
  bodyHtml: string;
  imageUrl: string;
  imageAlt: string;
  ctaLabel: string;
  ctaUrl: string;
  badgeLabel: '' | 'Sponsored' | 'Announcement';
  accentColor: string;
  displayTo: 'all' | 'member' | 'guest';
  targetTags: string;
  audienceSegment: 'all' | 'new' | 'lurker' | 'trusted';
  targetPlatforms: Array<'web' | 'android'>;
  excludedPaths: string;
  priorityWeight: number;
  freqCapDaily: number;
  startsAt: string;
  endsAt: string;
  dismissible: boolean;
}

export interface BillboardAdminRow {
  id: string;
  internal_name: string;
  placement: BillboardPlacement;
  template: BillboardTemplate;
  body_markdown: string;
  body_html: string;
  image_url: string;
  image_alt: string;
  cta_label: string;
  cta_url: string;
  badge_label: string;
  accent_color: string;
  display_to: 'all' | 'member' | 'guest';
  target_tags: string[];
  audience_segment: 'all' | 'new' | 'lurker' | 'trusted';
  target_platforms: string[];
  excluded_paths: string[];
  priority_weight: number;
  freq_cap_daily: number;
  starts_at: string | null;
  ends_at: string | null;
  dismissible: boolean;
  is_published: boolean;
  approved_at: string | null;
  created_at: string;
}

export interface BillboardMetricRow {
  id: string;
  internal_name: string;
  status: BillboardStatus;
  impressions: number;
  clicks: number;
  dismissals: number;
  ctr: number;
}

export const EMPTY_BILLBOARD: BillboardDraft = {
  internalName: '',
  placement: 'sidebar_right_1',
  template: 'plain',
  bodyMarkdown: '',
  bodyHtml: '',
  imageUrl: '',
  imageAlt: '',
  ctaLabel: '',
  ctaUrl: '',
  badgeLabel: 'Announcement',
  accentColor: '',
  displayTo: 'all',
  targetTags: '',
  audienceSegment: 'all',
  targetPlatforms: ['web', 'android'],
  excludedPaths: '',
  priorityWeight: 5,
  freqCapDaily: 3,
  startsAt: '',
  endsAt: '',
  dismissible: true,
};

function dateInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function draftFromRow(row: BillboardAdminRow): BillboardDraft {
  return {
    internalName: row.internal_name,
    placement: row.placement,
    template: row.template,
    bodyMarkdown: row.body_markdown,
    bodyHtml: row.body_html,
    imageUrl: row.image_url,
    imageAlt: row.image_alt,
    ctaLabel: row.cta_label,
    ctaUrl: row.cta_url,
    badgeLabel:
      row.badge_label === 'Sponsored' || row.badge_label === 'Announcement'
        ? row.badge_label
        : 'Announcement',
    accentColor: row.accent_color,
    displayTo: row.display_to,
    targetTags: row.target_tags.join(', '),
    audienceSegment: row.audience_segment,
    targetPlatforms: row.target_platforms.filter(
      (item): item is 'web' | 'android' => item === 'web' || item === 'android',
    ),
    excludedPaths: row.excluded_paths.join(', '),
    priorityWeight: row.priority_weight,
    freqCapDaily: row.freq_cap_daily,
    startsAt: dateInput(row.starts_at),
    endsAt: dateInput(row.ends_at),
    dismissible: row.dismissible,
  };
}

function isoDate(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function draftPayload(draft: BillboardDraft): Record<string, unknown> {
  const list = (value: string): string[] =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  return {
    internal_name: draft.internalName.trim(),
    placement: draft.placement,
    template: draft.template,
    body_markdown: draft.bodyMarkdown,
    body_html: draft.bodyHtml,
    image_url: draft.imageUrl.trim(),
    image_alt: draft.imageAlt,
    cta_label: draft.ctaLabel,
    cta_url: draft.ctaUrl.trim(),
    badge_label: draft.badgeLabel,
    accent_color: draft.accentColor.trim(),
    display_to: draft.displayTo,
    target_tags: list(draft.targetTags).slice(0, 16),
    audience_segment: draft.audienceSegment,
    target_platforms: draft.targetPlatforms,
    excluded_paths: list(draft.excludedPaths).slice(0, 32),
    priority_weight: draft.priorityWeight,
    freq_cap_daily: draft.freqCapDaily,
    starts_at: isoDate(draft.startsAt),
    ends_at: isoDate(draft.endsAt),
    dismissible: draft.dismissible,
  };
}

export function hasUnsafeBillboardUrlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return character === '\\' || code < 32 || code === 127;
  });
}

export function validateBillboardDraft(draft: BillboardDraft): string[] {
  const problems: string[] = [];
  if (!draft.internalName.trim()) problems.push('Internal name is required.');
  if (draft.bodyMarkdown.length > 10000 || draft.bodyHtml.length > 20000)
    problems.push('Body exceeds the safe field limit.');
  if (!['', 'Sponsored', 'Announcement'].includes(draft.badgeLabel)) {
    problems.push('Badge must be Sponsored, Announcement, or empty.');
  }
  const unsafeMarkup =
    /<\s*(script|iframe|object|embed|style|link|meta|form|input)\b|<[^>]*[\s/]on[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:|srcdoc\s*=|formaction\s*=|http\s*:|url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding/i;
  if (
    unsafeMarkup.test(draft.bodyMarkdown) ||
    unsafeMarkup.test(draft.bodyHtml) ||
    hasDisallowedBillboardMarkup(draft.bodyMarkdown) ||
    hasDisallowedBillboardMarkup(draft.bodyHtml)
  ) {
    problems.push('Body contains markup outside the approved safe subset.');
  }
  const imageUrl = draft.imageUrl.trim();
  if (
    imageUrl &&
    (hasUnsafeBillboardUrlCharacters(imageUrl) || !/^https:\/\/[^\s]+$/i.test(imageUrl))
  ) {
    problems.push('Image URL must use HTTPS.');
  }
  const ctaUrl = draft.ctaUrl.trim();
  if (
    ctaUrl &&
    (hasUnsafeBillboardUrlCharacters(ctaUrl) ||
      !(/^https:\/\/[^\s]+$/i.test(ctaUrl) || (ctaUrl.startsWith('/') && !ctaUrl.startsWith('//'))))
  ) {
    problems.push('CTA must be an HTTPS or local path URL.');
  }
  if (draft.accentColor && !/^#[0-9a-f]{6}$/i.test(draft.accentColor))
    problems.push('Accent must be a six-digit hex colour.');
  if (draft.priorityWeight < 1 || draft.priorityWeight > 10)
    problems.push('Rotation weight must be 1–10.');
  if (draft.freqCapDaily < 1 || draft.freqCapDaily > 20)
    problems.push('Daily frequency cap must be 1–20.');
  if (draft.targetPlatforms.length === 0) problems.push('Choose Web or Android.');
  if (
    (draft.startsAt && !Number.isFinite(new Date(draft.startsAt).getTime())) ||
    (draft.endsAt && !Number.isFinite(new Date(draft.endsAt).getTime()))
  )
    problems.push('Schedule dates are invalid.');
  if (draft.startsAt && draft.endsAt && new Date(draft.endsAt) <= new Date(draft.startsAt))
    problems.push('End must be after start.');
  return problems;
}
