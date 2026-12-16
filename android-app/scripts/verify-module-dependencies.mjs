#!/usr/bin/env node
/** Enforces the documented Android module dependency direction without resolving Gradle. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const ANDROID_ROOT = resolve(REPOSITORY_ROOT, 'android-app');
const PROJECT_DEPENDENCY = /[A-Za-z][A-Za-z0-9_]*\s*\(\s*project\(\s*(?:path\s*=\s*)?["'](:[^"']+)["']\s*\)\s*\)/g;

function moduleDirectory(projectPath) {
  return projectPath.replace(/^:/, '').split(':').join('/');
}

export function parseProjectIncludes(settingsText) {
  return [...settingsText.matchAll(/\binclude\(\s*["'](:[^"']+)["']\s*\)/g)].map((match) => match[1]);
}

export function parseProjectDependencies(buildText) {
  return [...buildText.matchAll(PROJECT_DEPENDENCY)].map((match) => match[1]);
}

export function validateModuleBoundaries({ settingsText, buildScripts }) {
  const errors = [];
  const modules = parseProjectIncludes(settingsText);
  const moduleSet = new Set(modules);
  const edges = new Map();

  if (modules.length === 0) errors.push('No Android modules were found in settings.gradle.kts');
  if (moduleSet.size !== modules.length) errors.push('settings.gradle.kts contains duplicate module includes');

  for (const module of modules) {
    const buildText = buildScripts[module];
    if (typeof buildText !== 'string') {
      errors.push(`${module} has no build.gradle.kts content`);
      continue;
    }
    const dependencies = parseProjectDependencies(buildText);
    edges.set(module, dependencies);
    for (const dependency of dependencies) {
      if (!moduleSet.has(dependency)) errors.push(`${module} depends on undeclared project ${dependency}`);
      if (dependency === module) errors.push(`${module} depends on itself`);
      if (module.startsWith(':core:') && (dependency.startsWith(':feature:') || dependency === ':app')) {
        errors.push(`${module} must not depend on presentation module ${dependency}`);
      }
      if (module.startsWith(':feature:') && (dependency.startsWith(':feature:') || dependency === ':app')) {
        errors.push(`${module} must not depend on peer/application module ${dependency}`);
      }
    }
  }

  for (const dependency of edges.get(':core:common') ?? []) {
    if (dependency !== ':core:model') errors.push(`:core:common may depend only on :core:model, not ${dependency}`);
  }
  for (const dependency of edges.get(':core:designsystem') ?? []) {
    if ([':core:auth', ':core:database', ':core:media', ':core:network', ':core:push', ':core:sync', ':core:permissions'].includes(dependency)) {
      errors.push(`:core:designsystem must not depend on data/platform module ${dependency}`);
    }
  }
  for (const dependency of edges.get(':core:database') ?? []) {
    if (dependency === ':core:designsystem') errors.push(':core:database must not depend on the design system');
  }
  for (const dependency of edges.get(':core:network') ?? []) {
    if (dependency === ':core:designsystem') errors.push(':core:network must not depend on the design system');
  }
  for (const dependency of edges.get(':core:push') ?? []) {
    if (dependency.startsWith(':feature:')) errors.push(`:core:push must emit events, not depend on ${dependency}`);
  }

  if ((edges.get(':core:model') ?? []).length > 0) {
    errors.push(':core:model must remain a leaf module with no project dependencies');
  }
  for (const module of [':core:network', ':core:database']) {
    const buildText = buildScripts[module];
    if (typeof buildText !== 'string') continue;
    if (/alias\(\s*libs\.plugins\.kotlin\.compose\s*\)|libs\.androidx\.compose/i.test(buildText)) {
      errors.push(`${module} must not apply or depend on Jetpack Compose`);
    }
  }

  return { errors, modules, edges };
}

export function validateRepositoryModuleBoundaries(root = REPOSITORY_ROOT) {
  const androidRoot = resolve(root, 'android-app');
  const settingsPath = resolve(androidRoot, 'settings.gradle.kts');
  const errors = [];
  if (!existsSync(settingsPath)) return { errors: ['android-app/settings.gradle.kts is missing'], modules: [], edges: new Map() };
  const settingsText = readFileSync(settingsPath, 'utf8');
  const modules = parseProjectIncludes(settingsText);
  const buildScripts = {};
  for (const module of modules) {
    const buildPath = resolve(androidRoot, moduleDirectory(module), 'build.gradle.kts');
    if (!existsSync(buildPath)) {
      errors.push(`${module} build.gradle.kts is missing`);
      continue;
    }
    buildScripts[module] = readFileSync(buildPath, 'utf8');
  }
  const report = validateModuleBoundaries({ settingsText, buildScripts });
  return { ...report, errors: [...errors, ...report.errors] };
}

function runCli() {
  const report = validateRepositoryModuleBoundaries();
  if (report.errors.length > 0) {
    process.stderr.write(`Android module boundary check failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Android module boundaries valid: ${report.modules.length} modules; no feature-to-feature or core-to-UI dependency violations.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
