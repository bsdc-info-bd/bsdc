/** Types for `audit-licence.mjs`; see `audit-grants.d.mts` for why this is hand-written. */
export interface PackageRecord {
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly private?: boolean;
  readonly installed?: boolean;
}
export declare const BANNED: readonly string[];
export declare const ALLOWED: readonly string[];
export declare function normalize(license: unknown): string | null;
export declare function judge(name: string, license: unknown): { ok: boolean; reason: string };
export declare function flatten(tree: unknown, out?: PackageRecord[]): PackageRecord[];
export declare function auditPackages(packages: readonly PackageRecord[]): {
  failures: PackageRecord[];
  unreviewed: PackageRecord[];
  checked: number;
};
