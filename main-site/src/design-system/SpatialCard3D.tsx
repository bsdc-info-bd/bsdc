import {
  forwardRef,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent,
} from 'react';
import { cn } from '@/lib/cn';
import { useMotionStore } from '@/store/motion-store';

export interface SpatialCard3DProps extends HTMLAttributes<HTMLDivElement> {
  /** Maximum tilt angle along X/Y axes in degrees when motion is `full3d`. */
  maxTilt?: number;
  /** Shows the cursor-following specular emerald sheen overlay. */
  sheen?: boolean;
  /** Uses deeper elevation shadow on hover (`--bsdc-depth-3`). */
  elevated?: boolean;
  /** Compact interior padding preset matching `Card`. */
  padded?: boolean;
  /** Optional frosted glass surface variant. */
  glass?: boolean;
}

/**
 * Spatial Emerald 2.0 interactive 3D tilt card.
 *
 * - `full3d`: perspective(1000px) pointer-reactive tilt + specular radial sheen.
 * - `balanced`: subtle translateY elevation lift + sheen without rotational tilt.
 * - `reduced`: crisp static surface with zero transform motion.
 *
 * Coarse-pointer touch screens automatically suppress hover tilt while retaining
 * GPU-composited shadow depth.
 */
export const SpatialCard3D = forwardRef<HTMLDivElement, SpatialCard3DProps>(function SpatialCard3D(
  {
    maxTilt = 6,
    sheen = true,
    elevated = false,
    padded = true,
    glass = false,
    className,
    style,
    children,
    onPointerMove,
    onPointerLeave,
    ...rest
  },
  forwardedRef,
) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const motionTier = useMotionStore((state) => state.resolved);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; active: boolean }>({
    rx: 0,
    ry: 0,
    active: false,
  });

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(event);
      if (motionTier === 'reduced' || event.pointerType === 'touch') return;
      const node = innerRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const relX = (event.clientX - rect.left) / rect.width;
      const relY = (event.clientY - rect.top) / rect.height;
      const clampedX = Math.max(0, Math.min(1, relX));
      const clampedY = Math.max(0, Math.min(1, relY));

      if (sheen) {
        node.style.setProperty('--bsdc-spot-x', `${(clampedX * 100).toFixed(1)}%`);
        node.style.setProperty('--bsdc-spot-y', `${(clampedY * 100).toFixed(1)}%`);
      }

      if (motionTier === 'full3d') {
        const ry = (clampedX - 0.5) * 2 * maxTilt;
        const rx = (0.5 - clampedY) * 2 * maxTilt;
        setTilt({ rx, ry, active: true });
      } else {
        setTilt({ rx: 0, ry: 0, active: true });
      }
    },
    [maxTilt, motionTier, onPointerMove, sheen],
  );

  const handlePointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      onPointerLeave?.(event);
      setTilt({ rx: 0, ry: 0, active: false });
    },
    [onPointerLeave],
  );

  let computedTransform: string | undefined;
  if (motionTier === 'full3d' && tilt.active) {
    computedTransform = `perspective(1000px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateZ(4px)`;
  } else if (motionTier === 'balanced' && tilt.active) {
    computedTransform = 'translateY(-2px)';
  }

  const mergedStyle: CSSProperties = {
    ...style,
    ...(computedTransform ? { transform: computedTransform } : {}),
  };

  return (
    <div
      ref={setRef}
      data-elevated={elevated ? 'true' : undefined}
      data-motion-tier={motionTier}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={mergedStyle}
      className={cn(
        'bsdc-spatial-card overflow-hidden rounded-card',
        glass && 'bsdc-glass-elevated',
        padded && 'p-4 sm:p-5',
        className,
      )}
      {...rest}
    >
      {sheen && motionTier !== 'reduced' ? (
        <span aria-hidden="true" className="bsdc-spatial-sheen" />
      ) : null}
      <div className="relative z-[1]">{children}</div>
    </div>
  );
});
