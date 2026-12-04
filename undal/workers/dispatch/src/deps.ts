/**
 * `dispatch.api.undal.bsdc.info.bd` — rider assignment, batching, pickup, delivery.
 *
 * The Worker that decides which rider gets which bag. Its job splits cleanly in
 * two, and keeping the split honest is most of the design:
 *
 *   * **Choosing is a pure function.** `@undal/shared-math`'s `rankRiders()` and
 *     `planBatches()` take evidence and return a decision; they are unit-tested
 *     against hand-computed ETAs. Nothing in this Worker invents a score.
 *   * **Remembering is the database's.** `undal.offer_order_to_rider()`,
 *     `accept_offer()`, `verify_pickup()` and `complete_delivery()` own the
 *     uniqueness, the single-use QR and the ledger. A rule that only exists in
 *     TypeScript is a rule an admin script bypasses, and a double payout is the
 *     most expensive kind of bypass.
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
  /** Service-role client: dispatch acts as the platform, not as a caller. */
  readonly service: SupabaseClient;
  /** A client that runs as the caller, so RLS decides on rider-initiated reads. */
  readonly as: (token: string) => SupabaseClient;
  readonly auth: AuthOptions;
  readonly loadRole: LoadRole;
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
    as: (token: string) => new SupabaseClient(config, { mode: 'user', bearer: token, schema }),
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
    as: () => service,
    auth,
    loadRole: async () => null,
    now,
  };
}
