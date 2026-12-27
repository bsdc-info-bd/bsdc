import { beforeEach, describe, expect, it } from 'vitest';
import { markSoftRetry, resetSoftRecoveryForTests, shouldSoftRetry } from './soft-recovery';

describe('soft recovery ledger', () => {
  beforeEach(() => {
    resetSoftRecoveryForTests();
  });

  it('allows the first retry for a path', () => {
    expect(shouldSoftRetry('/tags')).toBe(true);
  });

  it('blocks the second retry inside the cooldown', () => {
    const now = Date.now();
    markSoftRetry('/tags', now);
    expect(shouldSoftRetry('/tags', now + 30_000)).toBe(false);
  });

  it('allows a retry again after the cooldown', () => {
    const now = Date.now();
    markSoftRetry('/tags', now);
    expect(shouldSoftRetry('/tags', now + 61_000)).toBe(true);
  });

  it('tracks paths independently', () => {
    const now = Date.now();
    markSoftRetry('/tags', now);
    expect(shouldSoftRetry('/tags', now + 1_000)).toBe(false);
    expect(shouldSoftRetry('/jobs', now + 1_000)).toBe(true);
  });

  it('treats query strings as part of the path key', () => {
    const now = Date.now();
    markSoftRetry('/jobs?page=2', now);
    expect(shouldSoftRetry('/jobs?page=2', now + 1_000)).toBe(false);
    expect(shouldSoftRetry('/jobs?page=3', now + 1_000)).toBe(true);
  });

  it('treats an unreadable ledger as retryable', () => {
    window.sessionStorage.setItem('bsdc.softRetry./broken', 'not-json{');
    expect(shouldSoftRetry('/broken')).toBe(true);
  });
});
