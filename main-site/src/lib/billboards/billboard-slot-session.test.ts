import { describe, expect, it } from 'vitest';
import {
  BillboardSlotPageSession,
  billboardSlotPageSessionKey,
  selectBillboardPageSlot,
} from './billboard-slot-session';

const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

describe('native billboard page session', () => {
  it('keeps a current claim and excludes sibling claims without duplicating a unit', () => {
    const session = new BillboardSlotPageSession();
    expect(session.claim('one', 'a')).toBe(true);
    expect(session.claim('two', 'b')).toBe(true);
    expect(
      selectBillboardPageSlot(
        rows,
        0,
        session.hiddenIds(),
        session.exclusionsFor('one'),
        session.claimFor('one'),
        (id) => session.canUse('one', id),
      )?.id,
    ).toBe('a');
    expect(
      selectBillboardPageSlot(
        rows,
        0,
        session.hiddenIds(),
        session.exclusionsFor('two'),
        undefined,
        (id) => session.canUse('two', id),
      )?.id,
    ).not.toBe('a');
  });

  it('enforces three active claims and releases capacity on unmount', () => {
    const session = new BillboardSlotPageSession();
    expect(session.claim('one', 'a')).toBe(true);
    expect(session.claim('two', 'b')).toBe(true);
    expect(session.claim('three', 'c')).toBe(true);
    expect(session.canUse('four', 'd')).toBe(false);
    session.release('two');
    expect(session.canUse('four', 'd')).toBe(true);
    expect(session.claim('four', 'd')).toBe(true);
  });

  it('hides synchronously and selects a replacement', () => {
    const session = new BillboardSlotPageSession();
    session.claim('one', 'a');
    session.hide('one', 'a');
    expect(session.claimFor('one')).toBeUndefined();
    expect(session.canUse('two', 'a')).toBe(false);
    expect(
      selectBillboardPageSlot(
        rows,
        0,
        session.hiddenIds(),
        session.exclusionsFor('two'),
        undefined,
        (id) => session.canUse('two', id),
      )?.id,
    ).toBe('b');
  });

  it('refreshes siblings when a claim is replaced or released', () => {
    const session = new BillboardSlotPageSession();
    const initial = session.lifecycleRevision;
    session.claim('one', 'a');
    expect(session.lifecycleRevision).toBe(initial);
    session.claim('one', 'b');
    expect(session.lifecycleRevision).toBe(initial + 1);
    session.release('one');
    expect(session.lifecycleRevision).toBe(initial + 2);
  });

  it('isolates page and viewer sessions', () => {
    expect(billboardSlotPageSessionKey('page-a', 'user-a')).not.toBe(
      billboardSlotPageSessionKey('page-b', 'user-a'),
    );
    expect(billboardSlotPageSessionKey('page-a', 'user-a')).not.toBe(
      billboardSlotPageSessionKey('page-a', 'user-b'),
    );
  });
});
