/**
 * Reads (and one lazy write) for the automatic achievement system.
 *
 * The catalog and member awards are plain tables with public read policies,
 * so most of this file is ordinary selects. The two RPCs —
 * `sync_my_badges` and `leaderboard` — are invoked from BOTH platforms
 * (scripts/check-parity.mjs ratchets each side against the other), so
 * Android calls the very same functions with the very same arguments.
 *
 * Awarding itself never happens here: triggers on posts, comments,
 * reactions and follows call `bsdc.sync_member_badges` inside the database.
 * `syncMyBadges` is only the top-up a page calls when a member opens it.
 */
import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type {
  AchievementBadge,
  AchievementBadgeDetail,
  LeaderboardRow,
  LeaderboardSort,
  LeaderboardWindow,
  MemberBadgeWithBadge,
} from './achievement-types';

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNum(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function asTimestamp(value: unknown): string {
  return typeof value === 'string' && value !== '' ? value : new Date(0).toISOString();
}

function toBadge(row: unknown): AchievementBadge {
  const r = asObject(row);
  return {
    slug: asText(r.slug),
    name: asText(r.name),
    tagline: asText(r.tagline),
    category: asText(r.category, 'quality') as AchievementBadge['category'],
    tier: asText(r.tier, 'common') as AchievementBadge['tier'],
    glyph: asText(r.glyph, '★'),
    gradient: asText(r.gradient, 'emerald'),
    criteria: asText(r.criteria),
    holdersCount: asNum(r.holders_count),
  };
}

function toBadgeDetail(row: unknown): AchievementBadgeDetail {
  const r = asObject(row);
  const how = Array.isArray(r.how_to_earn) ? r.how_to_earn : [];
  const trivia = Array.isArray(r.trivia) ? r.trivia : [];
  return {
    ...toBadge(row),
    description: asText(r.description),
    // jsonb arrives as an array; a stray object is treated as empty rather
    // than rendered as "[object Object]" on a page crawlers read.
    howToEarn: how.filter((v): v is string => typeof v === 'string'),
    trivia: trivia.filter((v): v is string => typeof v === 'string'),
    related: asStringArray(r.related),
    requirementKey: typeof r.requirement_key === 'string' ? r.requirement_key : null,
    requirementValue: typeof r.requirement_value === 'number' ? r.requirement_value : null,
    requirementTags: asStringArray(r.requirement_tags),
    createdAt: asTimestamp(r.created_at),
  };
}

const CATALOG_COLUMNS = 'slug,name,tagline,category,tier,glyph,gradient,criteria,holders_count';
const DETAIL_COLUMNS = `${CATALOG_COLUMNS},description,how_to_earn,trivia,related,requirement_key,requirement_value,requirement_tags,created_at`;

/**
 * Every active badge, in catalog order. The long-form columns are left out
 * on purpose: a thousand descriptions is a megabyte nobody needs for a grid.
 */
export async function fetchBadgeCatalog(): Promise<AchievementBadge[]> {
  const supabase = getSupabase();
  const pageSize = 500;
  const badges: AchievementBadge[] = [];
  // PostgREST installations commonly cap a single response at 1,000 rows.
  // Page explicitly so the 1,033-badge catalog is never silently truncated.
  for (let offset = 0; offset < 10_000; offset += pageSize) {
    const { data, error } = await supabase
      .from('achievement_badges')
      .select(CATALOG_COLUMNS)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('slug', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw toDataError(error);
    const page = (data ?? []).map(toBadge);
    badges.push(...page);
    if (page.length < pageSize) break;
  }
  return badges;
}

/** One badge with every column the detail page renders. */
export async function fetchBadge(slug: string): Promise<AchievementBadgeDetail | null> {
  if (!slug) return null;
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('achievement_badges')
    .select(DETAIL_COLUMNS)
    .eq('slug', slug)
    .limit(1);
  if (error) throw toDataError(error);
  const row = Array.isArray(data) ? data[0] : data;
  return row ? toBadgeDetail(row) : null;
}

/** Recent holders of a badge, with the profile each award belongs to. */
export async function fetchBadgeHolders(
  slug: string,
  limit = 12,
): Promise<
  {
    uid: string;
    awardedAt: string;
    username: string | null;
    displayName: string;
    avatarUrl: string;
  }[]
> {
  if (!slug) return [];
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('member_badges')
    .select('uid,awarded_at,profiles(username,display_name,avatar_url)')
    .eq('badge_slug', slug)
    .order('awarded_at', { ascending: false })
    .limit(limit);
  if (error) throw toDataError(error);
  return (data ?? []).map((raw) => {
    const r = asObject(raw);
    const profile = asObject(Array.isArray(r.profiles) ? r.profiles[0] : r.profiles);
    return {
      uid: asText(r.uid),
      awardedAt: asTimestamp(r.awarded_at),
      username: typeof profile.username === 'string' ? profile.username : null,
      displayName: asText(profile.display_name),
      avatarUrl: asText(profile.avatar_url),
    };
  });
}

/** One member's wall: every badge they hold, newest first. */
export async function fetchMemberBadges(uid: string): Promise<MemberBadgeWithBadge[]> {
  if (!uid) return [];
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('member_badges')
    .select(
      'uid,badge_slug,awarded_at,badge:achievement_badges(slug,name,tagline,category,tier,glyph,gradient,holders_count)',
    )
    .eq('uid', uid)
    .order('awarded_at', { ascending: false })
    .limit(300);
  if (error) throw toDataError(error);
  return (data ?? []).map((raw) => {
    const r = asObject(raw);
    const badge = asObject(Array.isArray(r.badge) ? r.badge[0] : r.badge);
    return {
      slug: asText(r.badge_slug ?? badge.slug),
      awardedAt: asTimestamp(r.awarded_at),
      badge: {
        slug: asText(badge.slug),
        name: asText(badge.name),
        tagline: asText(badge.tagline),
        category: asText(badge.category, 'quality') as MemberBadgeWithBadge['badge']['category'],
        tier: asText(badge.tier, 'common') as MemberBadgeWithBadge['badge']['tier'],
        glyph: asText(badge.glyph, '★'),
        gradient: asText(badge.gradient, 'emerald'),
        holdersCount: asNum(badge.holders_count),
      },
    };
  });
}

/** The catalog rows behind a detail page's "related badges" chips. */
export async function fetchBadgesBySlugs(slugs: readonly string[]): Promise<AchievementBadge[]> {
  const wanted = slugs.filter((s) => s.length > 0).slice(0, 12);
  if (wanted.length === 0) return [];
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('achievement_badges')
    .select(CATALOG_COLUMNS)
    .in('slug', wanted)
    .order('sort_order', { ascending: true });
  if (error) throw toDataError(error);
  return (data ?? []).map(toBadge);
}

/** The newest awards across the community — the digest's "just unlocked" wall. */
export async function fetchRecentAwards(limit = 12): Promise<
  {
    uid: string;
    slug: string;
    awardedAt: string;
    username: string | null;
    displayName: string;
    badgeName: string;
    glyph: string;
    gradient: string;
  }[]
> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('member_badges')
    .select(
      'uid,badge_slug,awarded_at,profiles(username,display_name),achievement_badges(name,glyph,gradient)',
    )
    .order('awarded_at', { ascending: false })
    .limit(limit);
  if (error) throw toDataError(error);
  return (data ?? []).map((raw) => {
    const r = asObject(raw);
    const profile = asObject(Array.isArray(r.profiles) ? r.profiles[0] : r.profiles);
    const badge = asObject(
      Array.isArray(r.achievement_badges) ? r.achievement_badges[0] : r.achievement_badges,
    );
    return {
      uid: asText(r.uid),
      slug: asText(r.badge_slug),
      awardedAt: asTimestamp(r.awarded_at),
      username:
        typeof profile.username === 'string' && profile.username !== '' ? profile.username : null,
      displayName: asText(profile.display_name),
      badgeName: asText(badge.name),
      glyph: asText(badge.glyph, '★'),
      gradient: asText(badge.gradient, 'emerald'),
    };
  });
}

/**
 * Ask the database to top up the signed-in member's awards. Returns how many
 * new badges appeared, so a page can celebrate the difference.
 */
export async function syncMyBadges(): Promise<number> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('sync_my_badges');
  if (error) throw toDataError(error);
  return typeof data === 'number' ? data : 0;
}

