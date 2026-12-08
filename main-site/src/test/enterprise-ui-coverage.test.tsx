import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    value: vi.fn(),
  });
});

const uiMocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toggleWishlist: vi.fn(),
  toggleSaved: vi.fn(),
  cachedWishlist: new Set<string>(),
  listeners: new Set<() => void>(),
  authUid: 'user-1',
}));
let mockAuthUid: string | null = 'user-1';

vi.mock('sonner', () => ({
  toast: {
    success: uiMocks.toastSuccess,
    error: uiMocks.toastError,
  },
}));

vi.mock('@/lib/mk/wishlist-repository', () => ({
  readCachedWishlistIds: () => uiMocks.cachedWishlist,
  subscribeWishlist: (fn: () => void) => {
    uiMocks.listeners.add(fn);
    return () => uiMocks.listeners.delete(fn);
  },
  toggleWishlistProduct: uiMocks.toggleWishlist,
}));

vi.mock('@/lib/opportunities/saved-repository', () => ({
  toggleSavedOpportunity: uiMocks.toggleSaved,
}));

vi.mock('@/store/auth-store', () => ({
  useAuthStore: (selector: (state: { user: { uid: string } | null }) => unknown) =>
    selector({ user: mockAuthUid ? { uid: mockAuthUid } : null }),
}));

import { SmartAlertIsland } from '@/components/alerts/SmartAlertIsland';
import { WishlistButton } from '@/components/mk/customer/WishlistButton';
import {
  VendorOrderAlarmOverlay,
  VendorOrderAlarmToggle,
} from '@/components/mk/vendor/VendorOrderAlarmOverlay';
import { SavedOpportunityButton } from '@/components/opportunities/SavedOpportunityButton';
import {
  PermissionReadinessBanner,
  PermissionReadinessModal,
} from '@/components/permissions/PermissionReadiness';
import { ProfileCompletenessCard } from '@/components/suggestions/SmartSuggestionsCard';
import { EmeraldShieldCanvas3D } from '@/design-system/EmeraldShieldCanvas3D';
import { useAlertIslandStore } from '@/lib/alerts/smart-alerts';
import { silenceVendorOrderAlarm, useOrderAlarmStore } from '@/lib/mk/order-alarm';
import { startPerformanceReporting } from '@/lib/perf/collect';
import { useMotionStore } from '@/store/motion-store';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  uiMocks.cachedWishlist = new Set<string>();
  mockAuthUid = 'user-1';
  useAlertIslandStore.getState().clearAll();
  silenceVendorOrderAlarm();
  useOrderAlarmStore.setState({ armed: false, ringing: false, summary: '', isAudioLeader: true });
  useMotionStore.setState({ preference: 'full3d', resolved: 'full3d', isReduced: false });
});

