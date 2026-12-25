import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import { createDueStreakReminders, STREAK_REMINDER_LIMIT } from './reminders';

const secret = 'test_push_secret_0123456789abcdef';
const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_test_key',
  PUSH_FLUSH_SECRET: secret,
} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('due streak reminders', () => {
  it('calls the secret-gated database RPC with the current timestamp and a bounded limit', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('2', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const at = Date.UTC(2026, 11, 25, 3, 0, 0);

    await expect(createDueStreakReminders(env, at)).resolves.toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toContain('/rest/v1/rpc/create_due_streak_reminders');
    expect(JSON.parse(String(init?.body))).toEqual({
      p_secret: secret,
      p_at: '2026-12-25T03:00:00.000Z',
      p_limit: STREAK_REMINDER_LIMIT,
    });
  });

  it('keeps delivery available when the optional reminder RPC fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    await expect(createDueStreakReminders(env)).resolves.toBe(0);
  });

  it('does not make a database call without a configured secret', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(createDueStreakReminders({ ...env, PUSH_FLUSH_SECRET: '' })).resolves.toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
