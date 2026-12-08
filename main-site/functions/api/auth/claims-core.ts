/**
 * The pure decisions behind POST /api/auth/claims, kept free of Cloudflare
 * and Web Crypto types so they can be unit-tested directly.
 *
 * The claim contract is load-bearing for the whole platform:
 *
 *   role      — reserved by PostgREST. It always carries "authenticated" so
 *               Supabase's third-party auth maps the request onto the
 *               `authenticated` Postgres role. It must never carry an
 *               application role again.
 *   bsdc_role — a cached application role (member … owner), not authority
 *               to restore a demoted or deleted database profile.
 *   staff     — a cached staff indicator; database authority uses the active
 *               profile or verified bootstrap rank, not this flag.
 *   vendor    — true for marketplace vendors; read where selling is allowed.
 *
 * A third path exists for the first administrator of a deployment, whose
 * address is verified by Firebase and listed in `BOOTSTRAP_OWNER_EMAILS`: they
 * may mint an elevated claim for their own account, because on a fresh
 * deployment there is no owner uid to list them by.
 *
 * Two Firebase projects mint claims here: `bsdc-bd` (members and the Android
 * app) and `bsdc-second` (the thirteen consoles). They stay separate on
 * purpose, so each has its own service account and owner allowlist — an owner
 * in one project cannot mint claims in the other. A signed-in member may repair
 * their own database-login claim without inventing an application role.
 */

export const APP_ROLES = [
  'member',
  'creator',
  'vendor',
  'moderator',
  'manager',
  'admin',
  'owner',
] as const;

export type AppRole = (typeof APP_ROLES)[number];

/** The only value PostgREST is allowed to see in the `role` claim. */
export const PG_AUTHENTICATED_ROLE = 'authenticated' as const;

export interface CustomClaims {
  role: typeof PG_AUTHENTICATED_ROLE;
  bsdc_role: AppRole;
  vendor: boolean;
  staff: boolean;
}

export type TargetProject = 'main' | 'second';

export interface ProjectCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface ClaimsEnv {
  FB_PROJECT_ID?: string;
  FB_CLIENT_EMAIL?: string;
  FB_PRIVATE_KEY?: string;
  FB2_PROJECT_ID?: string;
  FB2_CLIENT_EMAIL?: string;
  FB2_PRIVATE_KEY?: string;
  BSDC_OWNER_UIDS?: string;
  BSDC2_OWNER_UIDS?: string;
  /** Comma separated addresses; replaces the built-in bootstrap list. */
  BSDC_BOOTSTRAP_OWNER_EMAILS?: string;
}

/**
 * The platform's first administrators, by the address Firebase has verified.
 *
 * `BSDC_OWNER_UIDS` names uids, and a uid is only knowable after the account
 * exists — so on a fresh deployment there is nobody who can mint an elevated
 * claim for anybody, and the consoles have no door. These addresses break that
 * loop: they are checked against the *signed* token, never against a request
 * body, and the database carries the same list in `bsdc.bootstrap_admins`
 * (migration 0055) so the two agree.
 */
export const BOOTSTRAP_OWNER_EMAILS: readonly string[] = ['rrc@bsdc.info.bd'];

/**
 * Providers whose sign-in assertion proves ownership of the primary email
 * address even when the token omits `email_verified`. Providers that allow
 * unverified primary/secondary emails (GitHub, Yahoo, Twitter, Facebook) must
 * carry `email_verified: true` explicitly.
 */
const FEDERATED_PROVIDERS: readonly string[] = ['google.com', 'apple.com'];

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value);
}

/**
 * Reads the application role from a Firebase-signed token during the safe
 * self-bootstrap path. `bsdc_role` is the current location; a legacy token
 * may still carry the application role in `role`. A normal Firebase token has
 * neither and is an ordinary member.
 */
export function signedAppRole(claims: Record<string, unknown>): AppRole {
  if (isAppRole(claims['bsdc_role'])) return claims['bsdc_role'];
  if (isAppRole(claims['role'])) return claims['role'];
  return 'member';
}

/** Roles above a plain member make the caller staff in the database. */
export function isStaffRole(role: AppRole): boolean {
  return ['moderator', 'manager', 'admin', 'owner'].includes(role);
}

/**
 * Builds the claims document. The application role is placed in `bsdc_role`;
 * `role` is always "authenticated" so PostgREST can switch roles. Explicit
 * flags win, otherwise they follow the role — a vendor claim marks a seller
 * even before the role column catches up, and staff follows the rank.
 */
export function buildClaims(role: AppRole, vendorFlag = false, staffFlag = false): CustomClaims {
  return {
    role: PG_AUTHENTICATED_ROLE,
    bsdc_role: role,
    vendor: vendorFlag || role === 'vendor',
    staff: staffFlag || isStaffRole(role),
  };
}

