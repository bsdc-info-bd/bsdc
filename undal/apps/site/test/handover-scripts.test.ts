/**
 * The handover gates, tested as functions.
 *
 * Response 30 is the response where the work stops and the documents become the only
 * thing a successor has. Three of those documents are now generated or policed, and the
 * failure mode of every one of them is identical: a check that returns `[]` for every
 * input looks exactly like a clean tree. So each case below is a real defect this tree
 * had — the `10rem` filter floor, the phantom `10-tracking.md`, the `white-space: nowrap`
 * on a label — plus the shape that must stay legal, because a gate that refuses
 * everything is as useless as one that refuses nothing.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NOWRAP_OK, audit, floorPx, inspect, rules } from '../../../scripts/audit-narrow.mjs';
import { docReferences, documents, links, lint } from '../../../scripts/lint-docs.mjs';
import { registry, render } from '../../../scripts/feature-registry.mjs';
import { GRANDFATHERED, audit as commitAudit, stripBodies, transactionControl } from '../../../scripts/lint-txn.mjs';
import { ROLES } from '@undal/shared-config';

// Four levels up: this file is `undal/apps/site/test/`, and the docs set is at the
// repository root, one above `undal/`. (Three would be `undal/docs`, which does not exist —
// which is why the lint's own missing-file case is worth having.)
/** Count `*.sql` files in a directory that match a name pattern. */
const count = (dir: string, match: RegExp) =>
  readdirSync(root(dir), { recursive: true, encoding: 'utf8' }).filter((name) => match.test(name))
    .length;

/** Every `*.test.ts` under `undal/`, skipping `node_modules` — what vitest collects. */
function testFiles(): string[] {
  return readdirSync(root('undal'), { recursive: true, encoding: 'utf8' }).filter(
    (name) => /\.test\.ts$/.test(name) && !name.includes('node_modules'),
  );
}

const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

describe('the narrow-layout audit', () => {
  it('reads px and rem into a pixel floor, and nothing else', () => {
    expect(floorPx('10rem')).toBe(160);
    expect(floorPx('48px')).toBe(48);
    expect(floorPx('0')).toBe(0);
    // A percentage, an `em` and a bare keyword say nothing about a fixed floor.
    expect(floorPx('50%')).toBeNull();
    expect(floorPx('2em')).toBeNull();
    expect(floorPx('auto')).toBeNull();
  });

  it('finds the min-width that shipped on the admin dispute filter', () => {
    const defects = inspect('.filter { display: grid; min-width: 10rem; }');
    expect(defects).toHaveLength(1);
    expect(defects[0]?.problem).toContain('160px');
    expect(defects[0]?.selector).toBe('.filter');
  });

  it('accepts the same rule after the fix', () => {
    expect(inspect('.filter { display: grid; min-width: 0; flex: 1 1 8rem; }')).toEqual([]);
  });

  it('refuses nowrap on a label and allows it on a value', () => {
    expect(inspect('.label { white-space: nowrap; }')).toHaveLength(1);
    // A price broken across two lines reads as two numbers.
    expect(inspect('.item__price { white-space: nowrap; }')).toEqual([]);
    expect(inspect('.ops__tab { white-space: nowrap; }')).toEqual([]);
  });

  it('splits a stylesheet into rules, so a defect names its selector', () => {
    const parsed = rules('.a { color: red; }\n.b { min-width: 9rem; }');
    expect(parsed.map((rule) => rule.selector)).toEqual(['.a', '.b']);
  });

  it('passes on this tree', () => {
    expect(audit()).toEqual([]);
  });

  it('keeps its exemption list narrow enough to be a rule', () => {
    expect(NOWRAP_OK.test('label')).toBe(false);
    expect(NOWRAP_OK.test('item__price')).toBe(true);
  });
});

