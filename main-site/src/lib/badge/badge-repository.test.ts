import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  badgeErrorKey,
  decideBadgeApplication,
  fetchBadgeAdminStats,
  fetchBadgeAnalytics,
  fetchBadgeInstructions,
  fetchBadgePlans,
  fetchBadgeQueue,
  fetchBadgeStatus,
  fetchMyBadgeApplications,
  submitBadgeApplication,
} from './badge-repository';
import { EMPTY_BADGE_APPLICATION } from './badge-types';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/supabase/errors', () => ({
  toDataError: (error: unknown) => new Error(`database:${String(error)}`),
  // The real one maps a Postgres code to a generic key. Standing in for it here
  // is enough to prove `badgeErrorKey` falls through when nothing matches, which
  // is the behaviour that keeps an unmapped error as useful as it is today.
  dataErrorKey: (error: unknown) =>
    error instanceof Error ? `generic:${error.message}` : 'data.errors.generic',
}));

beforeEach(() => {
  mocks.rpc.mockReset();
});

/**
 * The fixtures below are the actual jsonb these functions returned when the
 * whole migration set was replayed into a real Postgres, not shapes written
 * from memory. Keeping them verbatim is what makes a renamed column in SQL a
 * failing test here rather than a blank card in production.
 */
const PLAN_ROW = {
  id: 'monthly',
  sort: 1,
  months: 1,
  perk_bn: 'ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার, বিস্তারিত অ্যানালিটিক্স',
  perk_en: 'Verified badge, priority in feed, detailed analytics',
  badge_bn: 'যাচাইকৃত',
  badge_en: 'Verified',
  label_bn: '১ মাস',
  label_en: '1 month',
  price_poisha: 12000,
  saved_poisha: 8000,
  per_month_poisha: 12000,
  list_price_poisha: 20000,
};

describe('fetchBadgePlans', () => {
  it('asks for the ladder by name and maps every price field', async () => {
    mocks.rpc.mockReturnValue({ data: [PLAN_ROW], error: null });

    await expect(fetchBadgePlans()).resolves.toEqual([
      {
        id: 'monthly',
        sort: 1,
        months: 1,
        pricePoisha: 12000,
        listPricePoisha: 20000,
        perMonthPoisha: 12000,
        savedPoisha: 8000,
        labelEn: '1 month',
        labelBn: '১ মাস',
        perkEn: 'Verified badge, priority in feed, detailed analytics',
        perkBn: 'ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার, বিস্তারিত অ্যানালিটিক্স',
        badgeEn: 'Verified',
        badgeBn: 'যাচাইকৃত',
      },
    ]);
    // The name is the contract with PostgREST: a typo is not a compile error,
    // it is a 404 at runtime, so it is asserted rather than assumed.
    expect(mocks.rpc).toHaveBeenCalledWith('badge_list_plans');
  });

  it('reads an empty ladder as empty rather than as a crash', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: null });
    await expect(fetchBadgePlans()).resolves.toEqual([]);
  });

  it('throws what the database said', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: 'permission denied' });
    await expect(fetchBadgePlans()).rejects.toThrow('database:permission denied');
  });
});

describe('fetchBadgeInstructions', () => {
  it('maps the bKash number and the monthly price', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        bikash_number: '01712345678',
        verified_until: null,
        already_verified: false,
        has_pending_request: false,
        monthly_price_poisha: 12000,
        monthly_list_price_poisha: 20000,
      },
      error: null,
    });

    await expect(fetchBadgeInstructions()).resolves.toEqual({
      bikashNumber: '01712345678',
      monthlyPricePoisha: 12000,
      monthlyListPricePoisha: 20000,
      alreadyVerified: false,
      hasPendingRequest: false,
      verifiedUntil: null,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_instructions');
  });

  it('reads an unset bKash number as null, because an empty string is not a number to pay', async () => {
    // This is what the function really returns before mk_settings is seeded.
    mocks.rpc.mockReturnValue({
      data: {
        bikash_number: '',
        verified_until: null,
        already_verified: false,
        has_pending_request: false,
        monthly_price_poisha: 12000,
        monthly_list_price_poisha: 20000,
      },
      error: null,
    });

    const instructions = await fetchBadgeInstructions();
    expect(instructions.bikashNumber).toBeNull();
  });
});

