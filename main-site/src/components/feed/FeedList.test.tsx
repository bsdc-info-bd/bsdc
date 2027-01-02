import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@/lib/content/post-repository';
import type { UseFeedResult } from '@/hooks/use-feed';
import { FeedList } from './FeedList';

vi.mock('@/components/content/PostCard', () => ({
  PostCard: ({ post }: { post: Post }) => <div data-testid="post-card" data-post={post.id} />,
}));
vi.mock('@/components/ads/AdSlot', () => ({ AdSlot: () => null }));
vi.mock('@/components/billboards/BillboardSlot', () => ({ BillboardSlot: () => null }));
vi.mock('@/components/billboards/MobileBillboardBanners', () => ({
  MobileBillboardBanners: () => null,
}));
vi.mock('@/hooks/use-top-comments', () => ({
  useTopComments: () => new Map(),
}));

type ObserverCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
let observerCallback: ObserverCallback | null = null;

class MockIntersectionObserver {
  constructor(callback: ObserverCallback) {
    observerCallback = callback;
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
}

function triggerSentinel(): void {
  act(() => {
    observerCallback?.([{ isIntersecting: true }]);
  });
}

function makePost(index: number): Post {
  const id = `post-${index}`;
  return {
    id,
    slug: id,
    kind: 'post',
    status: 'published',
    visibility: 'public',
    title: id,
    body: '',
    excerpt: id,
    coverUrl: '',
    code: '',
    codeLanguage: '',
    language: 'en',
    readingTime: 1,
    views: 0,
    likes: 0,
    comments: 0,
    isSensitive: false,
    allowComments: true,
    publishedAt: '2026-10-01T10:00:00.000Z',
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-10-01T10:00:00.000Z',
    author: null,
    tags: [],
    media: [],
    poll: [],
    channelId: null,
    channelName: null,
    channelSlug: null,
    groupSlug: null,
    groupName: null,
  };
}

function makeFeed(postCount: number, loadMore: () => void): UseFeedResult {
  return {
    posts: Array.from({ length: postCount }, (_, index) => makePost(index)),
    ranked: [],
    isLoading: false,
    isFetchingNextPage: false,
    hasNextPage: true,
    isError: false,
    emptyReason: 'nothing',
    onlyOwnByPreferences: false,
    showSeen: () => undefined,
    includeSeen: false,
    loadMore,
    refresh: () => undefined,
    observe: () => () => undefined,
  };
}

describe('FeedList first-page window (0234)', () => {
  beforeEach(() => {
    observerCallback = null;
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  });

  it('shows 20 posts first, reveals 20 more per scroll, and prefetches near the buffer end', () => {
    const loadMore = vi.fn();
    render(
      <FeedList
        feed={makeFeed(45, loadMore)}
        emptyTitle="Empty"
        emptyDescription="None"
        resetKey="ranked"
      />,
    );
    expect(screen.getAllByTestId('post-card')).toHaveLength(20);
    expect(loadMore).not.toHaveBeenCalled();

    triggerSentinel();
    expect(screen.getAllByTestId('post-card')).toHaveLength(40);
    // 5 buffered posts remain beyond the window: the next candidate page is
    // prefetched now instead of after the buffer runs dry.
    expect(loadMore).toHaveBeenCalledTimes(1);

    triggerSentinel();
    expect(screen.getAllByTestId('post-card')).toHaveLength(45);
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  it('resets to the first page when the reset key changes', () => {
    const loadMore = vi.fn();
    const feed = makeFeed(45, loadMore);
    const { rerender } = render(
      <FeedList feed={feed} emptyTitle="Empty" emptyDescription="None" resetKey="ranked" />,
    );
    triggerSentinel();
    expect(screen.getAllByTestId('post-card')).toHaveLength(40);

    rerender(
      <FeedList feed={feed} emptyTitle="Empty" emptyDescription="None" resetKey="following" />,
    );
    expect(screen.getAllByTestId('post-card')).toHaveLength(20);
  });

  it('asks for the next page when the buffer is already exhausted', () => {
    const loadMore = vi.fn();
    render(
      <FeedList
        feed={makeFeed(20, loadMore)}
        emptyTitle="Empty"
        emptyDescription="None"
        resetKey="ranked"
      />,
    );
    expect(screen.getAllByTestId('post-card')).toHaveLength(20);
    triggerSentinel();
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('post-card')).toHaveLength(20);
  });
});