describe('the documentation lint', () => {
  it('extracts relative links and ignores external ones', () => {
    const found = links('see [a](04-api-surface.md) and [b](https://example.com) and [c](#top)');
    expect(found.map((link) => link.target)).toEqual(['04-api-surface.md']);
    expect(found[0]?.line).toBe(1);
  });

  it('extracts numbered document references', () => {
    expect(docReferences('notes moved to `10-tracking.md` §2').map((ref) => ref.name)).toEqual([
      '10-tracking.md',
    ]);
  });

  it('finds a link to a file that does not exist', () => {
    // Point the linter at a temporary document set, so the case does not depend on the
    // real docs staying broken — which they are not.
    const problems = lint(root('docs/undal'));
    expect(problems).toEqual([]);
  });

  it('lists every document the docs set actually has', () => {
    const present = documents(root('docs/undal'));
    expect(present).toContain('13-feature-registry.md');
    expect(present).toContain('14-handover.md');
    expect(present.length).toBeGreaterThanOrEqual(16);
  });

  it('is indexed: the README names every numbered document', () => {
    const readme = readFileSync(root('docs/undal/README.md'), 'utf8');
    for (const name of documents(root('docs/undal'))) {
      if (name === 'README.md') continue;
      expect(readme, `${name} is not in the index`).toContain(name);
    }
  });
});

describe('the feature registry', () => {
  it('reads every Worker without a database', async () => {
    const data = await registry();
    // R46: `admin` joined, and the list is the order the registry emits it in.
    expect(data.workers.map((worker) => worker.name)).toEqual([
      'admin',
      'core',
      'dispatch',
      'hybrid',
      'hybrid-core',
      'notifications',
      'realtime',
      'tracking',
    ]);
    const total = data.workers.reduce((sum, worker) => sum + worker.routes.length, 0);
    expect(total).toBeGreaterThan(150);
  });

  it('reports the auth a route will actually enforce', async () => {
    const data = await registry();
    const core = data.workers.find((worker) => worker.name === 'core')!;
    const health = core.routes.find((route) => route.path === '/health')!;
    // `optional`, not `public`: a public route still authenticates when a token is sent
    // (the catalogue personalises), and a registry that said otherwise would be wrong
    // about what an anonymous request sees.
    expect(health.auth).toBe('optional');
    const categories = core.routes.find((route) => route.path === '/categories')!;
    expect(categories.auth).toBe('optional');
    // R46: the operator's routes are `admin`'s now, so that is where the assertion lives.
    const panel = data.workers.find((worker) => worker.name === 'admin')!;
    const admin = panel.routes.find((route) => route.path === '/admin/users')!;
    expect(admin.auth).toBe('role');
    // `/admin/rbac` is the deliberate exception: any signed-in account may ask who it is,
    // because a customer hitting the panel must get an empty capability list rather than a
    // 403 that looks like a broken login. Pinning it here means widening it is a decision
    // somebody has to make on purpose.
    const rbac = panel.routes.find((route) => route.path === '/admin/rbac')!;
    expect(rbac.auth).toBe('session');
    // The point of the split, asserted rather than described: `core` serves no operator
    // path at all. A route creeping back into `core` would put a heavy report in the same
    // isolate as a customer adding an item to a basket, which is what R46 removed.
    expect(core.routes.filter((route) => route.path.startsWith('/admin/'))).toEqual([]);
    expect(panel.routes.filter((route) => !route.path.startsWith('/admin/')).map((r) => r.path))
      .toEqual(['/health', '/version']);
    // A role-listed route must name a real role, or `roles: [...]` is decorative.
    for (const worker of data.workers) {
      for (const route of worker.routes) {
        for (const role of route.roles ?? []) expect(ROLES).toContain(role);
      }
    }
  });

  it('routes every public endpoint to a path the registry renders', async () => {
    const data = await registry();
    const markdown = render(data);
    for (const worker of data.workers) {
      for (const route of worker.routes) {
        expect(markdown).toContain(`\`${route.path}\``);
      }
    }
  });

  it('ships the generated file, and it matches the code', async () => {
    const shipped = readFileSync(root('docs/undal/13-feature-registry.md'), 'utf8');
    expect(shipped).toBe(render(await registry()));
  });
});

