import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as I18nModule from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadgeNudgeCard } from '@/components/badge/BadgeNudgeCard';
import { VerifiedNameGlyph } from '@/components/badge/VerifiedNameGlyph';
import { useBadgeNudge } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';

/**
 * The recommendation half of the badge: the glyph beside a name, and the card
 * that asks a member without cover whether they want one.
 *
 * These two are the surfaces a member meets without ever opening the badge
 * pages, which is exactly why they get their own tests: a glyph that renders
 * for an expired cover would put the mark back on names whose paid days are
 * over - the one lie a verification system must never tell - and a nudge that
 * ignores its own snooze is a nudge that nags.
 */

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    // Keys, not copy: a missing key fails here instead of rendering its path.
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  };
});

// use-badge lazy-loads its repository module and reads auth; the nudge hook
// needs neither, but importing the file pulls the stores in, so keep them
// quiet rather than let a query fire at a client the test never configured.
vi.mock('@/store/auth-store', () => {
  const state = { status: 'guest', user: null };
  const useAuthStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state, subscribe: () => () => undefined },
  );
  return { useAuthStore, selectIsSignedIn: () => false, selectIsStaff: () => false };
});

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

beforeEach(() => {
  window.localStorage.clear();
});

describe('VerifiedNameGlyph', () => {
  it('renders nothing for a member without live cover', () => {
    const { container: bare } = render(<VerifiedNameGlyph verifiedUntil={null} language="en" />);
    const { container: expired } = render(
      <VerifiedNameGlyph verifiedUntil={daysAgo(1)} language="en" />,
    );
    expect(bare.querySelector('svg')).toBeNull();
    expect(expired.querySelector('svg')).toBeNull();
  });

  it('renders the mark with a screen-reader word, not a filename', () => {
    render(<VerifiedNameGlyph verifiedUntil={inDays(9)} language="en" />);
    expect(screen.getByText('badge.pill.verified')).toBeTruthy();
    expect(screen.getByText('badge.pill.verified').className).toContain('fab-sr-only');
  });
});

describe('BadgeNudgeCard', () => {
  it('offers the price list and a way to say not now', async () => {
    const onDismiss = vi.fn();
    render(
      <MemoryRouter>
        <BadgeNudgeCard language="en" onDismiss={onDismiss} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'badge.nudge.action' })).toHaveAttribute(
      'href',
      ROUTES.badge,
    );
    await userEvent.click(screen.getByRole('button', { name: 'badge.nudge.dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('useBadgeNudge', () => {
  it('is visible without cover and gone once dismissed', () => {
    const first = renderHook(() => useBadgeNudge(null));
    expect(first.result.current.visible).toBe(true);

    act(() => {
      first.result.current.dismiss();
    });
    expect(first.result.current.visible).toBe(false);

    // A second mount reads the snooze from storage, which is the whole point
    // of persisting it: dismissing is a decision, not a rerender.
    const second = renderHook(() => useBadgeNudge(null));
    expect(second.result.current.visible).toBe(false);
  });

  it('never shows while cover is live, snoozed or not', () => {
    const covered = renderHook(() => useBadgeNudge(inDays(9)));
    expect(covered.result.current.visible).toBe(false);
  });

  it('asks again after the snooze window, read from storage', () => {
    window.localStorage.setItem('bsdc.badgeNudge.dismissedAt', daysAgo(15));
    const rested = renderHook(() => useBadgeNudge(null));
    expect(rested.result.current.visible).toBe(true);

    window.localStorage.setItem('bsdc.badgeNudge.dismissedAt', daysAgo(2));
    const fresh = renderHook(() => useBadgeNudge(null));
    expect(fresh.result.current.visible).toBe(false);
  });
});
