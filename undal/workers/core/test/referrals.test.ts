import { describe, expect, it } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * The invitation programme over HTTP — R44, `0193`.
 *
 * `prove-referrals.sql` will pin the SQL; this pins the seam, and the four assertions worth
 * reading are these:
 *
 *   * the share line is **built from the campaign the database returned**, so a code shared
 *     before a campaign change cannot promise ৳100 after it;
 *   * a code with the wrong length is refused **before the round trip**, with a sentence that
 *     says what a code is;
 *   * an invitation that trips a fraud signal comes back **202**, not 201, because nothing was
 *     granted — the caller must not show a success;
 *   * deciding a held invitation requires a note when voiding, and the note travels in the RPC
 *     body rather than being lost in the log.
 */

const TERMS = {
  active: true,
  campaignId: 'c1000000-0000-4000-8000-000000000001',
  name: 'Invite a friend — launch',
  inviterCreditPoisha: 10000,
  inviteeCreditPoisha: 10000,
  perInviterCap: 5,
  endsAt: '2027-12-04T00:00:00.000Z',
};

function card(overrides: Record<string, unknown> = {}) {
  return {
    code: '3F2A9C41B7DE',
    terms: TERMS,
    cap: 5,
    used: 2,
    paid: 1,
    pending: 1,
    remaining: 3,
    earnedPoisha: 10000,
    line: 'You have 3 of 5 invitations left.',
    shareLine:
      'Order on Undal with my code 3F2A9C41B7DE and ৳100 comes off your first order once it is delivered.',
    ...overrides,
  };
}

describe('GET /me/referral', () => {
  it('returns the card with the campaign and the share line', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        { method: 'POST', match: /rpc\/referral_status/, body: card() },
        { method: 'POST', match: /rpc\/referral_terms/, body: TERMS },
      ],
    });

    const response = await call(app, '/me/referral');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      code: string;
      remaining: number;
      terms: { perInviterCap: number };
      shareLine: string;
    };
    expect(payload.code).toBe('3F2A9C41B7DE');
    expect(payload.remaining).toBe(3);
    expect(payload.terms.perInviterCap).toBe(5);
    expect(payload.shareLine).toContain('৳100');
    expect(response.headers.get('cache-control')).toContain('private');
  });

  it('keeps the card’s own terms when no campaign is running', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        { method: 'POST', match: /rpc\/referral_status/, body: card() },
        {
          method: 'POST',
          match: /rpc\/referral_terms/,
          body: { active: false, inviterCreditPoisha: 0, inviteeCreditPoisha: 0, perInviterCap: 0 },
        },
      ],
    });

    const response = await call(app, '/me/referral');
    const payload = (await response.json()) as { terms: { active: boolean; perInviterCap: number } };
    expect(payload.terms.active).toBe(true);
    expect(payload.terms.perInviterCap).toBe(5);
  });

  it('counts the invitations still waiting, and names the reminder', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'GET',
          match: /pending_invitations/,
          body: [
            {
              invitee_name: 'Rahim',
              status: 'pending',
              created_at: '2026-11-20T10:00:00.000Z',
              days_waiting: 14,
              reminder_due: true,
            },
            {
              invitee_name: 'your friend',
              status: 'pending',
              created_at: '2026-12-02T10:00:00.000Z',
              days_waiting: 2,
              reminder_due: false,
            },
          ],
        },
      ],
    });

    const response = await call(app, '/me/referral/pending');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      remindersDue: number;
      invitations: Array<{ inviteeName: string; reminderDue: boolean }>;
      line: string;
    };
    expect(payload.count).toBe(2);
    expect(payload.remindersDue).toBe(1);
    expect(payload.invitations[0]!.inviteeName).toBe('Rahim');
    expect(payload.invitations[0]!.reminderDue).toBe(true);
    expect(payload.line.toLowerCase()).toContain('a nudge helps');
  });

  it('says so when nobody is waiting', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, '/me/referral/pending');
    const payload = (await response.json()) as { count: number; line: string };
    expect(payload.count).toBe(0);
    expect(payload.line).toContain('Nobody is waiting');
  });
});

describe('GET /me/streak', () => {
  it('returns the streak the database counted', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/customer_streak/,
          body: {
            weeks: 4,
            longestWeeks: 9,
            thisWeek: true,
            orders: 41,
            lifetimePoisha: 1_234_500,
            line: '4 weeks running.',
          },
        },
      ],
    });

    const response = await call(app, '/me/streak');
    const payload = (await response.json()) as { weeks: number; longestWeeks: number; line: string };
    expect(payload.weeks).toBe(4);
    expect(payload.longestWeeks).toBe(9);
    expect(payload.line).toBe('4 weeks running.');
  });
});

