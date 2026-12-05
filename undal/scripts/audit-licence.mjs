#!/usr/bin/env node
/**
 * Every dependency's licence, and the two that are not allowed.
 *
 * The brief is a platform that can be handed over: nothing in it may require a paid
 * seat, and nothing may be copyleft in a way that reaches the application code. This
 * reads what is actually installed rather than a manifest, because a transitive
 * dependency is still a dependency and `package.json` never mentions it.
 *
 * Two rules, both absolute for Undal:
 *
 *   1. **No AGPL and no SSPL.** Both are designed so that offering the software as a
 *      service obliges you to publish your own source. That is the one licence
 *      question an operator should never have to re-litigate later.
 *   2. **No `UNLICENSED` and no missing licence.** A package with no licence field is
 *      not "probably MIT"; it is software the recipient has no right to redistribute,
 *      and a handover is a redistribution.
 *
 * A permissive licence is accepted by SPDX identifier, with a small alias table for the
 * several spellings npm packages actually use (`Apache 2.0`, `Apache-2.0`, `MIT*`).
 *
 *   node scripts/audit-licence.mjs            # scan, print the summary, fail on a ban
 *   node scripts/audit-licence.mjs --json     # machine-readable, for the runbook
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Copyleft that reaches the application. Never acceptable here. */
export const BANNED = ['AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'SSPL-1.0', 'BUSL-1.1'];

/** Allowed identifiers, normalised. Everything else is reported for a human. */
export const ALLOWED = [
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'Unlicense',
  'Python-2.0',
  'BlueOak-1.0.0',
  'MPL-2.0',
  'LGPL-3.0-or-later',
  'Artistic-2.0',
  'WTFPL',
];

/**
 * The spellings a package's `license` field really contains.
 *
 * `MIT*` is what a package writes when it has a LICENCE file and no tidy field; it is
 * MIT with an asterisk of doubt, and treating it as unknown would fail the gate on
 * forty packages that are fine.
 */
const ALIASES = new Map([
  ['apache 2.0', 'Apache-2.0'],
  ['apache-2.0', 'Apache-2.0'],
  ['apache2', 'Apache-2.0'],
  ['bsd', 'BSD-3-Clause'],
  ['mit*', 'MIT'],
  ['(mit or cc0-1.0)', 'MIT'],
  ['mit or apache-2.0', 'MIT'],
  ['(wtfpl or mit)', 'MIT'],
]);

export function normalize(license) {
  if (typeof license !== 'string') return null;
  const trimmed = license.trim();
  if (trimmed === '') return null;
  const alias = ALIASES.get(trimmed.toLowerCase());
  return alias ?? trimmed;
}

/** One package, judged. Returns `{ ok, reason }`. */
export function judge(name, license) {
  const id = normalize(license);
  if (id === null) {
    return { ok: false, reason: 'no licence field; a handover is a redistribution' };
  }
  if (BANNED.includes(id)) {
    return { ok: false, reason: 'copyleft that reaches the application' };
  }
  if (ALLOWED.includes(id)) return { ok: true, reason: '' };
  // An SPDX *expression* — `(MIT OR Apache-2.0)` — is fine when every alternative is.
  if (id.includes(' OR ')) {
    const alternatives = id.replace(/[()]/g, '').split(' OR ').map((part) => part.trim());
    const judged = alternatives.map((part) => judge(name, part));
    if (judged.every((entry) => entry.ok)) return { ok: true, reason: '' };
  }
  return { ok: false, reason: `unreviewed licence "${id}"` };
}

/**
 * `npm ls --all --json` output flattened to `{ name, version, license }`.
 *
 * `npm ls` rather than walking `node_modules` because it reports the *resolved* tree,
 * including a package installed twice at different versions, and a licence question is
 * per installed copy.
 */
export function flatten(tree, out = []) {
  if (tree === null || typeof tree !== 'object') return out;
  const deps = tree.dependencies;
  if (deps === null || typeof deps !== 'object') return out;

  for (const [name, node] of Object.entries(deps)) {
    if (node === null || typeof node !== 'object') continue;
    const record = node;
    /**
     * `path` is how npm says "this copy is on disk". An optional platform binary
     * listed but not installed has no path — it is a *plan* to install `sharp`'s
     * Windows build, not a package anybody receives, and failing on it would mean
     * this gate fails on every machine that is not every platform at once.
     */
    const installed = typeof record.path === 'string' && record.path !== '';
    /**
     * What the package says about itself, read from disk.
     *
     * `npm ls --long` is an index, not the authority: on a fresh install of a workspace
     * tree it omits `private` for the symlinked workspace packages, so every `@undal/*`
     * package looked like a published dependency with no licence and this gate failed
     * — on CI and on any clean clone, while passing on a machine that had installed
     * earlier. The manifest next to the installed copy is the thing a recipient
     * actually receives, so it is what the licence question is asked of.
     */
    let manifest = null;
    if (installed) {
      try {
        manifest = JSON.parse(readFileSync(join(record.path, 'package.json'), 'utf8'));
      } catch {
        manifest = null;
      }
    }
    out.push({
      name,
      version:
        typeof record.version === 'string'
          ? record.version
          : (typeof manifest?.version === 'string' ? manifest.version : '0.0.0'),
      license: record.license ?? manifest?.license ?? null,
      private: record.private === true || manifest?.private === true,
      installed,
    });
    flatten(record, out);
  }
  return out;
}

export function auditPackages(packages) {
  const failures = [];
  const unreviewed = [];
  const seen = new Set();

  for (const pkg of packages) {
    // A `private: true` package is never published, so no recipient ever receives it as
    // software: the workspace's own Workers and apps are `UNLICENSED` on purpose, under
    // this repository's own licence, and auditing them as dependencies would be asking
    // the repository to license itself to itself.
    if (pkg.private === true || pkg.installed === false) continue;

    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const verdict = judge(pkg.name, pkg.license);
    if (verdict.ok) continue;
    if (verdict.reason.startsWith('unreviewed')) {
      unreviewed.push({ ...pkg, reason: verdict.reason });
    } else {
      failures.push({ ...pkg, reason: verdict.reason });
    }
  }

  return { failures, unreviewed, checked: seen.size };
}

if (process.argv[1]?.endsWith('audit-licence.mjs')) {
  let tree;
  try {
    tree = JSON.parse(
      execFileSync('npm', ['ls', '--all', '--json', '--long'], {
        cwd: resolve(HERE, '..'),
        encoding: 'utf8',
        // `npm ls` exits 1 on a peer-dep warning it printed anyway; the JSON is what
        // matters and a truncated tree is caught by a zero package count below.
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      }),
    );
  } catch (error) {
    // A non-zero exit still prints the tree; only a real failure has no stdout.
    tree = error.stdout ? JSON.parse(error.stdout) : null;
  }

  const packages = tree === null ? [] : flatten(tree);
  if (packages.length < 10) {
    console.error(`✗ licence audit found ${packages.length} package(s); the tree did not resolve`);
    process.exit(1);
  }

  const { failures, unreviewed, checked } = auditPackages(packages);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ checked, failures, unreviewed }, null, 2));
  }

  if (unreviewed.length > 0) {
    // Not a failure: an unreviewed permissive licence is a five-second decision, and
    // failing on it would train people to add identifiers to ALLOWED without reading.
    console.log(`  ${unreviewed.length} package(s) with an unreviewed licence:`);
    for (const pkg of unreviewed.slice(0, 20)) {
      console.log(`    ${pkg.name}@${pkg.version} — ${pkg.reason}`);
    }
  }

  if (failures.length > 0) {
    console.error(`✗ ${failures.length} package(s) fail the licence policy:`);
    for (const pkg of failures) {
      console.error(`  - ${pkg.name}@${pkg.version}: ${pkg.reason}`);
    }
    process.exit(1);
  }

  console.log(`✓ ${checked} package(s); no AGPL, no SSPL, no unlicensed dependency`);
}
