import { create } from 'zustand';

export const MOTION_STORAGE_KEY = 'bsdc.motion';

/**
 * Spatial Emerald 2.0 motion tier (mirrors Android `MotionPreference`).
 * - `full3d`: perspective 3D tilts, specular foil sweeps, spring physics, WebGL2 hero accent.
 * - `balanced`: crisp elevation lifts, subtle springs, low-cost ambient aurora.
 * - `reduced`: zero parallax/tilt/ambient motion; instant transitions.
 */
export type MotionPreference = 'full3d' | 'balanced' | 'reduced';

interface MotionState {
  preference: MotionPreference;
  /** True when either OS prefers-reduced-motion or the user explicitly chose `reduced`. */
  resolved: MotionPreference;
  isReduced: boolean;
  setPreference: (preference: MotionPreference) => void;
  syncWithSystem: () => void;
}

function systemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readStoredMotion(): MotionPreference {
  if (typeof window === 'undefined') return 'full3d';
  try {
    const stored = window.localStorage.getItem(MOTION_STORAGE_KEY);
    if (stored === 'full3d' || stored === 'balanced' || stored === 'reduced') return stored;
  } catch {
    // Storage unavailable in private browsing or strict sandboxes.
  }
  return systemPrefersReducedMotion() ? 'reduced' : 'full3d';
}

export function resolveMotion(preference: MotionPreference): MotionPreference {
  if (preference === 'reduced' || systemPrefersReducedMotion()) return 'reduced';
  return preference;
}

export function applyMotion(resolved: MotionPreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset['motion'] = resolved;
}

const initialPreference = readStoredMotion();
const initialResolved = resolveMotion(initialPreference);

export const useMotionStore = create<MotionState>((set, get) => ({
  preference: initialPreference,
  resolved: initialResolved,
  isReduced: initialResolved === 'reduced',
  setPreference: (preference) => {
    const resolved = resolveMotion(preference);
    try {
      window.localStorage.setItem(MOTION_STORAGE_KEY, preference);
    } catch {
      // Best-effort persistence.
    }
    applyMotion(resolved);
    set({ preference, resolved, isReduced: resolved === 'reduced' });
  },
  syncWithSystem: () => {
    const resolved = resolveMotion(get().preference);
    applyMotion(resolved);
    set({ resolved, isReduced: resolved === 'reduced' });
  },
}));

applyMotion(initialResolved);
