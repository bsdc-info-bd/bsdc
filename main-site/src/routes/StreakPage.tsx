import { useQueryClient } from '@tanstack/react-query';
import { Check, Flame, Globe2, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SuggestionCards } from '@/components/member-insights/SuggestionCards';
import { Seo } from '@/components/seo/Seo';
import { Alert, Button, Card, EmptyState, PageSkeleton } from '@/design-system';
import { useDeviceTimezoneSync, useMemberInsights } from '@/hooks/use-member-insights';
import { saveReminderPreferences } from '@/lib/member-insights/repository';
import {
  detectDeviceTimezone,
  localDateKey,
  type InsightLanguage,
  type ReminderPreferences,
} from '@/lib/member-insights/types';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

const DEFAULT_PREFERENCES: ReminderPreferences = {
  reminderEnabled: true,
  reminderTime: '09:00',
  miniAiEnabled: true,
};

function dateLabel(key: string, language: InsightLanguage, timezone: string): string {
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${key}T12:00:00Z`));
}

function longDate(key: string, language: InsightLanguage): string {
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${key}T00:00:00Z`));
}

/** A member-owned daily activity calendar and reminder preference panel. */
export default function StreakPage() {
  const { t, i18n } = useTranslation();
  const language: InsightLanguage = i18n.language === 'en' ? 'en' : 'bn';
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const uid = useAuthStore((state) => state.user?.uid);
  const queryClient = useQueryClient();
  const insightsQuery = useMemberInsights();
  useDeviceTimezoneSync();
  const insights = insightsQuery.data ?? null;
  const deviceTimezone = useMemo(() => detectDeviceTimezone(), []);
  const timezone = insights?.timezone ?? deviceTimezone;
  const [preferences, setPreferences] = useState<ReminderPreferences>(DEFAULT_PREFERENCES);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'error'>('idle');

  useEffect(() => {
    if (!insights) return;
    setPreferences({
      reminderEnabled: insights.reminderEnabled,
      reminderTime: insights.reminderTime,
      miniAiEnabled: insights.miniAiEnabled,
    });
  }, [insights]);

  const activeDates = useMemo(() => new Set(insights?.activeDates ?? []), [insights?.activeDates]);
  const week = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const date = new Date(Date.now() - (6 - index) * 86_400_000);
        const key = localDateKey(date, timezone);
        return { key, active: activeDates.has(key) };
      }),
    [activeDates, timezone],
  );

  async function savePreferences(): Promise<void> {
    setSaving(true);
    setSaveState('idle');
    try {
      await saveReminderPreferences(preferences);
      if (uid) await queryClient.invalidateQueries({ queryKey: ['member-insights', uid] });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    } finally {
      setSaving(false);
    }
  }

  const title = `${t('streak.title')} — ${t('common.brand')}`;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <Seo title={title} description={t('streak.metaDescription')} path={ROUTES.streak} noindex />
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-green-700/20 bg-green-700/5 px-3 py-1 text-xs font-semibold text-green-800">
            <Flame size={14} aria-hidden="true" />
            {t('streak.localOnly')}
          </p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('streak.title')}</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">{t('streak.subtitle')}</p>
        </div>
        <Link
          to={ROUTES.miniAi}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary shadow-sm transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
        >
          <Sparkles size={17} aria-hidden="true" />
          {t('streak.openMiniAi')}
        </Link>
      </header>

      {!signedIn ? (
        <EmptyState
          icon={<Flame size={26} />}
          title={t('streak.title')}
          description={t('streak.signIn')}
        />
      ) : insightsQuery.isPending ? (
        <PageSkeleton label={t('common.loading')} />
      ) : insightsQuery.isError ? (
        <Alert tone="danger" title={t('streak.loadError')}>
          <Button variant="outline" size="sm" onClick={() => void insightsQuery.refetch()}>
            {t('streak.retry')}
          </Button>
        </Alert>
      ) : insights ? (
        <div className="space-y-6">
          <section aria-label={t('streak.title')} className="grid gap-3 sm:grid-cols-3">
            <Card className="bg-primary text-on-primary">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{t('streak.current')}</p>
                  <p className="mt-2 text-4xl font-bold tabular-nums">
                    {new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en-US').format(
                      insights.currentStreak,
                    )}
                  </p>
                  <p className="mt-1 text-xs">{t('streak.days')}</p>
                </div>
                <Flame size={34} aria-hidden="true" />
              </div>
            </Card>
            <Card>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-muted">{t('streak.longest')}</p>
                  <p className="mt-2 text-3xl font-bold tabular-nums">{insights.longestStreak}</p>
                  <p className="mt-1 text-xs text-muted">{t('streak.days')}</p>
                </div>
                <Trophy size={30} aria-hidden="true" className="text-green-700" />
              </div>
            </Card>
            <Card>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-muted">
                    {insights.activeToday ? t('streak.activeToday') : t('streak.notActiveToday')}
                  </p>
                  <p className="mt-2 text-sm font-semibold text-green-800">
                    {insights.lastActiveDate
                      ? t('streak.lastActive', {
                          date: longDate(insights.lastActiveDate, language),
                        })
                      : t('streak.empty')}
                  </p>
                </div>
                <span
                  className={`inline-flex size-11 items-center justify-center rounded-full ${insights.activeToday ? 'bg-green-700 text-white' : 'bg-surface-2 text-green-700'}`}
                >
                  <Check size={22} aria-hidden="true" />
                </span>
              </div>
            </Card>
          </section>

          <Card as="section" aria-labelledby="streak-week-title">
            <div className="mb-4">
              <h2 id="streak-week-title" className="text-lg font-semibold">
                {t('streak.weekTitle')}
              </h2>
              <p className="mt-1 text-sm text-muted">{t('streak.weekSubtitle')}</p>
            </div>
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-7">
              {week.map((day) => (
                <li key={day.key}>
                  <time
                    dateTime={day.key}
                    className={`flex min-h-24 flex-col items-center justify-center rounded-xl border px-2 py-3 text-center transition ${day.active ? 'border-green-700 bg-green-700 text-white shadow-sm' : 'border-border bg-surface text-muted'}`}
                    aria-label={`${dayLabelForA11y(day.key, language, timezone)}: ${day.active ? t('streak.active') : t('streak.inactive')}`}
                  >
                    <span className="text-xs font-semibold">
                      {dateLabel(day.key, language, timezone).split(' ').slice(0, 2).join(' ')}
                    </span>
                    <span className="mt-2 text-lg font-bold tabular-nums">{day.key.slice(-2)}</span>
                    <span className="mt-1 text-2xs">
                      {day.active ? t('streak.active') : t('streak.inactive')}
                    </span>
                  </time>
                </li>
              ))}
            </ol>
          </Card>

          <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
            <Card as="section" aria-labelledby="reminder-title">
              <div className="mb-4 flex items-start gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-green-700/10 text-green-800">
                  <Globe2 size={20} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="reminder-title" className="text-lg font-semibold">
                    {t('streak.reminderTitle')}
                  </h2>
                  <p className="mt-1 text-sm leading-6 text-muted">{t('streak.reminderBody')}</p>
                </div>
              </div>
              <div className="space-y-4">
                <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3">
                  <span className="text-sm font-medium">{t('streak.reminderEnabled')}</span>
                  <input
                    type="checkbox"
                    className="size-5 accent-green-700"
                    checked={preferences.reminderEnabled}
                    onChange={(event) => {
                      setPreferences((current) => ({
                        ...current,
                        reminderEnabled: event.target.checked,
                      }));
                      setSaveState('idle');
                    }}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium">
                    {t('streak.reminderTime')}
                  </span>
                  <input
                    type="time"
                    required
                    value={preferences.reminderTime}
                    onChange={(event) => {
                      setPreferences((current) => ({
                        ...current,
                        reminderTime: event.target.value,
                      }));
                      setSaveState('idle');
                    }}
                    className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                  />
                </label>
                <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3">
                  <span className="text-sm font-medium">{t('miniAi.title')}</span>
                  <input
                    type="checkbox"
                    className="size-5 accent-green-700"
                    checked={preferences.miniAiEnabled}
                    onChange={(event) => {
                      setPreferences((current) => ({
                        ...current,
                        miniAiEnabled: event.target.checked,
                      }));
                      setSaveState('idle');
                    }}
                  />
                </label>
                <div className="rounded-xl bg-surface-2 p-3 text-sm">
                  <p className="font-medium">
                    {t('streak.timezone')}: {timezone}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted">{t('streak.timezoneHint')}</p>
                </div>
                <Button block loading={saving} onClick={() => void savePreferences()}>
                  {t('streak.save')}
                </Button>
                {saveState === 'saved' ? (
                  <p role="status" className="text-sm font-medium text-green-800">
                    {t('streak.saved')}
                  </p>
                ) : null}
                {saveState === 'error' ? (
                  <p role="alert" className="text-sm font-medium text-danger-text">
                    {t('streak.saveError')}
                  </p>
                ) : null}
              </div>
            </Card>

            <Card as="section" className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-green-700/10 text-green-800">
                  <ShieldCheck size={20} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold">{t('miniAi.title')}</h2>
                  <p className="mt-1 text-sm leading-6 text-muted">{t('streak.miniAiBody')}</p>
                </div>
              </div>
              <p className="text-xs leading-5 text-muted">{t('miniAi.localDescription')}</p>
              <Link
                to={ROUTES.miniAi}
                className="mt-auto inline-flex items-center gap-2 text-sm font-semibold text-green-700 underline underline-offset-4"
              >
                {t('streak.openMiniAi')}
              </Link>
            </Card>
          </div>

          <SuggestionCards
            insights={insights}
            language={language}
            title={t('miniAi.guidanceTitle')}
          />
        </div>
      ) : null}
    </div>
  );
}

function dayLabelForA11y(key: string, language: InsightLanguage, timezone: string): string {
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${key}T12:00:00Z`));
}
