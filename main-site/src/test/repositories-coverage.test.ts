import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn(),
  ensureRealtimeAuth: vi.fn(),
  wakePushDelivery: vi.fn(),
  supabaseConfigured: true,
  firebaseConfigured: true,
  pushConfigured: true,
  resolvePushConfig: vi.fn(),
  latestPushAttempt: vi.fn(),
  currentUser: null as null | { getIdToken: (force: boolean) => Promise<string> },
}));

vi.mock('@/lib/env', () => ({
  isConfigured: {
    get supabase() {
      return mocks.supabaseConfigured;
    },
    get firebase() {
      return mocks.firebaseConfigured;
    },
    get push() {
      return mocks.pushConfigured;
    },
  },
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({
    rpc: mocks.rpc,
    from: mocks.from,
    channel: mocks.channel,
    removeChannel: mocks.removeChannel,
    realtime: { connectionState: () => 'open' },
  }),
  ensureRealtimeAuth: mocks.ensureRealtimeAuth,
}));

vi.mock('@/lib/supabase/errors', () => ({
  toDataError: (error: unknown) =>
    error instanceof Error ? error : new Error(`db:${String(error)}`),
}));

vi.mock('@/lib/push/wake', () => ({
  wakePushDelivery: mocks.wakePushDelivery,
}));

vi.mock('@/lib/push/push-config', () => ({
  resolvePushConfig: mocks.resolvePushConfig,
}));

vi.mock('@/lib/push/push-registration-error', () => ({
  latestPushAttempt: mocks.latestPushAttempt,
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseAuth: () => ({ currentUser: mocks.currentUser }),
}));

import {
  claimReport,
  fetchAudit,
  fetchOverview,
  fetchPeople,
  fetchPermissions,
  fetchPersonIpAddresses,
  fetchPlugins,
  fetchQueue,
  permanentlyBanAccount,
  permanentlyBanIp,
  resolveReport,
  revokePermanentIpBan,
  setAccountStatus,
  setPluginEnabled,
  setPluginRollout,
  setUserRole,
} from '@/lib/admin/admin-repository';
import {
  cancelEvent,
  closeChannel,
  createChannel,
  createGroup,
  decideJoinRequest,
  deleteEvent,
  deleteGroup,
  fetchChannels,
  fetchEventCalendar,
  fetchEventDetail,
  fetchEventGroupRole,
  fetchGroup,
  fetchGroupDirectory,
  fetchGroupMembers,
  fetchJoinRequests,
  fetchPages,
  joinGroup,
  leaveGroup,
  openChannel,
  rsvpEvent,
  setGroupRole,
  togglePageFollow,
  updateChannel,
  updateEvent,
  updateGroup,
} from '@/lib/communities/community-repository';
import { fetchPostsByTag, type JoinedPostRow } from '@/lib/content/post-repository';
import { liveProbes } from '@/lib/diagnostics/live-probes';
import {
  clearInbox,
  createComment,
  deleteComment,
  deleteCommentForever,
  fetchBookmarkedPosts,
  fetchCommentById,
  fetchCommentReactionSummary,
  fetchComments,
  fetchInteractionState,
  fetchNotifications,
  fetchPostReactionSummary,
  fetchProfileComments,
  fetchUnreadCount,
  markAnswer,
  markNotificationsRead,
  recordShare,
  restoreComment,
  setCommentReaction,
  setPostReaction,
  toggleBookmark,
  toggleCommentReaction,
  toggleReaction,
  updateComment,
} from '@/lib/interactions/interaction-repository';
import {
  clearLocalMarketplaceMemory,
  fetchMyWishlistIds,
  fetchRecentlyViewedProducts,
  readCachedWishlistIds,
  recordRecentlyViewedProduct,
  subscribeWishlist,
  toggleWishlistProduct,
} from '@/lib/mk/wishlist-repository';
import {
  DEFAULT_QUIET_HOURS,
  fetchMyQuietHours,
  isWithinQuietHours,
  saveMyQuietHours,
} from '@/lib/notifications/quiet-hours-repository';
import {
  fetchMySavedOpportunities,
  toggleSavedOpportunity,
} from '@/lib/opportunities/saved-repository';
import {
  acknowledgeNotice,
  clearVerificationHistory,
  fetchNoticeFeed,
  listVerificationHistory,
  recordVerificationHistory,
  verifyPerformanceReportReceipt,
  verifyTrustCode,
} from '@/lib/trust/trust-repository';

function queryChain<T>(result: { data?: T; error: unknown }) {
  const promise = Promise.resolve({ data: result.data ?? null, error: result.error });
  const chain: Record<string, unknown> = {
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
    returns: () => promise,
    maybeSingle: () => promise,
    single: () => promise,
  };
  for (const method of [
    'select',
    'order',
    'limit',
    'range',
    'eq',
    'in',
    'is',
    'delete',
    'upsert',
    'update',
    'insert',
  ]) {
    chain[method] = vi.fn(() => chain);
  }
  return chain;
}

function rpcOk<T>(data: T) {
  const promise = Promise.resolve({ data, error: null });
  return Object.assign(promise, { returns: () => promise });
}

function rpcErr(error: unknown) {
  const promise = Promise.resolve({ data: null, error });
  return Object.assign(promise, { returns: () => promise });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.supabaseConfigured = true;
  mocks.firebaseConfigured = true;
  mocks.pushConfigured = true;
  mocks.currentUser = null;
  sessionStorage.clear();
  clearLocalMarketplaceMemory();
});

