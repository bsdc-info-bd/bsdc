import { useEffect, useState } from 'react';
import { BellRing, Moon, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_QUIET_HOURS,
  fetchMyQuietHours,
  isWithinQuietHours,
  saveMyQuietHours,
  type NotificationDigestMode,
  type QuietHoursPrefs,
} from '@/lib/notifications/quiet-hours-repository';

const DIGEST_OPTIONS: ReadonlyArray<{ value: NotificationDigestMode; en: string; bn: string }> = [
  { value: 'instant', en: 'Instant', bn: 'তাৎক্ষণিক' },
  { value: 'hourly', en: 'Hourly', bn: 'প্রতি ঘণ্টায়' },
  { value: 'daily', en: 'Daily', bn: 'দৈনিক' },
  { value: 'weekly', en: 'Weekly', bn: 'সাপ্তাহিক' },
  { value: 'off', en: 'Muted (urgent only)', bn: 'নীরব (জরুরি ছাড়া)' },
];

const COMMON_TIMEZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
] as const;

/**
 * Quiet Hours, urgent bypass & digest scheduler card (backed by `0205`
 * `my_quiet_hours` / `update_quiet_hours` RPCs — 100% parity with Android).
 */
export function QuietHoursCard() {
  const { i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const [prefs, setPrefs] = useState<QuietHoursPrefs>(DEFAULT_QUIET_HOURS);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchMyQuietHours()
      .then((loaded) => {
        if (active) setPrefs(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const persist = async (patch: Partial<QuietHoursPrefs>) => {
    const optimistic = { ...prefs, ...patch };
    setPrefs(optimistic);
    setSaving(true);
    setStatusMsg(null);
    try {
      const saved = await saveMyQuietHours(patch);
      setPrefs(saved);
      setStatusMsg(isBn ? 'সংরক্ষিত হয়েছে' : 'Saved');
    } catch {
      setStatusMsg(isBn ? 'সংরক্ষণ ব্যর্থ হয়েছে' : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const activeNow = isWithinQuietHours(prefs);

  return (
    <section
      className="rounded-2xl border border-border bg-surface p-3.5 shadow-sm"
      aria-label={isBn ? 'নীরব সময় ও সারাংশ' : 'Quiet hours and digest'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 text-start"
          aria-expanded={open}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Moon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold">
              {isBn ? 'নীরব সময় (Quiet Hours)' : 'Quiet hours & digest'}
            </p>
            <p className="text-xs text-muted">
              {prefs.enabled
                ? `${prefs.start} – ${prefs.end} (${prefs.timezone})`
                : isBn
                  ? 'বন্ধ আছে — সব পুশ তাৎক্ষণিক আসে'
                  : 'Off — alerts arrive immediately'}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2">
          {activeNow ? (
            <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              {isBn ? 'এখন সক্রিয়' : 'Active now'}
            </span>
          ) : null}
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium">
            <input
              type="checkbox"
              checked={prefs.enabled}
              disabled={saving}
              onChange={(e) => void persist({ enabled: e.target.checked })}
              className="h-4 w-4 accent-primary"
            />
            <span>{prefs.enabled ? (isBn ? 'চালু' : 'On') : isBn ? 'বন্ধ' : 'Off'}</span>
          </label>
        </div>
      </div>

      {open ? (
        <div className="mt-3 space-y-3 border-t border-border pt-3 text-xs">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted">{isBn ? 'শুরু' : 'Start'}</span>
              <input
                type="time"
                value={prefs.start}
                disabled={saving}
                onChange={(e) => void persist({ start: e.target.value })}
                className="rounded-lg border border-border bg-bg px-2.5 py-1.5 text-text"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted">{isBn ? 'শেষ' : 'End'}</span>
              <input
                type="time"
                value={prefs.end}
                disabled={saving}
                onChange={(e) => void persist({ end: e.target.value })}
                className="rounded-lg border border-border bg-bg px-2.5 py-1.5 text-text"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted">{isBn ? 'সময় অঞ্চল' : 'Timezone'}</span>
              <select
                value={prefs.timezone}
                disabled={saving}
                onChange={(e) => void persist({ timezone: e.target.value })}
                className="rounded-lg border border-border bg-bg px-2.5 py-1.5 text-text"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-medium text-muted">
              {isBn ? 'পুশ সারাংশ মোড' : 'Delivery cadence'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {DIGEST_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={saving}
                  onClick={() => void persist({ digestMode: opt.value })}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    prefs.digestMode === opt.value
                      ? 'bg-primary text-on-primary'
                      : 'border border-border bg-bg text-text hover:bg-surface-2'
                  }`}
                >
                  {isBn ? opt.bn : opt.en}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.bypassOrderAlarm}
                disabled={saving}
                onChange={(e) => void persist({ bypassOrderAlarm: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
              <BellRing className="h-3.5 w-3.5 text-danger-text" aria-hidden="true" />
              <span>
                {isBn ? 'নতুন অর্ডার অ্যালার্ম সবসময় বাজবে' : 'Always ring vendor order alarms'}
              </span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.bypassSecurity}
                disabled={saving}
                onChange={(e) => void persist({ bypassSecurity: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
              <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>
                {isBn ? 'নিরাপত্তা সতর্কতা সবসময় আসবে' : 'Always deliver security alerts'}
              </span>
            </label>
          </div>

          {statusMsg ? <p className="text-[11px] text-muted">{statusMsg}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
export default QuietHoursCard;
