/**
 * Two adapters over one set of statements.
 *
 * `d1.ts` builds SQL; this file runs it. Production wraps a D1 binding, tests wrap
 * a real SQLite engine. Neither adapter contains logic, which is the point: the
 * difference between what CI proves and what ships is a dozen lines of plumbing,
 * not a parallel implementation that can drift.
 */
import type { D1Database } from './env.js';

/** What a single statement answered. */
export interface QueryResult {
  readonly rows: Array<Record<string, unknown>>;
  readonly changes: number;
}

/**
 * Run one statement against D1.
 *
 * D1 answers reads through `all()` and writes through `run()`, and only the latter
 * reports `meta.changes` reliably — so a `DELETE` goes through `run` and a `SELECT`
 * through `all`. Deciding by the statement's first word rather than by a flag keeps
 * the call sites from having to know which kind of statement they built.
 */
export async function query(db: D1Database, sql: string): Promise<QueryResult> {
  const statement = db.prepare(sql);
  if (/^\s*select/i.test(sql)) {
    const result = await statement.all();
    return { rows: (result.results ?? []) as Array<Record<string, unknown>>, changes: 0 };
  }
  const result = await statement.run();
  return { rows: [], changes: result.meta?.changes ?? 0 };
}

export async function one(db: D1Database, sql: string): Promise<Record<string, unknown> | null> {
  const { rows } = await query(db, sql);
  return rows[0] ?? null;
}

export async function many(db: D1Database, sql: string): Promise<Array<Record<string, unknown>>> {
  return (await query(db, sql)).rows;
}

export async function write(db: D1Database, sql: string): Promise<number> {
  return (await query(db, sql)).changes;
}

/** Run a list of statements and total what they changed. */
export async function writeAll(db: D1Database, statements: readonly string[]): Promise<number> {
  let total = 0;
  for (const statement of statements) total += await write(db, statement);
  return total;
}
