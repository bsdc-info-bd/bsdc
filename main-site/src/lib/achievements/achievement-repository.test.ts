import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchBadge,
  fetchBadgeCatalog,
  fetchBadgeHolders,
  fetchBadgesBySlugs,
  fetchLeaderboard,
  fetchMemberBadges,
  fetchMemberCount,
  fetchRecentAwards,
  syncMyBadges,
} from './achievement-repository';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({ rpc: mocks.rpc, from: mocks.from }),
}));
vi.mock('@/lib/supabase/errors', () => ({
  toDataError: (error: unknown) => new Error(`db:${String(error)}`),
}));

/** A select chain that is awaitable, like PostgREST's builder. */
function selectChain(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    in: vi.fn(),
    range: vi.fn(),
  };
  for (const method of ['select', 'eq', 'order', 'limit', 'in', 'range'] as const) {
    chain[method].mockReturnValue(chain);
  }
  return Object.assign(chain, {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  });
}

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.from.mockReset();
});

const CATALOG_ROW = {
  slug: 'age-365d',
  name: 'One Year Club',
  tagline: 'Still here after a year on BSDC.',
  category: 'milestone',
  tier: 'epic',
  glyph: '⏳',
  gradient: 'emerald',
  criteria: 'Have a BSDC account that is at least 365 days old.',
  holders_count: 42,
};

const DETAIL_ROW = {
  ...CATALOG_ROW,
  description: 'One Year Club celebrates showing up for a whole year.',
  how_to_earn: ['Keep your account', 'Wait 365 days', 'The badge appears'],
  trivia: ['Age badges read profiles.created_at', 'Rung 14 of 23'],
  related: ['age-730d', 'age-180d'],
  requirement_key: 'age_days',
  requirement_value: 365,
  requirement_tags: ['react', 'typescript'],
  created_at: '2026-12-01T00:00:00+00:00',
};

describe('fetchBadgeCatalog', () => {
  it('selects only the light columns, active badges, in catalog order', async () => {
    const chain = selectChain({ data: [CATALOG_ROW], error: null });
    mocks.from.mockReturnValue(chain);

    const badges = await fetchBadgeCatalog();

    expect(mocks.from).toHaveBeenCalledWith('achievement_badges');
    const selectArg = chain.select.mock.calls[0]?.[0] as string;
    expect(selectArg).toContain('holders_count');
    expect(selectArg).not.toContain('description');
    expect(chain.eq).toHaveBeenCalledWith('is_active', true);
    expect(chain.order).toHaveBeenCalledWith('sort_order', { ascending: true });
    expect(badges).toEqual([
      {
        slug: 'age-365d',
        name: 'One Year Club',
        tagline: 'Still here after a year on BSDC.',
        category: 'milestone',
        tier: 'epic',
        glyph: '⏳',
        gradient: 'emerald',
        criteria: 'Have a BSDC account that is at least 365 days old.',
        holdersCount: 42,
      },
    ]);
  });

  it('surfaces a database failure as a thrown error', async () => {
    mocks.from.mockReturnValue(selectChain({ data: null, error: { message: 'boom' } }));
    await expect(fetchBadgeCatalog()).rejects.toThrow('db:[object Object]');
  });
});

describe('fetchBadge', () => {
  it('maps every long-form column of the detail row', async () => {
    mocks.from.mockReturnValue(selectChain({ data: [DETAIL_ROW], error: null }));

    const badge = await fetchBadge('age-365d');

    expect(badge).toEqual({
      slug: 'age-365d',
      name: 'One Year Club',
      tagline: 'Still here after a year on BSDC.',
      category: 'milestone',
      tier: 'epic',
      glyph: '⏳',
      gradient: 'emerald',
      criteria: 'Have a BSDC account that is at least 365 days old.',
      holdersCount: 42,
      description: 'One Year Club celebrates showing up for a whole year.',
      howToEarn: ['Keep your account', 'Wait 365 days', 'The badge appears'],
      trivia: ['Age badges read profiles.created_at', 'Rung 14 of 23'],
      related: ['age-730d', 'age-180d'],
      requirementKey: 'age_days',
      requirementValue: 365,
      requirementTags: ['react', 'typescript'],
      createdAt: '2026-12-01T00:00:00+00:00',
    });
  });

  it('returns null for an empty slug without touching the network', async () => {
    await expect(fetchBadge('')).resolves.toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns null when the slug does not exist', async () => {
    mocks.from.mockReturnValue(selectChain({ data: [], error: null }));
    await expect(fetchBadge('nope')).resolves.toBeNull();
  });
});

describe('fetchBadgeHolders', () => {
  it('unwraps the embedded profile of each recent holder', async () => {
    mocks.from.mockReturnValue(
      selectChain({
        data: [
          {
            uid: 'u1',
            awarded_at: '2026-12-02T00:00:00+00:00',
            profiles: [{ username: 'ratul', display_name: 'Ratul', avatar_url: 'https://x/a.png' }],
          },
          {
            uid: 'u2',
            awarded_at: '2026-12-01T00:00:00+00:00',
            profiles: null,
          },
        ],
        error: null,
      }),
    );

    const holders = await fetchBadgeHolders('age-365d', 5);

    expect(holders).toEqual([
      {
        uid: 'u1',
        awardedAt: '2026-12-02T00:00:00+00:00',
        username: 'ratul',
        displayName: 'Ratul',
        avatarUrl: 'https://x/a.png',
      },
      {
        uid: 'u2',
        awardedAt: '2026-12-01T00:00:00+00:00',
        username: null,
        displayName: '',
        avatarUrl: '',
      },
    ]);
  });
});

