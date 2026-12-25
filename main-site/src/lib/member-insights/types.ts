export type InsightLanguage = 'en' | 'bn';

export interface LocalizedText {
  en: string;
  bn: string;
}

export type MiniAiCondition =
  | 'always'
  | 'no_activity_today'
  | 'streak_at_risk'
  | 'learning_idle'
  | 'community_idle'
  | 'profile_incomplete';

export interface MiniAiSuggestion {
  key: string;
  condition: MiniAiCondition;
  title: LocalizedText;
  body: LocalizedText;
  url: string;
}

export interface MemberInsights {
  timezone: string;
  timezoneSource: 'device' | 'manual' | 'fallback';
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  lastActiveDate: string | null;
  /** Distinct active local dates for the last 30 days, ISO YYYY-MM-DD. */
  activeDates: string[];
  reminderEnabled: boolean;
  reminderTime: string;
  miniAiEnabled: boolean;
  suggestions: MiniAiSuggestion[];
}

export interface ReminderPreferences {
  reminderEnabled: boolean;
  reminderTime: string;
  miniAiEnabled: boolean;
}

const CONDITIONS = new Set<MiniAiCondition>([
  'always',
  'no_activity_today',
  'streak_at_risk',
  'learning_idle',
  'community_idle',
  'profile_incomplete',
]);

function objectOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function count(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function localizedText(value: unknown, language: InsightLanguage): string {
  if (typeof value === 'string') return value;
  const raw = objectOf(value);
  return text(raw[language], text(raw.en, text(raw.bn)));
}

function localized(value: unknown): LocalizedText {
  const raw = objectOf(value);
  return {
    en: text(raw['en'], text(value)),
    bn: text(raw['bn'], text(raw['en'], text(value))),
  };
}

const INTERNAL_PATH_ORIGIN = 'https://internal.invalid';
// Control characters are deliberately rejected in untrusted link destinations.
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARACTERS = /[\\\s\u0000-\u001f\u007f]/;

function fullyDecodedPath(path: string): string | null {
  let decoded = path;
  for (let round = 0; round < 4; round += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return decoded;
      decoded = next;
    } catch {
      return null;
    }
  }
  return null;
}

export function safeInternalPath(value: unknown, fallback = '/streak'): string {
  if (typeof value !== 'string') return fallback;
  const path = value.trim();
  if (
    path.length === 0 ||
    path.length > 300 ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    UNSAFE_PATH_CHARACTERS.test(path)
  ) {
    return fallback;
  }
  const rawPath = path.split(/[?#]/, 1)[0] ?? '';
  const decodedPath = fullyDecodedPath(rawPath);
  const rawSlashes = rawPath.split('/').length - 1;
  if (
    decodedPath === null ||
    decodedPath.split('/').length - 1 !== rawSlashes ||
    !decodedPath.startsWith('/') ||
    decodedPath.startsWith('//') ||
    decodedPath.includes('//') ||
    decodedPath.includes('..') ||
    decodedPath.includes('/./') ||
    decodedPath.endsWith('/.') ||
    decodedPath.includes('?') ||
    decodedPath.includes('#') ||
    UNSAFE_PATH_CHARACTERS.test(decodedPath)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(decodedPath, INTERNAL_PATH_ORIGIN);
    if (
      parsed.origin !== INTERNAL_PATH_ORIGIN ||
      parsed.search.length > 0 ||
      parsed.hash.length > 0 ||
      decodeURIComponent(parsed.pathname) !== decodedPath
    ) {
      return fallback;
    }
  } catch {
    return fallback;
  }
  return path;
}

/** Coerces the JSON RPC envelope without trusting a malformed deployment response. */
export function parseMemberInsights(value: unknown): MemberInsights | null {
  const envelope: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  const raw = objectOf(envelope);
  if (Object.keys(raw).length === 0) return null;
  const miniAiEnabled = booleanValue(raw['mini_ai_enabled'], true);
  const suggestions =
    miniAiEnabled && Array.isArray(raw['suggestions'])
      ? raw['suggestions'].slice(0, 3).flatMap((entry): MiniAiSuggestion[] => {
          const item = objectOf(entry);
          if (Object.keys(item).length === 0) return [];
          const condition = text(item['condition']) as MiniAiCondition;
          return [
            {
              key: text(item['key'], 'guidance'),
              condition: CONDITIONS.has(condition) ? condition : 'always',
              title: localized(item['title']),
              body: localized(item['body']),
              url: safeInternalPath(item['url'], '/'),
            },
          ];
        })
      : [];
  const source = text(raw['timezone_source'], 'fallback');
  return {
    timezone: text(raw['timezone'], 'Asia/Dhaka') || 'Asia/Dhaka',
    timezoneSource:
      source === 'device' || source === 'manual' || source === 'fallback' ? source : 'fallback',
    currentStreak: count(raw['current_streak']),
    longestStreak: count(raw['longest_streak']),
    activeToday: booleanValue(raw['active_today'], false),
    lastActiveDate: typeof raw['last_active_date'] === 'string' ? raw['last_active_date'] : null,
    activeDates: Array.isArray(raw['active_dates'])
      ? raw['active_dates']
          .filter(
            (date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date),
          )
          .slice(0, 30)
      : [],
    reminderEnabled: booleanValue(raw['reminder_enabled'], true),
    reminderTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(text(raw['reminder_time']))
      ? text(raw['reminder_time'])
      : '09:00',
    miniAiEnabled,
    suggestions,
  };
}

export function detectDeviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dhaka';
  } catch {
    return 'Asia/Dhaka';
  }
}

export function localDateKey(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}
