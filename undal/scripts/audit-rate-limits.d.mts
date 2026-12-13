/** Types for `audit-rate-limits.mjs`; see `audit-grants.d.mts` for why this is hand-written. */
export interface UnmeteredRoute {
  readonly path: string;
  readonly guard: string;
  readonly reason: string;
}
export declare const UNMETERED: readonly UnmeteredRoute[];
export declare function fold(source: string): string;
export declare function workerOf(file: string): string;
export declare function depsFromManifest(dir: string): string[];
export declare function packageClosure(start: string, resolveDeps?: (dir: string) => string[]): string[];
export declare function unauthenticatedWrites(
  files: readonly string[],
  inventory?: readonly UnmeteredRoute[],
  resolveDeps?: (dir: string) => string[],
): string[];
export declare function budgets(source: string): { read: number | null; write: number | null };
export declare function budgetProblems(
  budget: { read: number | null; write: number | null },
  expected?: { read: number; write: number },
): string[];
export declare function windowProblem(source: string): string | null;
