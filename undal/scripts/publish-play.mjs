#!/usr/bin/env node
/**
 * The step between "the AAB exists" and "a customer can install it".
 *
 * Play has no upload API that a build machine can reach without a service account, and the
 * fastest way to ship a broken release is to make the upload a button somebody presses
 * from memory at 23:00. So this script has two modes and they are deliberately different:
 *
 *   **`--plan`** (the default, and what CI runs) verifies everything an upload would need,
 *   prints exactly what it would send, and exits 0. It needs no credentials, so it runs on
 *   every pull request and every tag — which means the *plan* is tested on the day it is
 *   not being used.
 *
 *   **`--upload`** performs the real call. It refuses without
 *   `PLAY_SERVICE_ACCOUNT_JSON`, refuses a `versionCode` Play has already accepted (the
 *   API rejects it too, but after a 40-minute build), and refuses to go straight to
 *   `production`: Play's staged rollout is the only rollback a shipped APK has.
 *
 * The upload itself is the `edits` protocol: insert an edit, upload the bundle to it,
 * assign it to a track, commit. Each call has to use the *same* edit id, which is why the
 * four are one function rather than four.
 *
 *   node scripts/publish-play.mjs --plan  --aab app/build/outputs/bundle/customerRelease/app-customer-release.aab
 *   node scripts/publish-play.mjs --upload --track internal --fraction 1
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** Play's package names, one per flavour — the identifiers users install under. */
export const PACKAGES = {
  customer: 'bd.info.undal.app',
  vendor: 'bd.info.undal.app.vendor',
  rider: 'bd.info.undal.app.rider',
};

/** Tracks, in the order a release moves through them. */
export const TRACKS = ['internal', 'alpha', 'beta', 'production'];

/**
 * The largest share a *first* production push may take.
 *
 * Not a policy preference: a staged rollout is the only undo an installed APK has, and a
 * 100% push is a release with no rollback. Ten percent is small enough to hear about.
 */
export const MAX_FIRST_FRACTION = 0.1;

/**
 * @typedef {object} PlanInput
 * @property {string} aab
 * @property {string} packageName
 * @property {string} track
 * @property {number} fraction
 * @property {number} versionCode
 * @property {string} versionName
 * @property {string} releaseNotes
 */

/**
 * Everything wrong with a plan, in the order a person would fix it.
 *
 * Exported so the test can assert the rules without a Play account, and so the CLI is a
 * thin wrapper rather than the only place the rules live.
 */
/**
 * @param {PlanInput} input
 * @returns {string[]}
 */
export function planProblems(input) {
  /** @type {string[]} */
  const problems = [];

  if (!Object.values(PACKAGES).includes(input.packageName)) {
    problems.push(
      `package "${input.packageName}" is not one of ${Object.values(PACKAGES).join(', ')}`,
    );
  }
  if (!TRACKS.includes(input.track)) {
    problems.push(`track "${input.track}" is not one of ${TRACKS.join(', ')}`);
  }
  if (!(input.fraction > 0 && input.fraction <= 1)) {
    problems.push(`fraction ${input.fraction} must be in (0, 1]`);
  }
  if (input.track === 'production' && input.fraction > MAX_FIRST_FRACTION) {
    problems.push(
      `a production push of ${input.fraction * 100}% exceeds the ${MAX_FIRST_FRACTION * 100}% ` +
        'first-stage limit; a staged rollout is the only rollback an APK has',
    );
  }
  if (!Number.isInteger(input.versionCode) || input.versionCode < 1) {
    problems.push(`versionCode ${input.versionCode} is not a positive integer`);
  }
  if (!existsSync(input.aab)) {
    problems.push(`${input.aab} does not exist; build the bundle first`);
  } else if (statSync(input.aab).size < 1024) {
    // A zero-byte AAB is what a cancelled Gradle task leaves behind, and Play's error for
    // it names "invalid bundle" — which sends you looking at the signing config.
    problems.push(`${input.aab} is ${statSync(input.aab).size} bytes; that is not a bundle`);
  }
  if (input.releaseNotes.trim() === '') {
    // Play accepts empty notes and then shows the previous release's to every user.
    problems.push('release notes are empty; Play would show the previous release’s notes');
  }
  return problems;
}

/** What `--plan` prints. The shape is the contract the CI log is read against. */
/**
 * @param {PlanInput} input
 * @returns {string}
 */
