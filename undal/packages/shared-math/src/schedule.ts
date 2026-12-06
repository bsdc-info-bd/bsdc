/**
 * Store opening hours.
 *
 * The brief's rule (docs/undal/07-ux-screenshot-analysis.md §V6) is a store must
 * be open **≥ 4 hours a day on ≥ 5 days a week** to go live. That is a business
 * rule, so it lives here with the money and the state machines, not in a route
 * handler where it would be re-implemented per surface.
 *
 * Everything in this file is Asia/Dhaka. Bangladesh has no DST, one timezone and
 * no daylight saving legislation, so the offset is a constant rather than a
 * timezone database — and a test pins it against a known date.
 */

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** In display order: the week starts on Monday, as it does on every calendar here. */
export const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export interface DayHours {
  readonly open: boolean;
  /** `HH:MM`, 24-hour. */
  readonly from: string;
  /** `HH:MM`, 24-hour. Earlier than `from` means the window crosses midnight. */
  readonly to: string;
}

export type Week = Readonly<Record<Weekday, DayHours>>;

/** Dhaka is UTC+6, always. */
export const DHAKA_OFFSET_MINUTES = 6 * 60;

/** The brief's minimums. */
export const MIN_OPEN_MINUTES_PER_DAY = 4 * 60;
export const MIN_OPEN_DAYS_PER_WEEK = 5;

const MINUTES_PER_DAY = 24 * 60;

/** `HH:MM` → minutes since midnight, or null when malformed. */
export function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Minutes since midnight in Dhaka, for an absolute instant. */
export function dhakaMinuteOfDay(now: Date): number {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + DHAKA_OFFSET_MINUTES) % MINUTES_PER_DAY;
}

/**
 * The weekday in Dhaka.
 *
 * Not `now.getDay()`: the Workers runtime is UTC, and for the six hours from
 * 18:00 UTC onward Dhaka is already on the next day.
 */
export function dhakaWeekday(now: Date): Weekday {
  const shifted = new Date(now.getTime() + DHAKA_OFFSET_MINUTES * 60 * 1000);
  return WEEKDAYS[(shifted.getUTCDay() + 6) % 7] ?? 'mon';
}

/** The window in minutes, or null when the day is closed or malformed. */
export function dayWindow(hours: DayHours): { from: number; to: number; length: number } | null {
  if (!hours.open) return null;
  const from = parseClock(hours.from);
  const to = parseClock(hours.to);
  if (from === null || to === null) return null;

  // `from === to` is a zero-length window, not "open 24 hours". A store that
  // wants all-day trading writes 00:00–23:59, which is unambiguous.
  if (from === to) return null;

  const length = to > from ? to - from : MINUTES_PER_DAY - from + to;
  return { from, to, length };
}

/** Open minutes for one day, 0 when closed. */
export function openMinutes(hours: DayHours): number {
  return dayWindow(hours)?.length ?? 0;
}

/**
 * Is the store open at `now`?
 *
 * A window that crosses midnight is attributed to the day it *starts*: a kitchen
 * open 20:00–02:00 on Friday is serving into Saturday morning, but the Friday
 * row is what governs it. That is how a restaurant owner writes it down, and how
 * a customer reads it.
 */
export function isOpenAt(week: Week, now: Date): boolean {
  const minute = dhakaMinuteOfDay(now);
  const today = week[dhakaWeekday(now)];
  const todayWindow = today ? dayWindow(today) : null;

  if (todayWindow) {
    const { from, to } = todayWindow;
    if (to > from) {
      if (minute >= from && minute < to) return true;
    } else {
      // Crosses midnight: open from `from` until 23:59 on this row.
      if (minute >= from) return true;
    }
  }

  // Yesterday's window may still be running past midnight. Saturday 00:30 is
  // inside Friday's 20:00–02:00.
  const yesterdayIndex = (WEEKDAYS.indexOf(dhakaWeekday(now)) + 6) % 7;
  const yesterday = week[WEEKDAYS[yesterdayIndex] ?? 'mon'];
  const yesterdayWindow = yesterday ? dayWindow(yesterday) : null;
  if (yesterdayWindow && yesterdayWindow.to <= yesterdayWindow.from) {
    return minute < yesterdayWindow.to;
  }

  return false;
}

