import { useEffect } from 'react';
import { useMotionStore } from '@/store/motion-store';
import { useThemeStore } from '@/store/theme-store';

/**
 * Keeps the fixed white + emerald theme active and retains reduced-motion
 * support. OS color-scheme and contrast preferences never select another app theme.
 */
export function useSystemThemeSync(): void {
  const syncTheme = useThemeStore((state) => state.syncWithSystem);
  const syncMotion = useMotionStore((state) => state.syncWithSystem);

  useEffect(() => {
    syncTheme();
    if (typeof window.matchMedia !== 'function') return;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => syncMotion();

    motionQuery.addEventListener('change', onMotionChange);
    return () => {
      motionQuery.removeEventListener('change', onMotionChange);
    };
  }, [syncTheme, syncMotion]);
}
