/**
 * Staff governance — Response 39.
 *
 * `prove-governance.sql` pins the database half. What is tested here is the part that only
 * exists in a Worker:
 *
 *   * **the scope table**, mirrored in `0186`, so a screen and a row cannot disagree about
 *     what a compliance officer may do;
 *   * **the TOTP arithmetic** — RFC 6238 against the standard's own vectors, and the ±1 step
 *     window, because a phone thirty seconds fast is common and a phone two minutes fast is
 *     a phone that will fail again in an hour;
 *   * **four eyes**, stated before the database states it, so an operator reads a sentence
 *     rather than a constraint name;
 *   * **a read audit that fails the read**, because returning personal data unaudited is the
 *     failure the audit exists to prevent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  hasScope,
  mayDecidePayout,
  scopesFor,
  STAFF_ROLES,
  STAFF_SCOPES,
  type StaffRole,
} from '@undal/shared-config';
import {
  auditRead,
  base32Decode,
  confirmFactor,
  requireScope,
  scopeRefusal,
  staffMember,
  totpAt,
  totpUri,
  touchSession,
  verifyTotp,
  type StaffMember,
} from '../src/services/governance.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

function stub(options: { rpc?: Record<string, unknown> }) {
  const calls: Array<{ fn: string; body: unknown }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
    calls.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* The scope table                                                            */
/* ------------------------------------------------------------------------- */

describe('the four narrow roles', () => {
  it('gives finance the money and nothing else', () => {
    expect(hasScope('finance', 'payouts.approve')).toBe(true);
    expect(hasScope('finance', 'payouts.pay')).toBe(true);
    expect(hasScope('finance', 'fares.write')).toBe(false);
    expect(hasScope('finance', 'kyc.decide')).toBe(false);
  });

  it('gives dispatch the fleet and no money', () => {
    expect(hasScope('dispatch', 'fleet.reassign')).toBe(true);
    expect(hasScope('dispatch', 'orders.read')).toBe(true);
    expect(hasScope('dispatch', 'payouts.read')).toBe(false);
    expect(hasScope('dispatch', 'order.refund')).toBe(false);
  });

  it('gives onboarding the store decisions and no audit', () => {
    expect(hasScope('onboarding', 'kyc.decide')).toBe(true);
    expect(hasScope('onboarding', 'stores.decide')).toBe(true);
    expect(hasScope('onboarding', 'audit.read')).toBe(false);
  });

  it('gives compliance everything to read and nothing to change', () => {
    for (const scope of ['audit.read', 'orders.read', 'fleet.read', 'payouts.read', 'ledger.read']) {
      expect(hasScope('compliance', scope)).toBe(true);
    }
    for (const scope of ['payouts.approve', 'payouts.pay', 'kyc.decide', 'fleet.reassign']) {
      expect(hasScope('compliance', scope)).toBe(false);
    }
  });

  it('gives owner and admin a wildcard, and says why that is safe', () => {
    // Not a list: these two already pass every database `is_admin()`. A narrower JS list would
    // be a second opinion about what an admin may do, and the refusing opinion is Postgres.
    expect(hasScope('owner', 'anything.at.all')).toBe(true);
    expect(hasScope('admin', 'anything.at.all')).toBe(true);
  });

  it('holds nothing for no role', () => {
    expect(scopesFor(null)).toEqual([]);
    expect(hasScope(null, 'audit.read')).toBe(false);
  });

  it('has a scope list for every role, with no role left out', () => {
    for (const role of STAFF_ROLES) {
      expect(Array.isArray(STAFF_SCOPES[role])).toBe(true);
    }
  });
});

/* ------------------------------------------------------------------------- */
/* TOTP                                                                       */
/* ------------------------------------------------------------------------- */

