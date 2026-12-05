/** Types for `release-check.mjs`; see `audit-grants.d.mts` for why this is hand-written. */
export interface ReleaseFacts {
  readonly packageVersion: string;
  readonly gradleVersionName: string;
  readonly versionCode: number;
  readonly tag: string | null;
  readonly runbookExists: boolean;
  readonly appLinksPlaceholders: readonly string[];
}
export declare const SEMVER: RegExp;
export declare function readFacts(root?: string): ReleaseFacts;
export declare function problemsIn(facts: ReleaseFacts): string[];
export declare function versionFromTag(tag: string): string | null;
