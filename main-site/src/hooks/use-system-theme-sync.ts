import { useEffect } from 'react';
import { useMotionStore } from '@/store/motion-store';
import { useThemeStore } from '@/store/theme-store';

/**
 * Keeps theme (`prefers-color-scheme`, `prefers-contrast: more`) and Spatial
 * Emerald 2.0 motion tier (`prefers-reduced-motion`) aligned with OS changes.
 */
export function useSystemThemeSync(): void {
  const syncTheme = useThemeStore((state) => state.syncWithSystem);
  const syncMotion = useMotionStore((state) => state.syncWithSystem);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const contrastQuery = window.matchMedia('(prefers-contrast: more)');
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onThemeChange = () => syncTheme();
    const onMotionChange = () => syncMotion();

    darkQuery.addEventListener('change', onThemeChange);
    contrastQuery.addEventListener('change', onThemeChange);
    motionQuery.addEventListener('change', onMotionChange);
    return () => {
      darkQuery.removeEventListener('change', onThemeChange);
      contrastQuery.removeEventListener('change', onThemeChange);
      motionQuery.removeEventListener('change', onMotionChange);
    };
  }, [syncTheme, syncMotion]);
}
