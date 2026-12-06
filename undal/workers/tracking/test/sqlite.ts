/**
 * A real SQLite behind the D1 interface.
 *
 * The point of replacing D1 for a test is that the *SQL* is what can be wrong — a
 * missing column, an upsert that conflicts on the wrong key, a statement that
 * throws only when the table is empty. A hand-written fake that returns canned rows
 * proves that the TypeScript compiles, which TypeScript already proved.
 *
 * So this is `node:sqlite` — the engine bundled with Node 22+ — dressed as
 * `D1Database`. It reads the same `schema.sql` the deploy applies, so a migration
 * that adds a column without being added to the schema file fails here first.
 *
 * `node:sqlite` is still flagged experimental and its type declarations are not in
 * `@types/node` for every version, so it is loaded through `createRequire` and typed
 * as the small surface used below. That is honest: the API is unstable, the test
 * asserts behaviour rather than types.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

interface Statement {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): { changes: number };
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}

// `fileURLToPath` resolves against Node's own `URL` type; the Workers lib declares a
// global `URL` that is structurally different, so the string form is passed instead.
const SCHEMA_PATH = fileURLToPath(new URL('../schema.sql', import.meta.url).href);

/**
 * The D1 surface `store.ts` uses, backed by a fresh in-memory database with the
 * real schema applied.
 *
 * `all()` and `run()` are declared to return promises because that is what D1 does.
 * `DELETE`/`INSERT`/`UPDATE` are routed through `run()` so `meta.changes` is real —
 * the purge reports how many rows it removed, and a fake that always said 1 would
 * hide a `WHERE` clause that matches nothing.
 */
export function sqliteDb(): { prepare(query: string): { all(): Promise<{ results?: Array<Record<string, unknown>>; meta?: { changes?: number } }>; run(): Promise<{ meta?: { changes?: number } }> } } {
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Database };
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(SCHEMA_PATH, 'utf8'));

  return {
    prepare(query: string) {
      const statement = db.prepare(query);
      const isRead = /^\s*select/i.test(query);
      return {
        async all() {
          if (isRead) return { results: statement.all() as Array<Record<string, unknown>> };
          const result = statement.run();
          return { results: [], meta: { changes: result.changes } };
        },
        async run() {
          const result = statement.run();
          return { meta: { changes: result.changes } };
        },
      };
    },
  };
}

/** Execute a statement directly, for asserting what the Worker wrote. */
export function raw(db: { prepare(query: string): { all(): Promise<{ results?: Array<Record<string, unknown>> }> } }, sql: string): Promise<Array<Record<string, unknown>>> {
  return db.prepare(sql).all().then((result) => result.results ?? []);
}

export function isSqliteAvailable(): boolean {
  try {
    require('node:sqlite');
    return true;
  } catch {
    return false;
  }
}
