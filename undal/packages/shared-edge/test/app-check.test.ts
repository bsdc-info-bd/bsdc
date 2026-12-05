import { describe, expect, it } from 'vitest';
import { APP_CHECK_NONE_FACTOR, APP_CHECK_UNKNOWN_FACTOR } from '@undal/shared-config';
import { decide, effectiveLimit, verdictOf } from '../src/app-check.js';
import { RateLimiter } from '../src/rate-limit.js';

const withHeader = (value?: string): Request =>
  new Request('https://core.api.undal.bsdc.info.bd/v1/health', {
    headers: value === undefined ? {} : { 'X-Firebase-AppCheck': value },
  });

describe('the App Check verdict', () => {
  it('reads the four values Firebase can produce, and nothing else', () => {
    expect(verdictOf(withHeader('VERIFIED'))).toBe('VERIFIED');
    expect(verdictOf(withHeader(' unknown '))).toBe('UNKNOWN');
    expect(verdictOf(withHeader('UNVERIFIED'))).toBe('UNVERIFIED');
    expect(verdictOf(withHeader())).toBe('NONE');
    expect(verdictOf(withHeader('yes-trust-me'))).toBe('NONE');
  });

  it('charges an unattested caller a fraction, not a refusal', () => {
    expect(decide(withHeader('VERIFIED')).factor).toBe(1);
    expect(decide(withHeader('UNKNOWN')).factor).toBe(APP_CHECK_UNKNOWN_FACTOR);
    expect(decide(withHeader('UNVERIFIED')).factor).toBe(APP_CHECK_UNKNOWN_FACTOR);
    expect(decide(withHeader()).factor).toBe(APP_CHECK_NONE_FACTOR);
  });

  it('never lets a reduced budget round down to nothing', () => {
    // A factor larger than the limit would floor to 0 and turn a first launch into a
    // permanent 429 that reads as an outage.
    expect(effectiveLimit(1, 10)).toBe(1);
    expect(effectiveLimit(120, 3)).toBe(40);
    expect(effectiveLimit(30, 2)).toBe(15);
    expect(effectiveLimit(120, 0)).toBe(120);
    expect(effectiveLimit(120, Number.NaN)).toBe(120);
  });
});

describe('the limiter with a per-request ceiling', () => {
  it('shares one window and moves only the ceiling', () => {
    let now = 0;
    const limiter = new RateLimiter({ limit: 100, windowMs: 60_000, now: () => now });
    // Three requests on a 5-request budget: allowed, and the count is real.
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.consume('u:1', 5).allowed).toBe(true);
    }
    // Two more fit; the sixth does not — proving the reduced ceiling is what is enforced.
    expect(limiter.consume('u:1', 5).allowed).toBe(true);
    expect(limiter.consume('u:1', 5).allowed).toBe(true);
    expect(limiter.consume('u:1', 5).allowed).toBe(false);
  });

  it('cannot be raised above the limiter’s own limit by a header', () => {
    const limiter = new RateLimiter({ limit: 2, windowMs: 60_000, now: () => 0 });
    expect(limiter.consume('u:1', 1000).allowed).toBe(true);
    expect(limiter.consume('u:1', 1000).allowed).toBe(true);
    expect(limiter.consume('u:1', 1000).allowed).toBe(false);
  });

  it('never reports a negative remaining', () => {
    const limiter = new RateLimiter({ limit: 10, windowMs: 60_000, now: () => 0 });
    expect(limiter.consume('u:1', 2).remaining).toBe(1);
    expect(limiter.consume('u:1', 2).remaining).toBe(0);
    expect(limiter.consume('u:1', 2).remaining).toBe(0);
  });
});
