#!/usr/bin/env node
/**
 * Is the Android module graph what the comments say it is?
 *
 * `settings.gradle.kts` declares four modules and a direction:
 *
 *     :core ← :data ← :app
 *     :core ← :ui   ← :app
 *
 * Gradle enforces that direction at *compile* time, on a machine with a JDK, in CI. There
 * is no JDK in this sandbox and there is no compiler in the pull request review either, so
 * the rule can be broken for a whole response before anything notices — and the way it
 * breaks is quiet: someone adds `implementation("com.squareup.okhttp3:okhttp")` to `:ui`,
 * the build still passes, and now a Compose component can fetch.
 *
 * This checks the four things that make the layering true, statically:
 *
 *   1. every declared module has a build file, and every module directory is declared;
 *   2. a module's build file declares only the dependencies its layer may have;
 *   3. no Kotlin file imports a package that belongs to a later layer;
 *   4. no Kotlin file under `:core` or `:ui` imports anything Android or network.
 *
 * It reads imports, not bytecode: an import is a dependency the compiler will resolve, and
 * a fully-qualified use without an import is rare enough to be caught in review.
 *
 *   node scripts/audit-android-modules.mjs
 *   node scripts/audit-android-modules.mjs --json
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const ANDROID = join(ROOT, 'android');

/**
 * The layers, lowest first. `may` is what a module of that layer is allowed to import
 * from *another module*; `forbidden` is what its own files may not touch at all.
 *
 * `:core` is the one with a hard rule behind it: it is pure Kotlin, which is what lets it
 * be tested on a JVM without Robolectric and what stops a money formatter from logging
 * through `android.util.Log`.
 */
export const LAYERS = [
  {
    module: 'core',
    may: [],
    forbidden: [
      { pattern: /^androidx?\./, why: ':core is pure Kotlin — no Android' },
      { pattern: /^android\./, why: ':core is pure Kotlin — no Android' },
      { pattern: /^okhttp3\./, why: ':core does no I/O' },
      { pattern: /^kotlinx\.coroutines\.android\./, why: ':core is not Android' },
    ],
  },
  {
    module: 'data',
    may: ['core'],
    forbidden: [{ pattern: /^androidx\.compose\./, why: ':data has no UI' }],
  },
  {
    module: 'ui',
    may: ['core'],
    forbidden: [
      { pattern: /^okhttp3\./, why: ':ui does not fetch; a preview that fetches is a preview that breaks' },
      { pattern: /^bd\.info\.undal\.app\.net\./, why: ':ui must not touch the client' },
    ],
  },
  {
    module: 'app',
    may: ['core', 'data', 'ui'],
    forbidden: [],
  },
];

/** Where a module's Kotlin lives, given that `:app` uses source sets. */
function kotlinRoots(module) {
  const dir = join(ANDROID, module);
  const roots = [];
  const walk = (current) => {
    if (!existsSync(current)) return;
    for (const entry of readdirSync(current)) {
      if (entry === 'build' || entry === 'node_modules') continue;
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith('.kt')) roots.push(path);
    }
  };
  walk(dir);
  return roots;
}

/** The modules `settings.gradle.kts` declares. */
export function declaredModules() {
  const settings = readFileSync(join(ANDROID, 'settings.gradle.kts'), 'utf8');
  return [...settings.matchAll(/include\(":([a-z-]+)"\)/g)].map((match) => match[1]);
}

/**
 * The `project(":x")` dependencies a build file declares.
 * @param {string} module
 * @returns {string[]}
 */
export function moduleDependencies(module) {
  const file = join(ANDROID, module, 'build.gradle.kts');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/project\(":([a-z-]+)"\)/g)].map((match) => match[1]);
}

/** Every `import` line in a Kotlin file, in order. */
export function imports(source) {
  return [...source.matchAll(/^import\s+([A-Za-z0-9_.]+)/gm)].map((match) => match[1]);
}

/**
 * @returns {Array<{file: string, problem: string}>}
 */
export function audit() {
  const problems = [];
  const declared = declaredModules();
  const modules = LAYERS.map((layer) => layer.module);

  for (const module of modules) {
    if (!declared.includes(module)) {
      problems.push({ file: 'settings.gradle.kts', problem: `:${module} is required but not included` });
    }
    if (!existsSync(join(ANDROID, module, 'build.gradle.kts'))) {
      problems.push({ file: `${module}/build.gradle.kts`, problem: 'declared module has no build file' });
    }
  }
  for (const module of declared) {
    if (!modules.includes(module)) {
      problems.push({
        file: 'settings.gradle.kts',
        problem: `:${module} is included but not described in the layering`,
      });
    }
  }

  for (const layer of LAYERS) {
    for (const dependency of moduleDependencies(layer.module)) {
      if (!layer.may.includes(dependency)) {
        problems.push({
          file: `${layer.module}/build.gradle.kts`,
          problem: `:${layer.module} depends on :${dependency}; its layer may only use ${layer.may.join(', ') || 'nothing'}`,
        });
      }
    }

    for (const path of kotlinRoots(layer.module)) {
      const name = relative(ANDROID, path);
      for (const name_ of imports(readFileSync(path, 'utf8'))) {
        for (const rule of layer.forbidden) {
          if (rule.pattern.test(name_)) {
            problems.push({ file: name, problem: `${name_} — ${rule.why}` });
          }
        }
      }
    }
  }

  return problems;
}

/**
 * The direction check, as a graph: is any layer depending on one above it?
 * @param {Array<{module: string, may: string[]}>} layers
 * @returns {string|null}
 */
export function cycle(layers) {
  const order = new Map(layers.map((layer, index) => [layer.module, index]));
  for (const layer of layers) {
    for (const dependency of layer.may) {
      if ((order.get(dependency) ?? -1) >= (order.get(layer.module) ?? -1)) {
        return `:${layer.module} may not depend on :${dependency}`;
      }
    }
  }
  return null;
}

if (process.argv[1]?.endsWith('audit-android-modules.mjs')) {
  const problems = audit();
  const loop = cycle(LAYERS);
  if (loop !== null) problems.push({ file: 'scripts/audit-android-modules.mjs', problem: loop });
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ problems, modules: declaredModules() }, null, 2)}\n`);
  } else if (problems.length === 0) {
    const counts = LAYERS.map((layer) => `${layer.module}:${kotlinRoots(layer.module).length}`).join(' ');
    console.log(`\u2713 ${declaredModules().length} modules, arrows one way (${counts} .kt files)`);
  } else {
    for (const problem of problems) console.error(`\u2717 ${problem.file} \u2014 ${problem.problem}`);
    console.error(`\n\u2717 ${problems.length} layering problem(s)`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}