describe('the second factor', () => {
  it('decodes base32, and refuses a character that is not in the alphabet', () => {
    // "JBSWY3DPEHPK3PXP" is "Hello!\xde\xad\xbe\xef" in base32 — the standard's own toy.
    expect(Array.from(base32Decode('JBSWY3DPEHPK3PXP')).slice(0, 5)).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f]);
    expect(() => base32Decode('JBSWY3DPEHPK3PX1')).toThrow(/not a base32/);
  });

  it('matches RFC 6238: the SHA-1 secret "12345678901234567890" at step 1', async () => {
    // The RFC's SHA-1 vector. The secret is base32 of the ASCII digits.
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(await totpAt(secret, 1)).toBe('287082');
  });

  it('accepts a code from the step before and after, and refuses the one two back', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const now = 1_767_000_000_000; // a fixed instant, so the step is deterministic
    const step = Math.floor(now / 30_000);

    expect((await verifyTotp(secret, await totpAt(secret, step), now)).ok).toBe(true);
    expect((await verifyTotp(secret, await totpAt(secret, step - 1), now)).ok).toBe(true);
    expect((await verifyTotp(secret, await totpAt(secret, step + 1), now)).ok).toBe(true);
    // Two steps back is 60 seconds: that is a code read over a shoulder.
    expect((await verifyTotp(secret, await totpAt(secret, step - 2), now)).ok).toBe(false);
  });

  it('refuses something that is not six digits without doing any HMAC', async () => {
    expect((await verifyTotp('JBSWY3DPEHPK3PXP', '12345')).ok).toBe(false);
    expect((await verifyTotp('JBSWY3DPEHPK3PXP', 'abcdef')).ok).toBe(false);
  });

  it('puts the issuer and the algorithm in the provisioning URI', () => {
    const uri = totpUri('JBSWY3DPEHPK3PXP', 'finance@undal.bd');
    expect(uri).toContain('otpauth://totp/Undal:');
    expect(uri).toContain('algorithm=SHA1&digits=6&period=30');
  });
});

/* ------------------------------------------------------------------------- */
/* Four eyes                                                                  */
/* ------------------------------------------------------------------------- */