describe('marketplace wishlist & recently-viewed repository (0206)', () => {
  it('hydrates wishlist cache, notifies subscribers, toggles optimistically, and rolls back on error', async () => {
    const spy = vi.fn();
    const unsub = subscribeWishlist(spy);

    mocks.from.mockReturnValueOnce(
      queryChain({ data: [{ product_id: 'p-1', created_at: '2026-01-01' }], error: null }),
    );
    expect(await fetchMyWishlistIds(500)).toEqual(['p-1']);
    expect(readCachedWishlistIds().has('p-1')).toBe(true);
    expect(spy).toHaveBeenCalled();

    // Add new item
    mocks.from.mockReturnValueOnce(queryChain({ error: null }));
    expect(await toggleWishlistProduct('u-1', 'p-2')).toBe(true);
    expect(readCachedWishlistIds().has('p-2')).toBe(true);

    // Remove existing item
    mocks.from.mockReturnValueOnce(queryChain({ error: null }));
    expect(await toggleWishlistProduct('u-1', 'p-1')).toBe(false);
    expect(readCachedWishlistIds().has('p-1')).toBe(false);

    // Roll back on failure
    mocks.from.mockReturnValueOnce(queryChain({ error: new Error('rls denied') }));
    await expect(toggleWishlistProduct('u-1', 'p-2')).rejects.toThrow('rls denied');
    expect(readCachedWishlistIds().has('p-2')).toBe(true);

    // Propagates fetch error
    mocks.from.mockReturnValueOnce(queryChain({ error: new Error('fetch boom') }));
    await expect(fetchMyWishlistIds(0)).rejects.toThrow('fetch boom');

    unsub();
    clearLocalMarketplaceMemory();
    expect(readCachedWishlistIds().size).toBe(0);
  });

  it('inserts new recently viewed rows, increments existing ones, and maps list rows', async () => {
    mocks.from
      .mockReturnValueOnce(queryChain({ data: null, error: null }))
      .mockReturnValueOnce(queryChain({ error: null }));
    await recordRecentlyViewedProduct('u-1', 'p-new');

    mocks.from
      .mockReturnValueOnce(queryChain({ data: { id: 'rv-1', view_count: 3 }, error: null }))
      .mockReturnValueOnce(queryChain({ error: null }));
    await recordRecentlyViewedProduct('u-1', 'p-old');

    mocks.from.mockReturnValueOnce(
      queryChain({
        data: [
          { product_id: 'p-old', viewed_at: '2026-12-01T00:00:00Z', view_count: 4 },
          { product_id: 'p-new', viewed_at: '2026-12-02T00:00:00Z', view_count: null },
        ],
        error: null,
      }),
    );
    expect(await fetchRecentlyViewedProducts(100)).toEqual([
      { productId: 'p-old', viewedAt: '2026-12-01T00:00:00Z', viewCount: 4 },
      { productId: 'p-new', viewedAt: '2026-12-02T00:00:00Z', viewCount: 1 },
    ]);

    mocks.from.mockReturnValueOnce(queryChain({ error: new Error('recent fail') }));
    await expect(fetchRecentlyViewedProducts()).rejects.toThrow('recent fail');
  });
});

describe('quiet-hours repository (0205)', () => {
  it('fetches, saves, handles unconfigured mode, invalid modes, and errors', async () => {
    mocks.supabaseConfigured = false;
    expect(await fetchMyQuietHours()).toEqual(DEFAULT_QUIET_HOURS);
    expect(await saveMyQuietHours({ enabled: true, digestMode: 'daily' })).toEqual({
      ...DEFAULT_QUIET_HOURS,
      enabled: true,
      digestMode: 'daily',
    });

    mocks.supabaseConfigured = true;
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          quiet_hours_enabled: true,
          quiet_hours_start: '23:00',
          quiet_hours_end: '06:30',
          quiet_hours_tz: 'Asia/Dhaka',
          bypass_order_alarm: false,
          bypass_security: true,
          notification_digest_mode: 'bogus',
        },
      ]),
    );
    expect(await fetchMyQuietHours()).toEqual({
      enabled: true,
      start: '23:00',
      end: '06:30',
      timezone: 'Asia/Dhaka',
      bypassOrderAlarm: false,
      bypassSecurity: true,
      digestMode: 'instant',
    });

    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    expect(
      await saveMyQuietHours({
        enabled: true,
        start: '21:00',
        end: '05:00',
        timezone: 'UTC',
        bypassOrderAlarm: true,
        bypassSecurity: false,
        digestMode: 'hourly',
      }),
    ).toEqual(DEFAULT_QUIET_HOURS);

    mocks.rpc.mockReturnValueOnce(rpcErr(new Error('qh fail')));
    await expect(fetchMyQuietHours()).rejects.toThrow('qh fail');

    mocks.rpc.mockReturnValueOnce(rpcErr(new Error('save fail')));
    await expect(saveMyQuietHours({ enabled: false })).rejects.toThrow('save fail');

    // Boundary checks on isWithinQuietHours (daytime, overnight, invalid timezone/format, equal)
    expect(isWithinQuietHours(DEFAULT_QUIET_HOURS)).toBe(false);
    expect(
      isWithinQuietHours({ ...DEFAULT_QUIET_HOURS, enabled: true, start: 'bad', end: '07:00' }),
    ).toBe(false);
    expect(
      isWithinQuietHours({ ...DEFAULT_QUIET_HOURS, enabled: true, start: '09:00', end: '09:00' }),
    ).toBe(false);
    expect(
      isWithinQuietHours(
        { ...DEFAULT_QUIET_HOURS, enabled: true, start: '09:00', end: '17:00', timezone: 'UTC' },
        new Date('2026-12-07T12:00:00Z'),
      ),
    ).toBe(true);
    expect(
      isWithinQuietHours(
        {
          ...DEFAULT_QUIET_HOURS,
          enabled: true,
          start: '22:00',
          end: '06:00',
          timezone: 'Invalid/Zone',
        },
        new Date('2026-12-07T23:30:00Z'),
      ),
    ).toBe(true);
  });
});

