/**
 * The rider's half of COD — Response 22.
 *
 * These are the tests for the loop that did not close: `0172` could approve a
 * declaration, and no rider could make one. Each case here is a thing the rider app
 * does at the moment it hands cash back, and the ones that matter most are the
 * failures a rider cannot recover from on their own — a shortfall nobody told them
 * about, a proof that was not uploaded through us, a correction that would have
 * written an audit row for a double tap.
 */
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@undal/shared-edge';
import {
  correctRemittance,
  declareRemittance,
  proofUrlsAreOurs,
  riderCashInHand,
  riderDeclarations,
  validateDeclaration,
} from '../src/services/cod-rider.js';
import type { RemittanceDraft } from '../src/services/admin-desk-types.js';

const CLOUD = 'undal';
const PREFIX = `https://res.cloudinary.com/${CLOUD}/image/upload/undal/cod_proof/`;

function draft(overrides: Partial<RemittanceDraft> = {}): RemittanceDraft {
  return {
    amountPoisha: 120000,
    bkashTxid: 'BKA12345XY',
    selfieUrl: `${PREFIX}selfie.jpg`,
    screenshotUrls: [`${PREFIX}proof.jpg`],
    senderNumber: '01710000009',
    senderName: 'COD Rider',
    note: '',
    ...overrides,
  };
}

interface Call {
  fn: string;
  args: Record<string, unknown>;
}

