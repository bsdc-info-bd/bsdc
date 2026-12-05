/**
 * The three conversions every admin-desk service needs.
 *
 * They live in their own file because they are the *only* place in this Worker
 * where a number coming back from PostgREST is trusted, and there are two files
 * that need them. Duplicating `Number()` is how one of the two copies ends up
 * missing, and a missing one turns a delivery fee of 20 taka into 20000.
 */
/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Postgres returns `numeric` as a **string** through PostgREST.
 *
 * Every money field in this file goes through here, and the `Number()` is not
 * decoration: `"2000" > 1000` is `false` in JavaScript only because the string is
 * coerced, and `"2000" + 1` is `"20001"`. One missed conversion in a pricing
 * preview is a delivery fee of twenty thousand taka.
 */
export function num(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `db.rpc` returns the body directly; a table function returns an array. */
export function firstRow<T>(value: unknown): T | null {
  if (Array.isArray(value)) return (value[0] as T) ?? null;
  return value === null || value === undefined ? null : (value as T);
}

