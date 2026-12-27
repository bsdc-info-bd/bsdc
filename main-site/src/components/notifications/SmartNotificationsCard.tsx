import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_SMART_NOTIFICATION_PREFS,
  fetchMySmartNotificationPreferences,
  saveMySmartNotificationPreferences,
  type SmartNotificationPrefs,
} from '@/lib/notifications/smart-notifications-repository';

const DAILY_TARGETS = Array.from({ length: 16 }, (_, index) => index + 5);

/** Member-owned controls for the automatic recommendation planner. */
export function SmartNotificationsCard() {
  const { i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const [prefs, setPrefs] = useState<SmartNotificationPrefs>({
    ...DEFAULT_SMART_NOTIFICATION_PREFS,
  });
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchMySmartNotificationPreferences()
      .then((loaded) => {
        if (active) setPrefs(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const persist = async (patch: Partial<SmartNotificationPrefs>) => {
    const previous = prefs;
    const optimistic = { ...prefs, ...patch };
    setPrefs(optimistic);
    setSaving(true);
    setStatusMsg(null);
    try {
      const saved = await saveMySmartNotificationPreferences(patch);
      setPrefs(saved);
      setStatusMsg(isBn ? 'সংরক্ষিত হয়েছে' : 'Saved');
    } catch {
      setPrefs(previous);
      setStatusMsg(isBn ? 'সংরক্ষণ ব্যর্থ হয়েছে' : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="rounded-2xl border border-border bg-surface p-3.5 shadow-sm"
      aria-label={isBn ? 'ব্যক্তিগত সুপারিশ' : 'Personalized recommendations'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex items-center gap-2 text-start"
          aria-expanded={open}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm font-semibold">
              {isBn ? 'ব্যক্তিগত সুপারিশ' : 'Smart recommendations'}
            </span>
            <span className="block text-xs text-muted">
              {prefs.enabled
                ? isBn
                  ? `প্রতিদিন ${prefs.dailyTarget}টি পর্যন্ত`
                  : `Up to ${prefs.dailyTarget} per day`
                : isBn
                  ? 'বন্ধ'
                  : 'Off'}
            </span>
          </span>
        </button>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium">
          <input
            type="checkbox"
            checked={prefs.enabled}
            disabled={saving}
            onChange={(event) => void persist({ enabled: event.target.checked })}
            className="h-4 w-4 accent-primary"
          />
          <span>{prefs.enabled ? (isBn ? 'চালু' : 'On') : isBn ? 'বন্ধ' : 'Off'}</span>
        </label>
      </div>

      {open ? (
        <div className="mt-3 space-y-3 border-t border-border pt-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted">{isBn ? 'দৈনিক লক্ষ্য' : 'Daily target'}</span>
            <select
              value={prefs.dailyTarget}
              disabled={saving || !prefs.enabled}
              onChange={(event) => void persist({ dailyTarget: Number(event.target.value) })}
              className="rounded-lg border border-border bg-bg px-2.5 py-1.5 text-text"
            >
              {DAILY_TARGETS.map((target) => (
                <option key={target} value={target}>
                  {target}
                </option>
              ))}
            </select>
            <span className="text-[11px] text-muted">
              {isBn
                ? '৫ থেকে ২০টি; প্রাসঙ্গিক মিল আগে, তারপর সাধারণ কমিউনিটি কার্যকলাপ।'
                : '5–20 items; relevant matches first, then general community activity.'}
            </span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.fallbackEnabled}
              disabled={saving || !prefs.enabled}
              onChange={(event) => void persist({ fallbackEnabled: event.target.checked })}
              className="h-4 w-4 accent-primary"
            />
            <span>
              {isBn
                ? 'প্রাসঙ্গিক মিল কম হলে সাধারণ কার্যকলাপ দিয়ে পূরণ করুন'
                : 'Fill unused slots with general community activity'}
            </span>
          </label>
          {statusMsg ? <p className="text-[11px] text-muted">{statusMsg}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export default SmartNotificationsCard;
