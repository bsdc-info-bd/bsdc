import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BILLBOARD_SHEET_COOLDOWN_MS,
  BILLBOARD_SHEET_MAX_PER_SESSION,
  billboardSheetMayOpen,
  billboardSheetRecordClose,
  billboardSheetRecordShow,
} from '@/lib/billboards/billboard-sheet-cadence';

describe('billboard bottom-sheet cadence', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('opens freely until the session budget is spent', () => {
    expect(billboardSheetMayOpen()).toBe(true);
    for (let shown = 1; shown < BILLBOARD_SHEET_MAX_PER_SESSION; shown += 1) {
      billboardSheetRecordShow();
      expect(billboardSheetMayOpen()).toBe(true);
    }
    billboardSheetRecordShow();
    expect(billboardSheetMayOpen()).toBe(false);
  });

  it('holds a cooldown after the reader closes the sheet', () => {
    const now = Date.now();
    billboardSheetRecordClose(now);
    expect(billboardSheetMayOpen(now + BILLBOARD_SHEET_COOLDOWN_MS - 1)).toBe(false);
    expect(billboardSheetMayOpen(now + BILLBOARD_SHEET_COOLDOWN_MS)).toBe(true);
  });

  it('treats broken storage as allowed so billboards are never hidden', () => {
    vi.spyOn(window.sessionStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(billboardSheetMayOpen()).toBe(true);
    vi.restoreAllMocks();
  });
});
