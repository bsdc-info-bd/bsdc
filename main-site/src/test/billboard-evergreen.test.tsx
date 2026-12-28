import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServedBillboard } from '@/lib/billboards/billboard-types';

const mocks = vi.hoisted(() => ({
  fetchBillboards: vi.fn<(placement: string) => Promise<ServedBillboard[]>>(),
}));

vi.mock('@/lib/billboards/billboard-repository', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchBillboards: mocks.fetchBillboards,
}));

vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const isConfigured = actual.isConfigured as Record<string, boolean>;
  return { ...actual, isConfigured: { ...isConfigured, supabase: true } };
});

import { BillboardSlot } from '@/components/billboards/BillboardSlot';

const UNIT: ServedBillboard = {
  id: '11111111-1111-4111-8111-111111111111',
  placement: 'sidebar_right_1',
  template: 'plain',
  bodyMarkdown: 'Hello from the house',
  bodyHtml: '',
  imageUrl: '',
  imageAlt: '',
  ctaLabel: 'Go',
  ctaUrl: 'https://www.bsdc.info.bd/about',
  badgeLabel: 'Announcement',
  accentColor: '',
  dismissible: false,
  priorityWeight: 5,
};

function renderSlot() {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <BillboardSlot placement="sidebar_right_1" slotIndex={0} />
    </QueryClientProvider>,
  );
}

describe('billboard slots always render a real billboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves the delivered unit without any dismiss control', async () => {
    mocks.fetchBillboards.mockResolvedValue([UNIT]);
    renderSlot();
    await waitFor(() => {
      expect(document.querySelector('[data-billboard-placement="sidebar_right_1"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-evergreen="true"]')).toBeNull();
    // Non-removable: no close control of any kind exists in the slot.
    expect(document.querySelector('button')).toBeNull();
  });

  it('falls back to the evergreen house unit when no inventory is eligible', async () => {
    mocks.fetchBillboards.mockResolvedValue([]);
    renderSlot();
    await waitFor(() => {
      expect(document.querySelector('[data-evergreen="true"]')).not.toBeNull();
    });
    expect(screen.getByText('Discover BSDC')).toBeTruthy();
    // The house unit is a BSDC billboard, never a fake sponsored one.
    expect(document.querySelector('[data-billboard-placement]')).toBeNull();
  });

  it('falls back to the evergreen house unit when delivery fails after retries', async () => {
    vi.useFakeTimers();
    mocks.fetchBillboards.mockRejectedValue(new Error('network unavailable'));
    renderSlot();
    // The first load stays empty (no flash of fallback content); the retries
    // exhaust and the evergreen unit takes the slot.
    for (let second = 0; second < 40; second += 1) {
      // eslint-disable-next-line no-await-in-loop
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      if (document.querySelector('[data-evergreen="true"]') !== null) break;
    }
    expect(document.querySelector('[data-evergreen="true"]')).not.toBeNull();
    expect(screen.getByText('Discover BSDC')).toBeTruthy();
  });
});