describe('submitBadgeApplication', () => {
  const filled = {
    ...EMPTY_BADGE_APPLICATION,
    planId: 'yearly',
    fullName: '  Rifat Ahmed  ',
    nidNumber: '1998-1234-5678-9',
    dateOfBirth: '1998-04-01',
    phoneNumber: '+8801712345678',
    address: 'Sylhet',
    occupation: 'Engineer',
    noteToReviewer: 'Please review.',
    senderNumber: '8801712345678',
    accountHolder: 'Rifat Ahmed',
    txnId: ' BKSH0001 ',
    nidFrontUrl: 'https://i.ibb.co/front.jpg',
    nidBackUrl: 'https://i.ibb.co/back.jpg',
  };

  it('sends the plan and the payment proof, tidied the way the server tidies it', async () => {
    mocks.rpc.mockReturnValue({
      data: { months: 12, status: 'pending', amount_poisha: 108000, application_id: 'app-1' },
      error: null,
    });

    await expect(submitBadgeApplication(filled)).resolves.toEqual({
      applicationId: 'app-1',
      status: 'pending',
      amountPoisha: 108000,
      months: 12,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_submit_application', {
      p: {
        plan_id: 'yearly',
        full_name: 'Rifat Ahmed',
        nid_number: '1998123456789',
        date_of_birth: '1998-04-01',
        phone_number: '01712345678',
        address: 'Sylhet',
        occupation: 'Engineer',
        note_to_reviewer: 'Please review.',
        sender_number: '01712345678',
        account_holder: 'Rifat Ahmed',
        txn_id: 'BKSH0001',
        nid_front_url: 'https://i.ibb.co/front.jpg',
        nid_back_url: 'https://i.ibb.co/back.jpg',
      },
    });
  });

  it('never sends a price or a term: the plan decides both', async () => {
    mocks.rpc.mockReturnValue({
      data: { months: 1, status: 'pending', amount_poisha: 12000, application_id: 'app-2' },
      error: null,
    });

    await submitBadgeApplication(filled);
    const sent = mocks.rpc.mock.calls[0]?.[1] as { p: Record<string, unknown> };
    expect('amount_poisha' in sent.p).toBe(false);
    expect('months' in sent.p).toBe(false);
    expect('price_poisha' in sent.p).toBe(false);
  });

  it('refuses to invent an application id the server did not return', async () => {
    mocks.rpc.mockReturnValue({ data: { status: 'pending' }, error: null });
    await expect(submitBadgeApplication(filled)).rejects.toThrow('badge/no-application-id');
  });

  it('surfaces a duplicate transaction ID rather than swallowing it', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: 'That transaction ID has already been used' });
    await expect(submitBadgeApplication(filled)).rejects.toThrow(
      'database:That transaction ID has already been used',
    );
  });
});

describe('fetchMyBadgeApplications', () => {
  it('passes the page size and maps a receipt', async () => {
    mocks.rpc.mockReturnValue({
      data: [
        {
          id: 'app-1',
          months: 1,
          status: 'approved',
          txn_id: 'SHAPE0001',
          plan_id: 'monthly',
          badge_bn: 'যাচাইকৃত',
          badge_en: 'Verified',
          label_bn: '১ মাস',
          label_en: '1 month',
          created_at: '2026-12-11T09:46:26.723+00:00',
          decided_at: '2026-12-11T09:50:00.000+00:00',
          active_from: '2026-12-11T09:50:00.000+00:00',
          review_note: 'Receipt matched.',
          active_until: '2027-01-11T09:50:00.000+00:00',
          amount_poisha: 12000,
          sender_number: '01712345678',
          account_holder: 'Rifat Ahmed',
        },
      ],
      error: null,
    });

    const rows = await fetchMyBadgeApplications(10);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'app-1',
      planId: 'monthly',
      months: 1,
      amountPoisha: 12000,
      status: 'approved',
      txnId: 'SHAPE0001',
      reviewNote: 'Receipt matched.',
      activeUntil: '2027-01-11T09:50:00.000+00:00',
    });
    // A receipt carries no NID: the member already has it, and the function
    // deliberately does not return it.
    expect('nidNumber' in (rows[0] as object)).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith('badge_my_applications', { p_limit: 10 });
  });

  it('defaults the page size to thirty', async () => {
    mocks.rpc.mockReturnValue({ data: [], error: null });
    await fetchMyBadgeApplications();
    expect(mocks.rpc).toHaveBeenCalledWith('badge_my_applications', { p_limit: 30 });
  });

  it('reads a status it does not recognise as pending, the state that asks for no action', async () => {
    mocks.rpc.mockReturnValue({ data: [{ id: 'x', status: 'whatever' }], error: null });
    const rows = await fetchMyBadgeApplications();
    expect(rows[0]?.status).toBe('pending');
  });
});

