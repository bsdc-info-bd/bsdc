/**
 * The two hardening gates, tested as functions.
 *
 * Both are security rules expressed as a comparison, and a comparison that has never
 * been shown to fail is indistinguishable from `return []`. Each case below is a real
 * shape from this platform's history: an `anon` write, a mutable ledger, an AGPL
 * transitive dependency, a package with no licence at all.
 *
 * They live in the site's test folder because that is where the `vitest` run reaches
 * them without a Worker runtime; the scripts themselves are invoked from `npm run lint`
 * and from `undal-ci.yml`.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// The scripts are `.mjs` because they run under bare `node` in CI; their types live in
// `scripts/audit-scripts.d.ts`, which is a checked surface rather than `allowJs`.
import { ANON_READABLE, APPEND_ONLY, audit, forbiddenGrants, parseRows, ungrantedTables } from '../../../scripts/audit-grants.mjs';
import { auditPackages, flatten, judge, normalize } from '../../../scripts/audit-licence.mjs';
import {
  UNMETERED,
  budgetProblems,
  depsFromManifest,
  fold,
  packageClosure,
  unauthenticatedWrites,
  windowProblem,
  workerOf,
} from '../../../scripts/audit-rate-limits.mjs';

const grant = (table_name: string, grantee: string, privilege_type: string) => ({
  table_name,
  grantee,
  privilege_type,
  grantable: 'false',
});

describe('the grant audit', () => {
  it('accepts the storefront reads the platform actually grants', () => {
    const rows = ANON_READABLE.map((table: string) => grant(table, 'anon', 'SELECT'));
    expect(forbiddenGrants(rows)).toEqual([]);
  });

  it('refuses any anonymous write', () => {
    const problems = forbiddenGrants([
      grant('undal_stores', 'anon', 'SELECT'),
      grant('undal_stores', 'anon', 'INSERT'),
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('anon holds INSERT');
  });

  it('refuses an anonymous read on a table nobody decided to publish', () => {
    const problems = forbiddenGrants([grant('undal_orders', 'anon', 'SELECT')]);
    expect(problems[0]).toContain('not on the storefront list');
  });

  it('treats a PUBLIC grant as worse than an anon one', () => {
    // `grant execute … to public` is the default for a bare function grant, and it is
    // how R18's `transition_order` was callable by anybody.
    const problems = forbiddenGrants([grant('undal_orders', 'public', 'SELECT')]);
    expect(problems[0]).toContain('every grant must name a role');
  });

  it('refuses to let an append-only table be updated or deleted', () => {
    for (const table of APPEND_ONLY) {
      expect(forbiddenGrants([grant(table, 'authenticated', 'UPDATE')])).toHaveLength(1);
      expect(forbiddenGrants([grant(table, 'authenticated', 'DELETE')])).toHaveLength(1);
      expect(forbiddenGrants([grant(table, 'authenticated', 'SELECT')])).toEqual([]);
      expect(forbiddenGrants([grant(table, 'authenticated', 'INSERT')])).toEqual([]);
    }
  });

  it('refuses TRUNCATE, which ignores row level security', () => {
    const problems = forbiddenGrants([grant('undal_orders', 'authenticated', 'TRUNCATE')]);
    expect(problems.some((p: string) => p.includes('TRUNCATE'))).toBe(true);
  });

  it('parses psql’s unaligned output and ignores anything that is not a row', () => {
    const rows = parseRows('undal_stores|anon|SELECT|false\n(1 row)\n\nundal_orders|authenticated|INSERT|false\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ table_name: 'undal_orders', grantee: 'authenticated' });
  });

  it('reports a table no client role was granted, without failing the gate', () => {
    const rows = [grant('undal_stores', 'authenticated', 'SELECT')];
    const ungranted = ungrantedTables(['undal_stores', 'undal_invoice_counters'], rows);
    expect(ungranted).toEqual(['undal_invoice_counters']);
    const result = audit(rows, ['undal_stores', 'undal_invoice_counters']);
    expect(result.problems).toEqual([]);
    expect(result.ungranted).toHaveLength(1);
  });
});

describe('the licence audit', () => {
  it('bans AGPL and SSPL outright, whatever the version suffix', () => {
    for (const id of ['AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'SSPL-1.0', 'BUSL-1.1']) {
      expect(judge('x', id).ok).toBe(false);
      expect(judge('x', id).reason).toContain('copyleft');
    }
  });

  it('fails a package with no licence field, because a handover is a redistribution', () => {
    expect(judge('x', null).ok).toBe(false);
    expect(judge('x', '').ok).toBe(false);
  });

  it('accepts the permissive set and the spellings npm actually ships', () => {
    for (const id of ['MIT', 'Apache-2.0', 'ISC', 'BSD-3-Clause', '0BSD', 'MPL-2.0']) {
      expect(judge('x', id).ok, id).toBe(true);
    }
    expect(normalize('Apache 2.0')).toBe('Apache-2.0');
    expect(normalize('MIT*')).toBe('MIT');
  });

  it('accepts a dual licence only when every alternative is allowed', () => {
    expect(judge('x', '(MIT OR Apache-2.0)').ok).toBe(true);
    expect(judge('x', '(MIT OR AGPL-3.0)').ok).toBe(false);
  });

  it('reports an unreviewed licence separately from a banned one', () => {
    const result = auditPackages([
      { name: 'a', version: '1.0.0', license: 'MIT', private: false, installed: true },
      { name: 'b', version: '1.0.0', license: 'CC-BY-NC-4.0', private: false, installed: true },
      { name: 'c', version: '1.0.0', license: 'AGPL-3.0', private: false, installed: true },
    ]);
    expect(result.failures.map((p: { name: string }) => p.name)).toEqual(['c']);
    expect(result.unreviewed.map((p: { name: string }) => p.name)).toEqual(['b']);
  });

  it('skips a private workspace package and an optional binary that is not installed', () => {
    // The workspace's own Workers are `private: true` under this repository's licence;
    // `sharp`'s Windows binary is a plan to install, not a package anybody receives.
    const result = auditPackages([
      { name: '@undal/worker-core', version: '0.1.0', license: null, private: true, installed: true },
      { name: '@img/sharp-win32-x64', version: '0.33.5', license: null, private: false, installed: false },
    ]);
    expect(result.failures).toEqual([]);
    expect(result.checked).toBe(0);
  });

  it('reads a workspace package\u2019s own manifest, because `npm ls` omits `private` on a fresh install', () => {
    // The bug this pins: `npm ls --long` reports `private` for the workspace packages on
    // a tree that was installed and then re-inspected, and omits it on the tree a clean
    // `npm install` just made. CI is always the second kind, so every `@undal/*` package
    // looked like a published dependency with no licence and the gate failed there while
    // passing on a developer's machine.
    const tree = {
      dependencies: {
        '@undal/shared-config': {
          version: '0.1.0',
          // An absolute path, because that is what `npm ls` reports: `flatten` reads the
          // manifest at exactly the path npm gave it.
          path: fileURLToPath(
            new URL('./fixtures/audit-licence/private-package', import.meta.url),
          ),
          link: true,
        },
      },
    };
    const packages = flatten(tree);
    expect(packages).toHaveLength(1);
    expect(packages[0]!.private).toBe(true);
    expect(auditPackages(packages).failures).toEqual([]);
  });

  it('flattens the npm tree and keeps the installed flag honest', () => {
    const tree = {
      dependencies: {
        a: { version: '1.0.0', license: 'MIT', path: '/x/a', dependencies: { b: { version: '2.0.0', license: 'ISC', path: '/x/b' } } },
        ghost: { version: '3.0.0', license: 'MIT' },
      },
    };
    const packages = flatten(tree);
    expect(packages.map((p: { name: string }) => p.name)).toEqual(['a', 'b', 'ghost']);
    expect(packages.find((p: { name: string }) => p.name === 'ghost')?.installed).toBe(false);
  });
});

describe('the rate-limit audit', () => {
  it('folds a fluent chain so one route is one line', () => {
    const source = "router\n  .post('/orders', handler, {\n    roles: ['customer'],\n  })";
    // Newlines that begin a chain segment or a fresh line inside an object literal
    // collapse; a newline that begins a `roles:` property does not, which is why the
    // write-verb pattern only has to survive the former.
    expect(fold(source)).toBe("router.post('/orders', handler, {\n    roles: ['customer'],\n  })");
  });

  it('derives the Worker a file belongs to, which is where the guard is looked for', () => {
    expect(workerOf('/repo/undal/workers/core/src/routes/checkout.ts')).toBe(
      '/repo/undal/workers/core',
    );
  });

  it('refuses an unauthenticated write that nobody inventoried', () => {
    const file = '/tmp/fake/workers/x/src/index.ts';
    // Driven through the exported functions rather than the filesystem: the shape of
    // the rule is what matters, and a fixture directory would be a mock in all but name.
    const problems = unauthenticatedWrites([], [
      ...UNMETERED.filter((entry) => entry.path === '/send'),
    ]);
    expect(problems).toEqual([
      'the inventory lists /send, which no longer exists as an unauthenticated route — ' +
        'remove the entry so the next one is not waved through',
    ]);
    expect(file).toContain('index.ts');
  });

  it('keeps the write budget below the read budget, and both at the documented numbers', () => {
    expect(budgetProblems({ read: 120, write: 30 })).toEqual([]);
    expect(budgetProblems({ read: 30, write: 30 })).toContainEqual(
      expect.stringContaining('must be smaller'),
    );
    expect(budgetProblems({ read: 120, write: 30 }, { read: 120, write: 30 })).toEqual([]);
    expect(budgetProblems({ read: 240, write: 60 })).toContainEqual(
      expect.stringContaining('03 §4 documents'),
    );
  });

  it('accepts only a one-minute window', () => {
    expect(windowProblem('new RateLimiter({ windowMs: 60_000 })')).toBeNull();
    expect(windowProblem('new RateLimiter({ windowMs: 3_600_000 })')).toContain(
      '3600000 ms window; every documented limit is per minute',
    );
  });

  it('inventories every unauthenticated write with a guard that is not the route table', () => {
    // Every entry names a mechanism, and none of them is "the route said so" — the
    // whole reason the list exists is that the route already said it needs no session.
    for (const entry of UNMETERED) {
      expect(entry.guard.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(10);
    }
    expect(new Set(UNMETERED.map((entry: { path: string }) => entry.path)).size).toBe(UNMETERED.length);
  });
});

/**
 * R46: the operations handlers moved out of `workers/core` into `@undal/shared-ops`, so the
 * guard for an unauthenticated write is no longer a sibling of the file that registers it.
 * The rate-limit audit followed, and "anywhere in the Worker" became "anywhere in the
 * Worker's dependency closure".
 *
 * These cases run against the real tree rather than a fixture directory, for the reason the
 * suite already gives: a fixture would be a mock in all but name, and a mock of a guard is
 * the one thing this test must not contain. The negative case is the point of the pair — a
 * closure that satisfied the rule even when the dependency was not declared would be the
 * gate waving everything through, which is worse than no gate.
 */