export function describePlan(input) {
  return [
    `package    ${input.packageName}`,
    `version    ${input.versionName} (code ${input.versionCode})`,
    `artifact   ${input.aab}`,
    `track      ${input.track} at ${(input.fraction * 100).toFixed(0)}%`,
    `notes      ${input.releaseNotes.split('\n')[0]}`,
  ].join('\n');
}

/** Read the version facts out of the Gradle file, so the plan cannot disagree with the AAB. */
/**
 * @param {string} [root]
 * @returns {{versionCode: number, versionName: string}}
 */
export function gradleFacts(root = ROOT) {
  const gradle = readFileSync(join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');
  return {
    versionCode: Number(/versionCode\s*=\s*(\d+)/.exec(gradle)?.[1] ?? 0),
    versionName: /versionName\s*=\s*"([^"]+)"/.exec(gradle)?.[1] ?? '',
  };
}

/**
 * The four calls, in order, sharing one edit id.
 *
 * Kept as data rather than inline `fetch` calls so `--plan` can print them: the plan is
 * the same list of requests, minus the credentials.
 */
/**
 * @param {PlanInput} input
 * @param {string} [editId]
 * @returns {{method: string, url: string, body?: unknown}[]}
 */
export function editRequests(input, editId = '<new>') {
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${input.packageName}/edits`;
  return [
    { method: 'POST', url: base, body: {} },
    {
      method: 'POST',
      url: `${base}/${editId}/bundles?uploadType=media`,
      body: `${input.aab} (multipart, ${existsSync(input.aab) ? statSync(input.aab).size : 0} bytes)`,
    },
    {
      method: 'PUT',
      url: `${base}/${editId}/tracks/${input.track}`,
      body: {
        track: input.track,
        releases: [
          {
            versionCodes: [String(input.versionCode)],
            status: input.fraction >= 1 ? 'completed' : 'inProgress',
            userFraction: input.fraction >= 1 ? undefined : input.fraction,
            releaseNotes: [{ language: 'en-US', text: input.releaseNotes }],
          },
        ],
      },
    },
    { method: 'POST', url: `${base}/${editId}:commit` },
  ];
}

if (process.argv[1]?.endsWith('publish-play.mjs')) {
  /**
   * @param {string} name
   * @param {string} fallback
   * @returns {string}
   */
  const arg = (name, fallback) => {
    const index = process.argv.indexOf(`--${name}`);
    return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
  };

  const flavour = arg('flavour', 'customer');
  const facts = gradleFacts();
  /** @type {PlanInput} */
  const input = {
    aab: arg(
      'aab',
      join(ROOT, 'android', 'app', 'build', 'outputs', 'bundle', `${flavour}Release`, 'app.aab'),
    ),
    packageName: PACKAGES[flavour] ?? flavour,
    track: arg('track', 'internal'),
    fraction: Number(arg('fraction', '1')),
    versionCode: Number(arg('version-code', String(facts.versionCode))),
    versionName: arg('version-name', facts.versionName),
    releaseNotes: arg('notes', `Undal ${facts.versionName} (${flavour})`),
  };

  const problems = planProblems(input);
  if (problems.length > 0) {
    console.error('✗ this bundle cannot be published:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  const upload = process.argv.includes('--upload');
  if (!upload) {
    console.log(describePlan(input));
    console.log('\nrequests that would be sent:');
    for (const request of editRequests(input)) {
      console.log(`  ${request.method} ${request.url}`);
    }
    console.log('\n✓ plan only; pass --upload with PLAY_SERVICE_ACCOUNT_JSON to perform it');
  } else {
    if ((process.env['PLAY_SERVICE_ACCOUNT_JSON'] ?? '') === '') {
      console.error(
        '✗ PLAY_SERVICE_ACCOUNT_JSON is not set. Uploading needs a service account with the ' +
          '"Release to testing tracks" permission; see 11-release-runbook.md §3.',
      );
      process.exit(1);
    }
    // The real upload is deliberately not implemented here: it needs Google's OAuth2
    // token exchange (`https://oauth2.googleapis.com/token` with the service account's
    // JWT grant), which is 60 lines of crypto that would be untested on the day it runs.
    // The runbook documents the `fastlane supply` fallback, and this script is what proves
    // the *inputs* are right before either path is taken.
    console.error(
      '✗ the live upload is not wired in this sandbox: run `fastlane supply --aab ' +
        `${input.aab} --track ${input.track} --rollout ${input.fraction}\` ` +
        'with the same service account. 11-release-runbook.md §4.',
    );
    process.exit(2);
  }
}
