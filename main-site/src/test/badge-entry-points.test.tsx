import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as I18nModule from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountMenu } from '@/components/layout/AccountMenu';
import { bn } from '@/i18n/locales/bn';
import { en } from '@/i18n/locales/en';
import { ROUTES } from '@/lib/site';

/**
 * The paid badge has to be findable.
 *
 * Ten pages, a migration and two applications' worth of copy are worth nothing
 * if no link reaches them: `/verified` was reachable by typing the address and
 * by nothing else, on the web and on Android alike. An unlinked page is also one
 * no crawler arrives at, so the price list — the page that decides whether a
 * member pays — was invisible to both members and search.
 *
 * These tests hold the three promises the account menu now makes. A member with
 * no cover is offered the public price list; a member whose cover is live is
 * offered their own badge; and a member whose cover has lapsed is offered the
 * price list again rather than a status page describing a badge they no longer
 * have. The distinction is drawn from the profile the store already holds, which
 * is why opening the menu costs no request — a menu that fetched badge state
 * would add one RPC to every page load in the app for one link.
 */

// Held outside the module graph so a test can move it and the next render sees
// the new value: `vi.mock` factories run once, and a cover date frozen inside
// one would make all three cases assert the same member.
const cover = vi.hoisted(() => ({ verifiedUntil: null as string | null }));

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    // Keys, not copy, so an assertion names the key it depends on and a missing
    // one fails loudly instead of rendering as its own path.
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  };
});

vi.mock('@/store/auth-store', () => {
  const state = {
    status: 'authenticated',
    user: { uid: 'member-1', email: 'ada@example.com', displayName: 'Ada First', photoURL: '' },
  };
  const useAuthStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state, subscribe: () => () => undefined },
  );
  return {
    useAuthStore,
    selectIsSignedIn: (value: typeof state) => value.status === 'authenticated',
    selectIsStaff: () => false,
  };
});

vi.mock('@/store/profile-store', () => {
  const useProfileStore = Object.assign(
    (selector: (value: { loaded: boolean; profile: Record<string, unknown> }) => unknown) =>
      selector({
        loaded: true,
        // Built per call rather than once in the factory, so `cover` is read at
        // render time — which is the behaviour under test.
        profile: {
          uid: 'member-1',
          username: 'ada',
          displayName: 'Ada First',
          avatarUrl: '',
          role: 'member',
          status: 'active',
          verifiedUntil: cover.verifiedUntil,
        },
      }),
    { getState: () => ({ loaded: true, profile: null }), subscribe: () => () => undefined },
  );
  return { useProfileStore };
});

/** Resolve a dotted key in a locale, or undefined when it is absent or blank. */
function lookupKey(locale: unknown, key: string): string | undefined {
  let node: unknown = locale;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.trim() !== '' ? node : undefined;
}

async function openMenu() {
  render(
    <MemoryRouter>
      <AccountMenu />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole('button', { expanded: false }));
}

const inADay = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

beforeEach(() => {
  cover.verifiedUntil = null;
});

describe('the verified badge is reachable from the account menu', () => {
  it('offers the price list to a member with no cover', async () => {
    await openMenu();

    const entry = screen.getByRole('menuitem', { name: 'badge.nav.title' });
    expect(entry).toHaveAttribute('href', ROUTES.badge);
  });

  it('offers a member their own badge while cover is live', async () => {
    cover.verifiedUntil = inADay(9);
    await openMenu();

    const entry = screen.getByRole('menuitem', { name: 'badge.nav.status' });
    expect(entry).toHaveAttribute('href', ROUTES.badgeStatus);
    // And the price list is not offered alongside it: a member who has paid
    // should not be shown the thing they just bought.
    expect(screen.queryByRole('menuitem', { name: 'badge.nav.title' })).toBeNull();
  });

  it('goes back to the price list once cover has lapsed', async () => {
    cover.verifiedUntil = inADay(-1);
    await openMenu();

    const entry = screen.getByRole('menuitem', { name: 'badge.nav.title' });
    expect(entry).toHaveAttribute('href', ROUTES.badge);
  });

  it('names both destinations in both languages', () => {
    // Nothing in the build proves a key exists; a missing one renders as its own
    // path, which is how `badge.state.*` once shipped absent.
    for (const key of ['badge.nav.title', 'badge.nav.status', 'palette.actions.goVerified']) {
      expect(lookupKey(en, key), `en is missing ${key}`).toBeTruthy();
      expect(lookupKey(bn, key), `bn is missing ${key}`).toBeTruthy();
    }
    expect(lookupKey(en, 'badge.nav.title')).not.toBe(lookupKey(bn, 'badge.nav.title'));
  });
});
