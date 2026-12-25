import { describe, expect, it } from 'vitest';
import { deliveryRunIncomplete, digestRunIncomplete } from './mesh-http';

describe('sibling run completeness', () => {
  it('rejects empty and outcome-free pending answers', () => {
    expect(deliveryRunIncomplete(null)).toBe(true);
    expect(deliveryRunIncomplete({})).toBe(true);
    expect(deliveryRunIncomplete({ waiting: 1, sent: 0, marked: 0 })).toBe(true);
    expect(deliveryRunIncomplete({ waiting: 1, failed: 1 })).toBe(true);
  });

  it('accepts zero-work, intentional skips, and older partial success answers', () => {
    expect(deliveryRunIncomplete({ waiting: 0, sent: 0, marked: 0 })).toBe(false);
    expect(deliveryRunIncomplete({ waiting: 1, sent: 0, marked: 0, skipped: 1 })).toBe(false);
    expect(deliveryRunIncomplete({ sent: 1, marked: 1 })).toBe(false);
  });

  it('does not treat a due digest with no terminal outcome as complete', () => {
    expect(digestRunIncomplete({ waiting: 1, due: 1, sent: 0, marked: 0 })).toBe(true);
    expect(digestRunIncomplete({ waiting: 0, due: 0, complete: true })).toBe(false);
  });
});
