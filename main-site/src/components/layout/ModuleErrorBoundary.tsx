import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { Button } from '@/design-system';
import { recordScreenError } from '@/lib/site/error-ledger';

export interface ModuleErrorBoundaryProps {
  readonly children: ReactNode;
  /**
   * What stands in for the module when it throws. Surfaces with a natural
   * degraded form (a billboard's evergreen house unit) pass it here; the
   * default is a compact inline notice with a retry, sized to the module
   * rather than the full-page crash screen.
   */
  readonly fallback?: ReactNode | undefined;
  /** Changing this value (e.g. the pathname) re-arms a tripped boundary. */
  readonly resetKey?: string | undefined;
  /** Stable name recorded with the failure, e.g. `billboard`. */
  readonly moduleName: string;
}

function ModuleFallback({ error, resetErrorBoundary }: FallbackProps) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-muted"
    >
      <TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-warn-text" />
      <span className="min-w-0 flex-1">{t('errors.moduleBody')}</span>
      <Button type="button" variant="ghost" onClick={resetErrorBoundary}>
        {t('common.retry')}
      </Button>
      <span className="sr-only">{error instanceof Error ? error.message : String(error)}</span>
    </div>
  );
}

/**
 * Isolates one feature module from the page around it.
 *
 * The route boundary (`RouteErrorBoundary`) is the last resort: a widget
 * that throws inside an otherwise healthy page must not take the page with
 * it. Wrap the module, give it the degraded form it should show instead
 * (house unit, compact notice, nothing), and pass the pathname as
 * `resetKey` so navigating away and back re-arms it. Failures are recorded
 * in the same screen-error ledger the route boundary uses, so a module
 * crashing on every page is visible in System Check instead of silent.
 */
export function ModuleErrorBoundary({
  children,
  fallback,
  resetKey,
  moduleName,
}: ModuleErrorBoundaryProps) {
  const onError = (error: Error): void => {
    recordScreenError(`module:${moduleName}`, error);
  };
  const resetProps = resetKey === undefined ? {} : { resetKeys: [resetKey] };
  if (fallback !== undefined) {
    return (
      <ErrorBoundary fallbackRender={() => <>{fallback}</>} onError={onError} {...resetProps}>
        {children}
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary FallbackComponent={ModuleFallback} onError={onError} {...resetProps}>
      {children}
    </ErrorBoundary>
  );
}
