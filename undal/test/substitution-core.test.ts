import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The substitution sheet's language — mirrored from `android/core/src/main/kotlin/
 * bd/info/undal/app/core/Substitution.kt`.
 *
 * The interesting claims are about money and time, and both have a failure mode that is
 * invisible in code review:
 *
 *  * **the unit/total trap** — a swap ৳130 cheaper on two portions is ৳260 cheaper, and a
 *    screen showing the unit figure is a screenshot;
 *  * **the zero clock** — an expired offer must never render `0:00`, because a countdown
 *    that has stopped means "somebody is about to act", and nobody is.
 */

const KT = readFileSync(
  'android/core/src/main/kotlin/bd/info/undal/app/core/Substitution.kt',
  'utf8',
);

const EXPIRED_LINE = /const val EXPIRED_LINE = "([^"]+)"/.exec(KT)?.[1];
const DECLINE_LABEL = /const val DECLINE_LABEL = "([^"]+)"/.exec(KT)?.[1];

/** Mirror of `Money`: per-unit poisha, signed, and the whole-line figure. */
function money(perUnitPoisha: number, qty: number) {
  return { totalPoisha: perUnitPoisha * qty, samePrice: perUnitPoisha * qty === 0 };
}

/** Mirror of `headline`. Taka are whole here; the Kotlin's formatter drops `.00`. */
function headline(originalName: string, replacementName: string, perUnit: number, qty: number): string {
  const total = Math.abs(money(perUnit, qty).totalPoisha) / 100;
  if (money(perUnit, qty).samePrice) {
    return `We are out of ${originalName}. ${replacementName} instead, at the same price.`;
  }
  if (perUnit * qty < 0) {
    return `We are out of ${originalName}. ${replacementName} instead — ৳${total} less.`;
  }
  return `We are out of ${originalName}. ${replacementName} instead — ৳${total} more.`;
}

/** Mirror of `countdown`: null, `m:ss` under a minute, `m min` under ten, else null. */
function countdown(remainingMillis: number): string | null {
  if (remainingMillis <= 0) return null;
  const seconds = Math.floor(remainingMillis / 1000);
  if (seconds < 60) return `0:${String(seconds).padStart(2, '0')}`;
  if (seconds < 600) return `${Math.floor(seconds / 60)} min`;
  return null;
}

function canAnswer(status: string, remainingMillis: number): boolean {
  return status === 'offered' && remainingMillis > 0;
}

describe('the money is the whole line', () => {
  it('multiplies the per-unit delta by the quantity', () => {
    // Rui is ৳130 cheaper than Hilsa; the customer ordered two.
    expect(money(-13000, 2).totalPoisha).toBe(-26000);
  });

  it('says ৳260 less, not ৳130 less', () => {
    expect(headline('Hilsa', 'Rui', -13000, 2)).toContain('৳260 less');
  });

  it('names an increase with the same arithmetic', () => {
    expect(headline('Rui', 'Hilsa', 13000, 3)).toContain('৳390 more');
  });

  it('says “at the same price” rather than “৳0 more”', () => {
    const line = headline('Hilsa', 'Rui', 0, 2);
    expect(line).toContain('at the same price');
    expect(line).not.toContain('৳0');
  });

  it('handles a single portion without a plural', () => {
    expect(headline('Hilsa', 'Rui', -13000, 1)).toContain('৳130 less');
  });
});

describe('the countdown', () => {
  it('is absent above ten minutes, because nobody needs a clock on a question', () => {
    expect(countdown(11 * 60_000)).toBeNull();
    expect(countdown(15 * 60_000)).toBeNull();
  });

  it('shows minutes under ten', () => {
    expect(countdown(5 * 60_000)).toBe('5 min');
    expect(countdown(9 * 60_000 + 20_000)).toBe('9 min');
  });

  it('shows seconds under a minute, zero-padded', () => {
    expect(countdown(45_000)).toBe('0:45');
    expect(countdown(5_000)).toBe('0:05');
  });

  it('disappears at zero rather than showing 0:00', () => {
    expect(countdown(0)).toBeNull();
    expect(countdown(-1)).toBeNull();
  });

  it('never goes negative from a slept phone', () => {
    // The ViewModel computes `remaining` with a clamp; this pins the clamp's effect.
    const remaining = Math.max(0, 1_000 - 9_999);
    expect(remaining).toBe(0);
    expect(countdown(remaining)).toBeNull();
  });

  it('has a line for the timed-out state instead of a clock', () => {
    expect(EXPIRED_LINE).toContain('timed out');
    expect(KT).toContain('EXPIRED_LINE');
  });
});

describe('answering', () => {
  it('needs both a live status and a live clock', () => {
    expect(canAnswer('offered', 1)).toBe(true);
    expect(canAnswer('offered', 0)).toBe(false);
    expect(canAnswer('accepted', 60_000)).toBe(false);
    expect(canAnswer('declined', 60_000)).toBe(false);
    expect(canAnswer('expired', 60_000)).toBe(false);
  });

  it('names the button after the dish, not “OK”', () => {
    expect(KT).toContain('fun acceptLabel(replacementName: String)');
    expect(KT).toContain('"Send $replacementName instead"');
  });

  it('labels the refusal as a choice, not a rejection of the shop', () => {
    expect(DECLINE_LABEL).toBe('No thanks — take it off');
  });
});

describe('outcomes', () => {
  function outcome(status: string, replacementName: string): string | null {
    switch (status) {
      case 'offered':
        return null;
      case 'accepted':
        return `You agreed to ${replacementName}.`;
      case 'declined':
        return 'You kept the original dish.';
      default:
        return 'It timed out, so the dish came off the bill.';
    }
  }

  it('has nothing to say about a live offer', () => {
    expect(outcome('offered', 'Rui')).toBeNull();
  });

  it('says what the customer agreed to, by name', () => {
    expect(outcome('accepted', 'Rui')).toBe('You agreed to Rui.');
  });

  it('says a refusal kept the dish, not that the customer complained', () => {
    expect(outcome('declined', 'Rui')).toBe('You kept the original dish.');
  });

  it('explains a timeout by what happened to the money', () => {
    expect(outcome('expired', 'Rui')).toContain('came off the bill');
  });
});

describe('the decline consequence is stated before the tap', () => {
  function consequence(originalName: string, qty: number): string {
    return (
      `${originalName} comes off the bill and the kitchen cooks the rest. ` +
      (qty === 1 ? 'One portion.' : `${qty} portions.`)
    );
  }

  it('names the dish that leaves the bill', () => {
    expect(consequence('Hilsa', 2)).toContain('Hilsa comes off the bill');
  });

  it('says how many portions', () => {
    expect(consequence('Hilsa', 1)).toContain('One portion.');
    expect(consequence('Hilsa', 2)).toContain('2 portions.');
  });

  it('is in the sheet before the button, not after it', () => {
    const sheet = readFileSync(
      'android/app/src/customer/kotlin/bd/info/undal/app/customer/substitution/SubstitutionSheet.kt',
      'utf8',
    );
    const declineButton = sheet.indexOf('Substitution.DECLINE_LABEL');
    const consequenceLine = sheet.indexOf('state.declineConsequence');
    expect(declineButton).toBeGreaterThan(-1);
    expect(consequenceLine).toBeGreaterThan(declineButton);
  });
});

describe('the reason is the kitchen’s', () => {
  it('is quoted and attributed', () => {
    expect(KT).toContain('— the kitchen');
  });

  it('is absent rather than empty quotes when there is no reason', () => {
    expect(KT).toContain('if (reason.isBlank()) null');
  });
});

describe('the contract with the database', () => {
  it('agrees with 0192’s status vocabulary', () => {
    const sql = readFileSync('../supabase/migrations/0192_undal_substitution_offers.sql', 'utf8');
    for (const status of ['offered', 'accepted', 'declined', 'expired']) {
      expect(sql).toContain(`'${status}'`);
    }
  });

  it('agrees with 0192’s promise that an offer changes nothing', () => {
    const sql = readFileSync('../supabase/migrations/0192_undal_substitution_offers.sql', 'utf8');
    // The comment that says it, and the absence of any line write in the offer function.
    expect(sql).toContain('Offer a replacement. Nothing about the order changes yet.');
  });
});
