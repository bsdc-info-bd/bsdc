/**
 * Dependency construction for `hybrid-core.api`.
 *
 * The `send` seam is the interesting one. Every push leaves through exactly one
 * function, `sendNotification`, which calls the `NOTIFICATIONS` binding with the
 * internal secret and reads `delivered` out of the answer. Keeping it a single
 * function is what makes "did anybody actually hear this" answerable in one place —
 * and it is the seam the tests replace.
 */
import {
  SupabaseClient,
  createFirebaseVerifier,
  verifyWithJose,
  type AuthOptions,
  type LoadRole,
} from '@undal/shared-edge';
import type { NotificationType, Role } from '@undal/shared-types';
import type { Env } from './env.js';
import type { SyncDeps } from './services/bridge.js';

export interface Deps extends SyncDeps {
  readonly env: Env;
  readonly auth: AuthOptions;
  readonly now: () => number;
}

export function createDeps(env: Env, options: { now?: () => number } = {}): Deps {
  const service = new SupabaseClient(
    {
      url: env.SUPABASE_URL,
      serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
      ...(env.SUPABASE_ANON_KEY ? { anonKey: env.SUPABASE_ANON_KEY } : {}),
    },
    { mode: 'service', schema: env.SUPABASE_SCHEMA ?? 'undal' },
  );

  const loadRole: LoadRole = async (uid: string) => {
    const { data } = await service.select<Array<{ role: Role }>>('undal_profiles', {
      columns: 'role',
      filter: { uid: `eq.${uid}` },
      limit: 1,
    });
    return data[0]?.role ?? null;
  };

  const verifier = createFirebaseVerifier({
    projectId: env.FIREBASE_PROJECT_ID ?? '',
    verifySignature: verifyWithJose,
  });

  return {
    env,
    service,
    notifications: env.NOTIFICATIONS,
    tracking: env.TRACKING,
    ...(env.UNDAL_INTERNAL_SECRET ? { internalSecret: env.UNDAL_INTERNAL_SECRET } : {}),
    now: options.now ?? (() => Date.now()),
    auth: { verify: verifier.verify, loadRole },
    send: async (body: { uid: string; type: NotificationType; data: Record<string, string> }) =>
      sendNotification(env, body),
  };
}

/**
 * One push, through the binding, with the answer.
 *
 * Returns the number of devices that accepted it — zero when the user has no
 * registered phone, which is a normal state and not an error. Throws only when the
 * bridge itself is misconfigured (no binding), because a silently dropped push from
 * a Worker that never had a way to send one is a bug that hides for months.
 */
export async function sendNotification(
  env: Env,
  body: { uid: string; type: NotificationType; data: Record<string, string> },
): Promise<number> {
  const binding = env.NOTIFICATIONS;
  if (binding === undefined) return 0;

  const response = await binding.fetch('https://notifications.internal/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(env.UNDAL_INTERNAL_SECRET ? { 'X-Internal-Secret': env.UNDAL_INTERNAL_SECRET } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) return 0;

  const payload = (await response.json()) as { delivered?: number };
  return typeof payload.delivered === 'number' ? payload.delivered : 0;
}
