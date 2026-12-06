/** Types for `lint-txn.mjs`. Hand-written, like the other script declarations. */
export interface CommitProblem {
  readonly file: string;
  readonly line: number;
  readonly problem: string;
}
export declare const GRANDFATHERED: Readonly<Record<string, number>>;
export declare function stripBodies(sql: string): string;
export declare function transactionControl(sql: string): Array<{ line: number; statement: string }>;
export declare function audit(): CommitProblem[];
