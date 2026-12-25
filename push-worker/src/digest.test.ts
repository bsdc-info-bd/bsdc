import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DIGEST_HOUR,
  DEFAULT_DIGEST_WEEKDAY,
  digestConfigFrom,
  digestDue,
  digestGateFrom,
  fetchDigestPrefs,
  isUrgentNotification,
  localClock,
  minutesSinceLocalTime,
  quietHolds,
  type DigestPrefs,
} from './digest';
import type { Env } from './env';

function prefs(overrides: Partial<DigestPrefs> = {}): DigestPrefs {
  return {
    mode: 'daily',
    quietEnabled: false,
    quietStart: '22:00',
    quietEnd: '07:00',
    tz: 'Asia/Dhaka',
    ...overrides,
  };
}

/** 2026-12-15 is a Tuesday. 10:00 in Asia/Dhaka (UTC+6) is 04:00 UTC. */
const TUESDAY_10_DHAKA = Date.UTC(2026, 11, 15, 4, 0, 0);
const SATURDAY_10_DHAKA = Date.UTC(2026, 11, 19, 4, 0, 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('digest configuration', () => {
  it('reads DIGEST_GATE and falls back to off for anything unrecognised', () => {
    expect(digestGateFrom({ DIGEST_GATE: 'instant' } as Env)).toBe('instant');
    expect(digestGateFrom({ DIGEST_GATE: 'digest' } as Env)).toBe('digest');
    expect(digestGateFrom({ DIGEST_GATE: 'DIGEST ' } as Env)).toBe('digest');
    expect(digestGateFrom({} as Env)).toBe('off');
    expect(digestGateFrom({ DIGEST_GATE: 'hourly' } as Env)).toBe('off');
  });

  it('reads DIGEST_HOUR and DIGEST_WEEKDAY with bounds, defaulting to 08:00 and Saturday', () => {
    expect(digestConfigFrom({} as Env)).toEqual({
      hour: DEFAULT_DIGEST_HOUR,
      weekday: DEFAULT_DIGEST_WEEKDAY,
    });
    expect(digestConfigFrom({ DIGEST_HOUR: '21', DIGEST_WEEKDAY: '0' } as Env)).toEqual({
      hour: 21,
      weekday: 0,
    });
    expect(digestConfigFrom({ DIGEST_HOUR: '24', DIGEST_WEEKDAY: '7' } as Env)).toEqual({
      hour: 8,
      weekday: 5,
    });
    expect(digestConfigFrom({ DIGEST_HOUR: 'noon' } as Env).hour).toBe(8);
  });
});

describe('the member-local clock', () => {
  it('resolves a member timezone and weekday, with Monday as 0', () => {
    const tuesday = localClock('Asia/Dhaka', TUESDAY_10_DHAKA);
    expect(tuesday).toEqual({ hour: 10, minute: 0, weekday: 1 });
    expect(localClock('UTC', TUESDAY_10_DHAKA)).toEqual({ hour: 4, minute: 0, weekday: 1 });
    expect(localClock('Asia/Dhaka', SATURDAY_10_DHAKA).weekday).toBe(5);
  });

  it('falls back to UTC for an invalid timezone rather than throwing', () => {
    expect(localClock('Not/AZone', TUESDAY_10_DHAKA)).toEqual({ hour: 4, minute: 0, weekday: 1 });
    expect(minutesSinceLocalTime('Not/AZone', TUESDAY_10_DHAKA, '04:00')).toBe(0);
  });
});

describe('when a digest is due', () => {
  const config = { hour: 10, weekday: 5 };

  it('never fires for instant or off members', () => {
    expect(digestDue(prefs({ mode: 'instant' }), TUESDAY_10_DHAKA, config)).toBe(false);
    expect(digestDue(prefs({ mode: 'off' }), TUESDAY_10_DHAKA, config)).toBe(false);
  });

  it('fires hourly on the first two minutes of each member-local hour only', () => {
    const hourly = prefs({ mode: 'hourly' });
    expect(digestDue(hourly, Date.UTC(2026, 11, 15, 4, 0, 30), config)).toBe(true);
    expect(digestDue(hourly, Date.UTC(2026, 11, 15, 4, 1, 59), config)).toBe(true);
    expect(digestDue(hourly, Date.UTC(2026, 11, 15, 4, 2, 0), config)).toBe(false);
    expect(digestDue(hourly, Date.UTC(2026, 11, 15, 4, 35, 0), config)).toBe(false);
  });

  it('fires daily at the configured member-local hour, whatever the minute', () => {
    const daily = prefs({ mode: 'daily' });
    expect(digestDue(daily, TUESDAY_10_DHAKA, config)).toBe(true);
    expect(digestDue(daily, Date.UTC(2026, 11, 15, 3, 59, 0), config)).toBe(false);
    expect(digestDue(daily, Date.UTC(2026, 11, 15, 5, 0, 0), config)).toBe(false);
  });

  it('fires weekly on the configured weekday only', () => {
    const weekly = prefs({ mode: 'weekly' });
    expect(digestDue(weekly, SATURDAY_10_DHAKA, config)).toBe(true);
    expect(digestDue(weekly, TUESDAY_10_DHAKA, config)).toBe(false);
  });

  it('releases a digest in the hour after quiet hours end, once', () => {
    const daily = prefs({
      mode: 'daily',
      quietEnabled: true,
      quietStart: '22:00',
      quietEnd: '07:00',
    });
    // 07:30 in Dhaka: quiet just ended, even though the digest hour is 10.
    expect(digestDue(daily, Date.UTC(2026, 11, 15, 1, 30, 0), config)).toBe(true);
    // 08:30: the release window has closed and the hour is not the digest hour.
    expect(digestDue(daily, Date.UTC(2026, 11, 15, 2, 30, 0), config)).toBe(false);
  });
});

describe('quiet hours', () => {
  it('handles an overnight window and a same-day window', () => {
    const overnight = prefs({ quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' });
    expect(quietHolds(overnight, Date.UTC(2026, 11, 15, 17, 0, 0))).toBe(true); // 23:00 Dhaka
    expect(quietHolds(overnight, Date.UTC(2026, 11, 15, 0, 30, 0))).toBe(true); // 06:30 Dhaka
    expect(quietHolds(overnight, Date.UTC(2026, 11, 15, 1, 0, 0))).toBe(false); // 07:00 Dhaka
    const midday = prefs({ quietEnabled: true, quietStart: '13:00', quietEnd: '15:00' });
    expect(quietHolds(midday, Date.UTC(2026, 11, 15, 8, 0, 0))).toBe(true); // 14:00 Dhaka
    expect(quietHolds(midday, Date.UTC(2026, 11, 15, 10, 0, 0))).toBe(false); // 16:00 Dhaka
  });

  it('never holds when quiet hours are off or the window is empty', () => {
    expect(quietHolds(prefs({ quietEnabled: false }), TUESDAY_10_DHAKA)).toBe(false);
    expect(
      quietHolds(
        prefs({ quietEnabled: true, quietStart: '07:00', quietEnd: '07:00' }),
        TUESDAY_10_DHAKA,
      ),
    ).toBe(false);
  });
});

describe('urgent notifications', () => {
  it('passes order alarms, security notices and explicit daily reminders', () => {
    expect(isUrgentNotification({ kind: 'order', url: '/vendor/console?alarm=new' })).toBe(true);
    expect(isUrgentNotification({ kind: 'moderation', url: '/moderation' })).toBe(true);
    expect(isUrgentNotification({ kind: 'comment', url: '/u/moderation/1' })).toBe(true);
    expect(isUrgentNotification({ kind: 'comment', url: '/settings/security' })).toBe(true);
    expect(isUrgentNotification({ kind: 'comment', url: '/p/hello' })).toBe(false);
    expect(isUrgentNotification({ kind: 'message', url: '/messages/1' })).toBe(false);
    expect(isUrgentNotification({ kind: 'notice_reminder', url: '/streak' })).toBe(true);
    expect(isUrgentNotification({ kind: 'notice_reminder', url: '/streak?source=push' })).toBe(
      true,
    );
    expect(isUrgentNotification({ kind: 'notice_reminder', url: '/streak#week' })).toBe(true);
  });

  it('keeps reminder urgency scoped to the streak route', () => {
    for (const url of ['/streakish', '/streak-old', '/notifications', 'https://evil.test/streak']) {
      expect(isUrgentNotification({ kind: 'notice_reminder', url })).toBe(false);
    }
    expect(isUrgentNotification({ kind: 'comment', url: '/streak' })).toBe(false);
  });
});

describe('reading member preferences', () => {
  it('queries public.profiles with the publishable key and normalises rows', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(
          JSON.stringify([
            {
              uid: 'u1',
              status: 'active',
              notification_digest_mode: 'daily',
              quiet_hours_enabled: true,
              quiet_hours_start: '23:00',
              quiet_hours_end: '06:30',
              quiet_hours_tz: 'Asia/Dhaka',
            },
            { uid: 'u2', notification_digest_mode: 'nonsense' },
          ]),
          { status: 200 },
        );
      }),
    );
    const map = await fetchDigestPrefs(
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_x' } as Env,
      ['u1', 'u2', 'u1', 'bad uid!'],
    );
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/rest/v1/profiles?select=');
    expect(urls[0]).toContain('notification_digest_mode');
    expect(decodeURIComponent(urls[0] ?? '')).toContain('in.("u1","u2")');
    expect(map.get('u1')).toEqual({
      mode: 'daily',
      quietEnabled: true,
      quietStart: '23:00',
      quietEnd: '06:30',
      tz: 'Asia/Dhaka',
    });
    expect(map.get('u2')?.mode).toBe('instant');
  });

  it('answers an empty map when the database is unconfigured or the read fails', async () => {
    expect(await fetchDigestPrefs({} as Env, ['u1'])).toEqual(new Map());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    );
    expect(
      await fetchDigestPrefs(
        {
          SUPABASE_URL: 'https://example.supabase.co',
          SUPABASE_ANON_KEY: 'sb_publishable_x',
        } as Env,
        ['u1'],
      ),
    ).toEqual(new Map());
  });

  it('chunks more than 100 members so no URL grows unbounded', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response('[]', { status: 200 });
      }),
    );
    const uids = Array.from({ length: 150 }, (_, index) => `uid-${index}`);
    await fetchDigestPrefs(
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_x' } as Env,
      uids,
    );
    expect(calls).toHaveLength(2);
  });
});
