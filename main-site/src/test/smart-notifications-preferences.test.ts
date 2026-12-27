import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SMART_NOTIFICATION_PREFS,
  coerceSmartNotificationPrefs,
} from '@/lib/notifications/smart-notifications-repository';

describe('smart notification preference coercion', () => {
  it('uses the safe defaults for a missing row', () => {
    expect(coerceSmartNotificationPrefs(null)).toEqual(DEFAULT_SMART_NOTIFICATION_PREFS);
  });

  it('preserves a member’s saved target and fallback choice', () => {
    expect(
      coerceSmartNotificationPrefs({ enabled: false, daily_target: 12, fallback_enabled: false }),
    ).toEqual({ enabled: false, dailyTarget: 12, fallbackEnabled: false });
  });

  it('rejects targets outside the database contract', () => {
    expect(coerceSmartNotificationPrefs({ daily_target: 4 }).dailyTarget).toBe(5);
    expect(coerceSmartNotificationPrefs({ daily_target: 21 }).dailyTarget).toBe(5);
    expect(coerceSmartNotificationPrefs({ daily_target: 5.5 }).dailyTarget).toBe(5);
    expect(coerceSmartNotificationPrefs({ daily_target: '12' }).dailyTarget).toBe(5);
  });

  it('uses safe defaults for malformed boolean fields', () => {
    expect(coerceSmartNotificationPrefs({ enabled: 'no', fallback_enabled: 0 })).toEqual({
      enabled: true,
      dailyTarget: 5,
      fallbackEnabled: true,
    });
  });
});