/** Splits a comma-separated uid allowlist into clean entries. */
export function parseOwners(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((owner) => owner.trim())
    .filter((owner) => owner.length > 0);
}

/**
 * Which configured project a caller's token belongs to, decided from the
 * (as yet unverified) audience it carries. The full verification against that
 * project's issuer happens afterwards; this only picks the credentials.
 */
export function targetFromAudience(env: ClaimsEnv, audience: string): TargetProject | null {
  if (audience !== '' && audience === env.FB_PROJECT_ID) return 'main';
  if (audience !== '' && audience === env.FB2_PROJECT_ID) return 'second';
  return null;
}

/** The service-account credentials and issuer for one project, if configured. */
export function credentialsFor(env: ClaimsEnv, target: TargetProject): ProjectCredentials | null {
  const projectId = target === 'main' ? env.FB_PROJECT_ID : env.FB2_PROJECT_ID;
  const clientEmail = target === 'main' ? env.FB_CLIENT_EMAIL : env.FB2_CLIENT_EMAIL;
  const privateKey = target === 'main' ? env.FB_PRIVATE_KEY : env.FB2_PRIVATE_KEY;
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

/** The owner allowlist that guards one project's claims. */
export function ownersFor(env: ClaimsEnv, target: TargetProject): string[] {
  return parseOwners(target === 'main' ? env.BSDC_OWNER_UIDS : env.BSDC2_OWNER_UIDS);
}

export interface ClaimsRequest {
  uid: string;
  role: AppRole;
  vendor: boolean;
  staff: boolean;
}

/**
 * An ordinary member can repair/bootstrap only their own database-access
 * claim. The chosen application role must exactly match the one already in
 * their Firebase-signed token (or the normal member default), and browser
 * privilege flags are never accepted on this path.
 */
export function selfBootstrapRole(
  callerUid: string,
  tokenClaims: Record<string, unknown>,
  input: ClaimsRequest,
): AppRole | null {
  if (input.uid !== callerUid || input.vendor || input.staff) return null;
  const role = signedAppRole(tokenClaims);
  return input.role === role ? role : null;
}

/** The bootstrap list in force: configured addresses, else the built-in ones. */
export function bootstrapOwnerEmails(env: ClaimsEnv): string[] {
  const configured = (env.BSDC_BOOTSTRAP_OWNER_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.length > 0);
  return configured.length > 0 ? configured : [...BOOTSTRAP_OWNER_EMAILS];
}

/**
 * The address this token proves, or null when it proves none.
 *
 * `email` and `email_verified` are Firebase-signed claims, so a browser cannot
 * pick them. A federated sign-in verifies the address at the provider instead,
 * and those tokens do not always carry `email_verified`; refusing them would
 * lock out an administrator who signed in with Google.
 */
export function verifiedEmail(tokenClaims: Record<string, unknown>): string | null {
  const raw = tokenClaims['email'];
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (email.length === 0) return null;

  const flag = tokenClaims['email_verified'];
  if (flag === true || flag === 'true') return email;

  const firebase = tokenClaims['firebase'];
  const provider =
    typeof firebase === 'object' && firebase !== null
      ? (firebase as { sign_in_provider?: unknown })['sign_in_provider']
      : undefined;
  return typeof provider === 'string' && FEDERATED_PROVIDERS.includes(provider) ? email : null;
}

/**
 * The rank an administrator-by-birth may mint for their own account.
 *
 * Nothing but the caller's own uid is accepted, the address must be one the
 * token proves, and the requested role must be an elevated one from the list —
 * a browser cannot ask this path for a uid it does not own, cannot widen the
 * role past what the list grants, and cannot smuggle `vendor`/`staff` flags
 * through it (both follow the role inside `buildClaims`).
 */
export function bootstrapOwnerRole(
  env: ClaimsEnv,
  callerUid: string,
  tokenClaims: Record<string, unknown>,
  input: ClaimsRequest,
): AppRole | null {
  if (input.uid !== callerUid || callerUid.length === 0) return null;
  const email = verifiedEmail(tokenClaims);
  if (email === null) return null;
  if (!bootstrapOwnerEmails(env).includes(email)) return null;
  return input.role === 'owner' || input.role === 'admin' ? input.role : null;
}

/**
 * Authoritative database role sync: when Postgres (`public.my_role()`) has
 * already recorded a caller's rank (e.g. an approved `vendor`, promoted
 * `moderator`, or demoted `member`), the caller may synchronize their own
 * Firebase custom claims to match that exact rank. Privilege flags are still
 * derived from `dbRole` inside `buildClaims`, never trusted from `input`.
 */
export function databaseAuthorityRole(
  callerUid: string,
  input: ClaimsRequest,
  dbRole: AppRole | null,
): AppRole | null {
  if (callerUid.length === 0 || input.uid !== callerUid || dbRole === null) return null;
  return input.role === dbRole ? dbRole : null;
}

/** A cached self-claim alone must not recreate an elevated database profile. */
export function maySeedStaffProfile(
  role: AppRole,
  ownerAuthorized: boolean,
  verifiedBootstrapRole: AppRole | null,
): boolean {
  return isStaffRole(role) && (ownerAuthorized || verifiedBootstrapRole !== null);
}

const BSDC_PAGES_PROJECTS: ReadonlySet<string> = new Set([
  'bsdc',
  'bsdc-admin',
  'bsdc-mod',
  'bsdc-moderator',
  'bsdc-perf',
  'bsdc-performance',
  'bsdc-config',
  'bsdc-uadmin',
  'bsdc-users-admin',
  'bsdc-umod',
  'bsdc-users-moderator',
  'bsdc-custom',
  'bsdc-customize',
  'bsdc-ip',
  'bsdc-status',
  'bsdc-connect',
  'bsdc-cert',
  'bsdc-certificate',
  'bsdc-vf',
  'bsdc-notice',
]);

function isBsdcPagesHost(host: string, allowPreviewSubdomains: boolean): boolean {
  if (!host.endsWith('.pages.dev')) return false;
  const label = host.slice(0, -'.pages.dev'.length);
  const parts = label.split('.');
  if (parts.length === 1) return BSDC_PAGES_PROJECTS.has(parts[0] ?? '');
  if (allowPreviewSubdomains && parts.length === 2) {
    // Allow only 8-character lowercase hex Cloudflare Pages immutable deployment hashes.
    return /^[0-9a-f]{8}$/.test(parts[0] ?? '') && BSDC_PAGES_PROJECTS.has(parts[1] ?? '');
  }
  return false;
}

export interface CorsOptions {
  /** Allow `http://localhost:<port>` and `http://127.0.0.1:<port>` (dev only). */
  readonly allowLocalDev?: boolean;
  /** Allow `<8-hex>.<project>.pages.dev` immutable preview hosts (Pages deployments only). */
  readonly allowPreviewSubdomains?: boolean;
}

/** True only when the incoming request itself targets a loopback dev host. */
export function isLocalRequestUrl(requestUrl: string): boolean {
  try {
    const host = new URL(requestUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

/** True only when the incoming request itself targets a `.pages.dev` host. */
export function isPagesRequestUrl(requestUrl: string): boolean {
  try {
    return new URL(requestUrl).hostname.toLowerCase().endsWith('.pages.dev');
  } catch {
    return false;
  }
}

/** Derives CORS options strictly from the request's own target host. */
export function corsOptionsForRequest(requestUrl: string): CorsOptions {
  if (requestUrl.length === 0) return {};
  return {
    allowLocalDev: isLocalRequestUrl(requestUrl),
    allowPreviewSubdomains: isPagesRequestUrl(requestUrl),
  };
}

/**
 * Cross-origin headers allowing BSDC's official consoles (`https://bsdc.info.bd`,
 * `https://*.bsdc.info.bd`, and exact production BSDC Cloudflare Pages hosts).
 * Loopback dev origins and arbitrary `.pages.dev` preview subdomains are denied
 * by default in production (SEC-04).
 */
export function corsHeadersFor(
  origin: string | null,
  options: CorsOptions = {},
): Record<string, string> {
  if (!origin) return {};
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    const isBsdc =
      parsed.protocol === 'https:' &&
      parsed.port === '' &&
      (host === 'bsdc.info.bd' ||
        host.endsWith('.bsdc.info.bd') ||
        isBsdcPagesHost(host, options.allowPreviewSubdomains === true));
    const isLocalDev =
      options.allowLocalDev === true &&
      parsed.protocol === 'http:' &&
      (host === 'localhost' || host === '127.0.0.1') &&
      parsed.port !== '';
    if (!isBsdc && !isLocalDev) return {};
    return {
      'access-control-allow-origin': parsed.origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-max-age': '86400',
      vary: 'Origin',
    };
  } catch {
    return {};
  }
}

/** Validates a parsed JSON body into a claims request, or null when invalid. */
export function toClaimsRequest(body: unknown): ClaimsRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const candidate = body as { uid?: unknown; role?: unknown; vendor?: unknown; staff?: unknown };
  if (typeof candidate.uid !== 'string' || candidate.uid.length === 0) return null;
  if (!isAppRole(candidate.role)) return null;
  return {
    uid: candidate.uid,
    role: candidate.role,
    vendor: candidate.vendor === true,
    staff: candidate.staff === true,
  };
}
