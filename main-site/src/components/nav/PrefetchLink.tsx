import type { FocusEvent, MouseEvent, TouchEvent } from 'react';
import { Link, NavLink, type LinkProps, type NavLinkProps } from 'react-router-dom';
import { prefetchRoute } from '@/lib/perf/route-prefetch';

/**
 * A router link that warms its destination chunk on user intent.
 *
 * Hover, keyboard focus and touch-start are the three signals that a
 * navigation is likely within the next few hundred milliseconds; starting
 * the lazy chunk then turns the click into an instant transition instead
 * of a network wait behind a Suspense fallback. Caller handlers still run:
 * intent warming is composed around them, never instead of them.
 *
 * Two shapes mirror the router's own: `<PrefetchLink>` for a plain `Link`,
 * `<PrefetchNavLink>` where active styling matters (`end`, className
 * functions and children-as-function all pass through untouched).
 */

type IntentHandlers = {
  readonly onMouseEnter?: ((event: MouseEvent) => void) | undefined;
  readonly onFocus?: ((event: FocusEvent) => void) | undefined;
  readonly onTouchStart?: ((event: TouchEvent) => void) | undefined;
};

function intentHandlersFor(to: LinkProps['to']): IntentHandlers {
  const warm = (): void => {
    if (typeof to === 'string') prefetchRoute(to);
  };
  return {
    onMouseEnter: warm,
    onFocus: warm,
    onTouchStart: warm,
  };
}

export function PrefetchLink({ onMouseEnter, onFocus, onTouchStart, ...props }: LinkProps) {
  const intent = intentHandlersFor(props.to);
  return (
    <Link
      {...props}
      onMouseEnter={(event) => {
        intent.onMouseEnter?.(event);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        intent.onFocus?.(event);
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        intent.onTouchStart?.(event);
        onTouchStart?.(event);
      }}
    />
  );
}

export function PrefetchNavLink({ onMouseEnter, onFocus, onTouchStart, ...props }: NavLinkProps) {
  const intent = intentHandlersFor(props.to);
  return (
    <NavLink
      {...props}
      onMouseEnter={(event) => {
        intent.onMouseEnter?.(event);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        intent.onFocus?.(event);
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        intent.onTouchStart?.(event);
        onTouchStart?.(event);
      }}
    />
  );
}
