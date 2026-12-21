import { describe, expect, it } from 'vitest';
import { TAG_TONES, tagTone } from './tag-color';

/**
 * A tag's colour is an identity, not a decoration: it has to survive SSR
 * hydration, a page reload, and the same tag appearing on a card and on its
 * tag page. These pin the properties that make that true.
 */
describe('tagTone', () => {
  it('returns one of the declared wash/ink pairs, never an ad-hoc colour', () => {
    for (const slug of ['react', 'bangladesh', '১২৩', 'a-very-long-tag-slug']) {
      expect(TAG_TONES).toContain(tagTone(slug));
    }
  });

  it('is deterministic — the same slug always wears the same hue', () => {
    expect(tagTone('react')).toBe(tagTone('react'));
    expect(tagTone('React')).toBe(tagTone('react'));
  });

  it('spreads real tags across more than one hue, so a feed is a cloud', () => {
    const slugs = [
      'react',
      'typescript',
      'javascript',
      'python',
      'rust',
      'go',
      'devops',
      'ui-ux',
      'bangladesh',
      'career',
    ];
    const hues = new Set(slugs.map(tagTone));
    expect(hues.size).toBeGreaterThanOrEqual(3);
  });
});
