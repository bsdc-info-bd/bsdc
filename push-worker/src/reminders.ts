import { callRpc } from './api';
import type { Env } from './env';

/** Bound the database work on each hub pass; the SQL function caps it again. */
export const STREAK_REMINDER_LIMIT = 100;

/**
 * Create due local-time reminders before the ordinary delivery pass.
 *
 * This is deliberately fail-soft. A deployment that has not applied migration
 * 0215 yet, or a temporary Supabase outage, must not disable the existing
 * notification, digest, or messenger paths.
 */
export async function createDueStreakReminders(env: Env, at = Date.now()): Promise<number> {
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) return 0;
  const timestamp = new Date(at);
  if (!Number.isFinite(timestamp.getTime())) return 0;
  try {
    const result = await callRpc<number | null>(env, 'create_due_streak_reminders', {
      p_secret: secret,
      p_at: timestamp.toISOString(),
      p_limit: STREAK_REMINDER_LIMIT,
    });
    return typeof result === 'number' && Number.isFinite(result) ? result : 0;
  } catch {
    // Existing delivery remains the floor when the optional reminder RPC fails.
    return 0;
  }
}
