/**
 * Dependency construction for `admin.api`.
 *
 * Routes never reach for `env.SUPABASE_URL` themselves: they receive a `Deps` object, which
 * is why every route is testable with an in-memory double and why the service-role client is
 * constructed in exactly one place.
 *
 * The shape matches `core`'s `Deps` field for field, and that is not duplication for its own
 * sake. The route factories in `@undal/shared-ops/routes` take `OpsDeps`, which asks only for
 * `service` and `env`; TypeScript is structural, so this object satisfies it with no cast and
 * no import of anything from `core`. `auth` and `loadRole` are here because the kernel in
 * `@undal/shared-edge` needs them before a handler runs — an operator's role is read from
 * `undal_profiles` exactly as a customer's is, and a Worker that could not load a role could
 * not enforce `roles: ['admin']` on anything.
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
  /** Service-role client: bypasses RLS, used only where the Worker re-checks. */
  readonly service: SupabaseClient;
  /** A client that runs as the caller, so RLS decides. */
  readonly as: (token: string) => SupabaseClient;
  readonly auth: AuthOptions;
  readonly loadRole: LoadRole;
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
    // The column is constrained to the four roles, and `authenticate` re-validates
    // with `RoleSchema`, so a widened row cannot become a capability.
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
      const { data } = await service.select<Array<{ role: Role }>>('undal_profiles', {
        columns: 'role',
        filter: { uid: `eq.${uid}` },
        limit: 1,
      });
      return data[0]?.role ?? null;
    },
  };
}
