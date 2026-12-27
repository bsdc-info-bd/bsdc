import { describe, expect, it } from 'vitest';
import { AdSlotPageSession, adSlotPageSessionKey, selectAdSlot } from './ad-slot-session';

const rows = ['a', 'b', 'c', 'd'].map((creativeId) => ({ creativeId }));

describe('paid page-session allocation', () => {
  it('uses the requested index but falls back instead of duplicating a sibling claim', () => {
    expect(selectAdSlot(rows, 1, new Set(), new Set())).toEqual(rows[1]);
    expect(selectAdSlot(rows, 0, new Set(), new Set(['a']))).toEqual(rows[1]);
    expect(selectAdSlot(rows, 1, new Set(), new Set(['a', 'b']))).toEqual(rows[2]);
  });

  it('keeps a current claim and filters persisted or newly hidden creatives', () => {
    const current = selectAdSlot(rows, 0, new Set(), new Set(), 'b');
    expect(current).toEqual(rows[1]);
    const hidden = new Set(['b']);
    expect(selectAdSlot(rows, 0, hidden, new Set(), 'b')).toEqual(rows[0]);
  });

  it('enforces three paid units and releases a slot for replacement', () => {
    const session = new AdSlotPageSession();
    expect(session.claim('one', 'a')).toBe(true);
    expect(session.claim('two', 'b')).toBe(true);
    expect(session.claim('three', 'c')).toBe(true);
    expect(session.canUse('four', 'd')).toBe(false);
    expect(session.claim('four', 'd')).toBe(false);
    expect(session.exclusionsFor('four')).toEqual(new Set(['a', 'b', 'c']));

    session.release('two');
    expect(session.canUse('four', 'd')).toBe(true);
    expect(session.claim('four', 'd')).toBe(true);
    expect(session.claimFor('four')).toBe('d');
  });

  it('makes a hide immediately visible to siblings and releases its claim', () => {
    const session = new AdSlotPageSession();
    session.claim('one', 'a');
    session.hide('one', 'a');
    expect(session.claimFor('one')).toBeUndefined();
    expect(session.hiddenIds()).toEqual(new Set(['a']));
    expect(session.canUse('two', 'a')).toBe(false);
    expect(selectAdSlot(rows, 0, session.hiddenIds(), session.exclusionsFor('two'))).toEqual(
      rows[1],
    );
  });

  it('isolates page and identity sessions', () => {
    expect(adSlotPageSessionKey('/p/one', null)).not.toBe(adSlotPageSessionKey('/p/two', null));
    expect(adSlotPageSessionKey('/p/one', 'member-a')).not.toBe(
      adSlotPageSessionKey('/p/one', 'member-b'),
    );
  });
});
