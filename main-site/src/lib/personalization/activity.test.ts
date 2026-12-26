import { describe, expect, it } from 'vitest';
import { buildActivityPersonalization, type PersonalizationTag } from './activity';

function tag(slug: string, posts = 0): PersonalizationTag {
  return {
    slug,
    label_en: slug,
    label_bn: '',
    description: `${slug} description`,
    posts_count: posts,
  };
}

const tags = [
  tag('react', 20),
  tag('python', 10),
  tag('docker', 5),
  tag('sql', 2),
  tag('other', 100),
];

describe('activity-based personalization', () => {
  it('ranks activity, follows and interests while excluding muted and unrelated tags', () => {
    const result = buildActivityPersonalization({
      uid: 'member-1',
      interests: ['sql'],
      affinity: [{ tagSlug: 'react', score: 12, updatedAt: '2026-01-01T00:00:00Z' }],
      followedSlugs: ['python'],
      mutedSlugs: ['docker'],
      tags,
    });
    expect(result.recommendedTags.map((row) => row.slug)).toEqual(['react', 'python', 'sql']);
    expect(result.recommendedTags.map((row) => row.reason)).toEqual([
      'activity',
      'following',
      'interest',
    ]);
    expect(result.recommendedTags.some((row) => row.slug === 'other')).toBe(false);
    expect(result.recommendedTags.some((row) => row.slug === 'docker')).toBe(false);
  });

  it('uses activity depth to choose a focused layout', () => {
    const result = buildActivityPersonalization({
      uid: 'member-1',
      affinity: [
        { tagSlug: 'react', score: 12, updatedAt: '' },
        { tagSlug: 'python', score: 8, updatedAt: '' },
        { tagSlug: 'docker', score: 5, updatedAt: '' },
        { tagSlug: 'sql', score: 3, updatedAt: '' },
      ],
      tags,
    });
    expect(result.layout).toBe('focused');
    expect(result.signalCount).toBe(4);
  });

  it('uses an exploratory layout for a new member and balanced for mixed signals', () => {
    expect(
      buildActivityPersonalization({
        uid: 'new-member',
        affinity: [{ tagSlug: 'react', score: 2, updatedAt: '' }],
        tags,
      }).layout,
    ).toBe('explorer');
    expect(
      buildActivityPersonalization({
        uid: 'member-1',
        followedSlugs: ['react', 'python'],
        tags,
      }).layout,
    ).toBe('balanced');
  });

  it('is deterministic and uses the member only as a tie-break', () => {
    const input = { interests: ['react', 'python'], tags } as const;
    const first = buildActivityPersonalization({ ...input, uid: 'member-a' });
    const second = buildActivityPersonalization({ ...input, uid: 'member-a' });
    expect(first.recommendedTags).toEqual(second.recommendedTags);
    expect(first.recommendedTags.map((row) => row.slug)).not.toContain('other');
  });

  it('does not invent recommendations without activity signals', () => {
    const result = buildActivityPersonalization({ uid: 'member-a', tags });
    expect(result.layout).toBe('explorer');
    expect(result.recommendedTags).toEqual([]);
  });

  it('keeps muted tags out of the layout signals as well as the recommendations', () => {
    const result = buildActivityPersonalization({
      uid: 'member-1',
      interests: ['react', 'python', 'docker', 'sql'],
      mutedSlugs: ['docker', 'sql'],
      tags,
    });
    expect(result.signalCount).toBe(2);
    expect(result.layout).toBe('balanced');
    expect(result.recommendedTags.map((row) => row.slug)).toEqual(['react', 'python']);
  });

  it('labels an affinity row as activity even when its score is zero', () => {
    const result = buildActivityPersonalization({
      uid: 'member-1',
      affinity: [{ tagSlug: 'react', score: 0, updatedAt: '' }],
      tags,
    });
    expect(result.recommendedTags[0]?.reason).toBe('activity');
  });
});
