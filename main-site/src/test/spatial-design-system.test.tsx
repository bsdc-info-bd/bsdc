import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AmbientAurora3D,
  HolographicBadge3D,
  MorphingTabs,
  ProgressRing3D,
  ShimmerSkeleton3D,
  SpatialCard3D,
  SpringReactionDock,
} from '@/design-system';
import { MOTION_STORAGE_KEY, resolveMotion, useMotionStore } from '@/store/motion-store';
import { resolveTheme, THEME_STORAGE_KEY, useThemeStore } from '@/store/theme-store';

describe('Spatial Emerald 2.0 theme & motion stores', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useThemeStore.getState().setPreference('light');
    useMotionStore.getState().setPreference('full3d');
  });

  it('keeps the global interface light-only and normalizes legacy preferences', () => {
    expect(resolveTheme('high-contrast')).toBe('light');
    expect(resolveTheme('dark')).toBe('light');
    useThemeStore.getState().setPreference('high-contrast');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
  });

  it('persists and applies full3d, balanced, and reduced motion tiers', () => {
    expect(resolveMotion('balanced')).toBe('balanced');
    useMotionStore.getState().setPreference('balanced');
    expect(window.localStorage.getItem(MOTION_STORAGE_KEY)).toBe('balanced');
    expect(document.documentElement.dataset['motion']).toBe('balanced');
    expect(useMotionStore.getState().isReduced).toBe(false);

    useMotionStore.getState().setPreference('reduced');
    expect(useMotionStore.getState().resolved).toBe('reduced');
    expect(useMotionStore.getState().isReduced).toBe(true);
    expect(document.documentElement.dataset['motion']).toBe('reduced');
  });
});

describe('Spatial Emerald 2.0 3D design system components', () => {
  beforeEach(() => {
    useMotionStore.getState().setPreference('full3d');
  });

  it('renders SpatialCard3D with specular sheen when active and omits sheen when reduced', () => {
    const { container, rerender } = render(
      <SpatialCard3D data-testid="card" elevated>
        <p>Spatial Content</p>
      </SpatialCard3D>,
    );
    expect(screen.getByText('Spatial Content')).toBeInTheDocument();
    expect(container.querySelector('.bsdc-spatial-sheen')).not.toBeNull();

    act(() => {
      useMotionStore.getState().setPreference('reduced');
    });
    rerender(
      <SpatialCard3D data-testid="card" elevated>
        <p>Spatial Content</p>
      </SpatialCard3D>,
    );
    expect(container.querySelector('.bsdc-spatial-sheen')).toBeNull();
  });

  it('renders HolographicBadge3D with label and optional subtitle', () => {
    render(<HolographicBadge3D label="Verified Member" subtitle="BSDC-CT-2026" tone="emerald" />);
    expect(screen.getByText('Verified Member')).toBeInTheDocument();
    expect(screen.getByText('BSDC-CT-2026')).toBeInTheDocument();
  });

  it('switches MorphingTabs and announces aria-selected properly', () => {
    const onChange = vi.fn();
    render(
      <MorphingTabs
        ariaLabel="Feed filters"
        value="latest"
        onChange={onChange}
        items={[
          { value: 'latest', label: 'Latest' },
          { value: 'top', label: 'Top', badge: 5 },
        ]}
      />,
    );
    const latestTab = screen.getByRole('tab', { name: 'Latest' });
    const topTab = screen.getByRole('tab', { name: /Top/ });
    expect(latestTab).toHaveAttribute('aria-selected', 'true');
    expect(topTab).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(topTab);
    expect(onChange).toHaveBeenCalledWith('top');
  });

  it('renders SpringReactionDock and dispatches selected reaction id', () => {
    const onSelect = vi.fn();
    render(
      <SpringReactionDock
        onSelect={onSelect}
        reactions={[
          { id: 'fire', emoji: '🔥', label: 'Fire', count: 3, active: true },
          { id: 'clap', emoji: '👏', label: 'Clap', count: 0 },
        ]}
      />,
    );
    const fireBtn = screen.getByRole('button', { name: 'Fire' });
    expect(fireBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Clap' }));
    expect(onSelect).toHaveBeenCalledWith('clap');
  });

  it('clamps ProgressRing3D values to 0–100 with accessible progressbar semantics', () => {
    render(<ProgressRing3D value={145} label="100%" ariaLabel="Course completion" />);
    const bar = screen.getByRole('progressbar', { name: 'Course completion' });
    expect(bar).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('suppresses aurora mesh inside AmbientAurora3D under reduced motion', () => {
    useMotionStore.getState().setPreference('reduced');
    const { container } = render(
      <AmbientAurora3D>
        <span>Hero Title</span>
      </AmbientAurora3D>,
    );
    expect(screen.getByText('Hero Title')).toBeInTheDocument();
    expect(container.querySelector('.bsdc-aurora-mesh')).toBeNull();
  });

  it('marks ShimmerSkeleton3D as decorative aria-hidden', () => {
    const { container } = render(<ShimmerSkeleton3D className="h-6 w-32" rounded="lg" />);
    const el = container.querySelector('.bsdc-shimmer-3d');
    expect(el).toHaveAttribute('aria-hidden', 'true');
  });
});
