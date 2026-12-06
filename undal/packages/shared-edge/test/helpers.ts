/**
 * Test-only helpers. Kept out of `src/` on purpose: nothing here ships.
 */

/** `"108.21"` → 10821. Used to assert that a formatted string matches poisha. */
export function parseCurrencySafe(value: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error(`not a currency string: ${value}`);
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '0').padEnd(2, '0'));
  return whole * 100 + fraction;
}
