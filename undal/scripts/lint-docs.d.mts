/** Types for `lint-docs.mjs`. Hand-written, like the other script declarations. */
export interface DocProblem {
  readonly file: string;
  readonly line: number;
  readonly problem: string;
}
export declare function documents(dir?: string): string[];
export declare function links(text: string): Array<{ target: string; line: number }>;
export declare function docReferences(text: string): Array<{ name: string; line: number }>;
export declare function lint(dir?: string): DocProblem[];
