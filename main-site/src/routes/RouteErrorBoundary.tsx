import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useRouteError } from 'react-router-dom';
import { Button, EmptyState, LinkButton } from '@/design-system';
import { isChunkLoadFailure, recoverFromStaleBuild } from '@/lib/site/chunk-recovery';
import { recordScreenError } from '@/lib/site/error-ledger';
import { markSoftRetry, shouldSoftRetry } from '@/lib/site/soft-recovery';
import { ROUTES } from '@/lib/site';

/** The build this document was rendered from, used to tell one deploy from the next. */
const BUILD = String(import.meta.env['VITE_BUILD_SHA'] ?? 'dev');

/**
 * Branded fallback for any thrown route error. Never a blank screen.
 *
 * It is the last resort, so it is deliberately hard to reach. The one error
 * that used to land here for every visitor, on every link, was not a bug in a
 * page at all: it was a tab left open across a deploy, asking for chunks that
 * build no longer has. Those are recovered in `chunk-recovery.ts` — before a
 * render, and again here — and what is left is a genuine failure, which this
 * screen reports.
 *
 * Transient failures also retry themselves once: the first error on a path
 * re-navigates to the same path after a beat, which remounts the route without
 * a full page reload. `soft-recovery.ts` guarantees this can loop at most once
 * per path per cooldown, so a genuinely broken screen still shows the manual
 * fallback instead of flashing.
 */
export default function RouteErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const stale = isChunkLoadFailure(error);
  const [autoRetryKey, setAutoRetryKey] = useState<string | null>(null);

  // The screen promises the visitor the error was recorded; this is where
  // that actually happens, once per mounted failure.
  useEffect(() => {
    recordScreenError(`${location.pathname}${location.search}`, error);
    // `error` is the router's snapshot for this failed navigation; the empty
    // dependency list records each new boundary mount exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The chunk-recovery listener normally catches this before React sees it.
  // This is the same recovery for anything that slips past it: a first click
  // that fails while that listener was not yet installed, for instance.
  useEffect(() => {
    if (stale) recoverFromStaleBuild(BUILD);
  }, [stale]);

  const target = `${location.pathname}${location.search}`;
  useEffect(() => {
    if (stale) return;
    if (!shouldSoftRetry(target)) return;
    markSoftRetry(target);
    setAutoRetryKey(target);
    const timer = setTimeout(() => {
      // Re-navigating to the same path remounts the route: a fresh attempt
      // without the cost (and state loss) of a whole-page reload.
      void navigate(target, { replace: true });
    }, 500);
    return () => clearTimeout(timer);
  }, [stale, target, navigate]);

  if (import.meta.env.DEV && !autoRetryKey) {
    // Surfaced only during development so production consoles stay clean.
    // eslint-disable-next-line no-console
    console.warn('[BSDC] route error', error);
  }

  if (autoRetryKey !== null) {
    return (
      <div className="fab-container py-10">
        <EmptyState
          icon={<TriangleAlert size={36} />}
          title={stale ? t('errors.staleBuildTitle') : t('errors.boundaryTitle')}
          description={t('errors.autoRetry')}
          action={<Button onClick={() => window.location.reload()}>{t('common.retry')}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="fab-container py-10">
      <EmptyState
        icon={<TriangleAlert size={36} />}
        title={stale ? t('errors.staleBuildTitle') : t('errors.boundaryTitle')}
        description={stale ? t('errors.staleBuildBody') : t('errors.boundaryBody')}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {/* A graduated ladder: remount the route first — it is cheap and
                fixes a transient failure without losing the whole page — then
                a full reload, then the way home. The automatic retry has
                already been spent when this screen is visible. */}
            <Button
              onClick={() => {
                void navigate(`${location.pathname}${location.search}`, { replace: true });
              }}
            >
              {t('common.retry')}
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              {t('errors.reloadPage')}
            </Button>
            <LinkButton to={ROUTES.home} variant="outline">
              {t('common.backHome')}
            </LinkButton>
          </div>
        }
      />
    </div>
  );
}
