import { useState, type ReactElement } from 'react';

export type SlaSeverity = 'info' | 'warn' | 'critical';

export type SlaAlertItem = {
  readonly id: string;
  readonly severity: SlaSeverity;
  readonly title: string;
  readonly detail: string;
  readonly ageMinutes?: number;
  readonly slaTargetMinutes?: number;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
};

export type SlaMetricsInput = {
  readonly pendingReportsPastSla?: number;
  readonly pendingShopApplications?: number;
  readonly pendingAdCredits?: number;
  readonly pendingCreditPurchases?: number;
  readonly clientErrorsLastHour?: number;
  readonly vitalRegressions?: number;
};

export type SlaCountdownStatus = 'on-track' | 'at-risk' | 'breached';

/** Pure deterministic SLA state helper shared across all 13 corporate consoles. */
export function classifySlaCountdown(
  ageMinutes: number,
  targetMinutes: number,
): SlaCountdownStatus {
  if (targetMinutes <= 0) return 'breached';
  if (ageMinutes >= targetMinutes) return 'breached';
  if (ageMinutes >= targetMinutes * 0.75) return 'at-risk';
  return 'on-track';
}

/** Evaluates live operational counters into deterministic SLA & anomaly alerts. */
export function evaluateSlaAlerts(metrics: SlaMetricsInput): readonly SlaAlertItem[] {
  const alerts: SlaAlertItem[] = [];
  if ((metrics.pendingReportsPastSla ?? 0) > 0) {
    const n = metrics.pendingReportsPastSla ?? 0;
    alerts.push({
      id: 'sla-reports',
      severity: 'critical',
      title: `${n} moderation report${n === 1 ? '' : 's'} past SLA`,
      detail: 'Triage oldest claimed and open reports to restore target response time.',
    });
  }
  if ((metrics.pendingShopApplications ?? 0) > 0) {
    const n = metrics.pendingShopApplications ?? 0;
    alerts.push({
      id: 'sla-shops',
      severity: n >= 5 ? 'warn' : 'info',
      title: `${n} pending shop application${n === 1 ? '' : 's'}`,
      detail: 'Marketplace onboarding requests waiting for review.',
    });
  }
  if ((metrics.pendingAdCredits ?? 0) > 0) {
    const n = metrics.pendingAdCredits ?? 0;
    alerts.push({
      id: 'sla-ads',
      severity: n >= 5 ? 'warn' : 'info',
      title: `${n} ad credit request${n === 1 ? '' : 's'} queued`,
      detail: 'Verify bKash transaction IDs before releasing credits.',
    });
  }
  if ((metrics.pendingCreditPurchases ?? 0) > 0) {
    const n = metrics.pendingCreditPurchases ?? 0;
    alerts.push({
      id: 'sla-mk-credits',
      severity: n >= 5 ? 'warn' : 'info',
      title: `${n} vendor credit purchase${n === 1 ? '' : 's'} waiting`,
      detail: 'Review payment proof to keep active shops running.',
    });
  }
  if ((metrics.vitalRegressions ?? 0) > 0) {
    const n = metrics.vitalRegressions ?? 0;
    alerts.push({
      id: 'sla-vitals',
      severity: 'warn',
      title: `${n} Web Vitals regression${n === 1 ? '' : 's'} detected`,
      detail: 'Inspect p75 route budgets in Performance Console.',
    });
  }
  if ((metrics.clientErrorsLastHour ?? 0) >= 25) {
    const n = metrics.clientErrorsLastHour ?? 0;
    alerts.push({
      id: 'sla-errors',
      severity: n >= 100 ? 'critical' : 'warn',
      title: `Elevated client error rate (${n}/hr)`,
      detail: 'Check recent deploys and exception telemetry.',
    });
  }
  return alerts;
}

/**
 * Spatial Emerald 2.0 glassmorphic SLA & anomaly alert island for corporate consoles.
 * Announces updates politely for screen readers and allows per-session dismissal.
 */
export function SlaAlertIsland({
  alerts,
  label = 'Operational SLA alerts',
}: {
  readonly alerts: readonly SlaAlertItem[];
  readonly label?: string;
}): ReactElement | null {
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const visible = alerts.filter((a) => !dismissed.includes(a.id));
  if (visible.length === 0) return null;

  return (
    <section className="kit-sla-island" aria-label={label} aria-live="polite">
      {visible.map((alert) => {
        const countdown =
          alert.ageMinutes !== undefined && alert.slaTargetMinutes !== undefined
            ? classifySlaCountdown(alert.ageMinutes, alert.slaTargetMinutes)
            : null;
        return (
          <div key={alert.id} className={`kit-sla-item kit-sla-${alert.severity}`}>
            <div className="kit-sla-copy">
              <div className="kit-sla-title">
                <strong>{alert.title}</strong>
                {countdown !== null && (
                  <span className={`kit-sla-pill kit-sla-pill-${countdown}`}>
                    {countdown === 'breached'
                      ? 'SLA breached'
                      : countdown === 'at-risk'
                        ? 'At risk'
                        : 'On track'}
                  </span>
                )}
              </div>
              <p className="kit-small">{alert.detail}</p>
            </div>
            <div className="kit-sla-actions">
              {alert.actionLabel && alert.onAction && (
                <button type="button" className="kit-btn kit-btn-small" onClick={alert.onAction}>
                  {alert.actionLabel}
                </button>
              )}
              <button
                type="button"
                className="kit-btn kit-btn-small kit-btn-quiet"
                aria-label={`Dismiss ${alert.title}`}
                onClick={() => {
                  setDismissed((prev) => [...prev, alert.id]);
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
