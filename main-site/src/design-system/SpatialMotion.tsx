import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { BSDC_SPRINGS } from './springs';
import { cn } from '@/lib/cn';
import { useMotionStore } from '@/store/motion-store';

function useIsMotionOff(): boolean {
  const osReduced = useReducedMotion() ?? false;
  const storeReduced = useMotionStore((state) => state.isReduced);
  return osReduced || storeReduced;
}

/* -------------------------------------------------------------------------- *
 * PageTransition3D
 * -------------------------------------------------------------------------- */

export interface PageTransition3DProps {
  children: ReactNode;
  className?: string;
}

/** Smooth spring-scaled depth entry for route views and primary sections. */
export function PageTransition3D({ children, className }: PageTransition3DProps) {
  const off = useIsMotionOff();
  if (off) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.992 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.996 }}
      transition={BSDC_SPRINGS.spatial}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- *
 * MorphingTabs (shared-element sliding emerald pill via `layoutId`)
 * -------------------------------------------------------------------------- */

export interface MorphingTabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
}

export interface MorphingTabsProps<T extends string = string> {
  items: readonly MorphingTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

/** Spring-animated segmented tab strip with shared-element morphing indicator. */
export function MorphingTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: MorphingTabsProps<T>) {
  const off = useIsMotionOff();
  const groupId = useId();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'fab-rail inline-flex items-center gap-1 rounded-2xl border border-border bg-surface p-1',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cn(
              'fab-tap relative inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors',
              active ? 'text-on-primary' : 'text-muted hover:text-text',
            )}
          >
            {active ? (
              off ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-xl bg-primary shadow-sm"
                />
              ) : (
                <motion.span
                  layoutId={`bsdc-tab-pill-${groupId}`}
                  transition={BSDC_SPRINGS.snappy}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-xl bg-primary shadow-sm"
                />
              )
            ) : null}
            {item.icon !== undefined ? (
              <span aria-hidden="true" className="relative z-[1]">
                {item.icon}
              </span>
            ) : null}
            <span className="relative z-[1] whitespace-nowrap">{item.label}</span>
            {item.badge !== undefined ? (
              <span
                className={cn(
                  'relative z-[1] rounded-full px-1.5 py-0.5 text-2xs font-bold leading-none',
                  active ? 'bg-on-primary/15 text-on-primary' : 'bg-surface-2 text-muted',
                )}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- *
 * MagneticButton
 * -------------------------------------------------------------------------- */

export interface MagneticButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Maximum pointer pull distance in px (`full3d` mode). */
  strength?: number;
  variant?: 'primary' | 'secondary' | 'glass';
}

const MAGNETIC_VARIANT: Record<'primary' | 'secondary' | 'glass', string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover shadow-sm',
  secondary: 'border border-border bg-surface text-text hover:bg-surface-2',
  glass: 'bsdc-glass-elevated border text-text hover:bg-surface-2',
};

/** Tactile button with subtle magnetic cursor attraction and spring press physics. */
export function MagneticButton({
  strength = 6,
  variant = 'primary',
  className,
  children,
  onPointerMove,
  onPointerLeave,
  disabled,
  type = 'button',
  ...rest
}: MagneticButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const motionTier = useMotionStore((state) => state.resolved);
  const off = useIsMotionOff();
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const handleMove = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      onPointerMove?.(event);
      if (disabled || motionTier !== 'full3d' || event.pointerType === 'touch') return;
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = ((event.clientX - rect.left) / rect.width - 0.5) * 2 * strength;
      const y = ((event.clientY - rect.top) / rect.height - 0.5) * 2 * strength;
      setOffset({ x, y });
    },
    [disabled, motionTier, onPointerMove, strength],
  );

  const handleLeave = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      onPointerLeave?.(event);
      setOffset({ x: 0, y: 0 });
    },
    [onPointerLeave],
  );

  if (off) {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        className={cn(
          'fab-tap inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50',
          MAGNETIC_VARIANT[variant],
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    );
  }

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      animate={{ x: offset.x, y: offset.y }}
      {...(disabled ? {} : { whileTap: { scale: 0.96 } })}
      transition={BSDC_SPRINGS.snappy}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={cn(
        'fab-tap inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50',
        MAGNETIC_VARIANT[variant],
        className,
      )}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </motion.button>
  );
}

/* -------------------------------------------------------------------------- *
 * SpringReactionDock
 * -------------------------------------------------------------------------- */

export interface ReactionOption {
  id: string;
  emoji: string;
  label: string;
  count?: number;
  active?: boolean;
}

export interface SpringReactionDockProps {
  reactions: readonly ReactionOption[];
  onSelect: (reactionId: string) => void;
  ariaLabel?: string;
  className?: string;
}

