import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateSmartAlertSignals,
  isOrderAlarmTarget,
  useAlertIslandStore,
} from '@/lib/alerts/smart-alerts';
import {
  ORDER_ALARM_AUDIO_PATH,
  ORDER_ALARM_TIMEOUT_MS,
  silenceVendorOrderAlarm,
  startVendorOrderAlarm,
  useOrderAlarmStore,
} from '@/lib/mk/order-alarm';
import {
  DEFAULT_QUIET_HOURS,
  isWithinQuietHours,
} from '@/lib/notifications/quiet-hours-repository';
import { computeBackoffMs, useRealtimeStatusStore } from '@/lib/realtime/realtime-status-store';
import {
  analyzeComposerDraft,
  computeProfileCompleteness,
  computeSkillOverlap,
} from '@/lib/suggestions/smart-suggestions';

describe('Response 4 — Realtime status & backoff', () => {
  it('computes bounded jittered exponential backoff (1.5s -> 30s)', () => {
    expect(computeBackoffMs(0, () => 0.5)).toBe(1500);
    expect(computeBackoffMs(1, () => 0.5)).toBe(3000);
    expect(computeBackoffMs(10, () => 0.5)).toBe(30000);
    expect(computeBackoffMs(0, () => 0)).toBeGreaterThanOrEqual(1000);
  });

  it('resets reconnect attempt counter when status transitions to live', () => {
    const store = useRealtimeStatusStore.getState();
    store.setReconnectAttempts(4);
    store.setStatus('live');
    store.recordLatency(87.6);
    const next = useRealtimeStatusStore.getState();
    expect(next.reconnectAttempts).toBe(0);
    expect(next.latencyMs).toBe(88);
  });
});

describe('Response 4 — Smart Alert Island queue & deterministic rules', () => {
  beforeEach(() => {
    useAlertIslandStore.getState().clearAll();
    useAlertIslandStore.getState().resetCooldowns();
  });

  it('orders alerts by severity priority and deduplicates identical keys', () => {
    const store = useAlertIslandStore.getState();
    const now = 1_700_000_000_000;
    expect(
      store.enqueue(
        {
          dedupeKey: 'k:info',
          domain: 'community',
          severity: 'info',
          title: 'Low priority',
          body: 'Info body',
        },
        now,
      ),
    ).toBe(true);
    expect(
      store.enqueue(
        {
          dedupeKey: 'k:info',
          domain: 'community',
          severity: 'info',
          title: 'Duplicate',
          body: 'Should be ignored',
        },
        now + 10,
      ),
    ).toBe(false);
    expect(
      store.enqueue(
        {
          dedupeKey: 'k:sec',
          domain: 'security',
          severity: 'security',
          title: 'Security',
          body: 'Higher priority',
        },
        now + 20,
      ),
    ).toBe(true);

    expect(useAlertIslandStore.getState().queue[0]?.dedupeKey).toBe('k:sec');
    expect(useAlertIslandStore.getState().queue).toHaveLength(2);
  });

  it('enforces snooze suppression except for urgent order alarms', () => {
    const now = 1_700_000_000_000;
    useAlertIslandStore.getState().enqueue(
      {
        dedupeKey: 'k:warn',
        domain: 'commerce',
        severity: 'warning',
        title: 'Low stock',
        body: '2 items',
      },
      now,
    );
    const id = useAlertIslandStore.getState().queue[0]!.id;
    useAlertIslandStore.getState().snooze(id, 60_000, now);

    const reQueued = useAlertIslandStore.getState().enqueue(
      {
        dedupeKey: 'k:warn',
        domain: 'commerce',
        severity: 'warning',
        title: 'Low stock',
        body: '2 items',
      },
      now + 5_000,
    );
    expect(reQueued).toBe(false);
  });

  it('evaluates real signals sorted with order-alarm first and returns empty when healthy', () => {
    expect(evaluateSmartAlertSignals({})).toEqual([]);
    const alerts = evaluateSmartAlertSignals({
      lowStockProducts: 2,
      pendingVendorOrders: 3,
      unseenSecurityEvents: 1,
      expiringAdCampaigns: 1,
      emailVerified: false,
    });
    expect(alerts[0]?.severity).toBe('order-alarm');
    expect(alerts[1]?.severity).toBe('security');
    expect(alerts).toHaveLength(5);
  });

  it('identifies vendor order alarm URLs and kinds accurately', () => {
    expect(isOrderAlarmTarget('/vendor/console?alarm=new')).toBe(true);
    expect(isOrderAlarmTarget('/vendor/console?tab=orders&alarm=new#top')).toBe(true);
    expect(isOrderAlarmTarget('/p/hello', 'comment')).toBe(false);
    expect(isOrderAlarmTarget('/vendor/console', 'order_alarm')).toBe(true);
  });
});