describe('four eyes on a payout', () => {
  const requested = { requestedBy: 'a', approvedBy: '', status: 'pending' };

  it('refuses the requester approving their own payout', () => {
    const verdict = mayDecidePayout({ role: 'finance', uid: 'a' }, requested, 'approve');
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/somebody else/);
  });

  it('lets a colleague approve it', () => {
    expect(mayDecidePayout({ role: 'finance', uid: 'b' }, requested, 'approve').ok).toBe(true);
  });

  it('refuses the approver paying it', () => {
    const approved = { requestedBy: 'a', approvedBy: 'b', status: 'approved' };
    const verdict = mayDecidePayout({ role: 'finance', uid: 'b' }, approved, 'pay');
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/approved this payout/);
  });

  it('refuses paying something that is not approved', () => {
    const verdict = mayDecidePayout({ role: 'finance', uid: 'c' }, requested, 'pay');
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/approved before/);
  });

  it('refuses a role with no payouts scope', () => {
    expect(mayDecidePayout({ role: 'dispatch', uid: 'c' }, requested, 'approve').ok).toBe(false);
    expect(mayDecidePayout({ role: null, uid: 'c' }, requested, 'approve').ok).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* The caller                                                                 */
/* ------------------------------------------------------------------------- */

const member = (overrides: Partial<StaffMember> = {}): StaffMember => ({
  uid: 'staff-1',
  role: 'finance' as StaffRole,
  displayName: 'Finance Lead',
  mfaRequired: true,
  mfaConfirmed: true,
  totpIssued: true,
  sessionMinutes: 240,
  lastSeenAt: '2026-12-04T12:00:00.000Z',
  sessionExpired: false,
  scopes: scopesFor('finance'),
  ...overrides,
});

describe('resolving the caller', () => {
  it('refuses a session that idle-timed out', async () => {
    stub({
      rpc: {
        staff_mfa_ticket: [
          {
            staff_role: 'finance',
            mfa_required: true,
            mfa_confirmed: true,
            totp_issued: true,
            session_minutes: '240',
            last_seen_at: '2026-12-03T12:00:00.000Z',
            session_expired: true,
          },
        ],
      },
    });
    await expect(staffMember(db(), 'staff-1', { strict: true })).rejects.toThrow(/session expired/);
  });

  it('returns null for a non-staff caller when not strict, and refuses when strict', async () => {
    stub({ rpc: { staff_mfa_ticket: [] } });
    expect(await staffMember(db(), 'cust-1')).toBeNull();
    await expect(staffMember(db(), 'cust-1', { strict: true })).rejects.toThrow(/not a staff account/);
  });

  it('refuses a role the platform does not recognise', async () => {
    // An enum value added in SQL and not in the Worker is a role whose holder would silently
    // hold nothing; refusing is the safe half of that skew.
    stub({
      rpc: {
        staff_mfa_ticket: [
          {
            staff_role: 'superuser',
            mfa_required: true,
            mfa_confirmed: true,
            totp_issued: true,
            session_minutes: '240',
            last_seen_at: null,
            session_expired: false,
          },
        ],
      },
    });
    await expect(staffMember(db(), 'staff-9', { strict: true })).rejects.toThrow(/not a staff account/);
  });

  it('carries the role’s scopes into the member', async () => {
    stub({
      rpc: {
        staff_mfa_ticket: [
          {
            staff_role: 'compliance',
            mfa_required: true,
            mfa_confirmed: true,
            totp_issued: true,
            session_minutes: '240',
            last_seen_at: null,
            session_expired: false,
          },
        ],
      },
    });
    const resolved = (await staffMember(db(), 'staff-c'))!;
    expect(resolved.role).toBe('compliance');
    expect(resolved.scopes).toContain('audit.read');
    expect(resolved.scopes).not.toContain('payouts.approve');
  });

  it('refuses a scope the role does not hold, naming the role', () => {
    expect(() => requireScope(member({ role: 'dispatch' }), 'payouts.approve')).toThrow(/dispatch/);
    expect(scopeRefusal(member({ role: 'dispatch' }), 'payouts.approve')).toMatch(/needs payouts.approve/);
    expect(scopeRefusal(member({ role: 'finance' }), 'payouts.approve')).toBe('');
  });
});

/* ------------------------------------------------------------------------- */
/* Audit and session                                                          */
/* ------------------------------------------------------------------------- */

describe('the read audit', () => {
  it('refuses to return personal data when the audit could not be written', async () => {
    // The one failure the audit exists to prevent: data handed over with no record that it was.
    stub({ rpc: { log_read: null } });
    await expect(auditRead(db(), { resource: 'undal_orders' })).rejects.toThrow(/unaudited/);
  });

  it('passes the fields and the reason through', async () => {
    const calls = stub({ rpc: { log_read: 'audit-1' } });
    await auditRead(db(), {
      resource: 'undal_orders',
      target: 'order-1',
      fields: ['delivery_address', 'customer_phone'],
      reason: 'dispute review',
    });
    expect(calls[0]!.body).toMatchObject({
      p_resource: 'undal_orders',
      p_target: 'order-1',
      p_fields: ['delivery_address', 'customer_phone'],
      p_reason: 'dispute review',
    });
  });
});

describe('the session clock', () => {
  it('turns the database’s refusal into the sentence an operator reads', async () => {
    // The first call fails the way PostgREST fails; the second is the ticket the service
    // re-reads to find out *why*, because a status code is not a sentence.
    let call = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      call += 1;
      if (call === 1) return new Response('{}', { status: 403 });
      return new Response(
        JSON.stringify([
          {
            staff_role: 'finance',
            mfa_required: true,
            mfa_confirmed: true,
            totp_issued: true,
            session_minutes: '240',
            last_seen_at: '2026-12-03T12:00:00.000Z',
            session_expired: true,
          },
        ]),
        { status: 200 },
      );
    });
    await expect(touchSession(db(), 'staff-1')).rejects.toThrow(/session expired/i);
  });

  it('confirms a factor only when the database says it did', async () => {
    stub({ rpc: { confirm_totp: true } });
    expect(await confirmFactor(db(), 'staff-1', true)).toBe(true);
    stub({ rpc: { confirm_totp: false } });
    expect(await confirmFactor(db(), 'staff-1', false)).toBe(false);
  });
});
