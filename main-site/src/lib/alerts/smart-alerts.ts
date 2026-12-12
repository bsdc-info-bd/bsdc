import { create } from 'zustand';

export type SmartAlertSeverity =
  | 'info'
  | 'success'
  | 'warning'
  | 'critical'
  | 'security'
  | 'realtime'
  | 'order-alarm';

export type SmartAlertDomain =
  | 'security'
  | 'community'
  | 'opportunities'
  | 'commerce'
  | 'ads'
  | 'system';

export interface SmartAlertAction {
  label: string;
  labelBn?: string;
  href?: string;
  onClick?: () => void;
}

export interface SmartAlertItem {
  id: string;
  dedupeKey: string;
  domain: SmartAlertDomain;
  severity: SmartAlertSeverity;
  title: string;
  titleBn?: string;
  body: string;
  bodyBn?: string;
  durationMs: number;
  createdAt: number;
  primaryAction?: SmartAlertAction;
  secondaryAction?: SmartAlertAction;
  persistent?: boolean;
}

export interface SmartAlertSignals {
  pendingVendorOrders?: number;
  lowStockProducts?: number;
  expiringAdCampaigns?: number;
  unreadMessages?: number;
  emailVerified?: boolean;
  pushPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  quietHoursActive?: boolean;
  offline?: boolean;
  unseenSecurityEvents?: number;
  profileCompletionPct?: number;
}

const DEFAULT_COOLDOWN_MS = 10 * 60 * 1_000;
const SNOOZE_MS = 15 * 60 * 1_000;
const MAX_QUEUE_SIZE = 5;

const SEVERITY_PRIORITY: Record<SmartAlertSeverity, number> = {
  'order-alarm': 100,
  critical: 90,
  security: 80,
  warning: 60,
  realtime: 50,
  success: 30,
  info: 20,
};

interface AlertIslandStore {
  queue: SmartAlertItem[];
  cooldowns: Record<string, number>;
  snoozedUntil: Record<string, number>;
  enqueue: (
    item: Omit<SmartAlertItem, 'id' | 'createdAt' | 'durationMs'> & {
      durationMs?: number;
      cooldownMs?: number;
    },
    now?: number,
  ) => boolean;
  dismiss: (id: string) => void;
  snooze: (id: string, durationMs?: number, now?: number) => void;
  clearAll: () => void;
  resetCooldowns: () => void;
}

let seq = 0;

export const useAlertIslandStore = create<AlertIslandStore>((set, get) => ({
  queue: [],
  cooldowns: {},
  snoozedUntil: {},
  enqueue: (input, now = Date.now()) => {
    const state = get();
    const cooldownMs = input.cooldownMs ?? 0;
    const snoozed = state.snoozedUntil[input.dedupeKey] ?? 0;
    if (snoozed > now && input.severity !== 'order-alarm') return false;

    const lastShown = state.cooldowns[input.dedupeKey] ?? 0;
    if (cooldownMs > 0 && now - lastShown < cooldownMs) return false;

    if (state.queue.some((q) => q.dedupeKey === input.dedupeKey)) return false;

    const durationMs =
      input.durationMs ??
      (input.persistent || input.severity === 'order-alarm'
        ? 0
        : input.severity === 'critical' || input.severity === 'security'
          ? 8_500
          : 5_500);

    const next: SmartAlertItem = {
      id: `alert-${++seq}-${now.toString(36)}`,
      dedupeKey: input.dedupeKey,
      domain: input.domain,
      severity: input.severity,
      title: input.title,
      body: input.body,
      durationMs,
      createdAt: now,
      ...(input.titleBn !== undefined ? { titleBn: input.titleBn } : {}),
      ...(input.bodyBn !== undefined ? { bodyBn: input.bodyBn } : {}),
      ...(input.primaryAction !== undefined ? { primaryAction: input.primaryAction } : {}),
      ...(input.secondaryAction !== undefined ? { secondaryAction: input.secondaryAction } : {}),
      ...(input.persistent !== undefined ? { persistent: input.persistent } : {}),
    };

    const merged = [...state.queue, next]
      .sort(
        (a, b) =>
          SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity] ||
          b.createdAt - a.createdAt,
      )
      .slice(0, MAX_QUEUE_SIZE);

    set({
      queue: merged,
      cooldowns: { ...state.cooldowns, [input.dedupeKey]: now },
    });
    return true;
  },
  dismiss: (id) => set((s) => ({ queue: s.queue.filter((item) => item.id !== id) })),
  snooze: (id, durationMs = SNOOZE_MS, now = Date.now()) =>
    set((s) => {
      const target = s.queue.find((item) => item.id === id);
      if (!target) return s;
      return {
        queue: s.queue.filter((item) => item.id !== id),
        snoozedUntil: { ...s.snoozedUntil, [target.dedupeKey]: now + durationMs },
      };
    }),
  clearAll: () => set({ queue: [] }),
  resetCooldowns: () => set({ cooldowns: {}, snoozedUntil: {} }),
}));

/**
 * Pure, deterministic smart-alerts rule evaluator backed exclusively by real
 * database/session signals (never fabricated numbers). Returns candidate alert
 * descriptors sorted by severity priority.
 */
