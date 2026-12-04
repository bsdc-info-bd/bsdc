/**
 * Dependency construction for `notifications.api`.
 *
 * The signer is built **once per isolate**, at module scope, from the environment —
 * not per request. Importing an RSA key on every push would add milliseconds to
 * every notification and, worse, import it twice for two pushes in the same tick.
 *
 * The test seam is `fetchToken` / `fetchMessage`: a test never needs a real Google
 * call, and never needs to sleep for a backoff.
 */
import {
  SupabaseClient,
  createFcmSigner,
  createFirebaseVerifier,
  verifyWithJose,
  type AuthOptions,
  type FcmSigner,
  type LoadRole,
} from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import type { Env } from './env.js';

export interface Deps {
  readonly env: Env;
  readonly service: SupabaseClient;
  /** Null when no service account is configured — the Worker still answers. */
  readonly signer: FcmSigner | null;
  readonly auth: AuthOptions;
  readonly loadRole: LoadRole;
  readonly now: () => number;
}

export interface DepsOptions {
  readonly now?: () => number;
  /** Injected in tests: the OAuth2 exchange. */
  readonly fetchToken?: Parameters<typeof createFcmSigner>[0]['fetchToken'];
}

export function createDeps(env: Env, options: DepsOptions = {}): Deps {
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

  const signer =
    env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY
      ? createFcmSigner({
          account: {
            clientEmail: env.FIREBASE_CLIENT_EMAIL,
            privateKey: env.FIREBASE_PRIVATE_KEY,
            projectId: env.FIREBASE_PROJECT_ID,
          },
          ...(options.fetchToken ? { fetchToken: options.fetchToken } : {}),
          ...(options.now ? { now: options.now } : {}),
        })
      : null;

  return {
    env,
    service,
    signer,
    auth: { verify: verifier.verify, loadRole },
    loadRole,
    now: options.now ?? (() => Date.now()),
  };
}

/** For tests: build `Deps` with an explicit signer and clock. */
export function depsFrom(
  env: Env,
  service: SupabaseClient,
  signer: FcmSigner | null,
  auth: AuthOptions,
  now: () => number = () => Date.now(),
): Deps {
  return { env, service, signer, auth, loadRole: async () => null, now };
}
