import { create } from 'zustand';
import { paintToken, THEME_CHROME_FALLBACK } from '@/design-system/paint';

export const THEME_STORAGE_KEY = 'bsdc.theme';

/** The only supported preference is light; legacy values are accepted at the boundary. */
export type ThemePreference = 'light';
export type LegacyThemePreference = 'light' | 'dark' | 'high-contrast' | 'system';
export type ResolvedTheme = 'light';

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: LegacyThemePreference) => void;
  toggle: () => void;
  syncWithSystem: () => void;
}

/** Always returns the fixed light theme, including for old saved values. */
export function resolveTheme(_preference: LegacyThemePreference): ResolvedTheme {
  return 'light';
}

/** Writes the fixed light token attribute and browser chrome colour. */
export function applyTheme(_resolved: ResolvedTheme = 'light'): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset['theme'] = 'light';
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = paintToken('--bsdc-green-800', THEME_CHROME_FALLBACK.light);
}

function normalizeStoredPreference(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
  } catch {
    // Storage can be unavailable in private modes; the UI remains light.
  }
}

export const useThemeStore = create<ThemeState>((set) => ({
  preference: 'light',
  resolved: 'light',
  setPreference: () => {
    normalizeStoredPreference();
    applyTheme();
    set({ preference: 'light', resolved: 'light' });
  },
  toggle: () => {
    normalizeStoredPreference();
    applyTheme();
    set({ preference: 'light', resolved: 'light' });
  },
  syncWithSystem: () => {
    normalizeStoredPreference();
    applyTheme();
    set({ preference: 'light', resolved: 'light' });
  },
}));

normalizeStoredPreference();
applyTheme();
