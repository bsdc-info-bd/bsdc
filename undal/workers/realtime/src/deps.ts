/**
 * Dependency construction for `realtime.api`.
 *
 * Same shape as `core/src/deps.ts`, with one addition that matters: `now()`.
 *
 * Every decision this Worker makes is a function of the clock, so the clock has
 * to be injectable or none of it is testable. A route never calls `Date.now()`;
 * it calls `deps.now()`. That single indirection is what lets the tests assert
 * the 119-second and 121-second cases without sleeping for two minutes.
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

export interface Deps {
  readonly env: Env;
  /** Service-role client. The sweeps are platform actions, not user actions. */
  readonly service: SupabaseClient;
  readonly auth: AuthOptions;
  readonly loadRole: LoadRole;
  /** Injectable clock, epoch ms. */
  readonly now: () => number;
}

export function createDeps(env: Env): Deps {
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
    projectId: env.FIREBASE_PROJECT_ID,
    verifySignature: verifyWithJose,
  });

  return {
    env,
    service,
    auth: { verify: verifier.verify, loadRole },
    loadRole,
    now: () => Date.now(),
  };
}

/** For tests: build `Deps` around a supplied client and clock. */
export function depsFrom(
  env: Env,
  service: SupabaseClient,
  auth: AuthOptions,
  now: () => number = () => Date.now(),
): Deps {
  return {
    env,
    service,
    auth,
    loadRole: async () => null,
    now,
  };
}
