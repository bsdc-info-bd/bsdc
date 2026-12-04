/**
 * The test seam for `hybrid-core`.
 *
 * `Deps` has an `env`, an `auth` and a clock, and the sync logic uses none of them
 * — it needs a Supabase client and a `send`. Building the full `createDeps()` in a
 * test would construct a Firebase verifier with an empty project id, which is a
 * thing that works but proves nothing. This assembles exactly what is used.
 */
import type { Deps } from '../src/deps.js';
import type { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';

export function depsFrom(
  env: Env,
  service: SupabaseClient,
  send: (body: { uid: string; type: string; data: Record<string, string> }) => Promise<number>,
): Deps {
  return {
    env,
    service,
    ...(env.NOTIFICATIONS !== undefined ? { notifications: env.NOTIFICATIONS } : {}),
    ...(env.TRACKING !== undefined ? { tracking: env.TRACKING } : {}),
    ...(env.UNDAL_INTERNAL_SECRET !== undefined ? { internalSecret: env.UNDAL_INTERNAL_SECRET } : {}),
    send: send as Deps['send'],
    now: () => Date.parse('2026-12-04T12:00:00.000Z'),
    // The service routes never authenticate: they are guarded by a shared secret,
    // so `auth` is present only because `Deps` extends the kernel's shape.
    auth: {
      verify: async () => {
        throw new Error('the bridge has no authenticated routes');
      },
      loadRole: async () => null,
    },
  };
}
