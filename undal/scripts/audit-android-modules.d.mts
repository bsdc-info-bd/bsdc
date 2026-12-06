/** Types for `audit-android-modules.mjs`. */
export interface ModuleProblem {
  readonly file: string;
  readonly problem: string;
}
export interface Layer {
  readonly module: string;
  readonly may: readonly string[];
  readonly forbidden: ReadonlyArray<{ pattern: RegExp; why: string }>;
}
export declare const LAYERS: readonly Layer[];
export declare function declaredModules(): string[];
export declare function moduleDependencies(module: string): string[];
export declare function imports(source: string): string[];
export declare function audit(): ModuleProblem[];
export declare function cycle(layers: ReadonlyArray<{ module: string; may: readonly string[] }>): string | null;
