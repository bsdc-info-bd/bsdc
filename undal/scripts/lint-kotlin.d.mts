/** Types for `lint-kotlin.mjs`. Hand-written, like the other script declarations. */
export interface KotlinProblem {
  readonly file: string;
  readonly line: number;
  readonly problem: string;
}
export declare function scan(source: string, file?: string): KotlinProblem[];
export declare function conventions(source: string, file: string): KotlinProblem[];
export declare function kotlinFiles(dir?: string): string[];
export declare function audit(files?: string[]): KotlinProblem[];
export declare function firstCodeOutsideComments(lines: readonly string[]): number;
export declare function unresolved(
  sources: readonly { readonly file: string; readonly source: string }[],
): KotlinProblem[];
export declare function codeOnly(source: string): string;
