#!/usr/bin/env node
/**
 * Two invariants that R46's `@undal/shared-ops` extraction depends on, and that nothing
 * else in the gate list would notice breaking.
 *
 *   1. **The export map and the directory agree.** `packages/shared-ops/package.json` lists a
 *      subpath per module. A file added to `src/` without an entry is a file no consumer can
 *      import — it typechecks in isolation and then fails in whichever Worker tried to use
 *      it, which is a worse place to find out. An entry whose file was renamed or deleted is
 *      a resolution error at build time in a Worker that may not be the one being worked on.
 *      Both directions are checked.
 *
 *   2. **No Worker imports another Worker's internals.** This is the reason the package
 *      exists. Every Worker here is `@undal/shared-*` plus its own `src/`, and `hybrid-core`
 *      is the precedent: it has its own `services/bridge.ts` rather than reaching into
 *      `core`. An `admin` Worker that imported `@undal/worker-core/src/services/admin-ops.js`
 *      would bundle another deployment's code, couple two release schedules, and make
 *      "which Worker owns this bug" unanswerable. The check is on import specifiers, so it
 *      catches the deep import whether it is spelled with the package name or a relative
 *      path that escapes the Worker's own directory.
 *
 * Neither rule is about style. Each one names a failure that has already happened in this
 * repository or would be invisible until production: `core/wrangler.toml` records a service
 * binding to a Worker that did not exist, which made `wrangler deploy` refuse outright.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OPS = join(ROOT, 'packages', 'shared-ops');
const WORKERS = join(ROOT, 'workers');

let failures = 0;
const fail = (message) => {
  process.stdout.write(`✗ ${message}\n`);
  failures += 1;
};

/** Every `.ts` module in a directory, without the extension, ignoring the barrel. */
function modules(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
    .map((name) => name.replace(/\.ts$/, ''))
    .sort();
}

/**
 * The names a module exports, for the collision check the routes barrel depends on.
 *
 * Both spellings, because a file that re-exports a list and a file that declares a function
 * are equally able to shadow a neighbour: `export function x` / `export const x` /
 * `export type x` / `export interface x`, and `export { a, b as c }`.
 */
function exportedNames(file) {
  const text = readFileSync(file, 'utf8');
  const names = [];
  for (const m of text.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|type|interface|class)\s+([A-Za-z0-9_]+)/gm)) {
    names.push(m[1]);
  }
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.push(name.trim());
    }
  }
  return names;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/* ------------------------------------------------------------------ invariant 1 */

const manifest = JSON.parse(readFileSync(join(OPS, 'package.json'), 'utf8'));
const exports_ = manifest.exports ?? {};

/**
 * One directory of the package: its modules, its barrel, and the specifier prefix its
 * exports use. `src/` is '.', `src/routes/` is './routes' — two directories, one rule.
 */
function checkDirectory(label, sub, specifierPrefix, barrelSpecifier, ownedByOther = []) {
  const dir = join(OPS, 'src', ...(sub ? [sub] : []));
  const present = modules(dir);
  const barrelPath = join(dir, 'index.ts');

  if (exports_[barrelSpecifier] !== `./src/${sub ? sub + '/' : ''}index.ts`) {
    fail(`shared-ops ${label}: the barrel export '${barrelSpecifier}' is ${JSON.stringify(exports_[barrelSpecifier])}`);
  }
  for (const name of present) {
    const specifier = `${specifierPrefix}${name}`;
    const target = `./src/${sub ? sub + '/' : ''}${name}.ts`;
    if (exports_[specifier] !== target) {
      fail(`shared-ops ${label}: src/${sub ? sub + '/' : ''}${name}.ts needs "${specifier}": "${target}"`);
    }
  }
  // Every export entry for this directory must point at a file that exists.
  for (const [specifier, target] of Object.entries(exports_)) {
    if (specifier === barrelSpecifier || !specifier.startsWith(specifierPrefix)) continue;
    // `./` is a prefix of `./routes/`, so the services pass must skip the routes entries
    // rather than report them as services that went missing.
    if (ownedByOther.some((other) => specifier === other || specifier.startsWith(other))) continue;
    const name = specifier.slice(specifierPrefix.length);
    if (!present.includes(name)) {
      fail(`shared-ops ${label}: export ${specifier} points at ${target}, but ${name}.ts is not there`);
    }
  }
  // The barrel must re-export every module, or a reader of it sees a partial package.
  const barrel = readFileSync(barrelPath, 'utf8');
  for (const name of present) {
    if (!barrel.includes(`from './${name}.js'`)) {
      fail(`shared-ops ${label}: ${sub ? sub + '/' : ''}index.ts does not re-export ./${name}.js`);
    }
  }
  return present;
}

const services = checkDirectory('services', '', './', '.', ['./routes']);
checkDirectory('routes', 'routes', './routes/', './routes');

/* ------------------------------------------- the routes barrel re-exports flat, so names collide */

// `src/routes/index.ts` uses `export * from`, which silently shadows one module's export
// with another's when two modules export the same name. Every consumer imports the factory
// by name, so a shadow is a handler that is not the handler the reader thinks it is.
const seen = new Map();
for (const name of modules(join(OPS, 'src', 'routes'))) {
  for (const exported of exportedNames(join(OPS, 'src', 'routes', `${name}.ts`))) {
    if (seen.has(exported)) {
      fail(`shared-ops routes: '${exported}' is exported by both ${seen.get(exported)}.ts and ${name}.ts — the flat barrel would shadow one`);
    }
    seen.set(exported, name);
  }
}

/* ------------------------------------------------------------------ invariant 2 */

for (const worker of readdirSync(WORKERS).sort()) {
  const src = join(WORKERS, worker, 'src');
  if (!statSync(src).isDirectory()) continue;
  for (const file of walk(src)) {
    const text = readFileSync(file, 'utf8');
    const where = relative(ROOT, file);
    for (const match of text.matchAll(/from\s+'([^']+)'/g)) {
      const specifier = match[1];
      if (specifier.startsWith('@undal/worker-')) {
        fail(`${where}: imports another Worker's package (${specifier}) — move the code to a shared package`);
      }
      // A relative specifier that climbs out of this Worker's own directory.
      if (specifier.startsWith('../')) {
        const target = resolve(dirname(file), specifier);
        if (!target.startsWith(join(WORKERS, worker))) {
          fail(`${where}: '${specifier}' escapes workers/${worker} — move the code to a shared package`);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------------- done */

if (failures > 0) {
  process.stdout.write(`\n${failures} failure(s)\n`);
  process.exit(1);
}
process.stdout.write(
  `✓ shared-ops: ${services.length} service(s) + ${modules(join(OPS, 'src', 'routes')).length} route ` +
    `factories, export maps and barrels agree, no shadowed export; ` +
    `${readdirSync(WORKERS).length} Worker(s), none imports another\n`,
);
