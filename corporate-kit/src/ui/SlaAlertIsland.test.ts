import { describe, expect, it } from 'vitest';
import { classifySlaCountdown, evaluateSlaAlerts } from './SlaAlertIsland';

describe('SlaAlertIsland helpers', () => {
  it('classifies countdown bands accurately', () => {
    expect(classifySlaCountdown(10, 60)).toBe('on-track');
    expect(classifySlaCountdown(45, 60)).toBe('at-risk');
    expect(classifySlaCountdown(60, 60)).toBe('breached');
    expect(classifySlaCountdown(5, 0)).toBe('breached');
  });

  it('produces deterministic SLA & anomaly alerts', () => {
    expect(evaluateSlaAlerts({})).toEqual([]);
    const alerts = evaluateSlaAlerts({
      pendingReportsPastSla: 3,
      pendingShopApplications: 6,
      pendingAdCredits: 2,
      vitalRegressions: 1,
      clientErrorsLastHour: 120,
    });
    expect(alerts.map((a) => `${a.id}:${a.severity}`)).toEqual([
      'sla-reports:critical',
      'sla-shops:warn',
      'sla-ads:info',
      'sla-vitals:warn',
      'sla-errors:critical',
    ]);
  });
});