describe('POST /me/referral', () => {
  it('normalises a pasted code before it is sent', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/redeem_referral_v2/,
          body: {
            status: 'pending',
            inviteeCreditPoisha: 10000,
            inviterCreditPoisha: 10000,
            underReview: false,
            message: 'the credit is applied when your first order is delivered',
          },
        },
      ],
    });

    const response = await call(app, '/me/referral', {
      method: 'POST',
      body: { code: ' undal-3f2a-9c41b7de ' },
    });
    expect(response.status).toBe(201);
    const sent = requests.find((row) => row.url.includes('redeem_referral_v2'));
    expect((sent?.body as { p_code: string } | null)?.p_code).toBe('3F2A9C41B7DE');
  });

  it('takes the code out of a pasted share line', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/redeem_referral_v2/,
          body: {
            status: 'pending',
            inviteeCreditPoisha: 10000,
            inviterCreditPoisha: 10000,
            underReview: false,
            message: 'the credit is applied when your first order is delivered',
          },
        },
      ],
    });

    await call(app, '/me/referral', {
      method: 'POST',
      body: { code: 'Order on Undal with my code 3F2A9C41B7DE and ৳100 off' },
    });
    const sent = requests.find((row) => row.url.includes('redeem_referral_v2'));
    expect((sent?.body as { p_code: string } | null)?.p_code).toBe('3F2A9C41B7DE');
  });

  it('refuses a code of the wrong shape without calling the database', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, '/me/referral', { method: 'POST', body: { code: 'hello' } });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('12 letters and numbers');
    expect(requests).toHaveLength(0);
  });

  it('answers 202 when the invitation is held for review', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/redeem_referral_v2/,
          body: {
            status: 'void',
            inviteeCreditPoisha: 10000,
            inviterCreditPoisha: 10000,
            underReview: true,
            message: 'this invitation is under review',
          },
        },
      ],
    });

    const response = await call(app, '/me/referral', {
      method: 'POST',
      body: { code: '3F2A9C41B7DE' },
    });
    expect(response.status).toBe(202);
    const payload = (await response.json()) as { underReview: boolean; status: string };
    expect(payload.underReview).toBe(true);
    expect(payload.status).toBe('void');
  });
});

describe('the review queue', () => {
  it('refuses a non-staff caller before any query', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, '/admin/referrals/held');
    expect(response.status).toBe(403);
  });

  it('reads the queue for staff, highest risk first as the database ordered it', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        { method: 'GET', match: /undal_staff/, body: [{ uid: 'staff-1' }] },
        {
          method: 'GET',
          match: /held_referrals/,
          body: [
            {
              referral_id: 'd1000000-0000-4000-8000-000000000001',
              inviter_uid: 'cust-1',
              invitee_uid: 'cust-2',
              signals: ['same phone number', 'same display name'],
              risk: 70,
              created_at: '2026-12-01T09:00:00.000Z',
              inviter_invites: 4,
            },
          ],
        },
      ],
    });

    const response = await call(app, '/admin/referrals/held');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      referrals: Array<{ signals: string[]; risk: number }>;
      line: string;
    };
    expect(payload.count).toBe(1);
    expect(payload.referrals[0]!.risk).toBe(70);
    expect(payload.referrals[0]!.signals).toContain('same phone number');
    expect(payload.line).toContain('highest risk');
  });

  it('requires a note to void and passes the decision through', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        { method: 'GET', match: /undal_staff/, body: [{ uid: 'staff-1' }] },
        {
          method: 'POST',
          match: /rpc\/decide_referral/,
          body: { status: 'void', note: 'same phone as the inviter' },
        },
      ],
    });

    const refused = await call(app, '/admin/referrals/d1000000-0000-4000-8000-000000000001/decide', {
      method: 'POST',
      body: { release: false, note: '' },
    });
    expect(refused.status).toBe(400);

    const accepted = await call(app, '/admin/referrals/d1000000-0000-4000-8000-000000000001/decide', {
      method: 'POST',
      body: { release: false, note: 'same phone as the inviter' },
    });
    expect(accepted.status).toBe(200);
    const sent = requests.find((row) => row.url.includes('decide_referral'));
    expect((sent?.body as { p_release: boolean } | null)?.p_release).toBe(false);
    expect((sent?.body as { p_note: string } | null)?.p_note).toBe('same phone as the inviter');
  });
});
