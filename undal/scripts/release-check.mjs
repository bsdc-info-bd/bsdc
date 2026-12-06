#!/usr/bin/env node
/**
 * Is this tree releasable?
 *
 * A release has six version numbers in it and they are allowed to disagree in exactly one
 * way: `versionCode` is an integer that only ever goes up, while the three names are the
 * same string. Getting that wrong is not subtle in production — Play rejects an AAB whose
 * code was used, and a customer on the "0.1.0" build reporting a bug from the "0.2.0"
 * build is a support thread nobody can close.
 *
 * The checks, in the order they bite:
 *
 *   1. `undal/package.json` version is semver.
 *   2. `versionName` in Gradle equals it — one product, one version.
 *   3. `versionCode` is a positive integer.
 *   4. When the ref is a tag, the tag is the version: `undal-v0.1.0` for the Workers,
 *      `undal-android-v0.1.0` for the apps. A tag that disagrees with the tree is a
 *      release note that describes something else.
 *   5. The runbook exists, because a release without one is a policy held in one head.
 *
 *   node scripts/release-check.mjs            # human output, exit 1 on a problem
 *   node scripts/release-check.mjs --json     # machine-readable
 *   node scripts/release-check.mjs --tag undal-v0.1.0
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DOCS = join(ROOT, '..', 'docs', 'undal');

/** Semver, without the build metadata suffix — Play and the Workers both reject it. */
export const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * @typedef {object} ReleaseFacts
 * @property {string} packageVersion
 * @property {string} gradleVersionName
 * @property {number} versionCode
 * @property {string|null} tag
 * @property {boolean} runbookExists
 * @property {string[]} appLinksPlaceholders
 */

/**
 * Read the version facts. Throws only when a file is missing entirely.
 * @param {string} [root]
 * @returns {ReleaseFacts}
 */
export function readFacts(root = ROOT) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const gradle = readFileSync(join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');

  const versionName = /versionName\s*=\s*"([^"]+)"/.exec(gradle);
  const versionCode = /versionCode\s*=\s*(\d+)/.exec(gradle);

  /**
   * The App Link placeholders that must be gone from a *release* build.
   *
   * They are legitimate in a CI build with no secrets — and a shipped assetlinks file with
   * `__ANDROID_SHA256__` in it makes Android trust nobody while every step reports success.
   * The deploy refuses it, and so does this, earlier and with a clearer sentence.
   */
  const appLinks = join(root, 'apps', 'site', 'dist', '.well-known', 'assetlinks.json');
  /** @type {string[]} */
  const placeholders = [];
  if (existsSync(appLinks)) {
    const text = readFileSync(appLinks, 'utf8');
    for (const token of ['__ANDROID_SHA256__', '__APPLE_TEAM_ID__', 'missing-api-key']) {
      if (text.includes(token)) placeholders.push(token);
    }
  }

  return {
    packageVersion: String(pkg.version ?? ''),
    gradleVersionName: versionName?.[1] ?? '',
    versionCode: versionCode === null ? 0 : Number(versionCode[1]),
    tag:
      typeof process.env['GITHUB_REF_NAME'] === 'string' &&
      process.env['GITHUB_REF_NAME'].startsWith('undal')
        ? process.env['GITHUB_REF_NAME']
        : null,
    runbookExists: existsSync(join(DOCS, '11-release-runbook.md')),
    appLinksPlaceholders: placeholders,
  };
}

/**
 * @param {ReleaseFacts} facts
 * @returns {string[]}
 */
export function problemsIn(facts) {
  /** @type {string[]} */
  const problems = [];

  if (!SEMVER.test(facts.packageVersion)) {
    problems.push(`package.json version "${facts.packageVersion}" is not X.Y.Z`);
  }
  if (facts.gradleVersionName !== facts.packageVersion) {
    problems.push(
      `Gradle says ${facts.gradleVersionName || '(nothing)'} and package.json says ` +
        `${facts.packageVersion}; one product has one version`,
    );
  }
  if (!Number.isInteger(facts.versionCode) || facts.versionCode < 1) {
    problems.push(`versionCode is ${facts.versionCode}; Play requires a positive integer`);
  }
  if (!facts.runbookExists) {
    problems.push('docs/undal/11-release-runbook.md is missing; a release has to be repeatable');
  }
  if (facts.appLinksPlaceholders.length > 0) {
    problems.push(
      `the built assetlinks.json still contains ${facts.appLinksPlaceholders.join(', ')}; ` +
        'App Links would verify on no install',
    );
  }

  if (facts.tag !== null) {
    const expected = [`undal-v${facts.packageVersion}`, `undal-android-v${facts.packageVersion}`];
    if (!expected.includes(facts.tag)) {
      problems.push(
        `tag "${facts.tag}" is not one of ${expected.join(' or ')} — a tag that disagrees ` +
          'with the tree describes a different release',
      );
    }
  }

  return problems;
}

/**
 * The version a tag names, or null when the tag is not ours.
 * @param {string} tag
 * @returns {string|null}
 */
export function versionFromTag(tag) {
  const match = /^undal(?:-android)?-v(\d+\.\d+\.\d+)$/.exec(tag);
  return match?.[1] ?? null;
}

if (process.argv[1]?.endsWith('release-check.mjs')) {
  const tagIndex = process.argv.indexOf('--tag');
  const facts = readFacts();
  /** @type {ReleaseFacts} */
  const withTag =
    tagIndex === -1 ? facts : { ...facts, tag: process.argv[tagIndex + 1] ?? null };
  const problems = problemsIn(withTag);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ facts: withTag, problems }, null, 2));
  }

  if (problems.length > 0) {
    console.error('✗ this tree is not releasable:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(
    `✓ v${facts.packageVersion} (code ${facts.versionCode}), tag ${
      withTag.tag ?? 'none'
    }, runbook present, no placeholder in the App Links`,
  );
}
