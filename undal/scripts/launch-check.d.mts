/** Types for `launch-check.mjs`. Hand-written, like the other script declarations. */
export interface LaunchRow {
  readonly signal: string;
  readonly label: string;
  readonly value: number;
  readonly detail: string;
  readonly verdict: string;
  readonly action: string;
}
export interface LaunchReport {
  readonly rows: LaunchRow[];
  readonly verdict: string;
  readonly stopping: string[];
  readonly watching: string[];
  readonly malformed: string[];
  readonly missing: string[];
}
export declare const EXIT: { readonly go: 0; readonly watch: 1; readonly stop: 2 };
export declare function runSignals(dsn: string): string;
export declare function report(stdout: string): LaunchReport;
export declare function missingSignals(stdout: string): string[];
