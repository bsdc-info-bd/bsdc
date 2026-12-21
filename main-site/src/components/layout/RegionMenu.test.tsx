import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as I18nModule from 'react-i18next';
import { RegionMenu, RegionMenuSection } from './RegionMenu';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
      i18n: { language: 'en' },
    }),
  };
});

// The badge carries its own query; this test is about destinations, not counts.
vi.mock('./CartCountBadge', () => ({ CartCountBadge: () => <span data-testid="cart-count" /> }));

/**
 * Local commerce lives behind the region menu, never at the top level — and
 * the menu itself is navigation: real links to real addresses, with the cart
 * appearing only for a signed-in member.
 */
describe('the region menu', () => {
  afterEach(() => {
    useAuthStore.setState({ status: 'initializing' });
  });

  it('offers the marketplace and its orders to anyone, and stays closed until asked', () => {
    render(
      <MemoryRouter>
        <RegionMenu />
      </MemoryRouter>,
    );
    // Closed: the destinations are not in the document yet.
    expect(screen.queryByRole('menu')).toBeNull();

    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Shop/i })).toHaveAttribute('href', ROUTES.market);
    expect(screen.getByRole('link', { name: /Orders/i })).toHaveAttribute(
      'href',
      ROUTES.marketOrders,
    );
    // Signed out: no cart, no orders of one's own beyond the marketplace list.
    expect(screen.queryByRole('link', { name: /Cart/i })).toBeNull();
  });

  it('adds the cart for a signed-in member and closes when a destination is picked', () => {
    useAuthStore.setState({ status: 'authenticated' });
    render(
      <MemoryRouter>
        <RegionMenu />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('link', { name: /Cart/i })).toHaveAttribute('href', ROUTES.marketCart);
    fireEvent.click(screen.getByRole('link', { name: /Cart/i }));
    // Navigation closes the menu; a menu left open over the next page is a
    // menu the reader has to dismiss by hand.
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders the same destinations as a labelled block for the navigation sheet', () => {
    render(
      <MemoryRouter>
        <RegionMenuSection />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'nav.shop' })).toHaveAttribute('href', ROUTES.market);
    expect(screen.queryByRole('link', { name: 'cart.title' })).toBeNull();
  });
});
