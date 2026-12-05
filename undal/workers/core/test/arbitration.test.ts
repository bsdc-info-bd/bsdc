/**
 * Dispute evidence and the reviewer's view — Response 37.
 *
 * The database proves the party derivation and the append-only trigger
 * (`prove-order-lifecycle.sql`). What is tested here is what the reviewer is handed:
 *
 *   * the **refundable ceiling** is `total - refunded`, floored at zero — a screen that
 *     offers the full total twice pays twice;
 *   * the **facts already on file** are listed, so an operator at 23:00 is not reverse-
 *     engineering a JSON blob;
 *   * a photo with **no object** is refused before the database sees it, because "a picture
 *     is attached" is the one lie that closes a dispute;
 *   * the **object key** is namespaced by order and dispute, which is what makes a retention
 *     sweep one prefix delete.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { evidenceKey, fileEvidence, filingRules, readDispute, requireEvidence } from '../src/services/evidence.js';
import { arbitrationOf, substituteLine } from '../src/services/arbitration.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const ORDER = '9a000000-0000-4000-8000-000000000001';
const DISPUTE = '9e000000-0000-4000-8000-000000000001';
const LINE = '9b000000-0000-4000-8000-000000000001';
const ITEM = '9c000000-0000-4000-8000-000000000001';

const rawFile = (overrides: Record<string, unknown> = {}) => ({
  dispute: {
    id: DISPUTE,
    order_id: ORDER,
    opened_by: 'cust-1',
    status: 'open',
    resolution: '',
    created_at: '2026-12-04T12:00:00.000Z',
  },
  order: {
    id: ORDER,
    number: 'UND-2026-000123',
    status: 'delivered',
    totalPoisha: '36000',
    refundedPoisha: '0',
    placedAt: '2026-12-04T11:00:00.000Z',
    scheduledFor: null,
  },
  lines: [
    {
      id: LINE,
      qty: '2',
      cancelledQty: '0',
      unitPricePoisha: '21000',
      cancelledReason: '',
      substitutedFrom: '',
    },
  ],
  evidence: [],
  timeline: [{ from: 'on_the_way', to: 'delivered', actor: 'r1', reason: '', at: '2026-12-04T11:40:00.000Z' }],
  ...overrides,
});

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
/* Filing                                                                     */
/* ------------------------------------------------------------------------- */

describe('filing evidence', () => {
  it('refuses a photo with no uploaded object', async () => {
    stub({ rpc: { file_dispute_evidence: 'e1' } });
    await expect(
      fileEvidence(db(), { disputeId: DISPUTE, uid: 'cust-1', kind: 'photo', body: 'look at this' }),
    ).rejects.toThrow(/upload it first/);
  });

  it('refuses a note with no text', async () => {
    stub({ rpc: { file_dispute_evidence: 'e1' } });
    await expect(
      fileEvidence(db(), { disputeId: DISPUTE, uid: 'cust-1', kind: 'note', body: '   ' }),
    ).rejects.toThrow(/needs its text/);
  });

  it('refuses a key on something that is not a photograph', async () => {
    stub({ rpc: { file_dispute_evidence: 'e1' } });
    await expect(
      fileEvidence(db(), { disputeId: DISPUTE, uid: 'cust-1', kind: 'note', objectKey: 'x/y', body: 'cold' }),
    ).rejects.toThrow(/does not carry a photograph/);
  });

  it('files a photo with its key and reports the row', async () => {
    const calls = stub({ rpc: { file_dispute_evidence: 'e1' } });
    expect(
      await fileEvidence(db(), {
        disputeId: DISPUTE,
        uid: 'cust-1',
        kind: 'photo',
        objectKey: 'disputes/o/d/abc',
        body: 'the curry was cold',
      }),
    ).toEqual({ id: 'e1' });
    expect(calls[0]!.body).toMatchObject({ p_kind: 'photo', p_object_key: 'disputes/o/d/abc', p_body: 'the curry was cold' });
  });

  it('never reports evidence the database did not record', async () => {
    stub({ rpc: { file_dispute_evidence: null } });
    await expect(
      fileEvidence(db(), { disputeId: DISPUTE, uid: 'cust-1', kind: 'note', body: 'cold' }),
    ).rejects.toThrow(/not recorded/);
  });

  it('namespaces the object key by order and dispute', async () => {
    const key = evidenceKey(ORDER, DISPUTE);
    expect(key.startsWith(`disputes/${ORDER}/${DISPUTE}/`)).toBe(true);
    // Random suffix: a re-upload must not overwrite the evidence it replaces.
    expect(key).not.toBe(evidenceKey(ORDER, DISPUTE));
  });

  it('tells each party what they may file', () => {
    expect(filingRules('customer').kinds).toEqual(['photo', 'note']);
    expect(filingRules('vendor').kinds).toContain('ticket');
    expect(filingRules('admin').kinds).toContain('receipt');
  });
});

/* ------------------------------------------------------------------------- */
/* Reading                                                                    */
/* ------------------------------------------------------------------------- */

