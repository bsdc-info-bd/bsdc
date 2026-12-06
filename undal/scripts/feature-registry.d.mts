/** Types for `feature-registry.mjs`. Hand-written, like the other script declarations. */
export interface RegisteredRoute {
  readonly method: string;
  readonly path: string;
  readonly auth: 'anonymous' | 'optional' | 'session' | 'role';
  readonly roles: readonly string[] | null;
  readonly profile: boolean;
  readonly maxBodyBytes: number;
}
export interface Registry {
  readonly workers: Array<{ name: string; routes: RegisteredRoute[] }>;
  readonly pages: string[];
}
export declare function registry(): Promise<Registry>;
export declare function render(data: Registry): string;
