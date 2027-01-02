import { describe, expect, it } from 'vitest';
import { sanitizeSlug, slugifyTitle, uniqueSlug } from './slug';

describe('slugifyTitle', () => {
  it('kebab-cases titles into the database alphabet', () => {
    expect(slugifyTitle('React Hooks: useEffect explained!')).toBe(
      'react-hooks-useeffect-explained',
    );
    expect(slugifyTitle('  PostgreSQL -- INDEXING 101  ')).toBe('postgresql-indexing-101');
  });

  it('falls back for content-free titles', () => {
    expect(slugifyTitle('!!!')).toBe('ai-tip');
    expect(slugifyTitle('ab')).toBe('ai-tip');
  });
});

describe('sanitizeSlug', () => {
  it('strips unsafe characters and trims hyphens', () => {
    expect(sanitizeSlug('--Hello_World!!-')).toBe('hello-world');
    expect(sanitizeSlug('')).toBe('');
  });
});

describe('uniqueSlug', () => {
  it('returns the base slug when free', () => {
    expect(uniqueSlug('react-hooks', new Set())).toBe('react-hooks');
  });

  it('suffixes -2, -3 on collision', () => {
    const taken = new Set(['react-hooks', 'react-hooks-2']);
    expect(uniqueSlug('react-hooks', taken)).toBe('react-hooks-3');
  });
});
