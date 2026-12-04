/**
 * Dependency construction for `core.api`.
 *
 * Routes never reach for `env.SUPABASE_URL` themselves: they receive a `Deps`
 * object, which is why every route is testable with an in-memory double and why
 * the service-role client is constructed in exactly one place.
 */
import {
  SupabaseClient,
  createFirebaseVerifier,
  verifyWithJose,
  type AuthOptions,
} from '@undal/shared-edge';
import type { Env } from './env.js';

export interface Deps {
  readonly env: Env;
  /** Service-role client: bypasses RLS, used only where the Worker re-checks. */
  readonly service: SupabaseClient;
  /** A client that runs as the caller, so RLS decides. */
  readonly as: (token: string) => SupabaseClient;
  readonly auth: AuthOptions;
  readonly loadRole: (uid: string) => Promise<string | null>;
}

export function createDeps(env: Env): Deps {
  const config = {
    url: env.SUPABASE_URL,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    ...(env.SUPABASE_ANON_KEY ? { anonKey: env.SUPABASE_ANON_KEY } : {}),
  };
  const schema = env.SUPABASE_SCHEMA ?? 'undal';

  const service = new SupabaseClient(config, { mode: 'service', schema });

  const loadRole = async (uid: string): Promise<string | null> => {
    const { data } = await service.select<{ role: string }[]>('undal_profiles', {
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
    as: (token: string) => new SupabaseClient(config, { mode: 'user', bearer: token, schema }),
    auth: { verify: verifier.verify, loadRole },
    loadRole,
  };
}

/** For tests: build `Deps` around a caller-supplied service client. */
export function depsFrom(env: Env, service: SupabaseClient, auth: AuthOptions): Deps {
  return {
    env,
    service,
    as: () => service,
    auth,
    loadRole: async (uid) => {
      const { data } = await service.select<{ role: string }[]>('undal_profiles', {
        columns: 'role',
        filter: { uid: `eq.${uid}` },
        limit: 1,
      });
      return data[0]?.role ?? null;
    },
  };
}