function toLeaderboardRow(row: unknown): LeaderboardRow {
  const r = asObject(row);
  return {
    rank: asNum(r.rank),
    uid: asText(r.uid),
    username: typeof r.username === 'string' && r.username !== '' ? r.username : null,
    displayName: asText(r.display_name),
    avatarUrl: asText(r.avatar_url),
    reputation: asNum(r.reputation),
    badgeCount: asNum(r.badge_count),
    postsCount: asNum(r.posts_count),
    commentsCount: asNum(r.comments_count),
    followersCount: asNum(r.followers_count),
  };
}

/** The ranking feed behind /leaderboard — one RPC, three dimensions. */
export async function fetchLeaderboard(
  sort: LeaderboardSort = 'reputation',
  window: LeaderboardWindow = 'all',
  limit = 50,
): Promise<LeaderboardRow[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('leaderboard', {
    p_sort: sort,
    p_window: window,
    p_limit: limit,
  });
  if (error) throw toDataError(error);
  return (Array.isArray(data) ? data : []).map(toLeaderboardRow);
}

/** Distinct members — the denominator for rarity on detail pages. */
export async function fetchMemberCount(): Promise<number> {
  const supabase = getSupabase();
  const { count, error } = await supabase
    .from('profiles')
    .select('uid', { count: 'exact', head: true })
    .eq('status', 'active');
  if (error) throw toDataError(error);
  // A missing exact count is not an empty community. Surface the failed
  // request instead of presenting a misleading 0% rarity to members.
  if (count === null || !Number.isInteger(count) || count < 0) {
    throw new Error('PostgREST did not return an exact active-member count');
  }
  return count;
}
