import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Info,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  useAlertIslandStore,
  type SmartAlertItem,
  type SmartAlertSeverity,
} from '@/lib/alerts/smart-alerts';
import { useMotionStore } from '@/store/motion-store';

function severityIcon(severity: SmartAlertSeverity) {
  switch (severity) {
    case 'order-alarm':
      return BellRing;
    case 'security':
      return ShieldAlert;
    case 'critical':
    case 'warning':
      return AlertTriangle;
    case 'success':
      return CheckCircle2;
    case 'realtime':
      return Sparkles;
    default:
      return Info;
  }
}

function severityAccentStyle(severity: SmartAlertSeverity): {
  bar: string;
  badge: string;
} {
  switch (severity) {
    case 'order-alarm':
    case 'critical':
      return {
        bar: 'var(--bsdc-danger)',
        badge: 'bg-danger-soft text-danger-text border-danger/30',
      };
    case 'security':
    case 'warning':
      return {
        bar: 'var(--bsdc-warn)',
        badge: 'bg-warn-soft text-warn-text border-warn/30',
      };
    case 'success':
    case 'realtime':
      return {
        bar: 'var(--bsdc-primary)',
        badge: 'bg-success-soft text-primary border-primary/30',
      };
    default:
      return {
        bar: 'var(--bsdc-text-muted)',
        badge: 'bg-surface-2 text-text border-border',
      };
  }
}

function CountdownRing({ durationMs, createdAt }: { durationMs: number; createdAt: number }) {
  const [progress, setProgress] = useState(1);

  useEffect(() => {
    if (durationMs <= 0) return undefined;
    const tick = () => {
      const elapsed = Date.now() - createdAt;
      setProgress(Math.max(0, 1 - elapsed / durationMs));
    };
    tick();
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [durationMs, createdAt]);

  if (durationMs <= 0) return null;
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <svg className="h-5 w-5 -rotate-90 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="2.5"
      />
      <circle
        cx="12"
        cy="12"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - progress)}
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 3D floating animated Dynamic Alert Island (Web counterpart to Android
 * `BsdcSmartAlertIsland.kt`). Displays the highest-priority queued alert with
 * frosted glass depth, spring pop-in/out, drag/swipe dismiss, animated SVG
 * countdown ring, inline actions, and WCAG `aria-live` semantics.
 */
export function SmartAlertIsland() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const queue = useAlertIslandStore((s) => s.queue);
  const dismiss = useAlertIslandStore((s) => s.dismiss);
  const snooze = useAlertIslandStore((s) => s.snooze);
  const reduced = useMotionStore((s) => s.isReduced);

  const active: SmartAlertItem | undefined = queue[0];
  const isBn = i18n.language === 'bn';

  useEffect(() => {
    if (!active || active.durationMs <= 0 || active.persistent) return undefined;
    const remaining = Math.max(250, active.createdAt + active.durationMs - Date.now());
    const timer = setTimeout(() => dismiss(active.id), remaining);
    return () => clearTimeout(timer);
  }, [active, dismiss]);

  const urgent =
    active?.severity === 'order-alarm' ||
    active?.severity === 'critical' ||
    active?.severity === 'security';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex justify-center px-3 sm:top-4"
      aria-live={urgent ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <AnimatePresence mode="wait">
        {active ? (
          <motion.div
            key={active.id}
            role={urgent ? 'alert' : 'status'}
            drag={reduced ? false : 'x'}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.45}
            onDragEnd={(_e, info) => {
              if (Math.abs(info.offset.x) > 88 || Math.abs(info.velocity.x) > 500) {
                dismiss(active.id);
              }
            }}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -26, scale: 0.92, rotateX: 12 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1, rotateX: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -18, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28, mass: 0.8 }}
            className="pointer-events-auto relative w-full max-w-md overflow-hidden rounded-2xl border border-border/80 bg-surface/95 p-3.5 text-text shadow-2xl backdrop-blur-xl"
            style={{ transformPerspective: 900 }}
          >
            {/* Severity edge bar */}
            <span
              aria-hidden="true"
              className="absolute inset-y-0 start-0 w-1.5"
              style={{ background: severityAccentStyle(active.severity).bar }}
            />

            <div className="flex items-start gap-3 ps-2">
              {(() => {
                const Icon = severityIcon(active.severity);
                return (
                  <span
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${severityAccentStyle(active.severity).badge}`}
                  >
                    <Icon
                      className={`h-4.5 w-4.5 ${active.severity === 'order-alarm' && !reduced ? 'animate-bounce' : ''}`}
                      aria-hidden="true"
                    />
                  </span>
                );
              })()}

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold leading-snug">
                    {isBn && active.titleBn ? active.titleBn : active.title}
                  </p>
                  {queue.length > 1 ? (
                    <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
                      +{queue.length - 1}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                  {isBn && active.bodyBn ? active.bodyBn : active.body}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {active.primaryAction ? (
                    <button
                      type="button"
                      onClick={() => {
                        const action = active.primaryAction;
                        dismiss(active.id);
                        action?.onClick?.();
                        if (action?.href) void navigate(action.href);
                      }}
                      className="inline-flex items-center rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-on-primary shadow-sm transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {isBn && active.primaryAction.labelBn
                        ? active.primaryAction.labelBn
                        : active.primaryAction.label}
                    </button>
                  ) : null}

                  {active.secondaryAction ? (
                    <button
                      type="button"
                      onClick={() => {
                        const action = active.secondaryAction;
                        dismiss(active.id);
                        action?.onClick?.();
                        if (action?.href) void navigate(action.href);
                      }}
                      className="inline-flex items-center rounded-lg border border-border bg-bg px-2.5 py-1 text-xs font-medium text-text transition hover:bg-surface-2"
                    >
                      {isBn && active.secondaryAction.labelBn
                        ? active.secondaryAction.labelBn
                        : active.secondaryAction.label}
                    </button>
                  ) : null}

                  {active.severity !== 'order-alarm' ? (
                    <button
                      type="button"
                      onClick={() => snooze(active.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-surface-2 hover:text-text"
                      title={isBn ? '১৫ মিনিট স্থগিত' : 'Snooze 15m'}
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {isBn ? 'স্থগিত' : 'Snooze'}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-col items-center gap-1 text-muted">
                <button
                  type="button"
                  onClick={() => dismiss(active.id)}
                  aria-label={isBn ? 'সতর্কতা বন্ধ করুন' : 'Dismiss alert'}
                  className="rounded-lg p-1 transition hover:bg-surface-2 hover:text-text"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
                <CountdownRing durationMs={active.durationMs} createdAt={active.createdAt} />
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
export default SmartAlertIsland;