/** Bouncy multi-reaction picker dock for posts, comments, and chat bubbles. */
export function SpringReactionDock({
  reactions,
  onSelect,
  ariaLabel = 'Reactions',
  className,
}: SpringReactionDockProps) {
  const off = useIsMotionOff();

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'bsdc-glass-elevated inline-flex flex-wrap items-center gap-1 rounded-full border p-1',
        className,
      )}
    >
      {reactions.map((item) => (
        <motion.button
          key={item.id}
          type="button"
          aria-label={item.label}
          aria-pressed={Boolean(item.active)}
          title={item.label}
          {...(off ? {} : { whileHover: { scale: 1.24, y: -3 }, whileTap: { scale: 0.9 } })}
          transition={BSDC_SPRINGS.bouncy}
          onClick={() => onSelect(item.id)}
          className={cn(
            'inline-flex h-9 min-w-[2.25rem] items-center justify-center gap-1 rounded-full px-2 text-sm font-semibold transition-colors',
            item.active
              ? 'bg-primary text-on-primary'
              : 'text-text hover:bg-surface-2',
          )}
        >
          <span aria-hidden="true" className="text-base leading-none">
            {item.emoji}
          </span>
          {item.count !== undefined && item.count > 0 ? (
            <span className="text-xs tabular-nums">{item.count}</span>
          ) : null}
        </motion.button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- *
 * FloatingActionBar
 * -------------------------------------------------------------------------- */

export interface FloatingActionBarProps {
  visible: boolean;
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}

/** Frosted elevated contextual bar pinned above the mobile nav capsule. */
export function FloatingActionBar({
  visible,
  children,
  ariaLabel,
  className,
}: FloatingActionBarProps) {
  const off = useIsMotionOff();

  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          role="region"
          aria-label={ariaLabel}
          initial={off ? { opacity: 1 } : { opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={off ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.96 }}
          transition={BSDC_SPRINGS.spatial}
          className={cn(
            'bsdc-glass-modal fixed inset-x-3 bottom-[calc(var(--bsdc-bottom-nav-h)+0.75rem)] z-30 mx-auto flex max-w-xl items-center justify-between gap-2 rounded-2xl px-4 py-2.5 md:bottom-6',
            className,
          )}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/* -------------------------------------------------------------------------- *
 * GlassModal3D
 * -------------------------------------------------------------------------- */

export interface GlassModal3DProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  closeLabel?: string;
  children: ReactNode;
  className?: string;
}

/** Frosted glass 3D perspective modal dialog with Escape handling and backdrop blur. */
export function GlassModal3D({
  open,
  onClose,
  title,
  description,
  closeLabel = 'Close',
  children,
  className,
}: GlassModal3DProps) {
  const off = useIsMotionOff();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.button
            type="button"
            aria-label={closeLabel}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: off ? 0 : 0.16 }}
            onClick={onClose}
            className="absolute inset-0 h-full w-full cursor-default bg-scrim/60 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={
              off
                ? { opacity: 1 }
                : { opacity: 0, y: 14, scale: 0.96, rotateX: 4 }
            }
            animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
            exit={off ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 }}
            transition={BSDC_SPRINGS.spatial}
            {...(off ? {} : { style: { transformPerspective: 1000 } })}
            className={cn(
              'bsdc-glass-modal relative z-10 w-full max-w-lg overflow-hidden rounded-3xl p-5 text-text sm:p-6',
              className,
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-bold text-text">
                  {title}
                </h2>
                {description ? (
                  <p className="mt-1 text-sm text-muted">{description}</p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label={closeLabel}
                onClick={onClose}
                className="fab-tap inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-text hover:bg-surface-2"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4">{children}</div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/* -------------------------------------------------------------------------- *
 * StaggerList & StaggerItem
 * -------------------------------------------------------------------------- */

export interface StaggerListProps {
  children: ReactNode;
  staggerMs?: number;
  className?: string;
}

/** Orchestrated staggered entrance container for feed, directory, and catalog grids. */
export function StaggerList({ children, staggerMs = 45, className }: StaggerListProps) {
  const off = useIsMotionOff();
  if (off) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: Math.max(0.015, staggerMs / 1000),
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const off = useIsMotionOff();
  if (off) return <div className={className}>{children}</div>;
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 12, scale: 0.985 },
        visible: { opacity: 1, y: 0, scale: 1, transition: BSDC_SPRINGS.spatial },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- *
 * ShimmerSkeleton3D
 * -------------------------------------------------------------------------- */

export interface ShimmerSkeleton3DProps {
  className?: string;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
}

const ROUNDED_MAP = {
  sm: 'rounded-md',
  md: 'rounded-xl',
  lg: 'rounded-2xl',
  full: 'rounded-full',
} as const;

/** Multi-layer specular emerald shimmer placeholder for async content. */
export function ShimmerSkeleton3D({ className, rounded = 'md' }: ShimmerSkeleton3DProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bsdc-shimmer-3d block border border-border/50',
        ROUNDED_MAP[rounded],
        className,
      )}
    />
  );
}

/* -------------------------------------------------------------------------- *
 * ProgressRing3D
 * -------------------------------------------------------------------------- */

export interface ProgressRing3DProps {
  /** Completion ratio from `0` to `100`. */
  value: number;
  /** Ring outer diameter in CSS pixels. */
  size?: number;
  /** Stroke thickness in px. */
  strokeWidth?: number;
  /** Center label (e.g., `"78%"` or localized Bangla digits). */
  label?: string;
  /** Accessible label describing the progress metric. */
  ariaLabel?: string;
  className?: string;
}

/** Spring-animated emerald gradient progress ring for LMS courses, skills, & quotas. */
export function ProgressRing3D({
  value,
  size = 64,
  strokeWidth = 6,
  label,
  ariaLabel,
  className,
}: ProgressRing3DProps) {
  const off = useIsMotionOff();
  const gradId = useId();
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const radius = Math.max(4, (size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
      style={{ width: size, height: size }}
      className={cn('relative inline-flex items-center justify-center', className)}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--bsdc-green-500)" />
            <stop offset="100%" stopColor="var(--bsdc-blue)" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--bsdc-surface-2)"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={off ? { strokeDashoffset: dashOffset } : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={off ? { duration: 0 } : BSDC_SPRINGS.gentle}
        />
      </svg>
      {label !== undefined ? (
        <span className="absolute inset-0 flex items-center justify-center text-xs font-bold tabular-nums text-text">
          {label}
        </span>
      ) : null}
    </div>
  );
}