describe('saved opportunities repository (0206)', () => {
  it('toggles saved items, filters valid kinds, clamps limit, and surfaces errors', async () => {
    mocks.rpc.mockReturnValueOnce(rpcOk(true));
    expect(await toggleSavedOpportunity('job', 'j-1', '  great role  ')).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('toggle_saved_opportunity', {
      p_kind: 'job',
      p_target_id: 'j-1',
      p_note: 'great role',
    });

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        { id: '1', kind: 'job', target_id: 'j-1', note: 'n1', created_at: '2026-01-01' },
        { id: '2', kind: 'gig', target_id: 'g-1', note: null, created_at: '2026-01-02' },
        { id: '3', kind: 'event', target_id: 'e-1', note: '', created_at: '2026-01-03' },
        { id: '4', kind: 'project', target_id: 'p-1', note: '', created_at: '2026-01-04' },
        { id: '5', kind: 'unknown', target_id: 'x-1', note: '', created_at: '2026-01-05' },
      ]),
    );
    const items = await fetchMySavedOpportunities('job', 999);
    expect(items).toHaveLength(4);
    expect(mocks.rpc).toHaveBeenLastCalledWith('my_saved_opportunities', {
      p_kind: 'job',
      p_limit: 120,
    });

    mocks.rpc.mockReturnValueOnce(rpcErr('denied'));
    await expect(toggleSavedOpportunity('gig', 'g-1')).rejects.toThrow('db:denied');
    mocks.rpc.mockReturnValueOnce(rpcErr('list_err'));
    await expect(fetchMySavedOpportunities()).rejects.toThrow('db:list_err');
  });
});

describe('admin repository RPC contracts', () => {
  it('maps plugins, overview, people, IPs, queue, audit, and executes staff mutations', async () => {
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          key: 'ads',
          label: '',
          description: 'Ads engine',
          module: 'growth',
          enabled: true,
          audience: 'all',
          is_core: false,
          depends_on: [],
          rollout_percent: 100,
          blocked_by: [],
          updated_at: '2026-12-01',
        },
        {
          key: 'feed',
          label: 'Feed',
          description: 'Core feed',
          module: 'core',
          enabled: true,
          audience: 'all',
          is_core: true,
          depends_on: [],
          rollout_percent: 100,
          blocked_by: [],
          updated_at: '2026-12-01',
        },
      ]),
    );
    const plugins = await fetchPlugins();
    expect(plugins[0]?.label).toBe('ads');
    expect(plugins[1]?.label).toBe('Feed');

    mocks.rpc.mockReturnValueOnce(rpcOk(true));
    expect(await setPluginEnabled('ads', true)).toBe(true);
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    expect(await setPluginRollout('ads', 50)).toBe(50);
    mocks.rpc.mockReturnValueOnce(rpcOk(['moderation.read']));
    expect(await fetchPermissions()).toEqual(['moderation.read']);

    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    expect(await fetchOverview()).toBeNull();
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          members_total: 100,
          members_today: 5,
          posts_total: 40,
          posts_today: 2,
          open_reports: 1,
          shops_pending: 3,
          campaigns_pending: 2,
          plugins_enabled: 8,
          plugins_total: 10,
        },
      ]),
    );
    expect((await fetchOverview())?.membersTotal).toBe(100);

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          uid: 'u1',
          username: 'dev',
          display_name: 'Dev',
          role: 'member',
          status: 'active',
          created_at: '2026-01-01',
        },
      ]),
    );
    expect((await fetchPeople('dev'))[0]?.displayName).toBe('Dev');

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          ip_address: '203.0.113.10',
          first_seen_at: '2026-01-01',
          last_seen_at: '2026-01-02',
          visits: 7,
          is_banned: false,
          ip_ban_reason: null,
        },
      ]),
    );
    expect((await fetchPersonIpAddresses('u1'))[0]?.visits).toBe(7);

    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await permanentlyBanIp('203.0.113.10', 'abuse');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await revokePermanentIpBan('203.0.113.10', 'appealed');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await permanentlyBanAccount('u1', 'spam');
    mocks.rpc.mockReturnValueOnce(rpcOk('moderator'));
    expect(await setUserRole('u1', 'moderator')).toBe('moderator');
    mocks.rpc.mockReturnValueOnce(rpcOk('suspended'));
    expect(await setAccountStatus('u1', 'suspended', 'policy')).toBe('suspended');

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          id: 'r1',
          subject_type: 'post',
          subject_id: 'p1',
          reason: 'spam',
          details: 'links',
          status: 'open',
          reporter_uid: 'u2',
          assigned_to: null,
          resolution: '',
          report_count: 2,
          created_at: '2026-01-01',
        },
      ]),
    );
    expect((await fetchQueue())[0]?.reportCount).toBe(2);

    mocks.rpc.mockReturnValueOnce(rpcOk('u-mod'));
    expect(await claimReport('r1')).toBe('u-mod');
    mocks.rpc.mockReturnValueOnce(rpcOk('resolved'));
    expect(await resolveReport('r1', 'dismiss', 'no issue')).toBe('resolved');
    expect(mocks.wakePushDelivery).toHaveBeenCalledTimes(2);

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          id: 'a1',
          actor_uid: 'u-mod',
          action: 'resolve',
          subject: 'r1',
          metadata: {},
          created_at: '2026-01-01',
        },
      ]),
    );
    expect((await fetchAudit())[0]?.action).toBe('resolve');

    // Error paths
    for (const fn of [
      () => fetchPlugins(),
      () => setPluginEnabled('a', false),
      () => setPluginRollout('a', 10),
      () => fetchPermissions(),
      () => fetchOverview(),
      () => fetchPeople(''),
      () => fetchPersonIpAddresses('u1'),
      () => permanentlyBanIp('1.2.3.4', 'r'),
      () => revokePermanentIpBan('1.2.3.4', 'r'),
      () => permanentlyBanAccount('u1', 'r'),
      () => setUserRole('u1', 'member'),
      () => setAccountStatus('u1', 'active', 'r'),
      () => fetchQueue(),
      () => claimReport('r1'),
      () => resolveReport('r1', 'dismiss', 'r'),
      () => fetchAudit(),
    ]) {
      mocks.rpc.mockReturnValueOnce(rpcErr('forbidden'));
      await expect(fn()).rejects.toThrow('db:forbidden');
    }
  });
});

