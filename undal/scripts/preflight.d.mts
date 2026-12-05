/** Types for `preflight.mjs`. */
export type Severity = 'fatal' | 'degraded' | 'ok';
export interface Check {
  readonly name: string;
  readonly severity: Severity;
  readonly detail: string;
}
export interface ManifestEntry {
  readonly name: string;
  readonly severity: 'fatal' | 'degraded';
  readonly shape: RegExp;
  readonly why: string;
}
export declare const REQUIRED: readonly ManifestEntry[];
export declare function inspect(
  env: Readonly<Record<string, string | undefined>>,
  manifest?: readonly ManifestEntry[],
): Check[];
export declare function inspectBuild(dist?: string): Check[];
export declare function summarise(checks: readonly Check[]): {
  fatal: Check[];
  degraded: Check[];
  ok: Check[];
};
