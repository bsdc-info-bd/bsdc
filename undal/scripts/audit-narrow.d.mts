/** Types for `audit-narrow.mjs`. Hand-written, like the other script declarations. */
export interface NarrowDefect {
  readonly file: string;
  readonly selector: string;
  readonly problem: string;
}
export declare const NARROW_VIEWPORT_PX: number;
export declare const NOWRAP_OK: RegExp;
export declare function floorPx(value: string): number | null;
export declare function rules(css: string): Array<{ selector: string; body: string }>;
export declare function inspect(css: string, file?: string): NarrowDefect[];
export declare function audit(): NarrowDefect[];