describe('interaction repository (reactions, comments, inbox, bookmarks)', () => {
  const sampleComment = {
    id: 'c1',
    post_id: 'p1',
    author_uid: 'u1',
    parent_id: null,
    root_id: 'c1',
    depth: 0,
    body: 'Hello world',
    status: 'published',
    deleted_at: null,
    likes_count: 2,
    replies_count: 0,
    is_answer: false,
    edited_at: null,
    created_at: '2026-12-01',
    updated_at: '2026-12-01',
    image_url: 'https://i.ibb.co/img.webp',
    image_thumb_url: '',
    image_alt: 'alt',
    image_width: 640,
    image_height: 480,
    profiles: { uid: 'u1', username: 'ada', display_name: 'Ada', avatar_url: '' },
  };

  it('pages past private profile rows without hiding older public comments', async () => {
    const publicPost = {
      id: 'p1',
      slug: 'public-post',
      title: 'Public discussion',
      status: 'published',
      visibility: 'public',
      deleted_at: null,
      channel_id: null,
      channels: null,
    };
    const privatePost = {
      ...publicPost,
      id: 'p2',
      slug: 'private-post',
      channel_id: 'channel-1',
      channels: { groups: { privacy: 'private', is_archived: false } },
    };
    const row = (id: string, posts: typeof publicPost | typeof privatePost) => ({
      ...sampleComment,
      id,
      status: 'published',
      deleted_at: null,
      posts,
    });
    const privateRows = Array.from({ length: 100 }, (_, index) =>
      row(`private-${index}`, privatePost),
    );

    mocks.from
      .mockReturnValueOnce(queryChain({ data: privateRows, error: null }))
      .mockReturnValueOnce(queryChain({ data: [row('public-1', publicPost)], error: null }));

    const result = await fetchProfileComments('u1', 1);
    expect(result).toHaveLength(1);
    expect(result[0]?.postSlug).toBe('public-post');
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });

  it('handles reaction state, toggles, bookmarks, shares, comments, and inbox', async () => {
    expect((await fetchInteractionState([])).size).toBe(0);
    mocks.rpc.mockReturnValueOnce(rpcOk([{ post_id: 'p1', reaction: 'like', bookmarked: true }]));
    const map = await fetchInteractionState(['p1', 'p2']);
    expect(map.get('p1')?.bookmarked).toBe(true);
    expect(map.get('p2')?.reaction).toBeNull();

    mocks.rpc.mockReturnValueOnce(rpcOk([{ reacted: true, reaction: 'like', total: 3 }]));
    expect(await toggleReaction('p1', 'like')).toEqual({
      reacted: true,
      reaction: 'like',
      total: 3,
    });
    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    expect(await toggleReaction('p1', 'like')).toEqual({
      reacted: false,
      reaction: 'like',
      total: 0,
    });
    mocks.rpc.mockReturnValueOnce(rpcOk(true));
    expect(await toggleBookmark('p1')).toBe(true);
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await recordShare('p1', 'copy');

    // Comments (anonymous + signed-in with likes)
    mocks.from.mockReturnValueOnce(queryChain({ data: [sampleComment], error: null }));
    const anonComments = await fetchComments('p1', null);
    expect(anonComments[0]?.image?.thumbUrl).toBe('https://i.ibb.co/img.webp');
    expect(anonComments[0]?.liked).toBe(false);

    mocks.from
      .mockReturnValueOnce(
        queryChain({
          data: [{ ...sampleComment, image_url: '', profiles: null }],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        queryChain({ data: [{ comment_id: 'c1', reaction: 'like' }], error: null }),
      );
    const authedComments = await fetchComments('p1', 'u2');
    expect(authedComments[0]?.liked).toBe(true);
    expect(authedComments[0]?.viewerReactions).toEqual(['like']);
    expect(authedComments[0]?.image).toBeNull();
    expect(authedComments[0]?.author).toBeNull();

    mocks.from
      .mockReturnValueOnce(queryChain({ data: sampleComment, error: null }))
      .mockReturnValueOnce(
        queryChain({ data: [{ comment_id: 'c1', reaction: 'like' }], error: null }),
      );
    const permalinkComment = await fetchCommentById('p1', 'c1', 'u2');
    expect(permalinkComment?.id).toBe('c1');
    expect(permalinkComment?.liked).toBe(true);

    mocks.from.mockReturnValueOnce(queryChain({ data: null, error: null }));
    expect(await fetchCommentById('p1', 'missing', null)).toBeNull();

    mocks.from.mockReturnValueOnce(queryChain({ data: sampleComment, error: null }));
    const created = await createComment('p1', 'u1', '  Hi  ', null, {
      url: 'https://i.ibb.co/img.webp',
      thumbUrl: 'https://i.ibb.co/t.webp',
      alt: ' pic ',
      width: 100,
      height: 100,
    });
    expect(created.id).toBe('c1');

    mocks.from.mockReturnValue(queryChain({ error: null }));
    await updateComment('c1', '  Edited  ');
    await deleteComment('c1');
    await restoreComment('c1');
    await deleteCommentForever('c1');

    mocks.rpc.mockReturnValueOnce(rpcOk([{ reacted: true, total: 5 }]));
    expect(await toggleCommentReaction('c1')).toEqual({ reacted: true, total: 5 });
    mocks.rpc.mockReturnValueOnce(rpcOk(true));
    expect(await markAnswer('c1')).toBe(true);

    // Notifications inbox
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          notification_id: 'n1',
          kind: 'comment',
          actor_uid: 'u1',
          actor_username: null,
          actor_name: null,
          actor_avatar: null,
          body: 'replied',
          post_id: 'p1',
          comment_id: 'c1',
          conversation_id: null,
          target_url: '/p/1',
          read_at: null,
          last_at: '2026-12-01',
          created_at: '2026-12-01',
          occurrences: 1,
          unread_count: 1,
          is_unread: true,
        },
        {
          notification_id: 'n2',
          kind: 'system',
          actor_uid: null,
          actor_username: null,
          actor_name: null,
          actor_avatar: null,
          body: 'notice',
          post_id: null,
          comment_id: null,
          conversation_id: null,
          target_url: '/notices',
          read_at: '2026-12-01',
          last_at: '2026-12-01',
          created_at: '2026-12-01',
          occurrences: 1,
          unread_count: 0,
          is_unread: false,
        },
      ]),
    );
    const inbox = await fetchNotifications();
    expect(inbox[0]?.actor?.uid).toBe('u1');
    expect(inbox[1]?.actor).toBeNull();

    mocks.rpc.mockReturnValueOnce(rpcOk(4));
    expect(await fetchUnreadCount()).toBe(4);
    mocks.rpc.mockReturnValueOnce(rpcOk('not-a-number'));
    expect(await fetchUnreadCount()).toBe(0);
    mocks.rpc.mockReturnValueOnce(rpcOk(2));
    expect(await markNotificationsRead(['n1', 'n2'])).toBe(2);
    mocks.rpc.mockReturnValueOnce(rpcOk(1));
    expect(await clearInbox(7)).toBe(1);

    // Empty bookmarks short-circuit
    mocks.from.mockReturnValueOnce(queryChain({ data: [], error: null }));
    expect(await fetchBookmarkedPosts('u1')).toEqual([]);

    // Error propagation
    mocks.rpc.mockReturnValueOnce(rpcErr('fail'));
    await expect(fetchInteractionState(['p1'])).rejects.toThrow('db:fail');
    mocks.rpc.mockReturnValueOnce(rpcErr('fail'));
    await expect(toggleBookmark('p1')).rejects.toThrow('db:fail');
    mocks.rpc.mockReturnValueOnce(rpcErr('fail'));
    await expect(recordShare('p1', 'copy')).rejects.toThrow('db:fail');
  });

  it('enriches reacted batch rows with complete summaries only in opt-in mode', async () => {
    mocks.rpc
      .mockReturnValueOnce(rpcOk([{ post_id: 'p1', reaction: 'like', bookmarked: true }]))
      .mockReturnValueOnce(
        rpcOk({
          total: 3,
          counts: { like: 2, fire: 1 },
          viewerReactions: ['like', 'fire'],
        }),
      );
    const map = await fetchInteractionState(['p1'], true);
    expect(map.get('p1')).toEqual({
      reaction: 'like',
      bookmarked: true,
      viewerReactions: ['like', 'fire'],
      reactionCounts: { like: 2, fire: 1 },
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'post_reaction_summary', { p_post_id: 'p1' });
  });

  it('rejects an unknown reaction in the legacy batch envelope', async () => {
    mocks.rpc.mockReturnValueOnce(
      rpcOk([{ post_id: 'p1', reaction: 'not-a-reaction', bookmarked: false }]),
    );
    await expect(fetchInteractionState(['p1'])).rejects.toThrow(
      'invalid interaction state response',
    );
  });

  it('loads complete comment viewer kinds instead of treating non-like reactions as absent', async () => {
    mocks.from
      .mockReturnValueOnce(queryChain({ data: [sampleComment], error: null }))
      .mockReturnValueOnce(
        queryChain({
          data: [{ comment_id: 'c1', reaction: 'fire' }],
          error: null,
        }),
      );
    const fireOnly = await fetchComments('p1', 'u2');
    expect(fireOnly[0]?.liked).toBe(false);
    expect(fireOnly[0]?.viewerReactions).toEqual(['fire']);

    mocks.from
      .mockReturnValueOnce(queryChain({ data: [sampleComment], error: null }))
      .mockReturnValueOnce(
        queryChain({
          data: [
            { comment_id: 'c1', reaction: 'like' },
            { comment_id: 'c1', reaction: 'fire' },
          ],
          error: null,
        }),
      );
    const multiple = await fetchComments('p1', 'u2');
    expect(multiple[0]?.liked).toBe(true);
    expect(multiple[0]?.viewerReactions).toEqual(['like', 'fire']);
  });

  it('accepts complete multi-kind responses and rejects malformed reaction envelopes', async () => {
    mocks.rpc.mockReturnValueOnce(
      rpcOk({
        reacted: true,
        reaction: 'fire',
        total: 2,
        viewerReactions: ['like', 'fire'],
      }),
    );
    await expect(setPostReaction('p1', 'fire')).resolves.toEqual({
      reacted: true,
      reaction: 'fire',
      total: 2,
      viewerReactions: ['like', 'fire'],
    });
    expect(mocks.rpc).toHaveBeenCalledWith('set_post_reaction', {
      p_post_id: 'p1',
      p_reaction: 'fire',
    });

    mocks.rpc.mockReturnValueOnce(
      rpcOk({
        reacted: true,
        reaction: 'fire',
        total: 1,
        viewerReactions: ['unknown'],
      }),
    );
    await expect(setCommentReaction('c1', 'fire')).rejects.toThrow('invalid reaction response');

    mocks.rpc.mockReturnValueOnce(
      rpcOk({
        total: 2,
        counts: { like: 1, fire: 1 },
        viewerReactions: ['like', 'fire'],
      }),
    );
    await expect(fetchPostReactionSummary('p1')).resolves.toEqual({
      total: 2,
      counts: { like: 1, fire: 1 },
      viewerReactions: ['like', 'fire'],
    });

    mocks.rpc.mockReturnValueOnce(
      rpcOk({
        total: 2,
        counts: { like: 1 },
        viewerReactions: [],
      }),
    );
    await expect(fetchCommentReactionSummary('c1')).rejects.toThrow('invalid reaction summary');
  });
});