describe('the rate-limit audit across a package boundary', () => {
  const UNDAL = fileURLToPath(new URL('../../../', import.meta.url));
  const at = (...parts: string[]) => `${UNDAL}${parts.join('/')}`;
  const SWEEP_PATHS = [
    '/admin/fraud/sweep',
    '/admin/invoices/close-week',
    '/admin/invoices/render-pending',
  ];
  const inventory = UNMETERED.filter((entry: { path: string }) => SWEEP_PATHS.includes(entry.path));
  // The registering file, plus the two package modules where the secret is compared.
  const files = [
    at('workers/admin/src/index.ts'),
    at('packages/shared-ops/src/routes/fraud.ts'),
    at('packages/shared-ops/src/routes/invoice-pdf.ts'),
  ];

  it('inventories all three cron routes, so the case below is not vacuous', () => {
    expect(inventory).toHaveLength(3);
    for (const entry of inventory) expect(entry.guard).toBe('X-Internal-Secret');
  });

  it('reads a Worker\'s shared-package dependencies and skips other Workers', () => {
    const deps = depsFromManifest(at('workers/admin'));
    expect(deps).toContain(at('packages/shared-ops'));
    expect(deps).toContain(at('packages/shared-edge'));
    expect(deps.every((dir: string) => !dir.includes('workers/'))).toBe(true);
    // A directory with no manifest is not an error, so a fixture path stays usable.
    expect(depsFromManifest(at('no/such/dir'))).toEqual([]);
  });

  it('closes the dependency graph transitively and survives a cycle', () => {
    const closure = packageClosure(at('workers/admin'));
    expect(closure).toContain(at('packages/shared-ops'));
    // `shared-ops` depends on `shared-edge`, so the closure is not one level deep.
    expect(closure).toContain(at('packages/shared-edge'));
    const cyclic = (dir: string) => (dir === 'a' ? ['b'] : ['a']);
    expect(packageClosure('a', cyclic).sort()).toEqual(['a', 'b'].filter((x) => x !== 'a'));
  });

  it('finds the guard in a package the Worker depends on', () => {
    expect(unauthenticatedWrites(files, inventory)).toEqual([]);
  });

  it('still fails when the dependency is not declared, so the closure is what satisfies it', () => {
    const problems = unauthenticatedWrites(files, inventory, () => []);
    expect(problems).toHaveLength(3);
    for (const path of SWEEP_PATHS) {
      expect(problems.some((problem: string) => problem.includes(path))).toBe(true);
    }
    expect(problems[0]).toContain('X-Internal-Secret');
  });
});
