import { describe, expect, it } from 'vitest';
import {
  DHAKA_OFFSET_MINUTES,
  WEEKDAYS,
  dayWindow,
  defaultWeek,
  dhakaMinuteOfDay,
  dhakaWeekday,
  formatMinutes,
  isOpenAt,
  minutesUntilOpen,
  openMinutes,
  parseClock,
  validateSchedule,
  type DayHours,
  type Week,
} from '../src/schedule.js';

const day = (from: string, to: string, open = true): DayHours => ({ open, from, to });

const closed = (from = '10:00', to = '22:00'): DayHours => ({ open: false, from, to });

/** A week with the same hours every day. */
const week = (hours: DayHours): Week => ({
  mon: hours,
  tue: hours,
  wed: hours,
  thu: hours,
  fri: hours,
  sat: hours,
  sun: hours,
});

/** A UTC instant that is `hour:minute` in Dhaka (UTC+6). */
const dhaka = (iso: string): Date => new Date(iso);

describe('parseClock', () => {
  it('reads a 24-hour time', () => {
    expect(parseClock('00:00')).toBe(0);
    expect(parseClock('09:30')).toBe(570);
    expect(parseClock('23:59')).toBe(1439);
    expect(parseClock('9:05')).toBe(545);
  });

  it('rejects anything that is not a time of day', () => {
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('09:60')).toBeNull();
    expect(parseClock('9')).toBeNull();
    expect(parseClock('9pm')).toBeNull();
    expect(parseClock('')).toBeNull();
    expect(parseClock('-1:00')).toBeNull();
  });
});

describe('Dhaka time', () => {
  it('uses a fixed +6 offset, which is correct because Bangladesh has no DST', () => {
    expect(DHAKA_OFFSET_MINUTES).toBe(360);
  });

  it('computes the minute of the day in Dhaka, not UTC', () => {
    // 2026-12-04T00:00Z is 06:00 in Dhaka.
    expect(dhakaMinuteOfDay(new Date('2026-12-04T00:00:00Z'))).toBe(360);
    // 18:30Z is 00:30 the next day in Dhaka.
    expect(dhakaMinuteOfDay(new Date('2026-12-03T18:30:00Z'))).toBe(30);
  });

  it('gets the weekday right in the six hours a UTC clock gets wrong', () => {
    // 2026-12-04 01:00 Dhaka == 2026-12-03 19:00 UTC (Thursday).
    const instant = new Date('2026-12-03T19:00:00Z');
    expect(instant.getUTCDay()).toBe(4); // Thursday
    expect(dhakaWeekday(instant)).toBe('fri');
  });

  it('rolls the weekday at Dhaka midnight', () => {
    expect(dhakaWeekday(new Date('2026-12-05T17:59:00Z'))).toBe('sat'); // 23:59 Sat
    expect(dhakaWeekday(new Date('2026-12-05T18:01:00Z'))).toBe('sun'); // 00:01 Sun
  });

  it('starts the week on Monday', () => {
    expect(WEEKDAYS).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  });
});

describe('dayWindow', () => {
  it('measures a same-day window', () => {
    expect(dayWindow(day('10:00', '22:00'))).toEqual({ from: 600, to: 1320, length: 720 });
  });

  it('measures a window that crosses midnight', () => {
    expect(dayWindow(day('20:00', '02:00'))).toEqual({ from: 1200, to: 120, length: 360 });
  });

  it('treats a zero-length window as closed, not as 24 hours', () => {
    expect(dayWindow(day('00:00', '00:00'))).toBeNull();
    expect(dayWindow(closed())).toBeNull();
  });

  it('treats a malformed time as closed', () => {
    expect(dayWindow(day('25:00', '22:00'))).toBeNull();
  });

  it('handles 00:00–23:59 as a full day', () => {
    expect(openMinutes(day('00:00', '23:59'))).toBe(1439);
  });
});

