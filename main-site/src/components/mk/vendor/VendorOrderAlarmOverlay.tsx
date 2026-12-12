import { BellOff, BellRing, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  armVendorOrderAlarm,
  disarmVendorOrderAlarm,
  silenceVendorOrderAlarm,
  startVendorOrderAlarm,
  useOrderAlarmStore,
} from '@/lib/mk/order-alarm';

/**
 * Compact control strip rendered in `VendorConsolePage` allowing vendors to
 * arm/disarm continuous WAV audio alerts (`bsdc-order-alert-loop.wav`) with
 * one tap (satisfying browser autoplay policies) and run a quick audio test.
 */
export function VendorOrderAlarmToggle() {
  const { i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const armed = useOrderAlarmStore((s) => s.armed);
  const ringing = useOrderAlarmStore((s) => s.ringing);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface/90 px-3 py-2 text-xs text-text shadow-sm backdrop-blur-md">
      <button
        type="button"
        onClick={() => {
          if (armed) disarmVendorOrderAlarm();
          else void armVendorOrderAlarm();
        }}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold transition ${
          armed
            ? 'bg-primary text-on-primary shadow-sm'
            : 'border border-border bg-bg text-text hover:bg-surface-2'
        }`}
        aria-pressed={armed}
      >
        {armed ? (
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {armed
          ? isBn
            ? 'অর্ডার অ্যালার্ম চালু'
            : 'Order alarm armed'
          : isBn
            ? 'অর্ডার অ্যালার্ম চালু করুন'
            : 'Arm order alarm'}
      </button>

      {ringing ? (
        <button
          type="button"
          onClick={() => silenceVendorOrderAlarm()}
          className="inline-flex items-center gap-1 rounded-lg bg-danger px-2.5 py-1.5 font-semibold text-on-danger shadow-sm"
        >
          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn ? 'বন্ধ করুন' : 'Silence'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            startVendorOrderAlarm(
              'test',
              isBn ? 'পরীক্ষামূলক অর্ডার অ্যালার্ম' : 'Test order alarm',
            );
          }}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 font-medium text-muted transition hover:bg-surface-2 hover:text-text"
        >
          <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn ? 'পরীক্ষা' : 'Test sound'}
        </button>
      )}
    </div>
  );
}

/**
 * Full-width pulsing 3D alert overlay displayed whenever a vendor order alarm
 * is actively ringing (synced across all open browser tabs via BroadcastChannel).
 */
export function VendorOrderAlarmOverlay() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const isBn = i18n.language === 'bn';
  const ringing = useOrderAlarmStore((s) => s.ringing);
  const summary = useOrderAlarmStore((s) => s.summary);
  const isAudioLeader = useOrderAlarmStore((s) => s.isAudioLeader);

  if (!ringing) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-label={isBn ? 'নতুন অর্ডার এসেছে' : 'Incoming vendor order alarm'}
      className="fixed inset-x-3 bottom-20 z-[70] mx-auto max-w-lg rounded-2xl border-2 border-danger bg-surface/95 p-4 text-text shadow-2xl backdrop-blur-xl sm:bottom-6"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-danger text-on-danger shadow-md">
          <BellRing className="h-6 w-6 animate-bounce" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-danger-text">
            {isBn ? 'নতুন অর্ডার এসেছে!' : 'New Vendor Order Arrived!'}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {summary ||
              (isBn
                ? 'গ্রাহকের অর্ডার নিশ্চিত করতে ভেন্ডর কনসোল খুলুন।'
                : 'Open Vendor Console to review and confirm this order.')}
          </p>
          {!isAudioLeader ? (
            <p className="mt-1 text-[11px] text-muted">
              {isBn
                ? 'অন্য ট্যাবে অ্যালার্ম বাজছে — এখানে বন্ধ করলে সব ট্যাবে বন্ধ হবে।'
                : 'Audio ringing in another tab — silencing stops all tabs.'}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                silenceVendorOrderAlarm();
                void navigate('/vendor/console');
              }}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary shadow-sm transition hover:bg-primary-hover"
            >
              {isBn ? 'অর্ডার দেখুন ও নিশ্চিত করুন' : 'View & confirm order'}
            </button>
            <button
              type="button"
              onClick={() => silenceVendorOrderAlarm()}
              className="inline-flex items-center gap-1 rounded-lg border border-danger/40 bg-danger-soft px-3 py-1.5 text-xs font-semibold text-danger-text transition hover:bg-danger/20"
            >
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? 'অ্যালার্ম বন্ধ করুন' : 'Silence'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
export default VendorOrderAlarmOverlay;
