/**
 * The automatic achievement system (migration 0213) as the web platform sees it.
 *
 * The catalog lives in `achievement_badges` — 1000+ rows seeded by the
 * migration — and awards land in `member_badges` through SECURITY DEFINER
 * syncs fired by database triggers. Nothing here is hand-assigned: every
 * requirement key maps to a live counter the database already maintains.
 */

export const BADGE_CATEGORIES = [
  'milestone',
  'language',
  'framework',
  'domain',
  'activity',
  'reputation',
  'reaction',
  'learning',
  'quality',
  'special',
] as const;
export type BadgeCategory = (typeof BADGE_CATEGORIES)[number];

export const BADGE_TIERS = ['common', 'rare', 'epic', 'legendary', 'mythic'] as const;
export type BadgeTier = (typeof BADGE_TIERS)[number];

/** Gradient keys stored in the database; the CSS classes live in BadgeCard. */
export const BADGE_GRADIENTS = [
  'emerald',
  'sky',
  'violet',
  'amber',
  'rose',
  'indigo',
  'teal',
  'fuchsia',
  'cyan',
  'orange',
  'lime',
  'slate',
] as const;
export type BadgeGradient = (typeof BADGE_GRADIENTS)[number];

/** Catalog row — the light shape the grid renders (no long-form text). */
export interface AchievementBadge {
  slug: string;
  name: string;
  tagline: string;
  category: BadgeCategory;
  tier: BadgeTier;
  glyph: string;
  gradient: string;
  criteria: string;
  holdersCount: number;
}

/** The full row the detail page renders: everything the catalog row omits. */
export interface AchievementBadgeDetail extends AchievementBadge {
  description: string;
  howToEarn: string[];
  trivia: string[];
  related: string[];
  requirementKey: string | null;
  requirementValue: number | null;
  requirementTags: string[];
  createdAt: string;
}

/** One award on a member's wall. */
export interface MemberBadge {
  slug: string;
  awardedAt: string;
}

/** A member's badge with its catalog data — profile walls and holders lists. */
export interface MemberBadgeWithBadge extends MemberBadge {
  badge: Pick<
    AchievementBadge,
    'slug' | 'name' | 'tagline' | 'category' | 'tier' | 'glyph' | 'gradient' | 'holdersCount'
  >;
}

export type LeaderboardSort = 'reputation' | 'badges' | 'posts' | 'comments' | 'followers';
export type LeaderboardWindow = 'all' | 'month' | 'week';

export interface LeaderboardRow {
  rank: number;
  uid: string;
  username: string | null;
  displayName: string;
  avatarUrl: string;
  reputation: number;
  badgeCount: number;
  postsCount: number;
  commentsCount: number;
  followersCount: number;
}

/** Category labels shared by the catalog, filters and profile wall. */
export const BADGE_CATEGORY_LABEL_KEYS: Record<BadgeCategory, string> = {
  milestone: 'badges.category.milestone',
  language: 'badges.category.language',
  framework: 'badges.category.framework',
  domain: 'badges.category.domain',
  activity: 'badges.category.activity',
  reputation: 'badges.category.reputation',
  reaction: 'badges.category.reaction',
  learning: 'badges.category.learning',
  quality: 'badges.category.quality',
  special: 'badges.category.special',
};

export const BADGE_TIER_LABEL_KEYS: Record<BadgeTier, string> = {
  common: 'badges.tier.common',
  rare: 'badges.tier.rare',
  epic: 'badges.tier.epic',
  legendary: 'badges.tier.legendary',
  mythic: 'badges.tier.mythic',
};

export function isBadgeCategory(value: string): value is BadgeCategory {
  return (BADGE_CATEGORIES as readonly string[]).includes(value);
}

export function isBadgeTier(value: string): value is BadgeTier {
  return (BADGE_TIERS as readonly string[]).includes(value);
}