describe('fetchBadgeStatus', () => {
  it('maps the countdown and the lifetime figures', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        is_verified: true,
        renewal_due: false,
        days_remaining: 31,
        verified_since: '2026-12-11T09:46:37.181+00:00',
        verified_until: '2027-01-11T09:46:37.181+00:00',
        lifetime_months: 1,
        lifetime_poisha: 12000,
        has_pending_request: false,
      },
      error: null,
    });

    await expect(fetchBadgeStatus()).resolves.toEqual({
      isVerified: true,
      verifiedUntil: '2027-01-11T09:46:37.181+00:00',
      verifiedSince: '2026-12-11T09:46:37.181+00:00',
      daysRemaining: 31,
      renewalDue: false,
      hasPendingRequest: false,
      lifetimeMonths: 1,
      lifetimePoisha: 12000,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_my_status');
  });

  it('reads a member who never bought as unverified with no timestamps', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        is_verified: false,
        renewal_due: false,
        days_remaining: 0,
        verified_since: null,
        verified_until: null,
        lifetime_months: 0,
        lifetime_poisha: 0,
        has_pending_request: false,
      },
      error: null,
    });

    const status = await fetchBadgeStatus();
    expect(status.isVerified).toBe(false);
    expect(status.verifiedUntil).toBeNull();
    expect(status.verifiedSince).toBeNull();
  });
});

describe('fetchBadgeAnalytics', () => {
  it('maps both windows and the ranked posts', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        posts: 2,
        reach: { likes: 50, posts: 2, views: 600, comments: 24 },
        followers: 12,
        following: 30,
        top_posts: [
          {
            id: 'p1',
            slug: 'badge-old-post',
            title: 'An older post',
            views_count: 500,
            likes_count: 40,
            comments_count: 20,
            published_at: '2026-09-12T09:00:00.000Z',
            score: 720,
          },
        ],
        reputation: 88,
        last_30_days: { likes: 10, posts: 1, views: 100, comments: 4 },
      },
      error: null,
    });

    const analytics = await fetchBadgeAnalytics();
    expect(analytics.followers).toBe(12);
    expect(analytics.reputation).toBe(88);
    expect(analytics.reach).toEqual({ views: 600, likes: 50, comments: 24, posts: 2 });
    expect(analytics.last30Days).toEqual({ views: 100, likes: 10, comments: 4, posts: 1 });
    expect(analytics.topPosts[0]).toMatchObject({ slug: 'badge-old-post', score: 720 });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_my_analytics');
  });

  it('turns a counter the database left null into zero', async () => {
    // Defence in depth: 0208 coalesces these now, but a null must never reach
    // a component that will render "null views".
    mocks.rpc.mockReturnValue({
      data: {
        posts: 0,
        reach: { likes: null, posts: 0, views: null, comments: null },
        followers: 0,
        following: 0,
        top_posts: [],
        reputation: 0,
        last_30_days: { likes: null, posts: 0, views: null, comments: null },
      },
      error: null,
    });

    const analytics = await fetchBadgeAnalytics();
    expect(analytics.reach).toEqual({ views: 0, likes: 0, comments: 0, posts: 0 });
    expect(analytics.last30Days.views).toBe(0);
    expect(analytics.topPosts).toEqual([]);
  });

  it('throws for a member without the badge, so the caller can show the offer', async () => {
    mocks.rpc.mockReturnValue({
      data: null,
      error: 'Detailed analytics are part of the verified badge',
    });
    await expect(fetchBadgeAnalytics()).rejects.toThrow(
      'database:Detailed analytics are part of the verified badge',
    );
  });
});

