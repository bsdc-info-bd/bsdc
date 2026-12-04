/**
 * The two service bindings this Worker calls, structurally.
 *
 * Typed here rather than imported from a Workers global because the Worker must be
 * constructible in a Node test process — the whole point of the sync tests is that
 * they run the real planner and the real delivery loop against a stub binding.
 */
export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export type { SupabaseClient } from '@undal/shared-edge';
