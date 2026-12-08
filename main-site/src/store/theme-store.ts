import { create } from 'zustand';
import { paintToken, THEME_CHROME_FALLBACK } from '@/design-system/paint';

export const THEME_STORAGE_KEY = 'bsdc.theme';

export type ThemePreference = 'light' | 'dark' | 'high-contrast' | 'system';
export type ResolvedTheme = 'light' | 'dark' | 'high-contrast';

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  toggle: () => void;
  syncWithSystem: () => void;
}

function prefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function prefersMoreContrast(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-contrast: more)').matches;
}

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (
      stored === 'light' ||
      stored === 'dark' ||
      stored === 'high-contrast' ||
      stored === 'system'
    ) {
      return stored;
    }
  } catch {
    // Storage may be unavailable in private modes.
  }
  return 'system';
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') {
    if (prefersMoreContrast()) return 'high-contrast';
    return prefersDark() ? 'dark' : 'light';
  }
  return preference;
}

/** Writes the theme to the document so CSS custom properties swap instantly. */
export function applyTheme(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset['theme'] = resolved;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    if (resolved === 'high-contrast') {
      meta.content = paintToken('--bsdc-bg', THEME_CHROME_FALLBACK.highContrast);
    } else if (resolved === 'dark') {
      meta.content = paintToken('--bsdc-bg', THEME_CHROME_FALLBACK.dark);
    } else {
      meta.content = paintToken('--bsdc-green-800', THEME_CHROME_FALLBACK.light);
    }
  }
}

const initialPreference = readStoredPreference();
const initialResolved = resolveTheme(initialPreference);

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPreference,
  resolved: initialResolved,
  setPreference: (preference) => {
    const resolved = resolveTheme(preference);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Persistence is best-effort; the session still applies the theme.
    }
    applyTheme(resolved);
    set({ preference, resolved });
  },
  toggle: () => {
    get().setPreference(get().resolved === 'light' ? 'dark' : 'light');
  },
  syncWithSystem: () => {
    if (get().preference !== 'system') return;
    const resolved = resolveTheme('system');
    applyTheme(resolved);
    set({ resolved });
  },
}));

applyTheme(initialResolved);
