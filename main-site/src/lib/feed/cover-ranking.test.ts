import { describe, expect, it } from 'vitest';
import type { Post } from '@/lib/content/post-repository';
import { coverLedOrder, hasCover } from './cover-ranking';
import type { ScoredCandidate } from './ranking';

function post(id: string, coverUrl: string, views = 0): Post {
  return {
    id,
    slug: id,
    kind: 'post',
    status: 'published',
    visibility: 'public',
    title: id,
    body: '',
    excerpt: '',
    coverUrl,
    code: '',
    codeLanguage: '',
    language: 'en',
    readingTime: 1,
    views,
    likes: 0,
    comments: 0,
    isSensitive: false,
    allowComments: true,
    publishedAt: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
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

function candidate(postId: string): ScoredCandidate {
  return {
    postId,
    authorUid: 'author',
    publishedAt: '2026-01-01T00:00:00Z',
    likes: 0,
    comments: 0,
    views: 0,
    language: 'en',
    isSensitive: false,
    kind: 'post',
    authorFollowed: false,
    affinity: 0,
    alreadySeen: false,
    tags: [],
    score: 0,
    reasons: [],
  };
}

describe('coverLedOrder', () => {
  it('puts cover-bearing high-reach posts before uncovered posts', () => {
    const uncovered = post('uncovered', '', 1000);
    const lowReachCover = post('low-cover', 'https://img.example/low.jpg', 1);
    const highReachCover = post('high-cover', 'https://img.example/high.jpg', 50);
    const ordered = coverLedOrder([
      { candidate: candidate(uncovered.id), post: uncovered },
      { candidate: candidate(lowReachCover.id), post: lowReachCover },
      { candidate: candidate(highReachCover.id), post: highReachCover },
    ]);
    expect(ordered.map(({ post: item }) => item.id)).toEqual([
      'high-cover',
      'low-cover',
      'uncovered',
    ]);
  });

  it('recognises gallery media as a cover and preserves non-cover order', () => {
    const first = post('first', '');
    const second = post('second', '');
    first.media = [
      {
        mediaId: 'm',
        url: 'https://img.example/m.jpg',
        thumbUrl: '',
        altText: '',
        position: 0,
        width: null,
        height: null,
      },
    ];
    expect(hasCover(first)).toBe(true);
    const ordered = coverLedOrder([
      { candidate: candidate(first.id), post: first },
      { candidate: candidate(second.id), post: second },
    ]);
    expect(ordered.map(({ post: item }) => item.id)).toEqual(['first', 'second']);
  });
});
