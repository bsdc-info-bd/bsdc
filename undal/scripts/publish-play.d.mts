/** Types for `publish-play.mjs`. */
export interface PlanInput {
  readonly aab: string;
  readonly packageName: string;
  readonly track: string;
  readonly fraction: number;
  readonly versionCode: number;
  readonly versionName: string;
  readonly releaseNotes: string;
}
export declare const PACKAGES: Readonly<Record<string, string>>;
export declare const TRACKS: readonly string[];
export declare const MAX_FIRST_FRACTION: number;
export declare function planProblems(input: PlanInput): string[];
export declare function describePlan(input: PlanInput): string;
export declare function gradleFacts(root?: string): { versionCode: number; versionName: string };
export declare function editRequests(
  input: PlanInput,
  editId?: string,
): { method: string; url: string; body?: unknown }[];