describe('fetchBadgeQueue', () => {
  const QUEUE_ROW = {
    id: 'app-1',
    months: 1,
    status: 'pending',
    txn_id: 'SHAPE0001',
    address: 'Sylhet',
    plan_id: 'monthly',
    username: 'shape_buyer',
    full_name: 'Rifat Ahmed',
    owner_uid: 'shape-buyer',
    avatar_url: '',
    created_at: '2026-12-11T09:46:37.168+00:00',
    decided_at: null,
    decided_by: null,
    nid_number: '1234567890',
    occupation: 'Engineer',
    active_from: null,
    review_note: '',
    active_until: null,
    display_name: 'Shape Buyer',
    nid_back_url: '',
    phone_number: '01712345678',
    amount_poisha: 12000,
    date_of_birth: '1998-04-01',
    nid_front_url: '',
    sender_number: '01712345678',
    account_holder: 'Rifat Ahmed',
    note_to_reviewer: 'Please review.',
    currently_verified_until: null,
  };

  it('asks for the pending queue by default, oldest first as the function returns it', async () => {
    mocks.rpc.mockReturnValue({ data: [QUEUE_ROW], error: null });

    const rows = await fetchBadgeQueue();
    expect(rows[0]).toMatchObject({
      id: 'app-1',
      ownerUid: 'shape-buyer',
      displayName: 'Shape Buyer',
      nidNumber: '1234567890',
      dateOfBirth: '1998-04-01',
      amountPoisha: 12000,
      currentlyVerifiedUntil: null,
      decidedBy: null,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_admin_list_applications', {
      p_status: 'pending',
      p_limit: 50,
    });
  });

  it("passes 'all' through, which the function treats as a real filter", async () => {
    mocks.rpc.mockReturnValue({ data: [], error: null });
    await fetchBadgeQueue('all', 25);
    expect(mocks.rpc).toHaveBeenCalledWith('badge_admin_list_applications', {
      p_status: 'all',
      p_limit: 25,
    });
  });

  it('reads a renewal as a renewal, so the reviewer can see existing cover', async () => {
    mocks.rpc.mockReturnValue({
      data: [{ ...QUEUE_ROW, currently_verified_until: '2027-01-11T09:46:37.181+00:00' }],
      error: null,
    });
    const rows = await fetchBadgeQueue();
    expect(rows[0]?.currentlyVerifiedUntil).toBe('2027-01-11T09:46:37.181+00:00');
  });

  it('throws when the caller has no badge.review, rather than showing an empty queue', async () => {
    // The distinction matters: an empty queue and a forbidden one look the same
    // on screen unless the error is allowed to travel.
    mocks.rpc.mockReturnValue({ data: null, error: 'permission denied for function' });
    await expect(fetchBadgeQueue()).rejects.toThrow('database:permission denied for function');
  });
});

describe('decideBadgeApplication', () => {
  it('sends the decision under the parameter names the function declares', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        application_id: 'app-1',
        status: 'approved',
        active_from: '2026-12-11T09:50:00.000+00:00',
        active_until: '2027-12-11T09:50:00.000+00:00',
      },
      error: null,
    });

    await expect(decideBadgeApplication('app-1', true, '  Receipt matched.  ')).resolves.toEqual({
      applicationId: 'app-1',
      status: 'approved',
      activeFrom: '2026-12-11T09:50:00.000+00:00',
      activeUntil: '2027-12-11T09:50:00.000+00:00',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_admin_decide_application', {
      p_application_id: 'app-1',
      p_decision: 'approve',
      p_note: 'Receipt matched.',
    });
  });

  it('carries a rejection, which grants no term', async () => {
    mocks.rpc.mockReturnValue({
      data: { application_id: 'app-2', status: 'rejected' },
      error: null,
    });

    const decision = await decideBadgeApplication('app-2', false, 'No such transaction.');
    expect(decision.status).toBe('rejected');
    expect(decision.activeFrom).toBeNull();
    expect(decision.activeUntil).toBeNull();
  });

  it('sends an empty note by default, which an approval does not need', async () => {
    mocks.rpc.mockReturnValue({
      data: { application_id: 'app-3', status: 'approved' },
      error: null,
    });
    await decideBadgeApplication('app-3', true);
    expect(mocks.rpc).toHaveBeenCalledWith('badge_admin_decide_application', {
      p_application_id: 'app-3',
      p_decision: 'approve',
      p_note: '',
    });
  });

  it('surfaces a too-short rejection reason instead of pretending it worked', async () => {
    mocks.rpc.mockReturnValue({ data: null, error: 'A rejection needs a reason' });
    await expect(decideBadgeApplication('app-4', false, 'no')).rejects.toThrow(
      'database:A rejection needs a reason',
    );
  });
});

