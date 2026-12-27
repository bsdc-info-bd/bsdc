import { describe, expect, it } from 'vitest';
import {
  FOREM_REACTIONS,
  ForemContractError,
  isForemReaction,
  parseForemArticleInput,
  parseForemFeedQuery,
  parseForemReactionSummary,
} from './forem';

describe('Forem shared contract', () => {
  it('keeps the database reaction palette in one order', () => {
    expect(FOREM_REACTIONS).toEqual([
      'like',
      'insightful',
      'celebrate',
      'support',
      'curious',
      'unicorn',
      'exploding_head',
      'raised_hands',
      'fire',
    ]);
    expect(FOREM_REACTIONS.every(isForemReaction)).toBe(true);
    expect(isForemReaction('not-a-reaction')).toBe(false);
  });

  it('bounds feed pages and normalizes mode and tag', () => {
    expect(parseForemFeedQuery({ mode: ' LATEST ', limit: '1000', tag: 'React' })).toEqual({
      mode: 'latest',
      limit: 45,
      tag: 'react',
      cursor: null,
    });
    expect(parseForemFeedQuery({ limit: -4 }).limit).toBe(1);
    expect(() => parseForemFeedQuery({ mode: 'random' })).toThrow(ForemContractError);
    expect(() => parseForemFeedQuery({ cursor: { score: Number.NaN } })).toThrow(
      ForemContractError,
    );
  });

  it('preserves omitted fields and tags during a partial edit', () => {
    const parsed = parseForemArticleInput({ title: 'A new title' }, { partial: true });
    expect(parsed.data).toEqual({ title: 'A new title' });
    expect(parsed.tags).toBeNull();
    expect(parseForemArticleInput({ tags: [] }, { partial: true }).tags).toEqual([]);
  });

  it('does not trim Markdown or source code', () => {
    const parsed = parseForemArticleInput({
      title: 'Code',
      body: '\n```sql\nselect 1;\n```\n',
      code: '\nselect 1;\n',
      kind: 'snippet',
    });
    expect(parsed.data['body']).toBe('\n```sql\nselect 1;\n```\n');
    expect(parsed.data['code']).toBe('\nselect 1;\n');
  });

  it('rejects unsafe or oversized frontmatter and invalid URLs', () => {
    expect(() =>
      parseForemArticleInput({
        title: 'Title',
        body: 'Body',
        frontmatter: JSON.parse('{"__proto__":{}}'),
      }),
    ).toThrow(ForemContractError);
    expect(() =>
      parseForemArticleInput({ title: 'Title', body: 'Body', coverUrl: 'http://example.com' }),
    ).toThrow(ForemContractError);
  });

  it('fails closed on malformed reaction summaries', () => {
    expect(
      parseForemReactionSummary({
        total: 2,
        counts: { like: 1, fire: 1 },
        viewerReactions: ['like', 'fire'],
      }),
    ).toEqual({ total: 2, counts: { like: 1, fire: 1 }, viewerReactions: ['like', 'fire'] });
    expect(parseForemReactionSummary({ total: -1, counts: {}, viewerReactions: [] })).toBeNull();
    expect(
      parseForemReactionSummary({ total: 1, counts: { unknown: 1 }, viewerReactions: [] }),
    ).toBeNull();
    expect(
      parseForemReactionSummary({ total: 2, counts: { like: 1 }, viewerReactions: [] }),
    ).toBeNull();
    expect(
      parseForemReactionSummary({
        total: 1,
        counts: { like: 1 },
        viewerReactions: ['like', 'like'],
      }),
    ).toBeNull();
    expect(
      parseForemReactionSummary({ total: 1, counts: { like: 1 }, viewerReactions: ['fire'] }),
    ).toBeNull();
    expect(
      parseForemReactionSummary({ total: 1.5, counts: { like: 1.5 }, viewerReactions: ['like'] }),
    ).toBeNull();
  });
});