describe('trust repository & IndexedDB history fallback', () => {
  it('verifies doc codes across all states, report receipts, notices, and acknowledges notices', async () => {
    // Graceful when indexedDB is absent in jsdom
    await recordVerificationHistory({
      code: 'BSDC-CT-2026-ABCD',
      kind: 'CT',
      state: 'VALID',
      subject: 'Cert',
      issuer: 'BSDC',
      detail: '',
      pdfSha256: null,
      verifiedAtMs: Date.now(),
    });
    expect(await listVerificationHistory()).toEqual([]);
    await clearVerificationHistory();

    for (const [rawState, valid, expected] of [
      ['valid', true, 'valid'],
      ['revoked', false, 'revoked'],
      ['expired', false, 'expired'],
      ['withdrawn', false, 'withdrawn'],
      ['invalid', false, 'invalid'],
      ['other', true, 'valid'],
      [null, false, 'unknown'],
    ] as const) {
      mocks.rpc.mockReturnValueOnce(
        rpcOk([
          {
            code: 'BSDC-CT-2026-1234',
            kind: 'CT',
            valid,
            state: rawState,
            reason: '',
            subject: 'Alice',
            detail: 'Passed',
            issuer: 'BSDC',
            issued_on: '2026-01-01',
            expires_on: null,
            verifications: 3,
          },
        ]),
      );
      const res = await verifyTrustCode('bsdc-ct-2026-1234');
      expect(res?.state).toBe(expected);
    }

    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    expect(await verifyTrustCode('BSDC-CT-2026-NONE')).toBeNull();

    expect(await verifyPerformanceReportReceipt('not-a-uuid')).toBeNull();
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          receipt_id: uuid,
          app: 'main-site',
          days: 30,
          title: 'Monthly perf',
          sections: ['lcp', 'cls'],
          generated_at: '2026-12-01',
          sha256: 'a'.repeat(64),
        },
      ]),
    );
    const report = await verifyPerformanceReportReceipt(uuid);
    expect(report?.sections).toEqual(['lcp', 'cls']);

    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          id: 'notice-1',
          code: 'BSDC-NT-2026-0001',
          title: 'Launch',
          summary: null,
          body: null,
          category: null,
          audience: null,
          priority: null,
          pinned: 1,
          requires_ack: 1,
          publish_at: null,
          expires_at: null,
          acknowledged: 0,
        },
      ]),
    );
    const notices = await fetchNoticeFeed(500);
    expect(notices[0]?.pinned).toBe(true);
    expect(notices[0]?.requiresAck).toBe(true);

    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await acknowledgeNotice('notice-1');

    mocks.rpc.mockReturnValueOnce(rpcErr(new Error('ack fail')));
    await expect(acknowledgeNotice('notice-1')).rejects.toThrow('ack fail');
  });
});

