/**
 * Staff governance — Response 39.
 *
 * Three things, all of them about a colleague rather than a customer:
 *
 *   1. **Who they are and what they may do.** `0186` holds the staff row and the scope table;
 *      this module is the caller, and the only place a platform employee's role is resolved.
 *   2. **Their second factor.** The TOTP HMAC is computed here — WebCrypto, base32, a ±1 step
 *      window — because a Worker can do it in a millisecond and `crypto.subtle` is not
 *      available in a Postgres function without an extension the platform does not install.
 *   3. **Their session.** A panel that stays signed in for a week is a laptop left open. The
 *      clock is checked on every staff read, and an expired session is refused rather than
 *      silently extended.
 *
 * ### Why the HMAC lives here and the decision lives in SQL
 *
 * `confirm_totp(uid, verified)` takes a boolean. That is not a hole: the Worker has already
 * proved the code against the secret it read from a table only an admin can read, and the
 * function's job is the part the Worker must not be trusted with — that the account it just
 * verified is active, has a factor issued, and should now be marked confirmed.
 */
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';
import {
  hasScope,
  isStaffRole,
  scopesFor,
  type StaffRole,
} from '@undal/shared-config';

export interface StaffMember {
  readonly uid: string;
  readonly role: StaffRole;
  readonly displayName: string;
  readonly mfaRequired: boolean;
  readonly mfaConfirmed: boolean;
  readonly totpIssued: boolean;
  readonly sessionMinutes: number;
  readonly lastSeenAt: string | null;
  readonly sessionExpired: boolean;
  readonly scopes: readonly string[];
}

interface TicketRow {
  staff_role: string;
  mfa_required: boolean;
  mfa_confirmed: boolean;
  totp_issued: boolean;
  session_minutes: number | string;
  last_seen_at: string | null;
  session_expired: boolean;
}

/**
 * Resolve a caller to a staff member, or refuse.
 *
 * A non-staff caller gets `null` rather than an exception when `strict` is false, because the
 * capability listing is also read by screens that a vendor may open. When `strict` is true —
 * every panel route — a non-staff caller is a 403 with a sentence.
 */
export async function staffMember(
  db: SupabaseClient,
  uid: string,
  options: { readonly strict?: boolean } = {},
): Promise<StaffMember | null> {
  const rows = await db.rpc<TicketRow[]>('staff_mfa_ticket', { p_uid: uid });
  const row = Array.isArray(rows) ? rows[0] : undefined;

  if (!row || !isStaffRole(row.staff_role)) {
    if (options.strict) throw forbidden('this account is not a staff account');
    return null;
  }

  // An expired session is refused here rather than in each route: one place to get right, and
  // the sentence is the same wherever an operator meets it.
  if (row.session_expired) {
    throw forbidden('this session expired; sign in again');
  }

  return {
    uid,
    role: row.staff_role,
    displayName: '',
    mfaRequired: row.mfa_required === true,
    mfaConfirmed: row.mfa_confirmed === true,
    totpIssued: row.totp_issued === true,
    sessionMinutes: Number(row.session_minutes),
    lastSeenAt: row.last_seen_at,
    sessionExpired: false,
    scopes: scopesFor(row.staff_role),
  };
}

/** The capability check a route performs after resolving the caller. */
export function requireScope(member: StaffMember, scope: string): void {
  if (!hasScope(member.role, scope)) {
    throw forbidden(`your role (${member.role}) does not include ${scope}`);
  }
}

/** The sentence a screen shows before an operator taps a button they cannot use. */
export function scopeRefusal(member: StaffMember, scope: string): string {
  return hasScope(member.role, scope)
    ? ''
    : `this needs ${scope}, which the ${member.role} role does not include`;
}