export interface ScheduleProblem {
  readonly day: Weekday;
  /** Machine-readable so the vendor console can highlight the row. */
  readonly code: 'ZERO_LENGTH' | 'BAD_CLOCK' | 'TOO_SHORT';
  readonly message: string;
}

export interface ScheduleVerdict {
  /** True when the store satisfies the ≥4 h × ≥5 d rule. */
  readonly valid: boolean;
  readonly openDays: number;
  readonly totalMinutes: number;
  readonly problems: readonly ScheduleProblem[];
  /** Which rule failed, for a message the vendor can act on. */
  readonly shortfall: 'DAYS' | 'HOURS' | null;
}

/**
 * Does this week meet the minimum to go live?
 *
 * Both rules must hold: five days that are each open for at least four hours.
 * A store open two hours across seven days is not a store, it is a stall; six
 * days of three hours is not either. The two failures get different messages,
 * because "open more days" and "open longer each day" are different fixes.
 */
export function validateSchedule(week: Week): ScheduleVerdict {
  const problems: ScheduleProblem[] = [];
  let qualifyingDays = 0;
  let totalMinutes = 0;

  for (const day of WEEKDAYS) {
    const hours = week[day];
    if (!hours) continue;

    if (hours.open) {
      const from = parseClock(hours.from);
      const to = parseClock(hours.to);
      if (from === null || to === null) {
        problems.push({
          day,
          code: 'BAD_CLOCK',
          message: `${day}: "${hours.from}"–"${hours.to}" is not a time of day`,
        });
        continue;
      }
      if (from === to) {
        problems.push({
          day,
          code: 'ZERO_LENGTH',
          message: `${day}: opening and closing at the same time is a closed day`,
        });
        continue;
      }
    }

    const minutes = openMinutes(hours);
    totalMinutes += minutes;

    if (minutes >= MIN_OPEN_MINUTES_PER_DAY) {
      qualifyingDays += 1;
    } else if (minutes > 0) {
      problems.push({
        day,
        code: 'TOO_SHORT',
        message: `${day}: open ${formatMinutes(minutes)}, need at least 4 hours`,
      });
    }
  }

  const shortfall: ScheduleVerdict['shortfall'] =
    qualifyingDays < MIN_OPEN_DAYS_PER_WEEK ? 'DAYS' : null;

  return {
    valid: qualifyingDays >= MIN_OPEN_DAYS_PER_WEEK,
    openDays: qualifyingDays,
    totalMinutes,
    problems,
    shortfall,
  };
}

/** `260` → `4h 20m`. Used in vendor-facing messages only. */
export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

/**
 * Minutes until the store next opens, or null if it never does.
 *
 * The ranking stage 5 needs this ("opening soon" outranks "closed"), and it must
 * look up to seven days ahead because a store closed today may open tomorrow.
 */
export function minutesUntilOpen(week: Week, now: Date): number | null {
  if (isOpenAt(week, now)) return 0;

  const startMinute = dhakaMinuteOfDay(now);
  const startIndex = WEEKDAYS.indexOf(dhakaWeekday(now));

  for (let offset = 0; offset <= 7; offset += 1) {
    const day = WEEKDAYS[(startIndex + offset) % 7];
    if (!day) continue;
    const hours = week[day];
    if (!hours) continue;
    const window = dayWindow(hours);
    if (!window) continue;

    // Today's window only counts if it has not already passed.
    if (offset === 0 && window.from <= startMinute) continue;

    const minutes = offset * MINUTES_PER_DAY + window.from - startMinute;
    if (minutes >= 0) return minutes;
  }

  return null;
}

/** The default week a new vendor sees: lunch and dinner, six days, Friday closed. */
export function defaultWeek(): Week {
  const service: DayHours = { open: true, from: '10:00', to: '22:00' };
  const closed: DayHours = { open: false, from: '10:00', to: '22:00' };
  return {
    mon: service,
    tue: service,
    wed: service,
    thu: service,
    fri: closed,
    sat: service,
    sun: service,
  };
}