describe('diagnostics liveProbes', () => {
  it('runs api, image, token, rpc, realtime, and pushDetails probes safely', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ enabled: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('<html>soft 404</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('img', { status: 200, headers: { 'content-type': 'image/webp' } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ enabled: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const probes = liveProbes();
    expect(probes.capabilities.storage).toBe(true);
    expect(await probes.api('/api/health')).toEqual({ status: 200, body: { enabled: true } });
    expect(await probes.api('/api/html')).toEqual({ status: 200, body: null });
    expect(await probes.image('https://i.ibb.co/a.webp')).toEqual({
      ok: true,
      contentType: 'image/webp',
    });

    expect(await probes.token()).toBeNull();
    mocks.currentUser = { getIdToken: vi.fn().mockResolvedValue('jwt-tok') };
    expect(await probes.token()).toBe('jwt-tok');

    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    expect(await probes.rpc('push_public_config')).toEqual({ ok: true });
    mocks.rpc.mockReturnValueOnce(rpcErr({ code: '42501', message: 'denied' }));
    expect(await probes.rpc('push_public_config')).toEqual({ ok: false, error: '42501' });
    mocks.rpc.mockImplementationOnce(() => {
      throw new Error('offline');
    });
    expect(await probes.rpc('push_public_config')).toEqual({ ok: false, error: 'offline' });

    mocks.ensureRealtimeAuth.mockResolvedValue(undefined);
    mocks.channel.mockReturnValueOnce({
      subscribe: (cb: (status: string) => void) => cb('SUBSCRIBED'),
    });
    expect(await probes.realtime()).toEqual({ ok: true });
    mocks.channel.mockReturnValueOnce({
      subscribe: (cb: (status: string) => void) => cb('TIMED_OUT'),
    });
    expect(await probes.realtime()).toEqual({ ok: false, detail: 'timed_out' });
    mocks.channel.mockReturnValueOnce({
      subscribe: (cb: (status: string) => void) => cb('CLOSED'),
    });
    expect(await probes.realtime()).toEqual({ ok: false, detail: 'open' });

    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    mocks.resolvePushConfig.mockResolvedValueOnce({ mode: 'vapid' });
    mocks.latestPushAttempt.mockReturnValueOnce({
      mode: 'vapid',
      result: 'registered',
      at: '2026-12-07T00:00:00Z',
    });
    const checks = (await probes.pushDetails?.()) ?? [];
    expect(checks).toHaveLength(5);
    expect(checks.find((c) => c.id === 'push.api')?.state).toBe('ok');
    expect(checks.find((c) => c.id === 'push.attempt')?.state).toBe('ok');

    fetchSpy.mockRestore();
  });
});

