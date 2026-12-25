import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useMotionStore } from '@/store/motion-store';

const EmeraldShieldCanvas3D = lazy(() =>
  import('./EmeraldShieldCanvas3D').then((m) => ({ default: m.EmeraldShieldCanvas3D })),
);

export interface AmbientAurora3DProps {
  /** Renders the lazy-loaded rotating 3D wireframe emerald shield accent. */
  showShield?: boolean;
  /** Size of the decorative 3D shield canvas when enabled. */
  shieldSize?: number;
  /** Optional class for positioning the decorative shield. */
  shieldClassName?: string;
  className?: string;
  children?: ReactNode;
}

/**
 * Spatial Emerald 2.0 ambient aurora mesh layer with optional lazy-loaded
 * rotating 3D emerald node-shield accent. GPU-composited and zero-cost when
 * `reduced` motion is selected in the fixed light interface.
 */
export function AmbientAurora3D({
  showShield = false,
  shieldSize = 200,
  shieldClassName,
  className,
  children,
}: AmbientAurora3DProps) {
  const isReduced = useMotionStore((state) => state.isReduced);
  // The decorative shield wrapper is `hidden sm:block`. Defer chunk loading and
  // canvas setup until post-LCP idle and skip entirely on mobile (< 640px) so
  // small screens never burn CPU/main-thread frames painting a hidden canvas.
  const [mountShield, setMountShield] = useState(false);

  useEffect(() => {
    if (!showShield || typeof window === 'undefined') {
      setMountShield(false);
      return undefined;
    }
    const mq =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 640px)') : null;
    if (mq !== null && !mq.matches) {
      setMountShield(false);
      const onChange = (event: MediaQueryListEvent) => {
        if (event.matches) setMountShield(true);
      };
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
    let cancelled = false;
    const activate = () => {
      if (!cancelled) setMountShield(true);
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(activate, { timeout: 1500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback?.(id);
      };
    }
    const timer = window.setTimeout(activate, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showShield]);

  return (
    <div className={cn('relative overflow-hidden', className)}>
      {!isReduced ? <div aria-hidden="true" className="bsdc-aurora-mesh" /> : null}
      {showShield && mountShield ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -right-4 top-1/2 hidden -translate-y-1/2 opacity-80 sm:block',
            shieldClassName,
          )}
        >
          <Suspense fallback={null}>
            <EmeraldShieldCanvas3D size={shieldSize} />
          </Suspense>
        </div>
      ) : null}
      {children !== undefined ? <div className="relative z-[1]">{children}</div> : null}
    </div>
  );
}