describe('fetchBadgeAdminStats', () => {
  it('maps the money and the per-plan breakdown', async () => {
    mocks.rpc.mockReturnValue({
      data: {
        by_plan: [{ plan_id: 'monthly', approved: 1, requests: 2, revenue_poisha: 12000 }],
        expired: 1,
        pending: 0,
        approved: 2,
        rejected: 1,
        active_now: 1,
        pending_poisha: 0,
        revenue_poisha: 120000,
        expiring_in_7_days: 0,
      },
      error: null,
    });

    await expect(fetchBadgeAdminStats()).resolves.toEqual({
      pending: 0,
      approved: 2,
      rejected: 1,
      activeNow: 1,
      expired: 1,
      expiringIn7Days: 0,
      pendingPoisha: 0,
      revenuePoisha: 120000,
      byPlan: [{ planId: 'monthly', requests: 2, approved: 1, revenuePoisha: 12000 }],
    });
    expect(mocks.rpc).toHaveBeenCalledWith('badge_admin_stats');
  });

  it('keeps revenue an integer, never a float taka amount', async () => {
    mocks.rpc.mockReturnValue({ data: { revenue_poisha: 120000, by_plan: [] }, error: null });
    const stats = await fetchBadgeAdminStats();
    expect(Number.isInteger(stats.revenuePoisha)).toBe(true);
    expect(stats.byPlan).toEqual([]);
  });
});

describe('the nine functions, as one contract', () => {
  it('calls each badge RPC by its real name', async () => {
    mocks.rpc.mockReturnValue({ data: [], error: null });

    await fetchBadgePlans();
    await fetchBadgeInstructions();
    await fetchMyBadgeApplications();
    await fetchBadgeStatus();
    await fetchBadgeQueue();
    await fetchBadgeAdminStats();

    const names = mocks.rpc.mock.calls.map((call) => String(call[0]));
    expect(names).toEqual([
      'badge_list_plans',
      'badge_instructions',
      'badge_my_applications',
      'badge_my_status',
      'badge_admin_list_applications',
      'badge_admin_stats',
    ]);
  });
});

describe("the badge's own failure vocabulary", () => {
  /**
   * The needles are the exact sentences migration 0208 raises. They are quoted
   * here rather than paraphrased, so rewording the SQL without rewording this
   * test produces a failure instead of silently degrading every one of these
   * messages back to "that input was invalid".
   */
  it.each([
    ['You already have a verification payment waiting for review', 'badge.errors.alreadyPending'],
    ['That transaction ID has already been used', 'badge.errors.duplicateTxn'],
    ['Choose a plan that is currently on offer', 'badge.errors.planUnknown'],
    ['this verification request was already decided', 'badge.admin.alreadyDecided'],
    ['write a reason of at least 5 characters', 'badge.admin.reasonTooShort'],
    ['decision must be approve or reject', 'badge.admin.decisionError'],
  ])('reads %s as %s', (message, key) => {
    expect(badgeErrorKey(new Error(message))).toBe(key);
  });

  it('falls through to the generic mapping when the message is not one it knows', () => {
    // A permission refusal, which the badge functions do raise and which has no
    // badge-specific copy: it must keep the behaviour dataErrorKey gives it.
    expect(badgeErrorKey(new Error('permission denied for table profiles'))).toBe(
      'generic:permission denied for table profiles',
    );
    expect(badgeErrorKey(null)).toBe('data.errors.generic');
    expect(badgeErrorKey('not-an-error')).toBe('data.errors.generic');
  });

  it('matches a substring, so punctuation around the sentence cannot break it', () => {
    expect(badgeErrorKey(new Error('ERROR: That transaction ID has already been used.'))).toBe(
      'badge.errors.duplicateTxn',
    );
  });
});