export function evaluateSmartAlertSignals(
  signals: SmartAlertSignals,
): Array<Omit<SmartAlertItem, 'id' | 'createdAt' | 'durationMs'> & { cooldownMs: number }> {
  const alerts: Array<
    Omit<SmartAlertItem, 'id' | 'createdAt' | 'durationMs'> & { cooldownMs: number }
  > = [];

  if (signals.offline) {
    alerts.push({
      dedupeKey: 'sys:offline',
      domain: 'system',
      severity: 'warning',
      title: 'Connection paused',
      titleBn: 'ইন্টারনেট সংযোগ বিচ্ছিন্ন',
      body: 'Realtime updates will resume automatically when your connection returns.',
      bodyBn: 'সংযোগ ফিরে এলে রিয়েল-টাইম আপডেট স্বয়ংক্রিয়ভাবে চালু হবে।',
      cooldownMs: 60_000,
    });
  }

  if ((signals.pendingVendorOrders ?? 0) > 0) {
    const count = signals.pendingVendorOrders ?? 0;
    alerts.push({
      dedupeKey: `mk:pending-orders:${count}`,
      domain: 'commerce',
      severity: 'order-alarm',
      title:
        count === 1 ? 'New order awaiting confirmation' : `${count} orders awaiting confirmation`,
      titleBn:
        count === 1
          ? 'নতুন অর্ডার নিশ্চিতকরণের অপেক্ষায়'
          : `${count}টি অর্ডার নিশ্চিতকরণের অপেক্ষায়`,
      body: 'Open Vendor Console to review, accept, or dispatch immediately.',
      bodyBn: 'দ্রুত পর্যালোচনা ও নিশ্চিত করতে ভেন্ডর কনসোল খুলুন।',
      primaryAction: { label: 'Open Console', labelBn: 'কনসোল খুলুন', href: '/vendor/console' },
      persistent: true,
      cooldownMs: 5 * 60 * 1_000,
    });
  }

  if ((signals.unseenSecurityEvents ?? 0) > 0) {
    const n = signals.unseenSecurityEvents ?? 0;
    alerts.push({
      dedupeKey: `sec:events:${n}`,
      domain: 'security',
      severity: 'security',
      title: 'Account security notice',
      titleBn: 'অ্যাকাউন্ট নিরাপত্তা বার্তা',
      body: `${n} recent security or moderation update${n > 1 ? 's' : ''} require your review.`,
      bodyBn: `${n}টি সাম্প্রতিক নিরাপত্তা বা মডারেশন আপডেট দেখুন।`,
      primaryAction: { label: 'Review', labelBn: 'পর্যালোচনা', href: '/settings' },
      cooldownMs: DEFAULT_COOLDOWN_MS,
    });
  }

  if (signals.emailVerified === false) {
    alerts.push({
      dedupeKey: 'sec:verify-email',
      domain: 'security',
      severity: 'warning',
      title: 'Verify your email address',
      titleBn: 'আপনার ইমেইল যাচাই করুন',
      body: 'Confirm your email to protect recovery and unlock full member privileges.',
      bodyBn: 'অ্যাকাউন্ট সুরক্ষা ও পূর্ণ সুবিধার জন্য ইমেইল যাচাই করুন।',
      primaryAction: { label: 'Verify', labelBn: 'যাচাই করুন', href: '/settings' },
      cooldownMs: 60 * 60 * 1_000,
    });
  }

  if ((signals.lowStockProducts ?? 0) > 0) {
    const n = signals.lowStockProducts ?? 0;
    alerts.push({
      dedupeKey: `mk:low-stock:${n}`,
      domain: 'commerce',
      severity: 'warning',
      title: `${n} item${n > 1 ? 's' : ''} running low on stock`,
      titleBn: `${n}টি পণ্যের স্টক কম`,
      body: 'Restock soon so buyers do not hit unavailable inventory.',
      bodyBn: 'ক্রেতাদের সুবিধার্থে দ্রুত স্টক হালনাগাদ করুন।',
      primaryAction: { label: 'Manage inventory', labelBn: 'স্টক দেখুন', href: '/vendor/console' },
      cooldownMs: 30 * 60 * 1_000,
    });
  }

  if ((signals.expiringAdCampaigns ?? 0) > 0) {
    const n = signals.expiringAdCampaigns ?? 0;
    alerts.push({
      dedupeKey: `ads:expiring:${n}`,
      domain: 'ads',
      severity: 'info',
      title: `${n} ad campaign${n > 1 ? 's' : ''} ending soon`,
      titleBn: `${n}টি বিজ্ঞাপন শীঘ্রই শেষ হচ্ছে`,
      body: 'Extend dates or renew to keep your reach steady.',
      bodyBn: 'প্রচার চালু রাখতে সময় বাড়ান বা নবায়ন করুন।',
      primaryAction: { label: 'Open Ads', labelBn: 'বিজ্ঞাপন দেখুন', href: '/ads' },
      cooldownMs: 60 * 60 * 1_000,
    });
  }

  return alerts.sort((a, b) => SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity]);
}

/** True when a notification target URL explicitly requests the vendor order alarm. */
export function isOrderAlarmTarget(url: string | null | undefined, kind?: string | null): boolean {
  if (typeof url === 'string' && /[?&]alarm=new(&|#|$)/.test(url)) return true;
  const k = (kind ?? '').toLowerCase();
  return k === 'order_alarm' || k === 'mk_vendor_order' || k === 'vendor_order_new';
}