describe('isOpenAt', () => {
  const daytime = week(day('09:00', '22:00'));

  it('is open inside the window and closed outside it', () => {
    expect(isOpenAt(daytime, dhaka('2026-12-04T12:00:00+06:00'))).toBe(true);
    expect(isOpenAt(daytime, dhaka('2026-12-04T08:59:00+06:00'))).toBe(false);
    expect(isOpenAt(daytime, dhaka('2026-12-04T22:00:00+06:00'))).toBe(false);
    expect(isOpenAt(daytime, dhaka('2026-12-04T21:59:00+06:00'))).toBe(true);
  });

  it('honours the Dhaka weekday, not the device clock', () => {
    // Friday is closed in the default week; 01:00 Friday Dhaka is still
    // Thursday in UTC.
    const fridayNight = new Date('2026-12-03T19:00:00Z'); // 01:00 Fri Dhaka
    expect(isOpenAt(defaultWeek(), fridayNight)).toBe(false);
  });

  describe('a window that crosses midnight', () => {
    // A late kitchen: open 20:00–02:00 every day except Friday.
    const late: Week = {
      mon: day('20:00', '02:00'),
      tue: day('20:00', '02:00'),
      wed: day('20:00', '02:00'),
      thu: day('20:00', '02:00'),
      fri: closed(),
      sat: day('20:00', '02:00'),
      sun: day('20:00', '02:00'),
    };

    it('is open late on its own day', () => {
      expect(isOpenAt(late, dhaka('2026-12-07T23:00:00+06:00'))).toBe(true); // Monday
    });

    it('is still open after midnight, carried by the previous day', () => {
      // Saturday 01:00 belongs to Friday's window — and Friday is closed here.
      expect(isOpenAt(late, dhaka('2026-12-05T01:00:00+06:00'))).toBe(false);
      // Monday 01:00 belongs to Sunday's window, which is open.
      expect(isOpenAt(late, dhaka('2026-12-07T01:00:00+06:00'))).toBe(true);
    });

    it('closes exactly at the end minute', () => {
      expect(isOpenAt(late, dhaka('2026-12-07T02:00:00+06:00'))).toBe(false);
      expect(isOpenAt(late, dhaka('2026-12-07T01:59:00+06:00'))).toBe(true);
    });

    it('is closed in the afternoon', () => {
      expect(isOpenAt(late, dhaka('2026-12-07T15:00:00+06:00'))).toBe(false);
    });
  });

  it('a closed day is closed even with hours filled in', () => {
    expect(isOpenAt(week(closed('09:00', '22:00')), dhaka('2026-12-04T12:00:00+06:00'))).toBe(false);
  });
});