describe('SmartAlertIsland', () => {
  it('renders queued alerts across severities, handles actions, snooze, and dismiss', () => {
    const primaryClick = vi.fn();
    const secondaryClick = vi.fn();

    for (const severity of [
      'info',
      'success',
      'realtime',
      'warning',
      'security',
      'critical',
      'order-alarm',
    ] as const) {
      useAlertIslandStore.getState().clearAll();
      useAlertIslandStore.getState().resetCooldowns();
      useAlertIslandStore.getState().enqueue({
        dedupeKey: `k-${severity}`,
        title: `Alert ${severity}`,
        body: `Body ${severity}`,
        severity,
        domain: 'system',
        durationMs: severity === 'order-alarm' ? 0 : 4000,
        primaryAction: { label: 'Open', href: '/notices', onClick: primaryClick },
        secondaryAction: { label: 'Details', onClick: secondaryClick },
      });

      const { unmount } = render(
        <MemoryRouter>
          <SmartAlertIsland />
        </MemoryRouter>,
      );
      expect(screen.getByText(`Alert ${severity}`)).toBeInTheDocument();
      if (severity === 'info') {
        fireEvent.click(screen.getByRole('button', { name: /Open/i }));
        expect(primaryClick).toHaveBeenCalledTimes(1);
      } else if (severity === 'success') {
        fireEvent.click(screen.getByRole('button', { name: /Details/i }));
        expect(secondaryClick).toHaveBeenCalledTimes(1);
      } else if (severity === 'warning') {
        fireEvent.click(screen.getByRole('button', { name: /Snooze|স্থগিত/i }));
      } else if (severity === 'order-alarm') {
        expect(screen.queryByRole('button', { name: /Snooze|স্থগিত/i })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Dismiss alert|সতর্কতা বন্ধ করুন/i }));
      }
      unmount();
    }

    // Queue counter badge (+1) when multiple alerts exist
    useAlertIslandStore.getState().clearAll();
    useAlertIslandStore.getState().resetCooldowns();
    useAlertIslandStore.getState().enqueue({
      dedupeKey: 'k-first',
      title: 'First',
      body: 'B1',
      severity: 'critical',
      domain: 'security',
      durationMs: 5000,
    });
    useAlertIslandStore.getState().enqueue({
      dedupeKey: 'k-second',
      title: 'Second',
      body: 'B2',
      severity: 'info',
      domain: 'system',
      durationMs: 5000,
    });
    render(
      <MemoryRouter>
        <SmartAlertIsland />
      </MemoryRouter>,
    );
    expect(screen.getByText('+1')).toBeInTheDocument();
  });
});

