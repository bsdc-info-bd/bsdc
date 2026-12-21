import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, MapPin, Package, ShoppingCart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

const CartCountBadge = lazy(() =>
  import('./CartCountBadge').then((module) => ({ default: module.CartCountBadge })),
);

/**
 * The region, and the commerce inside it.
 *
 * The site is global-first: a reader anywhere in the world sees the network,
 * the writing and the jobs at the top level. Buying and selling is local —
 * cash on delivery, a vendor two streets away — so it lives behind this menu
 * instead of competing with the destinations everybody shares. One button,
 * three destinations (marketplace for everyone; cart and orders once signed
 * in), and the cart's count rides on the menu rather than in the header, so
 * the header carries no commerce at all.
 */
export function RegionMenu({ className }: { className?: string }): ReactNode {
  const { t } = useTranslation();
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const location = useLocation();

  const close = useCallback(() => setOpen(false), []);
  useEffect(close, [location.pathname, close]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapper.current && !wrapper.current.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  const destinations = [
    { to: ROUTES.market, labelKey: 'nav.shop', Icon: ShoppingCart, badge: false },
    { to: ROUTES.marketOrders, labelKey: 'orders.title', Icon: Package, badge: false },
    ...(signedIn
      ? [{ to: ROUTES.marketCart, labelKey: 'cart.title', Icon: ShoppingCart, badge: true }]
      : []),
  ];

  return (
    <div ref={wrapper} className={cn('relative', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
        className="fab-tap flex h-10 items-center gap-1.5 rounded-full border border-border px-3 text-sm font-semibold text-text transition-colors duration-150 ease-app hover:bg-surface-2"
      >
        <MapPin size={16} aria-hidden="true" className="text-primary" />
        <span>{t('region.label', { defaultValue: 'Bangladesh' })}</span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={cn('transition-transform duration-150', open ? 'rotate-180' : '')}
        />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={t('region.commerce', { defaultValue: 'Local commerce' })}
          className="absolute end-0 top-full z-40 mt-1.5 w-60 rounded-xl border border-border bg-surface p-1.5 shadow-lg"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
            {t('region.commerce', { defaultValue: 'Local commerce' })}
          </p>
          {destinations.map(({ to, labelKey, Icon, badge }) => (
            <NavLink
              key={to}
              to={to}
              end
              onClick={close}
              className={({ isActive }) =>
                cn(
                  'fab-tap flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 ease-app',
                  isActive ? 'bg-success-soft text-success' : 'text-text hover:bg-surface-2',
                )
              }
            >
              <Icon size={16} aria-hidden="true" className="shrink-0 opacity-80" />
              <span className="flex-1">{t(labelKey)}</span>
              {badge ? (
                <Suspense fallback={null}>
                  <CartCountBadge />
                </Suspense>
              ) : null}
            </NavLink>
          ))}
          <p className="mt-1 border-t border-border px-2.5 pb-1 pt-2 text-2xs text-muted">
            {t('region.note', {
              defaultValue: 'Cash on delivery, local vendors — commerce for Bangladesh.',
            })}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** The same destinations as plain links, for the full-screen navigation sheet. */
export function RegionMenuSection({ onNavigate }: { onNavigate?: () => void }): ReactNode {
  const { t } = useTranslation();
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const destinations = [
    { to: ROUTES.market, labelKey: 'nav.shop' },
    { to: ROUTES.marketOrders, labelKey: 'orders.title' },
    ...(signedIn ? [{ to: ROUTES.marketCart, labelKey: 'cart.title' }] : []),
  ];

  return (
    <div className="mt-3 rounded-xl border border-border bg-surface-2/60 p-2.5">
      <p className="px-1.5 pb-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
        <MapPin size={11} aria-hidden="true" className="me-1 inline align-[-1px]" />
        {t('region.label', { defaultValue: 'Bangladesh' })} ·{' '}
        {t('region.commerce', { defaultValue: 'Local commerce' })}
      </p>
      <ul className="grid gap-1">
        {destinations.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              onClick={onNavigate}
              className="fab-tap flex min-h-10 items-center rounded-lg px-2.5 py-2 text-sm font-semibold text-text hover:bg-surface-2"
            >
              {t(item.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
