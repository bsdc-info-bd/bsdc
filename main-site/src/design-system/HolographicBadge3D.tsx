import { useCallback, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useMotionStore } from '@/store/motion-store';

export type HolographicTone = 'emerald' | 'sapphire' | 'gold' | 'staff';

export interface HolographicBadge3DProps {
  /** Badge visible label. */
  label: string;
  /** Optional subtitle (e.g., certificate code or role title). */
  subtitle?: string;
  /** Optional leading icon; defaults to `ShieldCheck`. */
  icon?: ReactNode;
  /** Visual tint using semantic theme tokens. */
  tone?: HolographicTone;
  /** Compact inline pill vs. showcase card badge. */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const TONE_RING: Record<HolographicTone, string> = {
  emerald: 'text-green-800 border-green-500/40',
  sapphire: 'text-blue-text border-blue/40',
  gold: 'text-warn-text border-warn/50',
  staff: 'text-text border-green-700/50',
};

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
  md: 'gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold',
  lg: 'gap-3 rounded-2xl px-4 py-3 text-sm font-semibold',
};

/**
 * Metallic holographic prism badge for verified members, staff IDs,
 * official BSDC certificates, and trusted marketplace vendors.
 */
export function HolographicBadge3D({
  label,
  subtitle,
  icon,
  tone = 'emerald',
  size = 'sm',
  className,
}: HolographicBadge3DProps) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const motionTier = useMotionStore((state) => state.resolved);
  const [angle, setAngle] = useState<{ rx: number; ry: number } | null>(null);

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLSpanElement>) => {
      if (motionTier !== 'full3d' || event.pointerType === 'touch') return;
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      setAngle({ rx: -y * 14, ry: x * 14 });
    },
    [motionTier],
  );

  const onPointerLeave = useCallback(() => setAngle(null), []);

  const transformStyle =
    angle && motionTier === 'full3d'
      ? {
          transform: `perspective(600px) rotateX(${angle.rx.toFixed(1)}deg) rotateY(${angle.ry.toFixed(1)}deg) scale(1.02)`,
        }
      : undefined;

  return (
    <span
      ref={ref}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={transformStyle}
      className={cn(
        'bsdc-holo-foil inline-flex items-center transition-transform duration-200',
        TONE_RING[tone],
        SIZE_CLASSES[size],
        className,
      )}
    >
      <span aria-hidden="true" className="relative z-[1] shrink-0">
        {icon ?? <ShieldCheck size={size === 'lg' ? 20 : size === 'md' ? 16 : 14} />}
      </span>
      <span className="relative z-[1] flex min-w-0 flex-col leading-tight">
        <span className="truncate">{label}</span>
        {subtitle ? (
          <span className="truncate text-2xs font-normal text-muted">{subtitle}</span>
        ) : null}
      </span>
    </span>
  );
}
