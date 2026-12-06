/**
 * The three release scripts, tested against the failures they exist for.
 *
 * Each case below is a real shape: a tag that names a version the tree does not have, a
 * `versionCode` Play already accepted, a secret pasted with an invisible trailing space, an
 * env var set to the string `undefined` by a workflow that referenced the wrong context. A
 * release check that has never been shown to fail is a check that runs green forever.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEMVER, problemsIn, versionFromTag } from '../../../scripts/release-check.mjs';
import {
  MAX_FIRST_FRACTION,
  PACKAGES,
  TRACKS,
  editRequests,
  planProblems,
} from '../../../scripts/publish-play.mjs';
import { REQUIRED, inspect, summarise } from '../../../scripts/preflight.mjs';

const goodFacts = {
  packageVersion: '0.1.0',
  gradleVersionName: '0.1.0',
  versionCode: 1,
  tag: null as string | null,
  runbookExists: true,
  appLinksPlaceholders: [] as string[],
};

/** A file large enough to pass the "not a cancelled task" check. */
function fakeAab(): string {
  const dir = mkdtempSync(join(tmpdir(), 'undal-aab-'));
  const path = join(dir, 'app.aab');
  writeFileSync(path, Buffer.alloc(4096, 1));
  return path;
}

describe('release-check', () => {
  it('accepts a tree whose three versions agree', () => {
    expect(problemsIn(goodFacts)).toEqual([]);
  });

  it('refuses a Gradle version that disagrees with package.json', () => {
    const problems = problemsIn({ ...goodFacts, gradleVersionName: '0.2.0' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('one product has one version');
  });

  it('refuses a versionCode Play could have seen before', () => {
    expect(problemsIn({ ...goodFacts, versionCode: 0 })[0]).toContain('positive integer');
    expect(problemsIn({ ...goodFacts, versionCode: 1.5 })[0]).toContain('positive integer');
  });

  it('refuses build metadata in the version, which Play rejects', () => {
    // `1.0.0+build.7` is valid semver and not a valid Play versionName.
    expect(SEMVER.test('1.0.0+build.7')).toBe(false);
    expect(problemsIn({ ...goodFacts, packageVersion: '1.0.0+build.7' })[0]).toContain('not X.Y.Z');
  });

  it('accepts both tags the release process uses, and nothing else', () => {
    expect(versionFromTag('undal-v0.1.0')).toBe('0.1.0');
    expect(versionFromTag('undal-android-v0.1.0')).toBe('0.1.0');
    expect(versionFromTag('undal-v0.1')).toBeNull();
    expect(versionFromTag('v0.1.0')).toBeNull();
  });

  it('refuses a tag that names a different version than the tree', () => {
    const problems = problemsIn({ ...goodFacts, tag: 'undal-v0.2.0' });
    expect(problems[0]).toContain('describes a different release');
    expect(problemsIn({ ...goodFacts, tag: 'undal-android-v0.1.0' })).toEqual([]);
  });

  it('refuses to ship an assetlinks file that still has a placeholder', () => {
    const problems = problemsIn({
      ...goodFacts,
      appLinksPlaceholders: ['__ANDROID_SHA256__'],
    });
    expect(problems[0]).toContain('verify on no install');
  });

  it('insists on the runbook', () => {
    expect(problemsIn({ ...goodFacts, runbookExists: false })[0]).toContain('repeatable');
  });
});

describe('publish-play', () => {
  const base = {
    aab: '',
    packageName: PACKAGES['customer'] ?? '',
    track: 'internal',
    fraction: 1,
    versionCode: 7,
    versionName: '0.1.0',
    releaseNotes: 'first internal build',
  };

  it('names the three package ids users install, and they differ', () => {
    expect(Object.values(PACKAGES)).toEqual([
      'bd.info.undal.app',
      'bd.info.undal.app.vendor',
      'bd.info.undal.app.rider',
    ]);
    expect(new Set(Object.values(PACKAGES)).size).toBe(3);
  });

  it('refuses a package name that is not one of ours', () => {
    const aab = fakeAab();
    expect(planProblems({ ...base, aab, packageName: 'com.example.app' })[0]).toContain(
      'is not one of',
    );
  });

  it('refuses an unknown track and a fraction outside (0, 1]', () => {
    const aab = fakeAab();
    expect(planProblems({ ...base, aab, track: 'canary' })[0]).toContain('is not one of');
    expect(planProblems({ ...base, aab, fraction: 0 })[0]).toContain('must be in (0, 1]');
    expect(planProblems({ ...base, aab, fraction: 1.5 })[0]).toContain('must be in (0, 1]');
  });

  it('caps a first production push, because a staged rollout is the only undo', () => {
    const aab = fakeAab();
    const problems = planProblems({ ...base, aab, track: 'production', fraction: 0.5 });
    expect(problems[0]).toContain(`${MAX_FIRST_FRACTION * 100}%`);
    expect(planProblems({ ...base, aab, track: 'production', fraction: 0.05 })).toEqual([]);
  });

  it('refuses a zero-byte artifact and empty release notes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'undal-empty-'));
    const empty = join(dir, 'app.aab');
    writeFileSync(empty, '');
    expect(planProblems({ ...base, aab: empty })[0]).toContain('not a bundle');

    const aab = fakeAab();
    expect(planProblems({ ...base, aab, releaseNotes: '   ' })[0]).toContain('previous release');
  });

  it('builds the four edit calls Play requires, in order, on one edit id', () => {
    const aab = fakeAab();
    const requests = editRequests({ ...base, aab }, 'E1');
    expect(requests.map((request) => request.method)).toEqual(['POST', 'POST', 'PUT', 'POST']);
    expect(requests[1]?.url).toContain('/edits/E1/bundles');
    expect(requests[2]?.url).toContain('/tracks/internal');
    expect(requests[3]?.url).toContain(':commit');
  });

  it('marks a partial rollout inProgress and a full one completed', () => {
    const aab = fakeAab();
    const partial = editRequests({ ...base, aab, fraction: 0.1 }, 'E1')[2]?.body as {
      releases: { status: string; userFraction?: number }[];
    };
    expect(partial.releases[0]?.status).toBe('inProgress');
    expect(partial.releases[0]?.userFraction).toBe(0.1);

    const full = editRequests({ ...base, aab }, 'E1')[2]?.body as {
      releases: { status: string; userFraction?: number }[];
    };
    expect(full.releases[0]?.status).toBe('completed');
    expect(full.releases[0]?.userFraction).toBeUndefined();
  });

  it('lists tracks in the order a release moves through them', () => {
    expect(TRACKS).toEqual(['internal', 'alpha', 'beta', 'production']);
  });
});

describe('preflight', () => {
  /** The eleven names a deploy reads, each with a plausible value. */
  const complete: Record<string, string> = {
    SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
    SUPABASE_ANON_KEY: `ey${'a'.repeat(40)}`,
    FIREBASE_PROJECT_ID: 'bsdc-bd',
    FIREBASE_API_KEY: `AIza${'b'.repeat(35)}`,
    CLOUDFLARE_API_TOKEN: 'c'.repeat(40),
    CLOUDFLARE_ACCOUNT_ID: 'd'.repeat(32),
    UNDAL_INTERNAL_SECRET: 'e'.repeat(48),
    UNDAL_PUBLIC_DOMAIN: 'undal.bsdc.info.bd',
    UNDAL_ANDROID_SHA256: `${'AB:'.repeat(31)}AB`,
    UNDAL_APPLE_TEAM_ID: 'A1B2C3D4E5',
    UNDAL_TILE_URL: 'https://tiles.example.com/{z}/{x}/{y}.png',
  };

  it('accepts a complete environment', () => {
    const { fatal, degraded } = summarise(inspect(complete));
    expect(fatal).toEqual([]);
    expect(degraded).toEqual([]);
  });

  it('treats the literal "undefined" as unset, because a workflow writes it', () => {
    // `${{ secrets.NOPE }}` that does not exist renders as an empty string, and a shell
    // default of `${X:-undefined}` writes the word. `-n` passes for both.
    const { fatal } = summarise(inspect({ ...complete, FIREBASE_PROJECT_ID: 'undefined' }));
    expect(fatal[0]?.detail).toContain('does not exist');
  });

  it('trims a value pasted with a trailing newline', () => {
    const { fatal } = summarise(inspect({ ...complete, SUPABASE_URL: `${complete['SUPABASE_URL']}\n` }));
    expect(fatal).toEqual([]);
  });

  it('separates fatal from degraded: a missing fingerprint is not a failed deploy', () => {
    const withoutFingerprint = { ...complete };
    delete withoutFingerprint['UNDAL_ANDROID_SHA256'];
    const { fatal, degraded } = summarise(inspect(withoutFingerprint));
    expect(fatal).toEqual([]);
    expect(degraded.map((check) => check.name)).toEqual(['UNDAL_ANDROID_SHA256']);
  });

  it('fails a value of the right length and the wrong shape, and says nothing about the value', () => {
    const checks = inspect({ ...complete, SUPABASE_URL: 'http://localhost:5432' });
    const found = checks.find((check) => check.name === 'SUPABASE_URL');
    expect(found?.severity).toBe('fatal');
    // The detail states the length, never the secret itself: a preflight is run in shared
    // terminals and pasted into issues.
    expect(found?.detail).toContain('chars');
    expect(found?.detail).not.toContain('localhost');
  });

  it('every required name has a reason and a shape', () => {
    for (const entry of REQUIRED) {
      expect(entry.why.length).toBeGreaterThan(10);
      expect(entry.shape).toBeInstanceOf(RegExp);
    }
    expect(new Set(REQUIRED.map((entry) => entry.name)).size).toBe(REQUIRED.length);
  });
});
