import {
  Bell,
  Camera,
  CheckCircle2,
  MapPin,
  Mic,
  ShieldCheck,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '@/design-system';

type PermState = 'granted' | 'prompt' | 'denied' | 'unsupported';

interface PermissionSnapshot {
  readonly notifications: PermState;
  readonly camera: PermState;
  readonly microphone: PermState;
  readonly geolocation: PermState;
  readonly audioAlarm: PermState;
}

const DISMISS_KEY = 'bsdc.permissions.banner.dismissed.v1';

async function queryBrowserPermission(name: 'camera' | 'microphone' | 'geolocation'): Promise<PermState> {
  if (typeof navigator === 'undefined') return 'unsupported';
  if (name === 'geolocation' && !('geolocation' in navigator)) return 'unsupported';
  if ((name === 'camera' || name === 'microphone') && !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }
  if (!navigator.permissions?.query) return 'prompt';
  try {
    const status = await navigator.permissions.query({ name: name as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

function queryNotificationState(): PermState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

function queryAudioAlarmState(): PermState {
  if (typeof window === 'undefined') return 'unsupported';
  const AudioCtx = window.AudioContext;
  if (!AudioCtx) return 'unsupported';
  return 'granted';
}

function usePermissionSnapshot(): {
  snapshot: PermissionSnapshot;
  refresh: () => Promise<void>;
  requestPermission: (key: keyof PermissionSnapshot) => Promise<void>;
} {
  const [snapshot, setSnapshot] = useState<PermissionSnapshot>({
    notifications: 'prompt',
    camera: 'prompt',
    microphone: 'prompt',
    geolocation: 'prompt',
    audioAlarm: 'prompt',
  });

  const refresh = useCallback(async () => {
    const [camera, microphone, geolocation] = await Promise.all([
      queryBrowserPermission('camera'),
      queryBrowserPermission('microphone'),
      queryBrowserPermission('geolocation'),
    ]);
    setSnapshot({
      notifications: queryNotificationState(),
      camera,
      microphone,
      geolocation,
      audioAlarm: queryAudioAlarmState(),
    });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const requestPermission = useCallback(
    async (key: keyof PermissionSnapshot) => {
      try {
        if (key === 'notifications' && typeof window !== 'undefined' && 'Notification' in window) {
          await Notification.requestPermission();
        } else if (key === 'camera' && navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true });
          stream.getTracks().forEach((track) => track.stop());
        } else if (key === 'microphone' && navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
        } else if (key === 'geolocation' && 'geolocation' in navigator) {
          await new Promise<void>((resolve) => {
            navigator.geolocation.getCurrentPosition(
              () => resolve(),
              () => resolve(),
              { timeout: 6000 },
            );
          });
        } else if (key === 'audioAlarm' && typeof window !== 'undefined' && window.AudioContext) {
          const ctx = new window.AudioContext();
          await ctx.resume();
          await ctx.close();
        }
      } catch {
        // Permission denied or dismissed — refresh reads updated state safely.
      }
      await refresh();
    },
    [refresh],
  );

  return { snapshot, refresh, requestPermission };
}

function statusBadge(state: PermState, bn: boolean): { label: string; tone: 'green' | 'warn' | 'danger' | 'neutral' } {
  switch (state) {
    case 'granted':
      return { label: bn ? 'অনুমোদিত' : 'Ready', tone: 'green' };
    case 'prompt':
      return { label: bn ? 'প্রয়োজনমতো' : 'Not set', tone: 'warn' };
    case 'denied':
      return { label: bn ? 'ব্লক করা' : 'Blocked', tone: 'danger' };
    case 'unsupported':
      return { label: bn ? 'উপলব্ধ নয়' : 'Unavailable', tone: 'neutral' };
  }
}

export interface PermissionReadinessModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * Interactive Web Permission Readiness sheet (parity with Android `:core:permissions`).
 * Manages Notifications, Camera (QR), Microphone (Voice Search), Geolocation, and
 * Vendor Audio Alarm without nag loops.
 */
export function PermissionReadinessModal({ open, onClose }: PermissionReadinessModalProps) {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const { snapshot, requestPermission } = usePermissionSnapshot();

  if (!open) return null;

  const items: ReadonlyArray<{
    key: keyof PermissionSnapshot;
    icon: ReactNode;
    title: string;
    detail: string;
  }> = [
    {
      key: 'notifications',
      icon: <Bell size={18} aria-hidden="true" />,
      title: bn ? 'নোটিফিকেশন ও অ্যালার্ট' : 'Notifications & Alerts',
      detail: bn
        ? 'নতুন মেসেজ, অর্ডার, নোটিশ ও সিকিউরিটি সতর্কবার্তা পেতে।'
        : 'Real-time messages, official notices, order updates, and security alerts.',
    },
    {
      key: 'camera',
      icon: <Camera size={18} aria-hidden="true" />,
      title: bn ? 'ক্যামেরা (QR স্ক্যানার)' : 'Camera (QR Scanner)',
      detail: bn
        ? '/verify পেজে সনদ, স্টাফ কার্ড ও নোটিশের QR কোড যাচাই করতে।'
        : 'Scan BSDC certificate, staff ID, and notice QR codes directly inside /verify.',
    },
    {
      key: 'microphone',
      icon: <Mic size={18} aria-hidden="true" />,
      title: bn ? 'মাইক্রোফোন (ভয়েস সার্চ)' : 'Microphone (Voice Search)',
      detail: bn
        ? 'বাংলা ও ইংরেজিতে বলে দ্রুত অনুসন্ধান করতে (অডিও সংরক্ষণ করা হয় না)।'
        : 'Speak queries in Bangla or English in Search & Command Palette (no audio stored).',
    },
    {
      key: 'geolocation',
      icon: <MapPin size={18} aria-hidden="true" />,
      title: bn ? 'আনুমানিক অবস্থান (শহর/ডেলিভারি)' : 'Approximate Location',
      detail: bn
        ? 'গোপনীয়তার জন্য ২-দশমিক (~১ কিমি) রাউন্ডিংসহ নিকটবর্তী দোকান ও ইভেন্ট খুঁজতে।'
        : 'Privacy-rounded (~1 km) city filtering for nearby events and marketplace shops.',
    },
    {
      key: 'audioAlarm',
      icon: <Volume2 size={18} aria-hidden="true" />,
      title: bn ? 'ভেন্ডর অর্ডার অডিও অ্যালার্ম' : 'Vendor Audio Alarm',
      detail: bn
        ? 'ভেন্ডর কনসোলে নতুন COD অর্ডার এলে তাৎক্ষণিক রিংটোন বাজাতে।'
        : 'Unlocks browser audio playback for continuous new-order vendor alerts.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bsdc-perm-modal-title"
    >
      <Card className="w-full max-w-lg space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} className="text-primary" aria-hidden="true" />
            <div>
              <h2 id="bsdc-perm-modal-title" className="text-base font-bold text-text">
                {bn ? 'ডিভাইস অনুমতি প্রস্তুতি' : 'Permission Readiness'}
              </h2>
              <p className="text-xs text-muted">
                {bn
                  ? 'প্রতিটি অনুমতি ঐচ্ছিক — শুধু যে ফিচার ব্যবহার করবেন সেটিই চালু করুন।'
                  : 'Every permission is optional. Enable only the capabilities you use.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={bn ? 'বন্ধ করুন' : 'Close'}
            className="fab-tap inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-muted hover:text-text"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <ul className="space-y-2.5">
          {items.map((item) => {
            const state = snapshot[item.key];
            const badge = statusBadge(state, bn);
            return (
              <li
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 p-3"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span className="mt-0.5 text-primary">{item.icon}</span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text">{item.title}</span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{item.detail}</p>
                  </div>
                </div>
                {state === 'prompt' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void requestPermission(item.key);
                    }}
                  >
                    {bn ? 'চালু করুন' : 'Enable'}
                  </Button>
                ) : state === 'granted' ? (
                  <CheckCircle2 size={18} className="shrink-0 text-primary" aria-hidden="true" />
                ) : null}
              </li>
            );
          })}
        </ul>

        <p className="text-xs text-muted">
          {bn
            ? 'কোনো অনুমতি “ব্লক করা” থাকলে ব্রাউজারের অ্যাড্রেস বারের লক আইকন থেকে তা পরিবর্তন করুন।'
            : 'If a permission reads Blocked, reset it from your browser address bar site settings.'}
        </p>

        <div className="flex justify-end">
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            {bn ? 'সম্পন্ন' : 'Done'}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export interface PermissionReadinessBannerProps {
  /** Force showing even if previously dismissed (e.g. inside `/system-check`). */
  readonly alwaysShow?: boolean;
  readonly className?: string;
}

/**
 * Compact, dismissible Web Permission Readiness banner (zero nag loops via
 * `localStorage` persistence).
 */
export function PermissionReadinessBanner({
  alwaysShow = false,
  className,
}: PermissionReadinessBannerProps) {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const { snapshot } = usePermissionSnapshot();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (alwaysShow || typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  const entries = Object.values(snapshot);
  const readyCount = entries.filter((v) => v === 'granted').length;
  const totalCount = entries.filter((v) => v !== 'unsupported').length;

  if (dismissed && !alwaysShow) return null;

  return (
    <>
      <Card {...(className ? { className } : {})}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-2 text-primary">
              <ShieldCheck size={20} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">
                {bn ? 'ব্রাউজার অনুমতি প্রস্তুতি' : 'Device Permission Readiness'}
              </p>
              <p className="text-xs text-muted">
                {bn
                  ? `${readyCount}/${totalCount}টি সক্ষমতা প্রস্তুত — নোটিফিকেশন, QR ক্যামেরা, ভয়েস সার্চ ও অবস্থান পরিচালনা করুন।`
                  : `${readyCount} of ${totalCount} capabilities ready — review Notifications, QR Camera, Voice Search, Location & Order Alarm.`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
              {bn ? 'যাচাই করুন' : 'Review'}
            </Button>
            {!alwaysShow ? (
              <button
                type="button"
                aria-label={bn ? 'লুকান' : 'Dismiss'}
                onClick={() => {
                  setDismissed(true);
                  try {
                    window.localStorage.setItem(DISMISS_KEY, '1');
                  } catch {
                    // Ignore storage quota errors.
                  }
                }}
                className="fab-tap inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-muted hover:text-text"
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </Card>
      <PermissionReadinessModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