describe('community repository (groups, channels, events, pages)', () => {
  it('covers group directory, membership resolution, channel counts, events, and pages', async () => {
    mocks.rpc.mockReturnValueOnce(
      rpcOk([
        {
          id: 'g1',
          slug: 'rust-bd',
          name: 'Rust BD',
          description: 'Systems devs',
          privacy: 'public',
          avatar_url: '',
          members_count: 120,
          posts_count: 45,
          my_role: 'member',
          request_status: null,
        },
      ]),
    );
    expect((await fetchGroupDirectory())[0]?.slug).toBe('rust-bd');

    // Missing group via PGRST116 returns null
    mocks.from.mockReturnValueOnce(queryChain({ data: null, error: { code: 'PGRST116' } }));
    expect(await fetchGroup('missing', null)).toBeNull();

    // Non-member with pending join request
    const rawGroup = {
      id: 'g1',
      slug: 'rust-bd',
      name: 'Rust BD',
      description: 'Systems devs',
      privacy: 'private',
      avatar_url: '',
      cover_url: '',
      rules: 'Be kind',
      language: 'bn',
      owner_uid: 'u1',
      members_count: 10,
      posts_count: 2,
      is_archived: false,
      created_at: '2026-01-01',
    };
    mocks.from
      .mockReturnValueOnce(queryChain({ data: rawGroup, error: null }))
      .mockReturnValueOnce(queryChain({ data: null, error: null }))
      .mockReturnValueOnce(queryChain({ data: { status: 'pending' }, error: null }));
    const group = await fetchGroup('rust-bd', 'u2');
    expect(group?.requestStatus).toBe('pending');

    // Channels + counts merge
    mocks.from.mockReturnValueOnce(
      queryChain({
        data: [
          {
            id: 'ch1',
            group_id: 'g1',
            slug: 'general',
            name: 'General',
            topic: 'Chat',
            position: 0,
            is_read_only: false,
          },
          {
            id: 'ch2',
            group_id: 'g1',
            slug: 'news',
            name: 'News',
            topic: 'Announcements',
            position: 1,
            is_read_only: true,
          },
        ],
        error: null,
      }),
    );
    mocks.rpc.mockReturnValueOnce(rpcOk([{ channel_id: 'ch1', post_count: 12 }]));
    const channels = await fetchChannels('g1');
    expect(channels[0]?.postCount).toBe(12);
    expect(channels[1]?.postCount).toBe(0);

    // Members & join requests (with null profile fallback)
    mocks.from.mockReturnValueOnce(
      queryChain({
        data: [
          {
            group_id: 'g1',
            uid: 'u1',
            role: 'owner',
            joined_at: '2026-01-01',
            muted_until: null,
            profiles: null,
          },
        ],
        error: null,
      }),
    );
    expect((await fetchGroupMembers('g1'))[0]?.username).toBe('');

    mocks.from.mockReturnValueOnce(
      queryChain({
        data: [
          {
            group_id: 'g1',
            uid: 'u2',
            status: 'pending',
            message: 'hi',
            decided_by: null,
            decided_at: null,
            created_at: '2026-01-01',
            profiles: { uid: 'u2', username: 'sam', display_name: 'Sam', avatar_url: '' },
          },
        ],
        error: null,
      }),
    );
    expect((await fetchJoinRequests('g1'))[0]?.username).toBe('sam');

    // Group & channel mutations
    mocks.rpc.mockReturnValueOnce(rpcOk('g-new'));
    expect(
      await createGroup({
        slug: 'go-bd',
        name: 'Go BD',
        description: 'Gophers',
        privacy: 'public',
        language: 'en',
      }),
    ).toBe('g-new');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    expect(await joinGroup('g1')).toBe('pending');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await leaveGroup('g1');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await decideJoinRequest('g1', 'u2', true);
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await setGroupRole('g1', 'u2', 'moderator');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await createChannel('g1', 'help', 'Help', 'Q&A');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await updateChannel('ch1', { name: 'General 2' });
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await closeChannel('ch1');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await openChannel('ch1');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await updateGroup('g1', { name: 'Rust BD', description: 'Updated' });
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await deleteGroup('g1');

    // Events
    const eventRow = {
      id: 'e1',
      slug: 'conf-2026',
      title: 'BSDC Conf',
      mode: 'hybrid',
      venue: 'Dhaka',
      city: 'Dhaka',
      cover_url: '',
      starts_at: '2026-12-20T10:00:00Z',
      ends_at: '2026-12-20T18:00:00Z',
      timezone: 'Asia/Dhaka',
      capacity: 200,
      going_count: 55,
      group_id: 'g1',
      page_id: null,
      my_status: 'going',
      description: 'Annual meetup',
      join_url: 'https://bsdc.info.bd/live',
      is_cancelled: false,
      host_uid: 'u1',
    };
    mocks.rpc.mockReturnValueOnce(rpcOk([eventRow]));
    expect((await fetchEventCalendar())[0]?.going).toBe(55);
    mocks.rpc.mockReturnValueOnce(rpcOk(56));
    expect(await rsvpEvent('e1', 'going')).toBe(56);
    mocks.rpc.mockReturnValueOnce(rpcOk([eventRow]));
    expect((await fetchEventDetail('conf-2026'))?.hostUid).toBe('u1');
    mocks.rpc.mockReturnValueOnce(rpcOk([]));
    expect(await fetchEventDetail('none')).toBeNull();

    mocks.from.mockReturnValueOnce(queryChain({ data: { role: 'moderator' }, error: null }));
    expect(await fetchEventGroupRole('g1', 'u2')).toBe('moderator');

    mocks.rpc.mockReturnValueOnce(rpcOk('conf-2026-v2'));
    expect(
      await updateEvent('e1', {
        title: 'BSDC Conf',
        description: 'Updated',
        startsAt: '2026-12-21T10:00:00Z',
        endsAt: '2026-12-21T18:00:00Z',
      }),
    ).toBe('conf-2026-v2');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await cancelEvent('e1');
    mocks.rpc.mockReturnValueOnce(rpcOk(null));
    await deleteEvent('e1');

    // Pages
    mocks.from.mockReturnValueOnce(
      queryChain({
        data: [
          {
            id: 'pg1',
            slug: 'bsdc',
            name: 'BSDC Official',
            category: 'community',
            about: 'Bangladesh Software Developers Community',
            avatar_url: '',
            cover_url: '',
            website: 'https://bsdc.info.bd',
            owner_uid: 'u1',
            followers_count: 900,
            is_verified: true,
          },
        ],
        error: null,
      }),
    );
    expect((await fetchPages())[0]?.isVerified).toBe(true);
    mocks.rpc.mockReturnValueOnce(rpcOk(true));
    expect(await togglePageFollow('pg1')).toBe(true);

    // Representative error propagation paths
    for (const fn of [
      () => fetchGroupDirectory(),
      () =>
        createGroup({
          slug: 'x',
          name: 'X',
          description: '',
          privacy: 'public',
          language: 'en',
        }),
      () => joinGroup('g1'),
      () => leaveGroup('g1'),
      () => decideJoinRequest('g1', 'u1', false),
      () => setGroupRole('g1', 'u1', 'member'),
      () => createChannel('g1', 'a', 'A', ''),
      () => updateChannel('ch1', {}),
      () => closeChannel('ch1'),
      () => openChannel('ch1'),
      () => updateGroup('g1', { name: 'X', description: '' }),
      () => deleteGroup('g1'),
      () => fetchEventCalendar(),
      () => rsvpEvent('e1', 'going'),
      () => fetchEventDetail('x'),
      () => updateEvent('e1', { title: 'X', description: '', startsAt: 'a', endsAt: 'b' }),
      () => cancelEvent('e1'),
      () => deleteEvent('e1'),
      () => togglePageFollow('pg1'),
    ]) {
      mocks.rpc.mockReturnValueOnce(rpcErr('denied'));
      await expect(fn()).rejects.toThrow('db:denied');
    }
  });
});

