/**
 * Typed environment for `notifications.api`.
 *
 * This is the only Worker that holds a Google private key. Everything about this
 * file follows from that: the key is optional in the type (tests and a fresh
 * environment must be able to build `Env`), `/health` reports whether it is
 * present, and `createFcmSigner` throws at the first send rather than pretending
 * the platform sent something.
 */

export interface Env {
  readonly SUPABASE_URL: string;
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly FIREBASE_PROJECT_ID: string;

  /**
   * The service account. `FIREBASE_CLIENT_EMAIL` is not a secret in any meaningful
   * sense (it appears in every audit log), but `FIREBASE_PRIVATE_KEY` is the only
   * credential in the platform that can send a push.
   */
  readonly FIREBASE_CLIENT_EMAIL?: string;
  readonly FIREBASE_PRIVATE_KEY?: string;

  readonly UNDAL_WORKER?: string;
  readonly UNDAL_VERSION?: string;
  readonly SUPABASE_SCHEMA?: string;

  /**
   * Shared secret for `POST /send`, which every other Worker calls through a
   * service binding. Present because a binding is the only intended path, and a
   * secret is what stops an unintended one.
   */
  readonly UNDAL_INTERNAL_SECRET?: string;

  /** Service bindings. Optional so tests can omit them. */
  readonly REALTIME?: Fetcher;
}

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
