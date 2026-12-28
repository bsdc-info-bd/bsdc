import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ReactI18Next from 'react-i18next';

const mocks = vi.hoisted(() => ({
  setOpen: vi.fn(),
}));

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof ReactI18Next>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('@/hooks/use-activity-personalization', () => ({
  useActivityPersonalization: () => ({
    personalization: {
      layout: 'balanced',
      recommendedTags: [
        {
          slug: 'react',
          label_en: 'React',
          label_bn: 'রিয়্যাক্ট',
          description: 'React discussions',
          posts_count: 12,
          score: 5,
          source: 'interest' as const,
        },
      ],
      signalCount: 4,
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/store/activity-sheet-store', () => {
  let open = true;
  const setOpen = (value: boolean) => {
    open = value;
    mocks.setOpen(value);
  };
  const useActivitySheetStore = (
    selector: (state: { open: boolean; setOpen: (value: boolean) => void }) => unknown,
  ) => selector({ open, setOpen });
  (useActivitySheetStore as unknown as Record<string, unknown>).getState = () => ({
    open,
    setOpen,
  });
  return { useActivitySheetStore };
});

import { ActivitySheet } from '@/components/personalization/ActivitySheet';

describe('the your-activity bottom sheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the activity card as an accessible modal sheet', () => {
    render(
      <MemoryRouter>
        <ActivitySheet />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-activity-surface="bottom-sheet"]')).not.toBeNull();
    expect(screen.getByRole('dialog', { hidden: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'common.close' })).toBeTruthy();
  });

  it('closes on Escape through the store', () => {
    render(
      <MemoryRouter>
        <ActivitySheet />
      </MemoryRouter>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mocks.setOpen).toHaveBeenCalledWith(false);
  });
});