describe('tag timeline repository (fetchPostsByTag)', () => {
  function tagRow(overrides: Partial<JoinedPostRow> = {}): JoinedPostRow {
    return {
      id: 'post-1',
      slug: 'hello-react',
      kind: 'post',
      status: 'published',
      visibility: 'public',
      title: 'Hello React',
      body: 'A post about React.',
      excerpt: 'A post about React.',
      cover_url: '',
      code: '',
      code_language: '',
      language: 'en',
      reading_time: 1,
      views_count: 10,
      likes_count: 5,
      comments_count: 0,
      is_sensitive: false,
      allow_comments: true,
      published_at: '2026-12-01T00:00:00.000Z',
      edited_at: null,
      deleted_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      author_uid: 'member-1',
      post_tags: [{ tag_slug: 'react' }, { tag_slug: 'javascript' }],
      ...overrides,
    } as JoinedPostRow;
  }

  it('reads posts, not link rows, and orders only by columns of posts', async () => {
    const chain = queryChain<JoinedPostRow[]>({ data: [tagRow()], error: null });
    mocks.from.mockReturnValueOnce(chain);

    const posts = await fetchPostsByTag('React');

    expect(mocks.from).toHaveBeenCalledWith('posts');

    // The select carries two embeds of post_tags on purpose: the inner one
    // narrows the posts to the tag, the plain one keeps every tag on the card.
    const select = chain.select as ReturnType<typeof vi.fn>;
    const selectSql = String(select.mock.calls[0]?.[0]);
    expect(selectSql).toContain('tag_filter:post_tags!inner(tag_slug)');
    expect(selectSql).toContain('post_tags (tag_slug)');

    const eq = chain.eq as ReturnType<typeof vi.fn>;
    expect(eq).toHaveBeenCalledWith('status', 'published');
    // The tag filter lowercases, so /tag/React and /tag/react hit one row set.
    expect(eq).toHaveBeenCalledWith('tag_filter.tag_slug', 'react');
    const isMethod = chain.is as ReturnType<typeof vi.fn>;
    expect(isMethod).toHaveBeenCalledWith('deleted_at', null);

    // The regression that emptied every tag page: PostgREST rejects a dotted
    // column in `order` (`order=posts.published_at.desc`) with a 400, which
    // failed the whole query and rendered the empty state. Order must only
    // ever name a column of the table being read.
    const order = chain.order as ReturnType<typeof vi.fn>;
    for (const [column] of order.mock.calls) {
      expect(String(column)).not.toContain('.');
    }
    expect(order.mock.calls[0]?.[0]).toBe('published_at');
    expect(order.mock.calls[0]?.[1]).toMatchObject({ ascending: false });

    // The card still shows the full tag list from the unfiltered embed.
    expect(posts).toHaveLength(1);
    expect(posts[0]?.title).toBe('Hello React');
    expect(posts[0]?.tags).toEqual(['react', 'javascript']);
  });

  it('ranks the top sort by likes, then views, still without crossing a join', async () => {
    const chain = queryChain<JoinedPostRow[]>({ data: [tagRow()], error: null });
    mocks.from.mockReturnValueOnce(chain);

    await fetchPostsByTag('react', { sort: 'top', limit: 5 });

    const order = chain.order as ReturnType<typeof vi.fn>;
    expect(order.mock.calls.map((call: unknown[]) => String(call[0]))).toEqual([
      'likes_count',
      'views_count',
    ]);
    for (const [column] of order.mock.calls) {
      expect(String(column)).not.toContain('.');
    }
    const limit = chain.limit as ReturnType<typeof vi.fn>;
    expect(limit).toHaveBeenCalledWith(5);
  });

  it('propagates the query failure instead of answering with an empty page', async () => {
    mocks.from.mockReturnValueOnce(queryChain({ data: null, error: new Error('400 order parse') }));
    await expect(fetchPostsByTag('react')).rejects.toThrow('400 order parse');
  });
});
