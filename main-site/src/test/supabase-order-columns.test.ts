import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * PostgREST parses the `order` parameter itself and only accepts columns of
 * the table the request reads. A dotted column — `order=posts.published_at.desc`
 * — fails its parser and answers 400, which supabase-js surfaces as a failed
 * query rather than a wrong sort.
 *
 * That exact string once sat in `fetchPostsByTag`: every `/tag/*` page on the
 * site rendered its empty state and noindexed itself, while the trending rail
 * (plain columns, no join) kept counting the same posts correctly. This test
 * walks the source and fails the moment a dotted column reaches `.order(`
 * again — the failure mode is invisible at runtime, so it is worth a build-time
 * guard. To order by an embedded resource, pass `{ referencedTable }`; to keep
 * a sort that spans a join, read the other table instead.
 */

const SRC = join(process.cwd(), 'src');
const SKIP = /(\.test\.tsx?|\.d\.ts|setup\.ts)$/;

/** Every `.ts`/`.tsx` file under `src/`, tests excluded (they never query). */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || SKIP.test(entry.name)) return [];
    return [path];
  });
}

/**
 * The source of the first argument of every `.order(` call, quote- and
 * bracket-aware so a ternary (`sort === 'top' ? 'a' : 'b'`) or an options
 * object after the comma does not swallow or split the argument.
 */
function firstArgs(source: string): string[] {
  const args: string[] = [];
  let search = 0;
  for (;;) {
    const at = source.indexOf('.order(', search);
    if (at === -1) return args;
    const start = at + '.order('.length;
    let depth = 0;
    let quote: string | null = null;
    let i = start;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (quote !== null) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) break;
        depth -= 1;
      } else if (ch === ',' && depth === 0) break;
    }
    args.push(source.slice(start, i));
    search = start;
  }
}

/** The string literals inside one argument's source. */
function stringLiterals(fragment: string): string[] {
  const out: string[] = [];
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < fragment.length; i += 1) {
    const ch = fragment[i];
    if (quote === null) {
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        current = '';
      }
      continue;
    }
    if (ch === '\\') {
      current += fragment[i + 1] ?? '';
      i += 1;
      continue;
    }
    if (ch === quote) {
      out.push(current);
      quote = null;
      continue;
    }
    current += ch;
  }
  return out;
}

/** `posts.published_at`, `a.b` — a column with a table prefix in it. */
const DOTTED_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_]/;

describe('supabase order columns', () => {
  const files = sourceFiles(SRC);

  it('scans the whole source tree, not a token sample', () => {
    // A walk that silently matched nothing would pass every assertion below.
    expect(files.length).toBeGreaterThan(150);
  });

  it('never orders by a column of another table', () => {
    const violations: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const arg of firstArgs(source)) {
        for (const literal of stringLiterals(arg)) {
          if (DOTTED_COLUMN.test(literal)) {
            violations.push(`${file.replace(`${process.cwd()}/`, '')}: .order(${arg})`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('would catch the regression that emptied the tag pages', () => {
    // Proof the guard is not vacuous: the exact call that broke /tag/* fails
    // the same detector the scan above runs on.
    const broken = `query.order(sort === 'top' ? 'posts.likes_count' : 'posts.published_at', {
      ascending: false,
    })`;
    const hits = firstArgs(broken)
      .flatMap(stringLiterals)
      .filter((literal) => DOTTED_COLUMN.test(literal));
    expect(hits).toEqual(['posts.likes_count', 'posts.published_at']);
  });
});