/* ------------------------------------------------------------------------- */
/* TOTP                                                                       */
/* ------------------------------------------------------------------------- */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, decoding only — the platform issues secrets, it does not read them aloud. */
export function base32Decode(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw badRequest('that is not a base32 secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/**
 * A TOTP code for a step, per RFC 6238: HMAC-SHA1 over the big-endian counter, dynamic
 * truncation, six digits.
 *
 * SHA-1 is not a weakness here and it is worth saying so once: the standard fixes it, the
 * secret is what carries the security, and a TOTP implementation that used SHA-256 would be
 * rejected by every authenticator app the staff already have installed.
 */
export async function totpAt(secret: string, step: number): Promise<string> {
  const key = base32Decode(secret);
  const counter = new Uint8Array(8);
  let remaining = BigInt(step);
  for (let i = 7; i >= 0; i -= 1) {
    counter[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, counter));
  const offset = signature[signature.length - 1]! & 0x0f;
  const binary =
    ((signature[offset]! & 0x7f) << 24) |
    ((signature[offset + 1]! & 0xff) << 16) |
    ((signature[offset + 2]! & 0xff) << 8) |
    (signature[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

/**
 * Verify a code, allowing one step either side.
 *
 * The window is deliberate and small: a phone whose clock is thirty seconds fast is common, a
 * phone whose clock is two minutes fast is a phone that will fail again in an hour, and a
 * window of ±5 steps (which some libraries default to) makes a six-digit code good for five
 * minutes — which is long enough to read over a shoulder.
 */
export async function verifyTotp(
  secret: string,
  code: string,
  now = Date.now(),
): Promise<{ ok: boolean; step: number }> {
  const trimmed = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(trimmed)) return { ok: false, step: 0 };
  const step = Math.floor(now / 30_000);
  for (const candidate of [step - 1, step, step + 1]) {
    if ((await totpAt(secret, candidate)) === trimmed) return { ok: true, step: candidate };
  }
  return { ok: false, step: 0 };
}

/**
 * The provisioning URI an authenticator app scans.
 *
 * The secret is in it by definition; it must never be logged, and the issuer is the platform's
 * own name so two Undal-adjacent apps on one phone do not collide.
 */
export function totpUri(secret: string, account: string): string {
  const issuer = encodeURIComponent('Undal');
  return `otpauth://totp/${issuer}:${encodeURIComponent(account)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

/* ------------------------------------------------------------------------- */
/* Read audit                                                                 */
/* ------------------------------------------------------------------------- */

export interface ReadAuditEntry {
  readonly resource: string;
  readonly target?: string;
  readonly fields?: readonly string[];
  readonly reason?: string;
}

/**
 * Record that a staff member read personal data.
 *
 * Called from the routes that return a customer's phone number, a vendor's bank account or a
 * rider's documents — not from every read, because a log of everything is a log nobody reads.
 * A failure to audit is a failure of the read: the caller must not catch this.
 */
export async function auditRead(db: SupabaseClient, entry: ReadAuditEntry): Promise<string> {
  const fields = entry.fields ?? [];
  // The database refuses an empty actor; checking here turns a 500 into a 403 with a sentence.
  const id = await db.rpc<string>('log_read', {
    p_resource: entry.resource,
    p_target: entry.target ?? '',
    p_fields: [...fields],
    p_reason: entry.reason ?? '',
  });
  if (!id || typeof id !== 'string') {
    throw conflict('the read could not be audited; refusing to return personal data unaudited');
  }
  return id;
}

/**
 * Touch the session clock, refusing an idle-timed-out operator.
 *
 * A PostgREST error arrives as a status code, not a message, so the *reason* is re-read from
 * the ticket rather than parsed out of prose: "supabase request failed (403)" is not something
 * an operator can act on, and "your session expired" is.
 */
export async function touchSession(db: SupabaseClient, uid: string, now = new Date()): Promise<void> {
  try {
    await db.rpc('touch_staff_session', { p_uid: uid, p_now: now.toISOString() });
  } catch (error) {
    const rows = await db.rpc<TicketRow[]>('staff_mfa_ticket', { p_uid: uid }).catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row?.session_expired) throw forbidden('this session expired; sign in again');
    if (!row) throw forbidden('this account is not a staff account');
    throw error;
  }
}

/** Confirm a second factor, after `verifyTotp` has already said yes. */
export async function confirmFactor(db: SupabaseClient, uid: string, verified: boolean): Promise<boolean> {
  const result = await db.rpc<boolean>('confirm_totp', { p_uid: uid, p_verified: verified });
  return result === true;
}

/**
 * A staff row as the admin screen may see it — **without the secret**.
 *
 * The table is admin-only in RLS, and this is a second, cheaper guard: the column is never
 * selected, so a future policy loosening cannot turn this read into a secret disclosure.
 */
export interface StaffSummary {
  readonly uid: string;
  readonly role: StaffRole;
  readonly displayName: string;
  readonly mfaConfirmed: boolean;
  readonly active: boolean;
  readonly lastSeenAt: string | null;
}

interface StaffRow {
  uid: string;
  role: string;
  display_name: string;
  totp_confirmed_at: string | null;
  active: boolean;
  last_seen_at: string | null;
}

export async function listStaff(db: SupabaseClient): Promise<readonly StaffSummary[]> {
  const { data } = await db.select<StaffRow[]>('undal_staff', {
    columns: 'uid,role,display_name,totp_confirmed_at,active,last_seen_at',
    order: 'role.asc',
    limit: 200,
  });
  return data.map((row) => ({
    uid: row.uid,
    role: isStaffRole(row.role) ? row.role : 'compliance',
    displayName: row.display_name,
    mfaConfirmed: row.totp_confirmed_at !== null,
    active: row.active,
    lastSeenAt: row.last_seen_at,
  }));
}

/** One staff member's ticket, for the panel's own header. */
export async function whoAmI(db: SupabaseClient, uid: string): Promise<StaffMember> {
  const member = await staffMember(db, uid, { strict: true });
  if (!member) throw notFound('this account is not a staff account');
  return member;
}
