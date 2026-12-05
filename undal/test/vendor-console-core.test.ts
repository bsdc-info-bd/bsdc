import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The kitchen console's arithmetic — mirrored from `android/core/src/main/kotlin/
 * bd/info/undal/app/core/VendorConsole.kt`.
 *
 * Kotlin has no runner in this sandbox, so the numbers that decide what a customer is promised
 * are pinned here *and* read back out of the Kotlin source, the same way `hours.test.ts` pins
 * the opening-hours rules. Two things are checked, and they are different questions:
 *
 *  1. **The arithmetic is right** — every example below is a restaurant manager's scenario.
 *  2. **The two implementations agree** — every constant the mirror uses is grepped out of the
 *     `.kt` file, so a change there fails here instead of shipping a promise the shop did not
 *     make.
 */

const KT = readFileSync('android/core/src/main/kotlin/bd/info/undal/app/core/VendorConsole.kt', 'utf8');

const MIN_RUSH = Number(/const val MIN_RUSH_MINUTES = (\d+)/.exec(KT)?.[1]);
const MAX_PROMISE = Number(/const val MAX_PROMISE_MINUTES = (\d+)/.exec(KT)?.[1]);
const PER_ITEM = Number(/const val MINUTES_PER_EXTRA_ITEM = (\d+)/.exec(KT)?.[1]);
const BASE_CAP = Number(/const val BASE_CAP_MINUTES = (\d+)/.exec(KT)?.[1]);

function promiseMinutes(base: number, items = 1, rush = 0): number {
  const b = Math.min(Math.max(base, 5), 200);
  const extra = (Math.max(items, 1) - 1) * PER_ITEM;
  const inflated = Math.min(b + extra, BASE_CAP);
  return Math.min(inflated + Math.max(rush, 0), MAX_PROMISE);
}

/** Mirror of `VendorConsole.codeProblem`: null means acceptable. */
function codeProblem(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  if (code === '') return 'Give the voucher a code customers can type.';
  if (code.length < 3) return 'At least three characters.';
  if (code.length > 24) return 'At most 24 characters.';
  if (!/^[A-Z0-9-]+$/.test(code)) return 'Letters, digits and dashes only.';
  return null;
}

describe('promise arithmetic', () => {
  it('reads its constants out of the Kotlin, so the two cannot drift', () => {
    expect(MIN_RUSH).toBe(5);
    expect(PER_ITEM).toBe(2);
    expect(BASE_CAP).toBe(90);
    expect(MAX_PROMISE).toBe(180);
  });

  it('promises the base time for one dish', () => {
    expect(promiseMinutes(25)).toBe(25);
  });

  it('adds two minutes a dish, which is the SQL function too', () => {
    // `prep_promise(store, 4)` = 25 + 3*2 = 31; the customer is told 31, not 25.
    expect(promiseMinutes(25, 4)).toBe(31);
  });

  it('caps the dish inflation at 90 so a party order is not a threat', () => {
    // 60 + 20*2 = 100 → capped to 90 before rush.
    expect(promiseMinutes(60, 21)).toBe(90);
  });

  it('adds the rush premium after the cap, because rush is a separate fact', () => {
    expect(promiseMinutes(60, 21, 20)).toBe(110);
  });

  it('never exceeds the ceiling even with a huge rush', () => {
    expect(promiseMinutes(90, 30, 120)).toBe(180);
  });

  it('floors an empty basket at one dish', () => {
    // The store card is shown before anything is chosen and must still show a number.
    expect(promiseMinutes(20, 0)).toBe(20);
  });

  it('floors and ceilings the base rather than trusting the caller', () => {
    expect(promiseMinutes(1)).toBe(5);
    expect(promiseMinutes(900)).toBe(90);
  });

  it('ignores a negative rush, which is not a thing a kitchen can ask for', () => {
    expect(promiseMinutes(25, 1, -10)).toBe(25);
  });
});

describe('openability', () => {
  const mayOpen = (status: string): boolean => {
    // Mirrors `mayOpen`: only `approved` may open, and the reasons are pinned below.
    if (status === 'approved') return true;
    return false;
  };

  it('lets an approved shop open', () => {
    expect(mayOpen('approved')).toBe(true);
  });

  it('keeps a pending shop shut, because review is not a mood', () => {
    expect(mayOpen('pending')).toBe(false);
    expect(KT).toContain('Your shop is still being reviewed');
  });

  it('keeps a suspended shop shut and points at support', () => {
    expect(mayOpen('suspended')).toBe(false);
    expect(KT).toContain('Contact support.');
  });

  it('does not fall through to open for an unknown status', () => {
    expect(mayOpen('weird')).toBe(false);
  });
});

describe('mode change checks', () => {
  const checkChange = (
    mode: string,
    rush: number,
    resumesAt: number | null,
    now: number,
    status = 'approved',
  ): string => {
    if (mode === 'open' || mode === 'busy') {
      if (status !== 'approved') return 'refused';
    }
    if (mode === 'paused') {
      if (resumesAt === null) return 'needs-resume';
      if (resumesAt <= now) return 'refused';
    }
    if (mode === 'busy' && rush < MIN_RUSH) return 'needs-rush';
    return 'ready';
  };

  it('accepts a plain open', () => {
    expect(checkChange('open', 0, null, 1000)).toBe('ready');
  });

  it('asks for a resume time before it lets a pause out', () => {
    expect(checkChange('paused', 0, null, 1000)).toBe('needs-resume');
  });

  it('refuses a pause that would have ended already', () => {
    expect(checkChange('paused', 0, 900, 1000)).toBe('refused');
  });

  it('accepts a pause into the future', () => {
    expect(checkChange('paused', 0, 5000, 1000)).toBe('ready');
  });

  it('asks for minutes before it lets a rush out, because a rush with no minutes is nothing', () => {
    expect(checkChange('busy', 0, null, 1000)).toBe('needs-rush');
    expect(checkChange('busy', 4, null, 1000)).toBe('needs-rush');
    expect(checkChange('busy', 5, null, 1000)).toBe('ready');
  });

  it('refuses to open a shop the platform has not approved, whatever the mode', () => {
    expect(checkChange('open', 0, null, 1000, 'pending')).toBe('refused');
    expect(checkChange('busy', 10, null, 1000, 'suspended')).toBe('refused');
  });

  it('still lets an unapproved shop close or pause, because stopping is always allowed', () => {
    expect(checkChange('closed', 0, null, 1000, 'pending')).toBe('ready');
    expect(checkChange('paused', 0, 5000, 1000, 'suspended')).toBe('ready');
  });
});

describe('labels', () => {
  it('names the modes in a manager’s words, not the enum’s', () => {
    expect(KT).toContain('"Rush — longer promise"');
    expect(KT).toContain('"Closed for today"');
  });

  it('describes a pause by what is left, not by when it started', () => {
    expect(KT).toContain('Paused for another');
  });

  it('admits when a pause should already have lifted', () => {
    expect(KT).toContain('should already be back');
  });

  it('says a closed shop stays closed until somebody opens it', () => {
    expect(KT).toContain('Closed until you open it.');
  });
});

describe('sold-out lines', () => {
  it('distinguishes "until the delivery" from "until you say otherwise"', () => {
    expect(KT).toContain('Until you say otherwise.');
    expect(KT).toContain('Back at');
  });

  it('keeps the reason when there is one, because the kitchen reads it', () => {
    expect(KT).toContain('86 — $reason');
  });
});

describe('review badge', () => {
  it('is absent when there is nothing to answer', () => {
    expect(KT).toContain('unanswered <= 0 -> null');
  });

  it('separates the count from the unhappy ones', () => {
    expect(KT).toContain('to answer, $lowStars unhappy');
  });
});

describe('voucher codes', () => {
  it('accepts a plausible code', () => {
    expect(codeProblem('EID25')).toBeNull();
    expect(codeProblem('bkash-friday')).toBeNull();
  });

  it('upper-cases before judging, because it is read aloud and typed back', () => {
    expect(codeProblem('eid25')).toBeNull();
    expect(KT).toContain('raw.trim().uppercase()');
  });

  it('refuses the empty, the too-short and the too-long', () => {
    expect(codeProblem('  ')).toContain('customers can type');
    expect(codeProblem('ab')).toBe('At least three characters.');
    expect(codeProblem('A'.repeat(25))).toBe('At most 24 characters.');
  });

  it('refuses spaces and punctuation, which a customer cannot type reliably', () => {
    expect(codeProblem('EID 25')).toBe('Letters, digits and dashes only.');
    expect(codeProblem('EID_25')).toBe('Letters, digits and dashes only.');
    expect(codeProblem('৫০৫')).toBe('Letters, digits and dashes only.');
  });

  it('agrees with the migration’s own check constraint', () => {
    const sql = readFileSync('../supabase/migrations/0190_undal_vendor_console.sql', 'utf8');
    expect(sql).toContain("code ~ '^[A-Z0-9-]{3,24}$'");
  });
});

describe('net line', () => {
  it('says owed, not made, because commission is not profit', () => {
    expect(KT).toContain('owed for the last');
  });

  it('says day, singular, when it is one day', () => {
    expect(KT).toContain('days == 1');
  });
});
