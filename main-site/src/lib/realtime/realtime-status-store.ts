import { create } from 'zustand';

export type RealtimeHealth = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface RealtimeStatusState {
  status: RealtimeHealth;
  latencyMs: number | null;
  reconnectAttempts: number;
  lastEventAt: number | null;
  setStatus: (status: RealtimeHealth) => void;
  recordLatency: (ms: number) => void;
  recordEvent: () => void;
  setReconnectAttempts: (count: number) => void;
}

/**
 * Lightweight client-side telemetry store reflecting the active private
 * Supabase Realtime channel health, jittered reconnect attempt count, and
 * observed subscription/heartbeat latency.
 */
export const useRealtimeStatusStore = create<RealtimeStatusState>((set) => ({
  status: 'connecting',
  latencyMs: null,
  reconnectAttempts: 0,
  lastEventAt: null,
  setStatus: (status) =>
    set((prev) => ({
      status,
      reconnectAttempts: status === 'live' ? 0 : prev.reconnectAttempts,
    })),
  recordLatency: (ms) =>
    set({ latencyMs: Math.max(0, Math.min(60_000, Math.round(ms))) }),
  recordEvent: () => set({ lastEventAt: Date.now() }),
  setReconnectAttempts: (reconnectAttempts) => set({ reconnectAttempts }),
}));

/** Computes bounded exponential backoff with ±25% jitter (1.5s -> 30s). */
export function computeBackoffMs(attempt: number, random = Math.random): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 8));
  const base = Math.min(30_000, 1_500 * Math.pow(2, safeAttempt));
  const jitter = (random() * 0.5 - 0.25) * base;
  return Math.max(1_000, Math.round(base + jitter));
}
