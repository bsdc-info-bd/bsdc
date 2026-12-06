/**
 * Dependency construction for `tracking.api`.
 *
 * Two things make this file different from the other Workers' `deps.ts`:
 *
 *   * **Two databases.** D1 holds the dot; Supabase holds the shift, the order and
 *     the presence row. Both are passed through, and neither is hidden behind a
 *     combined "store" abstraction — the purge has to be explicit about which store
 *     it is clearing, because that ordering is the whole design.
 *   * **The mirror is a callback, not a client.** `mirrorPosition` and
 *     `clearPosition` are Supabase RPCs (`0167`'s `mirror_rider_position` and
 *     `clear_rider_position`), wrapped here so the tracker service never sees a
 *     PostgREST-shaped argument.
 */
import {
  SupabaseClient,
  createFirebaseVerifier,
  verifyWithJose,
  type AuthOptions,
  type LoadRole,
} from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import type { Env } from './env.js';
import type { TrackerDeps } from './services/tracker.js';

export interface Deps extends TrackerDeps {
  readonly env: Env;
  readonly service: SupabaseClient;
  readonly auth: AuthOptions;
  readonly loadRole: LoadRole;
}

export function createDeps(env: Env, now: () => number = () => Date.now()): Deps {
  const config = {
    url: env.SUPABASE_URL,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    ...(env.SUPABASE_ANON_KEY ? { anonKey: env.SUPABASE_ANON_KEY } : {}),
  };
  const schema = env.SUPABASE_SCHEMA ?? 'undal';
  const service = new SupabaseClient(config, { mode: 'service', schema });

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
    db: env.DB,
    now,
    auth: { verify: verifier.verify, loadRole },
    loadRole,

    /**
     * Mirror the coarse position into Postgres.
     *
     * Returns whether it worked rather than throwing: the fix is already in D1,
     * which is what the customer's map reads, and dispatch re-mirrors within ten
     * minutes. A Postgres outage must not stop a rider being tracked.
     */
    mirrorPosition: async (riderId, lat, lng) => {
      try {
        await service.rpc('mirror_rider_position', {
          p_rider_uid: riderId,
          p_lat: lat,
          p_lng: lng,
        });
        return true;
      } catch {
        return false;
      }
    },

    clearPosition: async (riderId) => {
      try {
        await service.rpc('clear_rider_position', { p_rider_uid: riderId });
        return true;
      } catch {
        return false;
      }
    },
  };
}
