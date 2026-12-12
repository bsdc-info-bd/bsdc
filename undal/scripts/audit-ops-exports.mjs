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
const present = modules(join(OPS, 'src'));

// The barrel is '.', every module is './<name>'.
if (exports_['.'] !== './src/index.ts') {
  fail(`shared-ops: the barrel export '.' is ${JSON.stringify(exports_['.'])}, expected "./src/index.ts"`);
}

for (const name of present) {
  if (exports_[`./${name}`] !== `./src/${name}.ts`) {
    fail(`shared-ops: src/${name}.ts has no matching subpath export — add "./${name}": "./src/${name}.ts"`);
  }
}

for (const [specifier, target] of Object.entries(exports_)) {
  if (specifier === '.') continue;
  const name = specifier.replace(/^\.\//, '');
  if (!present.includes(name)) {
    fail(`shared-ops: export ${specifier} points at ${target}, but src/${name}.ts is not there`);
  }
  if (target !== `./src/${name}.ts`) {
    fail(`shared-ops: export ${specifier} is ${JSON.stringify(target)}, expected "./src/${name}.ts"`);
  }
}

// The barrel must re-export every module, or a reader of index.ts sees a partial package.
const barrel = readFileSync(join(OPS, 'src', 'index.ts'), 'utf8');
for (const name of present) {
  if (!barrel.includes(`from './${name}.js'`)) {
    fail(`shared-ops: src/index.ts does not re-export ./${name}.js`);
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
  `✓ shared-ops: ${present.length} module(s), export map and barrel agree; ` +
    `${readdirSync(WORKERS).length} Worker(s), none imports another\n`,
);
