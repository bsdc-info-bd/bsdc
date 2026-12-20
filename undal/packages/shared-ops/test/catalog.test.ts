import { describe, expect, it } from 'vitest';
import { haversineKm, isOpenAt, parseSchedule } from '@undal/shared-ops/catalog';

const day = (from: string, to: string, open = true) => ({ open, from, to });
const week = (hours = day('09:00', '22:00')) => ({
  mon: hours,
  tue: hours,
  wed: hours,
  thu: hours,
  fri: hours,
  sat: hours,
  sun: hours,
});

/** A UTC instant that is `hour:minute` in Dhaka (UTC+6). */
function dhaka(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 4, (hour - 6 + 24) % 24, minute));
}

describe('haversineKm', () => {
  it('is zero for the same point', () => {
    expect(haversineKm(24.8949, 91.8687, 24.8949, 91.8687)).toBe(0);
  });

  it('matches the known Dhaka → Chattogram distance to within 2%', () => {
    const km = haversineKm(23.8103, 90.4125, 22.3569, 91.7832);
    expect(km).toBeGreaterThan(210);
    expect(km).toBeLessThan(222);
  });

  it('is symmetric', () => {
    const a = haversineKm(24.89, 91.86, 24.95, 91.9);
    const b = haversineKm(24.95, 91.9, 24.89, 91.86);
    expect(Math.abs(a - b)).toBeLessThan(1e-9);
  });
});

describe('isOpenAt — Dhaka time, not the viewer timezone', () => {
  it('is open inside the window', () => {
    expect(isOpenAt(week(), 'mon', dhaka(12))).toBe(true);
  });

  it('is closed before opening and at the closing minute', () => {
    expect(isOpenAt(week(), 'mon', dhaka(8, 59))).toBe(false);
    expect(isOpenAt(week(), 'mon', dhaka(22))).toBe(false);
    expect(isOpenAt(week(), 'mon', dhaka(21, 59))).toBe(true);
  });

  it('handles a window that crosses midnight', () => {
    // A home kitchen that serves the late shift: 20:00 → 02:00.
    const late = week(day('20:00', '02:00'));
    expect(isOpenAt(late, 'mon', dhaka(23))).toBe(true);
    expect(isOpenAt(late, 'mon', dhaka(1))).toBe(true);
    expect(isOpenAt(late, 'mon', dhaka(12))).toBe(false);
    expect(isOpenAt(late, 'mon', dhaka(2))).toBe(false);
  });

  it('a closed day is closed whatever the hours say', () => {
    expect(isOpenAt(week(day('09:00', '22:00', false)), 'mon', dhaka(12))).toBe(false);
  });

  it('a zero-length window is closed, not open all day', () => {
    expect(isOpenAt(week(day('00:00', '00:00')), 'mon', dhaka(12))).toBe(false);
  });

  it('is closed when the day is missing or the schedule is garbage', () => {
    expect(isOpenAt({}, 'mon', dhaka(12))).toBe(false);
    expect(isOpenAt(null, 'mon', dhaka(12))).toBe(false);
    expect(isOpenAt('nonsense', 'mon', dhaka(12))).toBe(false);
  });

  it('uses the previous day for an overnight shift, not the current day', () => {
    const schedule = { fri: day('20:00', '02:00'), sat: day('09:00', '22:00', false) };
    expect(isOpenAt(schedule, 'sat', new Date('2026-12-04T19:30:00Z'))).toBe(true); // Saturday 01:30
    expect(isOpenAt(schedule, 'sat', new Date('2026-12-04T20:00:00Z'))).toBe(false); // 02:00
    expect(isOpenAt({ sat: day('20:00', '02:00') }, 'sat', new Date('2026-12-04T19:30:00Z'))).toBe(false);
  });

  it('never opens malformed JSON hours or crashes on missing fields', () => {
    const time = new Date('2026-12-04T06:00:00Z');
    for (const schedule of [{ fri: { open: true } }, { fri: { open: true, from: '99:00', to: '17:00' } }, { fri: { open: 'true', from: '09:00', to: '22:00' } }]) {
      expect(isOpenAt(schedule, 'fri', time)).toBe(false);
    }
  });

  it('reads the Dhaka weekday, not the device clock', () => {
    // 2026-12-04 is a Friday; at 01:00 Dhaka the UTC clock still says Thursday.
    // The caller passes the Dhaka weekday; this asserts the hour maths agrees.
    const fridayEarly = new Date('2026-12-03T19:00:00Z'); // 01:00 Friday in Dhaka
    expect(isOpenAt(week(day('00:30', '04:00')), 'fri', fridayEarly)).toBe(true);
  });
});

describe('parseSchedule', () => {
  it('fills every day, even when the row is empty', () => {
    const parsed = parseSchedule({});
    expect(Object.keys(parsed).sort()).toEqual(['fri', 'mon', 'sat', 'sun', 'thu', 'tue', 'wed']);
    for (const value of Object.values(parsed)) {
      expect(value).toEqual({ open: false, from: '09:00', to: '22:00' });
    }
  });

  it('keeps provided hours but fails closed for malformed hours', () => {
    const parsed = parseSchedule({
      mon: { open: true, from: '10:00', to: '20:00' },
      tue: { open: true, from: 12 as unknown, to: null as unknown },
    });
    expect(parsed.mon).toEqual({ open: true, from: '10:00', to: '20:00' });
    expect(parsed.tue).toEqual({ open: false, from: '09:00', to: '22:00' });
  });
});

describe('dhakaWeekday — the six hours a UTC clock gets wrong', () => {
  it('returns Friday for 01:00 Dhaka, which is still Thursday in UTC', async () => {
    const { dhakaWeekday } = await import('@undal/shared-ops/catalog');
    // 2026-12-04 01:00 Dhaka == 2026-12-03 19:00 UTC (Thursday).
    const instant = new Date('2026-12-03T19:00:00Z');
    expect(instant.getUTCDay()).toBe(4); // Thursday
    expect(dhakaWeekday(instant)).toBe('fri');
  });

  it('returns Sunday for 23:00 Dhaka on Saturday', async () => {
    const { dhakaWeekday } = await import('@undal/shared-ops/catalog');
    // 2026-12-05 23:00 Dhaka == 2026-12-05 17:00 UTC (Saturday).
    const instant = new Date('2026-12-05T17:00:00Z');
    expect(dhakaWeekday(instant)).toBe('sat');
    // and after midnight
    expect(dhakaWeekday(new Date('2026-12-05T18:30:00Z'))).toBe('sun');
  });
});
