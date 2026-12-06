/**
 * Types for `audit-grants.mjs`, imported by `apps/site/test/audit-scripts.test.ts`.
 *
 * The script is `.mjs` on purpose — it must run under bare `node` in CI with no build
 * step. A hand-written declaration costs one file and gives the test a checked surface;
 * `allowJs` would make `tsc` parse every script in the repository.
 */
export interface GrantRow {
  readonly table_name: string;
  readonly grantee: string;
  readonly privilege_type: string;
  readonly grantable: string;
}
export declare const ANON_READABLE: readonly string[];
export declare const APPEND_ONLY: readonly string[];
export declare function grantsQuery(): string;
export declare function forbiddenGrants(rows: readonly GrantRow[]): string[];
export declare function ungrantedTables(
  tableNames: readonly string[],
  rows: readonly GrantRow[],
): string[];
export declare function parseRows(output: string): GrantRow[];
export declare function audit(
  rows: readonly GrantRow[],
  tableNames: readonly string[],
): { problems: string[]; ungranted: string[]; summary: string };