describe('the dispute file', () => {
  it('normalises the snake_case, string-numeric document', async () => {
    stub({ rpc: { dispute_file: [rawFile()] } });
    const file = await readDispute(db(), DISPUTE);
    expect(file.order.totalPoisha).toBe(36000);
    expect(file.lines[0]!.qty).toBe(2);
    expect(file.timeline[0]!.to).toBe('delivered');
  });

  it('says there is no such dispute rather than returning an empty file', async () => {
    stub({ rpc: { dispute_file: [] } });
    await expect(readDispute(db(), DISPUTE)).rejects.toThrow(/no such dispute/);
  });

  it('refuses to decide a refund on a dispute with nothing on file', async () => {
    stub({ rpc: { dispute_file: [rawFile()] } });
    await expect(requireEvidence(db(), DISPUTE)).rejects.toThrow(/no evidence yet/);
  });

  it('lets a dispute with evidence through', async () => {
    stub({
      rpc: {
        dispute_file: [
          rawFile({
            evidence: [
              {
                id: 'e1',
                uploaded_by: 'cust-1',
                party: 'customer',
                kind: 'photo',
                object_key: 'disputes/o/d/a',
                body: '',
                created_at: '2026-12-04T12:05:00.000Z',
              },
            ],
          }),
        ],
      },
    });
    const file = await requireEvidence(db(), DISPUTE);
    expect(file.evidence).toHaveLength(1);
    expect(file.evidence[0]!.party).toBe('customer');
  });
});

/* ------------------------------------------------------------------------- */
/* The reviewer's view                                                        */
/* ------------------------------------------------------------------------- */

describe('what a reviewer is handed', () => {
  const base = async (overrides: Record<string, unknown> = {}) => {
    stub({ rpc: { dispute_file: [rawFile(overrides)] } });
    return readDispute(db(), DISPUTE);
  };

  it('caps the refund at what has not already gone back', async () => {
    const file = await base({ order: { ...rawFile().order, refundedPoisha: '10000' } });
    const view = arbitrationOf(file, { party: 'admin', canDecide: true });
    expect(view.refundablePoisha).toBe(26000);
  });

  it('offers nothing on a fully refunded order', async () => {
    const file = await base({ order: { ...rawFile().order, refundedPoisha: '36000' } });
    const view = arbitrationOf(file, { party: 'admin', canDecide: true });
    expect(view.refundablePoisha).toBe(0);
    expect(view.nextStep).toMatch(/already fully refunded/);
  });

  it('lists the facts already on file', async () => {
    const file = await base({
      lines: [
        { id: LINE, qty: '2', cancelledQty: '1', unitPricePoisha: '21000', cancelledReason: 'out of beef', substitutedFrom: '' },
        { id: 'l2', qty: '1', cancelledQty: '0', unitPricePoisha: '5000', cancelledReason: '', substitutedFrom: 'Borhani' },
      ],
    });
    const view = arbitrationOf(file, { party: 'admin', canDecide: true });
    expect(view.facts.join(' | ')).toContain('1 of 2 cancelled: out of beef');
    expect(view.facts.join(' | ')).toContain('substituted for Borhani');
    expect(view.facts.join(' | ')).toContain('nothing has been refunded yet');
  });

  it('tells an operator with no evidence to ask for it before deciding', async () => {
    const file = await base();
    expect(arbitrationOf(file, { party: 'admin', canDecide: true }).nextStep).toMatch(/ask for it before deciding/);
  });

  it('does not offer a customer the decision', async () => {
    const file = await base();
    const view = arbitrationOf(file, { party: 'customer', canDecide: false });
    expect(view.canDecide).toBe(false);
    expect(view.nextStep).toMatch(/an operator decides this|add what you have/);
  });
});

/* ------------------------------------------------------------------------- */
/* Substitution                                                               */
/* ------------------------------------------------------------------------- */

describe('substituting a dish', () => {
  it('refuses a caller who is not the kitchen', async () => {
    stub({ rpc: {} });
    await expect(
      substituteLine(db(), {
        orderId: ORDER,
        lineId: LINE,
        itemId: ITEM,
        reason: 'we ran out of beef',
        caller: { uid: 'cust-1', isAdmin: false, storeOwner: false },
      }),
    ).rejects.toThrow(/only the kitchen/);
  });

  it('says the difference in words the customer can act on', async () => {
    stub({ rpc: { substitute_order_item: [{ new_line: 'new-1', price_delta_poisha: '-4000', new_total: '32000' }] } });
    const result = await substituteLine(db(), {
      orderId: ORDER,
      lineId: LINE,
      itemId: ITEM,
      reason: 'out of beef',
      caller: { uid: 'vendor-1', isAdmin: false, storeOwner: true },
    });
    expect(result.priceDeltaPoisha).toBe(-4000);
    expect(result.notice).toMatch(/৳40 cheaper/);
  });

  it('asks for acceptance when the replacement costs more', async () => {
    stub({ rpc: { substitute_order_item: [{ new_line: 'new-1', price_delta_poisha: '4000', new_total: '40000' }] } });
    const result = await substituteLine(db(), {
      orderId: ORDER,
      lineId: LINE,
      itemId: ITEM,
      reason: 'out of beef',
      caller: { uid: 'vendor-1', isAdmin: true, storeOwner: false },
    });
    expect(result.notice).toMatch(/accept it or cancel that line/);
  });

  it('refuses when the swap was not recorded', async () => {
    stub({ rpc: { substitute_order_item: [] } });
    await expect(
      substituteLine(db(), {
        orderId: ORDER,
        lineId: LINE,
        itemId: ITEM,
        reason: 'out of beef',
        caller: { uid: 'vendor-1', isAdmin: true, storeOwner: false },
      }),
    ).rejects.toThrow(/not recorded/);
  });
});