function rpcClient(payload: unknown): { client: SupabaseClient; calls: Call[] } {
  const calls: Call[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return payload;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('what a rider is holding', () => {
  it('reads the shortfall and the total owed beside the cash in hand', async () => {
    const { client, calls } = rpcClient([
      {
        locked_shifts: 2,
        cash_poisha: '185000',
        pending_remittances: 1,
        shortfall_poisha: '65000',
        owed_poisha: '185000',
        blocked: true,
      },
    ]);
    const cash = await riderCashInHand(client, 'rider-1');

    expect(calls[0]?.fn).toBe('cod_account');
    expect(calls[0]?.args).toEqual({ p_rider_uid: 'rider-1' });
    expect(cash.cashPoisha).toBe(185000);
    expect(cash.shortfallPoisha).toBe(65000);
    expect(cash.owedPoisha).toBe(185000);
    expect(cash.blocked).toBe(true);
  });

  it('answers zeros for a rider who owes nothing', async () => {
    // `cod_account` returns one row always; a missing row would be a schema
    // change, and the app must not treat it as an error either way.
    const { client } = rpcClient([]);
    expect(await riderCashInHand(client, 'rider-2')).toEqual({
      lockedShifts: 0,
      cashPoisha: 0,
      pendingRemittances: 0,
      shortfallPoisha: 0,
      owedPoisha: 0,
      blocked: false,
    });
  });
});

describe('checking a declaration before the database sees it', () => {
  it('accepts a complete declaration', () => {
    expect(validateDeclaration(draft())).toEqual([]);
  });

  it('accepts a screenshot with no transaction id, because that is what people send', () => {
    expect(validateDeclaration(draft({ bkashTxid: '' }))).toEqual([]);
  });

  it('refuses a declaration with neither a txid nor a screenshot', () => {
    const issues = validateDeclaration(
      draft({ bkashTxid: '', selfieUrl: '', screenshotUrls: [] }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe('bkashTxid');
    // The message has to say why, not just "required": an empty box looks optional.
    expect(issues[0]?.message).toContain('nothing to check');
  });

  it('refuses a transaction id that is a phone number', () => {
    const issues = validateDeclaration(draft({ bkashTxid: '01710000009' }));
    expect(issues[0]?.path).toBe('bkashTxid');
    expect(issues[0]?.message).toContain('contains letters');
  });

  it('refuses a fractional amount', () => {
    const issues = validateDeclaration(draft({ amountPoisha: 120000.5 }));
    expect(issues[0]?.path).toBe('amountPoisha');
  });

  it('refuses a negative amount', () => {
    expect(validateDeclaration(draft({ amountPoisha: -1 }))[0]?.path).toBe('amountPoisha');
  });

  it('refuses a sender number that is not a bKash number', () => {
    const issues = validateDeclaration(draft({ senderNumber: '12345' }));
    expect(issues[0]?.path).toBe('senderNumber');
  });

  it('accepts a sender number with spaces and a country code', () => {
    expect(validateDeclaration(draft({ senderNumber: '+880 171 000 0009' }))).toEqual([]);
  });

  it('refuses a fifth screenshot', () => {
    const issues = validateDeclaration(
      draft({ screenshotUrls: [`${PREFIX}1.jpg`, `${PREFIX}2.jpg`, `${PREFIX}3.jpg`, `${PREFIX}4.jpg`, `${PREFIX}5.jpg`] }),
    );
    expect(issues[0]?.path).toBe('screenshotUrls');
  });
});

describe('a proof has to be our proof', () => {
  it('accepts URLs under the COD upload folder', () => {
    expect(proofUrlsAreOurs(draft(), CLOUD)).toEqual([]);
  });

  it('refuses an image from anywhere else on the internet', () => {
    const issues = proofUrlsAreOurs(
      draft({ screenshotUrls: ['https://example.com/bkash-receipt.png'] }),
      CLOUD,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain('not uploaded through Undal');
  });

  it('refuses a KYC document pasted in as a payment screenshot', () => {
    // The two purposes upload to different folders *so that* this check can be
    // exact; a shared folder would make the rule unenforceable.
    const issues = proofUrlsAreOurs(
      draft({
        screenshotUrls: [`https://res.cloudinary.com/${CLOUD}/image/upload/undal/kyc_document/nid.jpg`],
      }),
      CLOUD,
    );
    expect(issues).toHaveLength(1);
  });

  it('refuses any proof when uploads are not configured', () => {
    // No Cloudinary means no signed upload existed, so a URL claiming to be one
    // cannot be trusted — the alternative is accepting an arbitrary image.
    expect(proofUrlsAreOurs(draft(), undefined)[0]?.message).toContain('not configured');
  });

  it('says nothing about a declaration with no URLs at all', () => {
    expect(
      proofUrlsAreOurs(draft({ selfieUrl: '', screenshotUrls: [] }), CLOUD),
    ).toEqual([]);
  });
});

describe('filing a declaration', () => {
  it('sends the amount and the proof, and returns the shortfall', async () => {
    const { client, calls } = rpcClient([
      {
        id: 'rem-1',
        shiftId: 'shift-1',
        status: 'pending',
        amountPoisha: 120000,
        owedPoisha: 185000,
        shortfallPoisha: 65000,
        exact: false,
      },
    ]);
    const result = await declareRemittance(client, 'rider-1', 'shift-1', draft(), {
      cloud: CLOUD,
    });

    expect(calls[0]?.fn).toBe('submit_remittance');
    expect(calls[0]?.args).toMatchObject({
      p_shift_id: 'shift-1',
      p_amount_poisha: 120000,
      p_bkash_txid: 'BKA12345XY',
      p_sender_number: '01710000009',
    });
    // A shortfall is accepted — the app must be able to show it, not hide it.
    expect(result.shortfallPoisha).toBe(65000);
    expect(result.exact).toBe(false);
    expect(result.filedBy).toBe('rider-1');
  });

  it('strips whitespace out of the sender number, which is how bKash shows it', async () => {
    const { client, calls } = rpcClient([
      { id: 'r', shiftId: 's', status: 'pending', amountPoisha: 1, owedPoisha: 1, shortfallPoisha: 0, exact: true },
    ]);
    await declareRemittance(
      client,
      'rider-1',
      'shift-1',
      draft({ senderNumber: '+880 171 000 0009' }),
      { cloud: CLOUD },
    );
    expect(calls[0]?.args.p_sender_number).toBe('+8801710000009');
  });

  it('refuses before calling the database, with the field named', async () => {
    const { client, calls } = rpcClient([]);
    await expect(
      declareRemittance(client, 'rider-1', 'shift-1', draft({ bkashTxid: '', screenshotUrls: [] }), {
        cloud: CLOUD,
      }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('reports both a bad amount and missing proof in one answer', async () => {
    const { client } = rpcClient([]);
    try {
      await declareRemittance(
        client,
        'rider-1',
        'shift-1',
        draft({ amountPoisha: -5, bkashTxid: '', screenshotUrls: [] }),
        { cloud: CLOUD },
      );
      throw new Error('should have thrown');
    } catch (error) {
      const details = (error as { fields?: Array<{ path: string }> }).fields;
      // One round trip, every problem: a form that reports one error at a time is a
      // form people abandon.
      expect(details?.map((d) => d.path).sort()).toEqual(['amountPoisha', 'bkashTxid']);
    }
  });

  it('refuses a declaration that the database declined to record', async () => {
    const { client } = rpcClient(null);
    await expect(
      declareRemittance(client, 'rider-1', 'shift-1', draft(), { cloud: CLOUD }),
    ).rejects.toThrow();
  });
});

describe('correcting a pending declaration', () => {
  it('sends the new amount and the note', async () => {
    const { client, calls } = rpcClient([
      { id: 'rem-1', amountPoisha: 185000, owedPoisha: 185000, shortfallPoisha: 0 },
    ]);
    const result = await correctRemittance(client, 'rider-1', 'rem-1', 185000, 'sent the rest');

    expect(calls[0]?.fn).toBe('adjust_remittance');
    expect(calls[0]?.args).toEqual({
      p_remittance_id: 'rem-1',
      p_amount_poisha: 185000,
      p_reason: 'sent the rest',
    });
    expect(result.shortfallPoisha).toBe(0);
  });

  it('refuses a fractional correction', async () => {
    const { client, calls } = rpcClient([]);
    await expect(correctRemittance(client, 'r', 'rem-1', 1.5, '')).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('refuses a note too short to mean anything', async () => {
    // "ok" is not a reason. The audit log is the record of why an amount moved,
    // and a three-character note is noise in the one place that has to stay legible.
    const { client } = rpcClient([]);
    await expect(correctRemittance(client, 'r', 'rem-1', 100, 'ok')).rejects.toThrow();
  });

  it('allows a correction with no note at all', async () => {
    const { client } = rpcClient([
      { id: 'rem-1', amountPoisha: 100, owedPoisha: 100, shortfallPoisha: 0 },
    ]);
    await expect(correctRemittance(client, 'r', 'rem-1', 100, '')).resolves.toBeTruthy();
  });
});

describe('the declaration history', () => {
  it('computes the shortfall from the shift rather than trusting a column', async () => {
    const client = {
      select: async () => ({
        data: [
          {
            id: 'rem-1',
            shift_id: 'shift-1',
            status: 'pending',
            amount_poisha: '120000',
            reason: '',
            created_at: '2026-12-01T10:00:00Z',
            undal_rider_shifts: [{ cod_collected_poisha: '185000' }],
          },
          {
            id: 'rem-2',
            shift_id: 'shift-2',
            status: 'approved',
            amount_poisha: 5000,
            reason: '',
            created_at: '2026-11-30T10:00:00Z',
            undal_rider_shifts: null,
          },
        ],
      }),
    } as unknown as SupabaseClient;

    const rows = await riderDeclarations(client, 'rider-1');
    expect(rows[0]?.shortfallPoisha).toBe(65000);
    // A missing join is zero owed, not a crash and not a NaN.
    expect(rows[1]?.owedPoisha).toBe(0);
    expect(rows[1]?.shortfallPoisha).toBe(0);
  });

  it('never asks for more than fifty rows', async () => {
    let asked = 0;
    const client = {
      select: async (_table: string, opts: { limit?: number }) => {
        asked = opts.limit ?? 0;
        return { data: [] };
      },
    } as unknown as SupabaseClient;
    await riderDeclarations(client, 'rider-1', 5000);
    expect(asked).toBe(50);
  });
});