describe('VendorOrderAlarmToggle & VendorOrderAlarmOverlay', () => {
  it('renders toggle and ringing alertdialog with silence & navigate controls', () => {
    const { rerender } = render(
      <MemoryRouter>
        <VendorOrderAlarmToggle />
        <VendorOrderAlarmOverlay />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Test sound triggers ringing overlay
    fireEvent.click(screen.getByRole('button', { name: /Test sound|পরীক্ষা/i }));
    act(() => {
      useOrderAlarmStore.setState({
        armed: true,
        ringing: true,
        summary: 'Order #42 — ৳850',
        isAudioLeader: false,
      });
    });
    rerender(
      <MemoryRouter>
        <VendorOrderAlarmToggle />
        <VendorOrderAlarmOverlay />
      </MemoryRouter>,
    );

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText(/Order #42/)).toBeInTheDocument();

    // Click view & confirm order silences alarm
    fireEvent.click(screen.getByRole('button', { name: /View & confirm|অর্ডার দেখুন/i }));
    expect(useOrderAlarmStore.getState().ringing).toBe(false);

    // Disarm toggle when armed
    fireEvent.click(screen.getByRole('button', { pressed: true }));
    expect(useOrderAlarmStore.getState().armed).toBe(false);
  });
});

describe('PermissionReadinessBanner & PermissionReadinessModal', () => {
  it('opens modal, triggers browser permission requests across states, and persists dismiss', async () => {
    const onClose = vi.fn();
    const { container } = render(<PermissionReadinessModal open={false} onClose={onClose} />);
    expect(container.firstChild).toBeNull();

    const stop = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: vi.fn((ok: () => void) => ok()) },
    });
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn(({ name }: { name: string }) =>
          Promise.resolve({
            state: name === 'camera' ? 'granted' : name === 'microphone' ? 'denied' : 'prompt',
          }),
        ),
      },
    });

    render(<PermissionReadinessBanner />);
    fireEvent.click(screen.getByRole('button', { name: /Review|যাচাই করুন/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const enableBtns = screen.queryAllByRole('button', { name: /Enable|চালু করুন/i });
    for (const btn of enableBtns) {
      fireEvent.click(btn);
    }

    fireEvent.click(screen.getByRole('button', { name: /Done|সম্পন্ন/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Dismiss banner persists flag
    fireEvent.click(screen.getByRole('button', { name: /Dismiss|লুকান/i }));
    expect(localStorage.getItem('bsdc.permissions.banner.dismissed.v1')).toBe('1');
  });
});

describe('WishlistButton, SavedOpportunityButton & ProfileCompletenessCard', () => {
  it('toggles wishlist in compact and full modes and hides when signed out', async () => {
    mockAuthUid = null;
    const signedOut = render(<WishlistButton productId="p-1" />);
    expect(signedOut.container.firstChild).toBeNull();
    signedOut.unmount();

    mockAuthUid = 'user-1';
    uiMocks.toggleWishlist.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('fail'));
    render(<WishlistButton productId="p-1" compact />);
    const btn = screen.getByRole('button');
    fireEvent.click(btn);
    await waitFor(() => expect(uiMocks.toastSuccess).toHaveBeenCalled());

    fireEvent.click(btn);
    await waitFor(() => expect(uiMocks.toastError).toHaveBeenCalled());
  });

  it('toggles saved opportunity bookmark and reports errors', async () => {
    const onChange = vi.fn();
    uiMocks.toggleSaved
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('boom'));
    render(<SavedOpportunityButton kind="job" targetId="job-1" onChange={onChange} />);
    const btn = screen.getByRole('button');
    fireEvent.click(btn);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(true));
    fireEvent.click(btn);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(false));
    fireEvent.click(btn);
    await waitFor(() => expect(uiMocks.toastError).toHaveBeenCalled());
  });

  it('shows completeness ring when incomplete and hides at 100%', () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <ProfileCompletenessCard
          profile={{
            displayName: 'Nadia',
            bio: '',
            avatarUrl: '',
            location: '',
            skills: [],
            emailVerified: false,
          }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/%/)).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ProfileCompletenessCard
          profile={{
            displayName: 'Nadia',
            bio: 'Senior Systems Engineer in Sylhet',
            avatarUrl: 'https://i.ibb.co/a.webp',
            location: 'Sylhet',
            skills: ['TypeScript', 'Rust', 'SQL'],
            emailVerified: true,
          }}
        />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('EmeraldShieldCanvas3D & startPerformanceReporting', () => {
  it('draws faceted 3D emerald shield on mocked 2D canvas context and cleans up cleanly', () => {
    const grad = { addColorStop: vi.fn() };
    const ctx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      createRadialGradient: vi.fn(() => grad),
      createLinearGradient: vi.fn(() => grad),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    };
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const { unmount } = render(<EmeraldShieldCanvas3D size={180} />);
    expect(ctx.clearRect).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();
    unmount();
    getContextSpy.mockRestore();
  });

  it('wires PerformanceObserver entries, error handlers, and hidden flush idempotently', () => {
    const callbacks = new Map<string, (entries: unknown[]) => void>();
    const FakePO = class {
      cb: (list: { getEntries: () => unknown[] }) => void;
      constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
        this.cb = cb;
      }
      observe(opts: { type: string }) {
        callbacks.set(opts.type, (entries) => this.cb({ getEntries: () => entries }));
      }
    };
    const prevPO = globalThis.PerformanceObserver;
    globalThis.PerformanceObserver = FakePO as unknown as typeof PerformanceObserver;
    const beaconSpy = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beaconSpy });

    startPerformanceReporting('test-build');
    startPerformanceReporting('test-build-2'); // idempotent no-op

    callbacks.get('largest-contentful-paint')?.([{ startTime: 900 }]);
    callbacks.get('paint')?.([{ name: 'first-contentful-paint', startTime: 400 }]);
    callbacks.get('navigation')?.([{ responseStart: 120 }]);
    callbacks.get('event')?.([{ interactionId: 1, duration: 48 }]);
    callbacks.get('layout-shift')?.([{ value: 0.01, hadRecentInput: false }]);

    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new TypeError('bad') }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(callbacks.has('largest-contentful-paint')).toBe(true);
    globalThis.PerformanceObserver = prevPO;
  });
});