describe('validateSchedule — the ≥4 h × ≥5 d rule', () => {
  it('accepts a normal week', () => {
    const verdict = validateSchedule(week(day('10:00', '22:00')));
    expect(verdict.valid).toBe(true);
    expect(verdict.openDays).toBe(7);
    expect(verdict.shortfall).toBeNull();
  });

  it('accepts exactly five qualifying days', () => {
    const five: Week = {
      mon: day('10:00', '22:00'),
      tue: day('10:00', '22:00'),
      wed: day('10:00', '22:00'),
      thu: day('10:00', '22:00'),
      fri: closed(),
      sat: day('10:00', '22:00'),
      sun: closed(),
    };
    const verdict = validateSchedule(five);
    expect(verdict.valid).toBe(true);
    expect(verdict.openDays).toBe(5);
  });

  it('rejects four days, and says which rule failed', () => {
    const four: Week = {
      mon: day('10:00', '22:00'),
      tue: day('10:00', '22:00'),
      wed: day('10:00', '22:00'),
      thu: day('10:00', '22:00'),
      fri: closed(),
      sat: closed(),
      sun: closed(),
    };
    const verdict = validateSchedule(four);
    expect(verdict.valid).toBe(false);
    expect(verdict.openDays).toBe(4);
    expect(verdict.shortfall).toBe('DAYS');
  });

  it('rejects a short day, exactly at the 4-hour boundary', () => {
    // 09:00–13:00 is exactly 4h: valid.
    expect(validateSchedule(week(day('09:00', '13:00'))).valid).toBe(true);
    // 09:00–12:59 is one minute short: not valid, and the problem names the day.
    const short = validateSchedule(week(day('09:00', '12:59')));
    expect(short.valid).toBe(false);
    expect(short.problems.some((problem) => problem.code === 'TOO_SHORT')).toBe(true);
    expect(short.problems[0]?.message).toContain('need at least 4 hours');
  });

  it('is not fooled by seven two-hour days', () => {
    // Seven open days, 2 h each. Days count, hours do not — this is a stall,
    // not a kitchen, and the rule exists to catch exactly this case.
    const verdict = validateSchedule(week(day('18:00', '20:00')));
    expect(verdict.openDays).toBe(0);
    expect(verdict.valid).toBe(false);
    expect(verdict.shortfall).toBe('DAYS');
  });

  it('counts a window that crosses midnight by its real length', () => {
    const verdict = validateSchedule(week(day('22:00', '04:00')));
    expect(verdict.openDays).toBe(7);
    expect(verdict.valid).toBe(true);
  });

  it('reports a zero-length day as a problem, not as open', () => {
    const zero: Week = {
      mon: day('00:00', '00:00'),
      tue: day('10:00', '22:00'),
      wed: day('10:00', '22:00'),
      thu: day('10:00', '22:00'),
      fri: day('10:00', '22:00'),
      sat: day('10:00', '22:00'),
      sun: day('10:00', '22:00'),
    };
    const verdict = validateSchedule(zero);
    expect(verdict.problems.some((problem) => problem.code === 'ZERO_LENGTH')).toBe(true);
    expect(verdict.openDays).toBe(6);
    expect(verdict.valid).toBe(true); // six real days still clears the bar
  });

  it('reports a malformed clock rather than silently skipping the day', () => {
    const broken: Week = { ...week(day('10:00', '22:00')), mon: day('25:00', '22:00') };
    const verdict = validateSchedule(broken);
    expect(verdict.problems.some((problem) => problem.code === 'BAD_CLOCK')).toBe(true);
    expect(verdict.openDays).toBe(6);
  });

  it('reports the total open time across the week', () => {
    const verdict = validateSchedule(week(day('10:00', '22:00')));
    expect(verdict.totalMinutes).toBe(720 * 7);
  });

  it('the default week a vendor is offered passes its own rule', () => {
    expect(validateSchedule(defaultWeek()).valid).toBe(true);
  });
});

describe('minutesUntilOpen', () => {
  it('is zero when already open', () => {
    expect(minutesUntilOpen(week(day('09:00', '22:00')), dhaka('2026-12-04T12:00:00+06:00'))).toBe(0);
  });

  it('counts forward to today\u2019s opening', () => {
    expect(minutesUntilOpen(week(day('09:00', '22:00')), dhaka('2026-12-04T07:30:00+06:00'))).toBe(90);
  });

  it('skips to tomorrow once today has closed', () => {
    // Friday 23:00, opens Saturday 09:00 = 10 hours.
    const fridayLate = dhaka('2026-12-04T23:00:00+06:00');
    expect(minutesUntilOpen(week(day('09:00', '22:00')), fridayLate)).toBe(10 * 60);
  });

  it('returns null for a store that is never open', () => {
    expect(minutesUntilOpen(week(closed()), dhaka('2026-12-04T12:00:00+06:00'))).toBeNull();
  });

  it('finds a store that only opens one day a week', () => {
    const mondayOnly: Week = {
      mon: day('10:00', '22:00'),
      tue: closed(),
      wed: closed(),
      thu: closed(),
      fri: closed(),
      sat: closed(),
      sun: closed(),
    };
    // Wednesday 12:00 → next Monday 10:00 is 5 days minus 2 hours.
    const wednesday = dhaka('2026-12-09T12:00:00+06:00');
    const minutes = minutesUntilOpen(mondayOnly, wednesday);
    expect(minutes).toBe(4 * 24 * 60 + 22 * 60);
  });
});

describe('formatMinutes', () => {
  it('formats the three shapes', () => {
    expect(formatMinutes(260)).toBe('4h 20m');
    expect(formatMinutes(240)).toBe('4h');
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(0)).toBe('0m');
  });
});