describe('fetchMemberBadges', () => {
  it('maps the embedded badge onto each award', async () => {
    mocks.from.mockReturnValue(
      selectChain({
        data: [
          {
            uid: 'u1',
            awarded_at: '2026-12-02T00:00:00+00:00',
            badge: [
              {
                slug: 'first-post',
                name: 'First Steps',
                tagline: 'Publish your very first post.',
                category: 'quality',
                tier: 'common',
                glyph: '🌱',
                gradient: 'emerald',
                holders_count: 7,
              },
            ],
          },
        ],
        error: null,
      }),
    );

    const awards = await fetchMemberBadges('u1');

    expect(awards).toEqual([
      {
        slug: 'first-post',
        awardedAt: '2026-12-02T00:00:00+00:00',
        badge: {
          slug: 'first-post',
          name: 'First Steps',
          tagline: 'Publish your very first post.',
          category: 'quality',
          tier: 'common',
          glyph: '🌱',
          gradient: 'emerald',
          holdersCount: 7,
        },
      },
    ]);
  });

  it('returns an empty wall for an empty uid', async () => {
    await expect(fetchMemberBadges('')).resolves.toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe('fetchBadgesBySlugs', () => {
  it('selects the related chips by slug and skips an empty list', async () => {
    const chain = selectChain({ data: [CATALOG_ROW], error: null });
    mocks.from.mockReturnValue(chain);
    await expect(fetchBadgesBySlugs(['age-365d', ''])).resolves.toHaveLength(1);
    expect(chain.in).toHaveBeenCalledWith('slug', ['age-365d']);

    mocks.from.mockClear();
    await expect(fetchBadgesBySlugs([])).resolves.toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe('fetchRecentAwards', () => {
  it('unwraps profile and badge embeds of the newest awards', async () => {
    mocks.from.mockReturnValue(
      selectChain({
        data: [
          {
            uid: 'u1',
            badge_slug: 'first-post',
            awarded_at: '2026-12-22T00:00:00+00:00',
            profiles: [{ username: 'ratul', display_name: 'Ratul' }],
            achievement_badges: [{ name: 'First Steps', glyph: '🌱', gradient: 'emerald' }],
          },
        ],
        error: null,
      }),
    );

    const awards = await fetchRecentAwards(5);

    expect(awards).toEqual([
      {
        uid: 'u1',
        slug: 'first-post',
        awardedAt: '2026-12-22T00:00:00+00:00',
        username: 'ratul',
        displayName: 'Ratul',
        badgeName: 'First Steps',
        glyph: '🌱',
        gradient: 'emerald',
      },
    ]);
  });
});

describe('syncMyBadges', () => {
  it('calls the parity-tracked RPC and returns the new-badge count', async () => {
    mocks.rpc.mockReturnValue({ data: 3, error: null });
    await expect(syncMyBadges()).resolves.toBe(3);
    expect(mocks.rpc).toHaveBeenCalledWith('sync_my_badges');
  });

  it('treats a non-numeric payload as zero rather than NaN', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: null });
    await expect(syncMyBadges()).resolves.toBe(0);
  });

  it('throws when the database refuses', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: { message: 'denied' } });
    await expect(syncMyBadges()).rejects.toThrow('db:[object Object]');
  });
});

describe('fetchLeaderboard', () => {
  it('passes sort, window and limit to the parity-tracked RPC', async () => {
    mocks.rpc.mockReturnValue({
      data: [
        {
          rank: 1,
          uid: 'u1',
          username: 'ratul',
          display_name: 'Ratul',
          avatar_url: '',
          reputation: 210,
          badge_count: 64,
          posts_count: 40,
          comments_count: 120,
          followers_count: 9,
        },
        {
          rank: 2,
          uid: 'u2',
          username: null,
          display_name: 'NoHandle',
          avatar_url: 'https://x/b.png',
          reputation: 90,
          badge_count: 12,
          posts_count: 4,
          comments_count: 7,
          followers_count: 1,
        },
      ],
      error: null,
    });

    const rows = await fetchLeaderboard('badges', 'week', 10);

    expect(mocks.rpc).toHaveBeenCalledWith('leaderboard', {
      p_sort: 'badges',
      p_window: 'week',
      p_limit: 10,
    });
    expect(rows).toEqual([
      {
        rank: 1,
        uid: 'u1',
        username: 'ratul',
        displayName: 'Ratul',
        avatarUrl: '',
        reputation: 210,
        badgeCount: 64,
        postsCount: 40,
        commentsCount: 120,
        followersCount: 9,
      },
      {
        rank: 2,
        uid: 'u2',
        username: null,
        displayName: 'NoHandle',
        avatarUrl: 'https://x/b.png',
        reputation: 90,
        badgeCount: 12,
        postsCount: 4,
        commentsCount: 7,
        followersCount: 1,
      },
    ]);
  });

  it('defaults to the all-time reputation board', async () => {
    mocks.rpc.mockReturnValue({ data: [], error: null });
    await fetchLeaderboard();
    expect(mocks.rpc).toHaveBeenCalledWith('leaderboard', {
      p_sort: 'reputation',
      p_window: 'all',
      p_limit: 50,
    });
  });
});

describe('fetchMemberCount', () => {
  it('asks for an exact head count of active members', async () => {
    const chain = selectChain({ data: null, error: null, count: 1041 });
    mocks.from.mockReturnValue(chain);
    await expect(fetchMemberCount()).resolves.toBe(1041);
    expect(chain.select).toHaveBeenCalledWith('uid', { count: 'exact', head: true });
    expect(chain.eq).toHaveBeenCalledWith('status', 'active');
  });

  it('fails instead of turning a missing exact count into zero members', async () => {
    mocks.from.mockReturnValue(selectChain({ data: null, error: null, count: null }));
    await expect(fetchMemberCount()).rejects.toThrow('exact active-member count');
  });
});
