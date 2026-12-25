import { describe, expect, it } from 'vitest';
import { parseMemberInsights, safeInternalPath } from './types';

describe('member insight destinations', () => {
  it('keeps safe internal paths, queries, and encoded Unicode intact', () => {
    expect(safeInternalPath('/streak?source=push')).toBe('/streak?source=push');
    expect(safeInternalPath('/p/বাংলা')).toBe('/p/বাংলা');
    expect(safeInternalPath('/p/foo+bar')).toBe('/p/foo+bar');
    expect(safeInternalPath('/p/foo%2Bbar')).toBe('/p/foo%2Bbar');
  });

  it.each([
    'https://example.com/phish',
    '//example.com/phish',
    '/\\example.com/phish',
    '/../admin',
    '/%2e%2e/admin',
    '/%252e%252e/admin',
    '/streak/../admin',
    '/p/foo%2Fbar',
    '/p/foo%252Fbar',
    '/p/foo%3Fbar',
    '/p/foo%23bar',
    '/p/foo%20bar',
    '/p/foo%',
  ])('fails closed for hostile destination %s', (value) => {
    expect(safeInternalPath(value)).toBe('/streak');
  });

  it('drops cached suggestions when the saved Mini AI preference is off', () => {
    const parsed = parseMemberInsights({
      mini_ai_enabled: false,
      suggestions: [
        {
          title: { en: 'Cached', bn: 'ক্যাশে' },
          body: { en: 'Must not be rendered', bn: 'দেখা যাবে না' },
          url: '/learn',
        },
      ],
    });
    expect(parsed?.miniAiEnabled).toBe(false);
    expect(parsed?.suggestions).toEqual([]);
  });

  it('sanitizes suggestion URLs at the RPC boundary', () => {
    const parsed = parseMemberInsights({
      suggestions: [
        {
          title: { en: 'External', bn: 'বহিরাগত' },
          body: { en: 'Body', bn: 'শরীর' },
          url: 'https://example.com/phish',
        },
      ],
    });
    expect(parsed?.suggestions[0]?.url).toBe('/');
  });
});