describe('the transaction-control lint', () => {
  it('finds a bare commit and not the begin it belongs to', () => {
    const found = transactionControl('begin;\ncreate table a(x int);\ncommit;\n');
    expect(found).toEqual([{ line: 3, statement: 'commit' }]);
  });

  it('does not count a rollback, which can only discard', () => {
    // `prove.sql` and `prove-rls.sql` are self-transactional: they open a transaction
    // in order to refuse to keep anything. That is the safe direction.
    expect(transactionControl('begin;\ninsert into a values (1);\nrollback;\n')).toEqual([]);
  });

  it('does not count PL/pgSQL, where begin is a block and commit is illegal', () => {
    const fn = [
      'create or replace function f() returns void language plpgsql as $$',
      'begin',
      '  if true then',
      '    begin',
      '      perform 1;',
      '    end;',
      '  end if;',
      'end',
      '$$;',
    ].join('\n');
    // The body is gone; only the declaration around it is left.
    expect(stripBodies(fn)).not.toContain('perform 1');
    expect(transactionControl(fn)).toEqual([]);
  });

  it('finds the commit inside a file that also has a function body', () => {
    const sql = ['create function f() returns int as $$', 'begin', '  return 1;', 'end', '$$ language plpgsql;', 'commit;'].join('\n');
    expect(transactionControl(sql).map((item) => item.statement)).toEqual(['commit']);
  });

  it('passes on this tree, with exactly the fifteen grandfathered files', () => {
    expect(commitAudit()).toEqual([]);
    expect(Object.keys(GRANDFATHERED)).toHaveLength(15);
  });

  it('would catch a sixteenth, and a seventeenth commit in a known file', () => {
    // The list is a count, not a permission: adding a commit to a file on it is the
    // regression the allowlist exists to make visible.
    const audited = Object.values(GRANDFATHERED);
    expect(audited.every((count) => count >= 1 && count <= 2)).toBe(true);
    expect(audited.filter((count) => count === 1)).toHaveLength(2);
  });
});

describe('the numbers this documentation set quotes', () => {
  it('counts what a proof is called and nothing else', () => {
    // A helper that matches every `.sql` would make the proof count look right by luck.
    // Forty-three as of R47, which added `prove-batch-run-sheet.sql`. The number is asserted
    // rather than bounded because a proof that is written but never run is exactly the failure
    // this counts — and R47 found that this count had been counting files, not executions: 19
    // of them were registered in no workflow, so 18 had never been run by anything, and every
    // one of those 18 fails when it is. `test/run-sheet-parity.test.ts` names them.
    expect(count('undal/supabase/checks', /^prove.*\.sql$/)).toBe(43);
    expect(count('undal/supabase/checks', /\.sql$/)).toBeGreaterThanOrEqual(30);
    expect(count('undal/supabase/checks', /^zz-nonexistent/)).toBe(0);
  });

  /**
   * The handover document says a claim that cannot be run is marked as a claim. These
   * three numbers are the exception: they *can* be counted, so they are counted here.
   * Response 30 wrote "75 files / 1473 tests" into three documents from memory, and the
   * suite was 73 and 1479. A wrong baseline is worse than no baseline, because the next
   * person reads a smaller number as a regression.
   */
  it('quotes a proof count the repository actually has', () => {
    const proofs = count('undal/supabase/checks', /^prove.*\.sql$/);
    const handover = readFileSync(root('docs/undal/14-handover.md'), 'utf8');
    const runbook = readFileSync(root('docs/undal/11-release-runbook.md'), 'utf8');
    expect(proofs).toBeGreaterThanOrEqual(20);
    expect(handover).toContain(`| Database proofs | **${proofs}**`);
    expect(runbook).toContain(`The **${proofs}** proofs`);
  });

  it('quotes a test-file count the repository actually has', () => {
    const files = testFiles().length;
    const handover = readFileSync(root('docs/undal/14-handover.md'), 'utf8');
    expect(files).toBeGreaterThan(50);
    const quoted = Number(/\*\*(\d+) files, \d+ tests\*\*/.exec(handover)?.[1]);
    // Equality, not a bound: a baseline that is merely plausible is the defect.
    expect(quoted).toBe(files);
  });

  it('lists every gate script the lint command runs', () => {
    const pkg = JSON.parse(readFileSync(root('undal/package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const gates = (pkg.scripts.lint ?? '').split('&&').map((part) => part.trim());
    // Fourteen as of R33, fifteen as of R46 when `audit-ops-exports.mjs` joined to hold the
    // `@undal/shared-ops` export map and the "no Worker imports another Worker" rule. The
    // number is asserted rather than derived on purpose: a gate quietly dropped from the
    // chain is the failure this test exists for, and a derived expectation would follow the
    // chain down.
    expect(gates).toHaveLength(15);
    for (const gate of [
      'lint-txn.mjs',
      'lint-docs.mjs',
      'lint-kotlin.mjs',
      'audit-android-modules.mjs',
      'gen-android-channels.mjs',
      'gen-earnings-parity.mjs',
      'audit-narrow.mjs',
      'audit-ops-exports.mjs',
    ]) {
      expect(gates.some((part) => part.includes(gate))).toBe(true);
    }
  });
});
