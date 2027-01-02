import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as I18nModule from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import TipsPage from './TipsPage';
import TipPage from './TipPage';

const repo = vi.hoisted(() => ({
  fetchTipsPage: vi.fn(),
  fetchTipTags: vi.fn(),
  fetchTip: vi.fn(),
}));

vi.mock('@/lib/tips/tips-repository', () => repo);
vi.mock('@/lib/env', () => ({ isConfigured: { supabase: true } }));
vi.mock('@/components/seo/Seo', () => ({ Seo: () => null }));
vi.mock('@/components/content/MarkdownView', () => ({
  MarkdownView: ({ markdown }: { markdown: string }) => (
    <div data-testid="markdown">{markdown}</div>
  ),
}));
vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, vars?: Record<string, unknown>) =>
        vars !== undefined ? `${key}:${JSON.stringify(vars)}` : key,
      i18n: { language: 'en' },
    }),
  };
});

function renderPage(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/tips" element={<TipsPage />} />
          <Route path="/tips/:slug" element={<TipPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.fetchTipsPage.mockResolvedValue({
    tips: [
      {
        id: 't1',
        slug: 'debounce-search',
        title: 'Debounce search inputs',
        summary: 'Wait 300ms after typing stops.',
        category_tags: ['javascript'],
        difficulty: 'beginner',
        published_at: '2027-01-03T00:00:00Z',
      },
    ],
    totalCount: 1,
  });
  repo.fetchTipTags.mockResolvedValue([{ tag: 'javascript', tips_count: 1 }]);
  repo.fetchTip.mockResolvedValue({
    id: 't1',
    slug: 'debounce-search',
    title: 'Debounce search inputs',
    summary: 'Wait 300ms after typing stops.',
    markdown_body: 'Body with ```ts\\ncode\\n``` inside.',
    category_tags: ['javascript'],
    difficulty: 'beginner',
    published_at: '2027-01-03T00:00:00Z',
    updated_at: '2027-01-03T00:00:00Z',
    created_at: '2027-01-03T00:00:00Z',
  });
});

describe('TipsPage', () => {
  it('renders the directory with tags and tip cards', async () => {
    renderPage('/tips');
    expect(await screen.findByText('Debounce search inputs')).toBeTruthy();
    expect(screen.getByText('javascript · 1')).toBeTruthy();
    expect(repo.fetchTipsPage).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 24 }),
    );
  });

  it('passes tag/difficulty/search filters from the URL', async () => {
    renderPage('/tips?tag=kotlin&difficulty=advanced&q=coroutine&page=2');
    expect(await screen.findByText('Debounce search inputs')).toBeTruthy();
    expect(repo.fetchTipsPage).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: 'kotlin',
        difficulty: 'advanced',
        search: 'coroutine',
        page: 2,
      }),
    );
  });
});

describe('TipPage', () => {
  it('renders one tip with its markdown body', async () => {
    renderPage('/tips/debounce-search');
    expect(await screen.findByText('Wait 300ms after typing stops.')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('markdown')).toBeTruthy());
    expect(screen.getByTestId('markdown').textContent).toContain('Body with');
  });

  it('shows the not-found state for an unknown slug', async () => {
    repo.fetchTip.mockResolvedValue(null);
    renderPage('/tips/nope');
    await waitFor(() => expect(screen.getByText('tips.notFoundTitle')).toBeTruthy());
  });
});
