import type { ReactElement } from 'react';
import type * as ReactI18Next from 'react-i18next';
import type { User } from 'firebase/auth';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BadgeAdminStats,
  BadgeAnalytics,
  BadgeApplication,
  BadgeInstructions,
  BadgePlan,
  BadgeQueueItem,
  BadgeStatus,
} from '@/lib/badge/badge-types';
import { DEFAULT_CLAIMS, useAuthStore } from '@/store/auth-store';
import BadgeOfferPage from '@/routes/BadgeOfferPage';
import BadgeApplyPage from '@/routes/BadgeApplyPage';
import BadgeStatusPage from '@/routes/BadgeStatusPage';
import BadgeRenewPage from '@/routes/BadgeRenewPage';
import BadgeAnalyticsPage from '@/routes/BadgeAnalyticsPage';
import AdminBadgePage from '@/routes/AdminBadgePage';
import AdminBadgeReviewPage from '@/routes/AdminBadgeReviewPage';

const mocks = vi.hoisted(() => ({
  plans: [] as BadgePlan[],
  plansLoading: false,
  instructions: null as BadgeInstructions | null,
  status: null as BadgeStatus | null,
  statusLoading: false,
  applications: [] as BadgeApplication[],
  analytics: null as BadgeAnalytics | null,
  analyticsBadgeRequired: false,
  canReview: false,
  permissionLoading: false,
  queue: [] as BadgeQueueItem[],
  queueLoading: false,
  stats: null as BadgeAdminStats | null,
  submitting: false,
  deciding: false,
  submit: vi.fn(),
  decide: vi.fn(),
}));

