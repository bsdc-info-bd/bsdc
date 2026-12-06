/** Types for `audit-monitoring.mjs`. */
export declare const PAGEABLE: readonly string[];
export declare function parseAlerts(text: string): Array<Record<string, string>>;
export declare function alertProblems(
  alerts: Array<Record<string, string>>,
  judged: string[],
  pageable?: readonly string[],
): string[];