describe('Response 4 — Vendor continuous order alarm controller', () => {
  it('points to the relocated shared WAV loop and toggles ringing/silenced state cleanly', () => {
    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);

    try {
      expect(ORDER_ALARM_AUDIO_PATH).toBe('/audio/bsdc-order-alert-loop.wav');
      expect(ORDER_ALARM_TIMEOUT_MS).toBe(300_000);

      startVendorOrderAlarm('ord-99', '2 items · Sylhet');
      expect(useOrderAlarmStore.getState().ringing).toBe(true);
      expect(useOrderAlarmStore.getState().activeOrderId).toBe('ord-99');

      silenceVendorOrderAlarm();
      expect(useOrderAlarmStore.getState().ringing).toBe(false);
      expect(useOrderAlarmStore.getState().activeOrderId).toBeNull();
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  });
});

describe('Response 4 — Quiet hours client mirror', () => {
  it('handles overnight wraparound (22:00 -> 07:00 Asia/Dhaka) and same-day windows', () => {
    const overnight = {
      ...DEFAULT_QUIET_HOURS,
      enabled: true,
      start: '22:00',
      end: '07:00',
      timezone: 'Asia/Dhaka',
    };
    // 18:00 UTC = 00:00 Asia/Dhaka
    expect(isWithinQuietHours(overnight, new Date('2026-12-07T18:00:00Z'))).toBe(true);
    // 04:00 UTC = 10:00 Asia/Dhaka
    expect(isWithinQuietHours(overnight, new Date('2026-12-07T04:00:00Z'))).toBe(false);

    const sameDay = {
      ...DEFAULT_QUIET_HOURS,
      enabled: true,
      start: '13:00',
      end: '15:00',
      timezone: 'UTC',
    };
    expect(isWithinQuietHours(sameDay, new Date('2026-12-07T14:00:00Z'))).toBe(true);
    expect(isWithinQuietHours(sameDay, new Date('2026-12-07T15:00:00Z'))).toBe(false);
  });
});

describe('Response 4 — Smart Suggestions engine', () => {
  it('computes normalized skill overlap % accurately', () => {
    const match = computeSkillOverlap(
      ['TypeScript', 'Kotlin', 'Postgres'],
      ['typescript', 'React', 'Kotlin', 'SQL'],
    );
    expect(match.scorePct).toBe(50);
    expect(match.matched).toEqual(['typescript', 'Kotlin']);
    expect(match.missing).toEqual(['React', 'SQL']);
    expect(computeSkillOverlap(['React'], []).scorePct).toBe(0);
  });

  it('scores profile completeness deterministically with next step', () => {
    const partial = computeProfileCompleteness({
      displayName: 'Tariq',
      avatarUrl: 'https://i.ibb.co/example/a.jpg',
      bio: 'Short',
      skills: ['Kotlin'],
      location: '',
      emailVerified: true,
    });
    expect(partial.scorePct).toBe(50); // 15 name + 20 avatar + 15 email
    expect(partial.nextStep?.id).toBe('bio');

    const full = computeProfileCompleteness({
      displayName: 'Tariq',
      avatarUrl: 'https://i.ibb.co/example/a.jpg',
      bio: 'Android & TypeScript engineer based in Sylhet.',
      skills: ['Kotlin', 'TypeScript'],
      location: 'Sylhet',
      emailVerified: true,
    });
    expect(full.scorePct).toBe(100);
    expect(full.nextStep).toBeNull();
  });

  it('detects Bangla/English/mixed draft script, suggests tags, and flags missing alt text', () => {
    const bnDraft = analyzeComposerDraft(
      'সিলেট শহরে নতুন অ্যান্ড্রয়েড চাকরি নিয়োগ বিজ্ঞপ্তি',
      [],
      [{ alt: '' }, { alt: 'Banner image' }],
    );
    expect(bnDraft.detectedLanguage).toBe('bn');
    expect(bnDraft.suggestedTags).toContain('jobs');
    expect(bnDraft.suggestedTags).toContain('bangladesh');
    expect(bnDraft.missingAltTextCount).toBe(1);
    expect(bnDraft.readTimeMinutes).toBe(1);

    const enDraft = analyzeComposerDraft('Shipping #Compose with Kotlin and Supabase Postgres', [
      'kotlin',
    ]);
    expect(enDraft.detectedLanguage).toBe('en');
    expect(enDraft.suggestedTags).toContain('compose');
    expect(enDraft.suggestedTags).toContain('android');
    expect(enDraft.suggestedTags).toContain('database');
  });
});
