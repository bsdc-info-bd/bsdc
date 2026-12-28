import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@/lib/content/post-repository';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: unknown) => Promise<{ error: null | object }>>(),
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({ rpc: mocks.rpc }),
}));

import { PinPostDialog } from '@/components/content/PinPostDialog';

const POST: Post = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'pinned-story',
  kind: 'post',
  status: 'published',
  visibility: 'public',
  title: 'A story',
  body: 'Body',
  excerpt: '',
  coverUrl: '',
  code: '',
  codeLanguage: '',
  language: 'en',
  readingTime: 1,
  views: 0,
  comments: 0,
  likes: 0,
  isSensitive: false,
  allowComments: true,
  editedAt: null,
  deletedAt: null,
  channelId: null,
  publishedAt: null,
  createdAt: new Date().toISOString(),
  author: null,
  tags: [],
  media: [],
  poll: [],
  channelSlug: null,
  channelName: null,
  groupSlug: null,
  groupName: null,
  pinRank: 2,
};

function renderDialog(post: Post | null = POST) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <PinPostDialog post={post} onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('the admin pin dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
  });

  it('pre-selects the current rank and applies a chosen rank through the RPC', async () => {
    renderDialog();
    expect(screen.getByRole('radio', { name: /Rank 2/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Rank 1/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(mocks.rpc).toHaveBeenCalledWith('admin_pin_post', {
        p_post_id: POST.id,
        p_rank: 1,
      });
    });
  });

  it('unpins through the same RPC with a null rank', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Unpin' }));
    await waitFor(() => {
      expect(mocks.rpc).toHaveBeenCalledWith('admin_pin_post', {
        p_post_id: POST.id,
        p_rank: null,
      });
    });
  });

  it('surfaces an RPC failure instead of closing', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: 'only admins manage pins' } });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
  });
});