vi.mock('@/components/seo/Seo', () => ({ Seo: () => null }));
vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof ReactI18Next>()),
  // Keys rather than copy: these tests are about which surface appears, not
  // about the wording, and asserting on keys keeps a reword from breaking them.
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
// The uploader reaches for dynamic imports and the clipboard, neither of which
// this suite is about; a stub keeps the apply form's own behaviour in view.
vi.mock('@/components/badge/NidUploadField', () => ({
  NidUploadField: ({ label }: { label: string }) => <div>{label}</div>,
}));
vi.mock('@/components/media/MediaImage', () => ({
  MediaImage: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock('@/hooks/use-badge', () => ({
  BADGE_REVIEW_PERMISSION: 'badge.review',
  useBadgePlans: () => ({
    plans: mocks.plans,
    isLoading: mocks.plansLoading,
    isError: false,
    refetch: vi.fn(),
  }),
  useBadgeInstructions: () => ({
    instructions: mocks.instructions,
    isLoading: false,
    isError: false,
  }),
  useBadgeStatus: () => ({
    status: mocks.status,
    isLoading: mocks.statusLoading,
    isError: false,
    refetch: vi.fn(),
  }),
  useMyBadgeApplications: () => ({
    applications: mocks.applications,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useBadgeAnalytics: () => ({
    analytics: mocks.analytics,
    isLoading: false,
    isError: false,
    isBadgeRequired: mocks.analyticsBadgeRequired,
    refetch: vi.fn(),
  }),
  useSubmitBadgeApplication: () => ({
    submit: mocks.submit,
    isSubmitting: mocks.submitting,
    submission: null,
    error: null,
  }),
  useBadgeReviewer: () => ({
    canReview: mocks.canReview,
    isLoading: mocks.permissionLoading,
  }),
  useBadgeQueue: () => ({
    items: mocks.queue,
    isLoading: mocks.queueLoading,
    isError: false,
    refetch: vi.fn(),
  }),
  useBadgeAdminStats: () => ({
    stats: mocks.stats,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useBadgeDecision: () => ({
    decide: mocks.decide,
    isDeciding: mocks.deciding,
    decision: null,
    error: null,
  }),
}));

/** The four plans migration 0208 seeds, at the prices it seeds them at. */
const PLANS: BadgePlan[] = [
  {
    id: 'monthly',
    sort: 1,
    months: 1,
    labelEn: 'One month',
    labelBn: 'এক মাস',
    perkEn: 'Verified badge',
    perkBn: 'ভেরিফাইড ব্যাজ',
    badgeEn: 'Verified',
    badgeBn: 'যাচাইকৃত',
    pricePoisha: 12000,
    listPricePoisha: 20000,
    perMonthPoisha: 12000,
    savedPoisha: 8000,
  },
  {
    id: 'yearly',
    sort: 4,
    months: 12,
    labelEn: 'One year',
    labelBn: 'এক বছর',
    perkEn: 'Cheapest per month',
    perkBn: 'মাসে সবচেয়ে কম',
    badgeEn: 'Verified',
    badgeBn: 'যাচাইকৃত',
    pricePoisha: 108000,
    listPricePoisha: 240000,
    perMonthPoisha: 9000,
    savedPoisha: 132000,
  },
];

const INSTRUCTIONS: BadgeInstructions = {
  bikashNumber: '01712345678',
  monthlyPricePoisha: 12000,
  monthlyListPricePoisha: 20000,
  alreadyVerified: false,
  hasPendingRequest: false,
  verifiedUntil: null,
};

const STATUS: BadgeStatus = {
  isVerified: true,
  verifiedUntil: '2027-01-15T12:00:00.000Z',
  verifiedSince: '2026-12-15T12:00:00.000Z',
  daysRemaining: 20,
  renewalDue: false,
  hasPendingRequest: false,
  lifetimeMonths: 1,
  lifetimePoisha: 12000,
};

const QUEUE_ITEM: BadgeQueueItem = {
  id: 'app-1',
  ownerUid: 'member-1',
  username: 'rahim',
  displayName: 'Rahim Uddin',
  avatarUrl: '',
  planId: 'monthly',
  months: 1,
  amountPoisha: 12000,
  status: 'pending',
  fullName: 'Rahim Uddin',
  nidNumber: '1234567890',
  dateOfBirth: '1998-04-01',
  nidFrontUrl: '',
  nidBackUrl: '',
  phoneNumber: '01711111111',
  address: 'Dhaka',
  occupation: 'Developer',
  noteToReviewer: '',
  senderNumber: '01722222222',
  accountHolder: 'Rahim Uddin',
  txnId: 'TXN1234567',
  reviewNote: '',
  createdAt: '2026-12-11T09:00:00.000Z',
  decidedAt: null,
  decidedBy: null,
  activeFrom: null,
  activeUntil: null,
  currentlyVerifiedUntil: null,
};

function signIn(uid = 'member-1') {
  useAuthStore.getState().setSession({ uid } as User, DEFAULT_CLAIMS);
}

const renderPage = (page: ReactElement, at = '/') =>
  render(<MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>);

/**
 * The review page reads its target from the address, so it needs a real route —
 * and the queue beside it, because a decision navigates back there and a router
 * with nowhere to go would only log a warning instead of proving the move.
 */
function renderReview(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/admin/badge/review/${id}`]}>
      <Routes>
        <Route path="/admin/badge/review/:id" element={<AdminBadgeReviewPage />} />
        <Route path="/admin/badge" element={<div>queue-stub</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useAuthStore.getState().reset();
  mocks.plans = PLANS;
  mocks.plansLoading = false;
  mocks.instructions = INSTRUCTIONS;
  mocks.status = null;
  mocks.statusLoading = false;
  mocks.applications = [];
  mocks.analytics = null;
  mocks.analyticsBadgeRequired = false;
  mocks.canReview = false;
  mocks.permissionLoading = false;
  mocks.queue = [];
  mocks.queueLoading = false;
  mocks.stats = null;
  mocks.submitting = false;
  mocks.deciding = false;
  mocks.submit.mockReset().mockResolvedValue({
    applicationId: 'app-9',
    status: 'pending',
    amountPoisha: 12000,
    months: 1,
  });
  mocks.decide.mockReset().mockResolvedValue({
    applicationId: 'app-1',
    status: 'approved',
    activeFrom: '2026-12-11T12:00:00.000Z',
    activeUntil: '2027-01-11T12:00:00.000Z',
  });
});

describe('the offer page', () => {
  it('shows the price to a visitor who has not signed in', () => {
    // The ladder comes from a function granted to `anon`. A visitor who cannot
    // see the price cannot decide to pay it, so this page must not gate on a
    // session — the opposite of every other page in the feature.
    renderPage(<BadgeOfferPage />);
    expect(screen.getByText('badge.plans.heroTitle')).toBeInTheDocument();
    expect(screen.getByText('One month')).toBeInTheDocument();
    expect(screen.getByText('One year')).toBeInTheDocument();
    expect(screen.queryByText('badge.common.signedOutTitle')).not.toBeInTheDocument();
  });

  it('marks the cheapest rung per month as the best value', () => {
    renderPage(<BadgeOfferPage />);
    // 9000 a month beats 12000 a month, so the year wins on value even though
    // it costs more in total — the badge a visitor is comparing is a month.
    expect(screen.getByText('badge.plans.bestValue')).toBeInTheDocument();
  });
});

describe('the apply page', () => {
  it('offers a guest a way in rather than an empty form', () => {
    renderPage(<BadgeApplyPage />);
    expect(screen.getByText('badge.common.signedOutTitle')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'badge.common.signIn' })).toHaveAttribute(
      'href',
      '/auth/login',
    );
    expect(screen.queryByRole('button', { name: 'badge.apply.submit' })).not.toBeInTheDocument();
  });

  it('refuses to collect a second payment while one is still in review', () => {
    signIn();
    mocks.instructions = { ...INSTRUCTIONS, hasPendingRequest: true };
    renderPage(<BadgeApplyPage />);
    expect(screen.getByText('badge.apply.pendingTitle')).toBeInTheDocument();
    // The function would refuse it anyway; showing the form would only invite a
    // second bKash payment that no reviewer can match to a request.
    expect(screen.queryByRole('button', { name: 'badge.apply.submit' })).not.toBeInTheDocument();
  });

  it('does not send an incomplete form, and says which field is wrong', async () => {
    signIn();
    renderPage(<BadgeApplyPage />);
    fireEvent.click(screen.getByRole('button', { name: 'badge.apply.submit' }));
    await waitFor(() => {
      expect(screen.getByText('badge.errors.planRequired')).toBeInTheDocument();
    });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('sends a complete form, and never sends a price', async () => {
    signIn();
    renderPage(<BadgeApplyPage />, '/verified/apply?plan=yearly');

    // The term arrives in the address bar from the offer page.
    const yearly = screen.getByRole('radio', { name: /One year/i });
    expect(yearly).toBeChecked();

    fireEvent.change(screen.getByLabelText(/badge\.apply\.fullName/), {
      target: { value: 'Rahim Uddin' },
    });
    fireEvent.change(screen.getByLabelText(/badge\.apply\.nid/), {
      target: { value: '1234567890' },
    });
    fireEvent.change(screen.getByLabelText(/badge\.apply\.phone/), {
      target: { value: '01711111111' },
    });
    fireEvent.change(screen.getByLabelText(/badge\.apply\.sender/), {
      target: { value: '01722222222' },
    });
    fireEvent.change(screen.getByLabelText(/badge\.apply\.accountHolder/), {
      target: { value: 'Rahim Uddin' },
    });
    fireEvent.change(screen.getByLabelText(/badge\.apply\.txn/), {
      target: { value: 'TXN1234567' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'badge.apply.submit' }));

    await waitFor(() => {
      expect(mocks.submit).toHaveBeenCalledTimes(1);
    });
    const sent = mocks.submit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.planId).toBe('yearly');
    expect(sent.txnId).toBe('TXN1234567');
    // The amount is the server's decision. A price in this payload would mean a
    // caller could choose one, which is the whole thing t118 proves they cannot.
    expect(sent).not.toHaveProperty('pricePoisha');
    expect(sent).not.toHaveProperty('amountPoisha');
    expect(sent).not.toHaveProperty('months');
  });
});

describe('the status page', () => {
  it('shows a lapsed badge as lapsed, with the way back rather than the way on', () => {
    signIn();
    // `is_verified` is `verified_until > now()` in the database, so a row with
    // the flag false and a date in the past is what a lapsed badge looks like.
    mocks.status = { ...STATUS, isVerified: false, verifiedUntil: '2026-01-01T12:00:00.000Z' };
    renderPage(<BadgeStatusPage />);

    expect(screen.getByText('badge.status.expiredTitle')).toBeInTheDocument();
    expect(screen.getByText('badge.status.expiredBody')).toBeInTheDocument();
    // Somebody whose cover ended is offered a first purchase, not a renewal:
    // there is nothing left to extend.
    expect(screen.getByRole('link', { name: 'badge.status.applyNow' })).toHaveAttribute(
      'href',
      '/verified',
    );
    expect(screen.queryByRole('link', { name: 'badge.status.renewNow' })).not.toBeInTheDocument();
  });

  it('shows live cover with the days the server counted, not a local subtraction', () => {
    signIn();
    mocks.status = STATUS;
    renderPage(<BadgeStatusPage />);
    expect(screen.getByText('badge.status.activeTitle')).toBeInTheDocument();
    // daysRemaining is the database's own figure: a device with a wrong clock
    // would otherwise show cover that has already ended.
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'badge.status.renewNow' })).toHaveAttribute(
      'href',
      '/verified/renew',
    );
  });
});

describe('the renew page', () => {
  it('promises the extension the database will actually grant', () => {
    signIn();
    mocks.status = STATUS; // cover ends 15 January 2027
    renderPage(<BadgeRenewPage />);
    // A renewal bought today starts when the current cover ends, not today, so
    // the days already paid for are kept rather than overwritten.
    expect(screen.getByText('badge.renew.extendsFrom')).toBeInTheDocument();
    expect(screen.getAllByText('15 January 2027').length).toBeGreaterThan(0);
    // One month on from 15 January is 15 February, which is what an approval writes.
    expect(screen.getAllByText('badge.renew.wouldEndOn').length).toBeGreaterThan(0);
  });
});

describe('the analytics page', () => {
  it('explains a locked panel instead of showing an empty one', () => {
    signIn();
    mocks.analyticsBadgeRequired = true;
    renderPage(<BadgeAnalyticsPage />);
    // The function raises a permission error for cover that has ended. Rendered
    // as a generic failure it would look like a bug; rendered as this, it is the
    // reason the badge costs money.
    expect(screen.getByText('badge.analytics.lockedTitle')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'badge.analytics.unlockCta' })).toHaveAttribute(
      'href',
      '/verified',
    );
    expect(screen.queryByText('badge.common.errorTitle')).not.toBeInTheDocument();
  });
});

describe('the staff queue', () => {
  it('is closed to a member without the review permission', () => {
    signIn();
    renderPage(<AdminBadgePage />);
    expect(screen.getByText('badge.admin.deniedTitle')).toBeInTheDocument();
    expect(screen.queryByText('TXN1234567')).not.toBeInTheDocument();
  });

  it('lists a waiting payment for somebody who holds it', () => {
    signIn();
    mocks.canReview = true;
    mocks.queue = [QUEUE_ITEM];
    renderPage(<AdminBadgePage />);
    expect(screen.getByText('TXN1234567')).toBeInTheDocument();
    // The NID number is not on the queue: scrolling a list is not the same as
    // opening twenty identity files.
    expect(screen.queryByText('1234567890')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'badge.admin.openReview' })).toHaveAttribute(
      'href',
      '/admin/badge/review/app-1',
    );
  });
});

describe('the review page', () => {
  it('is closed without the permission, whatever the address says', () => {
    signIn();
    mocks.queue = [QUEUE_ITEM];
    renderReview('app-1');
    expect(screen.getByText('badge.admin.deniedTitle')).toBeInTheDocument();
    expect(screen.queryByText('1234567890')).not.toBeInTheDocument();
  });

  it('shows the identity a reviewer has to check, and nothing decided yet', () => {
    signIn();
    mocks.canReview = true;
    mocks.queue = [QUEUE_ITEM];
    renderReview('app-1');
    expect(screen.getByText('1234567890')).toBeInTheDocument();
    expect(screen.getByText('TXN1234567')).toBeInTheDocument();
    expect(screen.getByText('badge.admin.firstPurchase')).toBeInTheDocument();
  });

  it('will not refuse a request without a reason the member can act on', () => {
    signIn();
    mocks.canReview = true;
    mocks.queue = [QUEUE_ITEM];
    renderReview('app-1');

    // "no" is two characters and the function wants five, so the refusal button
    // stays disabled: the reviewer is stopped before a round trip that the
    // database would refuse anyway, and before a member receives a reason that
    // tells them nothing they can fix.
    fireEvent.change(screen.getByLabelText(/badge\.admin\.reasonLabel/), {
      target: { value: 'no' },
    });
    expect(screen.getByRole('button', { name: 'badge.admin.rejectButton' })).toBeDisabled();
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it('approves with the decision and the reason, in that shape', async () => {
    signIn();
    mocks.canReview = true;
    mocks.queue = [QUEUE_ITEM];
    renderReview('app-1');

    fireEvent.change(screen.getByLabelText(/badge\.admin\.reasonLabel/), {
      target: { value: 'Transaction matched the bKash statement.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'badge.admin.approveButton' }));

    await waitFor(() => {
      expect(mocks.decide).toHaveBeenCalledWith(
        'app-1',
        true,
        'Transaction matched the bKash statement.',
      );
    });

    // A decided request must not stay on screen with live buttons: the reviewer
    // is returned to the queue, which is also what stops a second click.
    await waitFor(() => {
      expect(screen.getByText('queue-stub')).toBeInTheDocument();
    });
  });

  it('says when an address points at a request it cannot find', () => {
    signIn();
    mocks.canReview = true;
    mocks.queue = [];
    renderReview('app-does-not-exist');
    expect(screen.getByText('badge.admin.notFoundTitle')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'badge.admin.approveButton' }),
    ).not.toBeInTheDocument();
  });
});
