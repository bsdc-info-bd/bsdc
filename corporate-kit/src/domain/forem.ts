/**
 * Community wire contract shared by Web, corporate consoles and Android parity
 * tests. It has no runtime dependencies and makes no authorization decision;
 * PostgreSQL/RLS remains authoritative. Pages Functions import this file too.
 */

export const FOREM_REACTIONS = [
  'like',
  'insightful',
  'celebrate',
  'support',
  'curious',
  'unicorn',
  'exploding_head',
  'raised_hands',
  'fire',
] as const;

export type ForemReaction = (typeof FOREM_REACTIONS)[number];
/**
 * The original five-value picker remains the compatibility surface for Web and
 * Android. Newer clients may use all nine wire values without changing that UI.
 */
export const LEGACY_FOREM_REACTIONS = FOREM_REACTIONS.slice(0, 5) as readonly ForemReaction[];

export const FOREM_FEED_MODES = ['relevant', 'latest', 'top', 'following'] as const;
export type ForemFeedMode = (typeof FOREM_FEED_MODES)[number];

export const FOREM_LIMITS = {
  feedPage: 45,
  readingListPage: 100,
  commentPage: 500,
  title: 160,
  body: 60_000,
  excerpt: 320,
  code: 20_000,
  codeLanguage: 80,
  frontmatterBytes: 16_384,
  tagLength: 32,
  scheduleDays: 365,
} as const;

export class ForemContractError extends Error {
  readonly code: string;
  readonly field: string | null;

  constructor(code: string, message: string, field: string | null = null) {
    super(message);
    this.name = 'ForemContractError';
    this.code = code;
    this.field = field;
  }
}

export function isForemReaction(value: unknown): value is ForemReaction {
  return typeof value === 'string' && (FOREM_REACTIONS as readonly string[]).includes(value);
}

export function requireForemReaction(value: unknown, field = 'reaction'): ForemReaction {
  if (!isForemReaction(value)) {
    throw new ForemContractError(
      'invalid_reaction',
      `${field} must be a supported reaction`,
      field,
    );
  }
  return value;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function has(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function boundedInteger(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) {
    throw new ForemContractError('invalid_limit', 'page limit must be a finite integer', 'limit');
  }
  return Math.min(Math.max(Math.trunc(number), 1), maximum);
}

function stringField(value: unknown, field: string, maximum: number, trim = true): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ForemContractError('invalid_string', `${field} must be a string`, field);
  }
  const result = trim ? value.trim() : value;
  if (result.length > maximum) {
    throw new ForemContractError('value_too_long', `${field} is too long`, field);
  }
  return result;
}

function httpsUrl(value: unknown, field: string): string | null {
  const text = stringField(value, field, 1000);
  if (text === null) return null;
  if (text !== '' && !/^https:\/\/[^\s]+$/i.test(text)) {
    throw new ForemContractError('invalid_url', `${field} must be an HTTPS URL`, field);
  }
  return text;
}

function assertSafeJson(value: unknown, field: string, depth = 0): void {
  if (depth > 12)
    throw new ForemContractError('invalid_frontmatter', 'frontmatter is too deep', field);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new ForemContractError(
        'invalid_frontmatter',
        'frontmatter contains a non-finite number',
        field,
      );
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 256)
      throw new ForemContractError('invalid_frontmatter', 'frontmatter array is too large', field);
    for (const child of value) assertSafeJson(child, field, depth + 1);
    return;
  }
  const record = object(value);
  if (record === null)
    throw new ForemContractError('invalid_frontmatter', 'frontmatter must be JSON', field);
  const entries = Object.entries(record);
  if (entries.length > 256)
    throw new ForemContractError('invalid_frontmatter', 'frontmatter object is too large', field);
  for (const [key, child] of entries) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new ForemContractError(
        'unsafe_frontmatter',
        'frontmatter contains an unsafe key',
        field,
      );
    }
    assertSafeJson(child, field, depth + 1);
  }
}

export interface ForemFeedCursor {
  readonly score: number;
  readonly publishedAt: string;
  readonly id: string;
}

export interface ForemFeedQuery {
  readonly mode: ForemFeedMode;
  readonly limit: number;
  readonly tag: string | null;
  readonly cursor: ForemFeedCursor | null;
}

/** Normalize query parameters without allowing an unbounded page or cursor. */
export function parseForemFeedQuery(input: unknown): ForemFeedQuery {
  const value = object(input) ?? {};
  const rawMode = value['mode'] ?? 'relevant';
  if (typeof rawMode !== 'string') {
    throw new ForemContractError('invalid_feed_mode', 'unknown feed mode', 'mode');
  }
  const mode = rawMode.trim().toLowerCase();
  if (!(FOREM_FEED_MODES as readonly string[]).includes(mode)) {
    throw new ForemContractError('invalid_feed_mode', 'unknown feed mode', 'mode');
  }
  const limit = boundedInteger(value['limit'], 20, FOREM_LIMITS.feedPage);
  const rawTag = stringField(value['tag'], 'tag', FOREM_LIMITS.tagLength);
  const tag = rawTag === null ? null : rawTag.toLowerCase();
  if (tag !== null && !/^[a-z0-9][a-z0-9-]*$/.test(tag)) {
    throw new ForemContractError('invalid_tag', 'tag contains unsupported characters', 'tag');
  }

  let cursor: ForemFeedCursor | null = null;
  const rawCursor = value['cursor'];
  if (rawCursor !== undefined && rawCursor !== null) {
    const c = object(rawCursor);
    if (c === null)
      throw new ForemContractError('invalid_cursor', 'cursor must be an object', 'cursor');
    if (typeof c['score'] !== 'number' || !Number.isFinite(c['score'])) {
      throw new ForemContractError('invalid_cursor', 'cursor score must be finite', 'cursor');
    }
    const publishedAt = stringField(c['publishedAt'], 'cursor.publishedAt', 40);
    const id = stringField(c['id'], 'cursor.id', 100);
    if (publishedAt === null || id === null || Number.isNaN(Date.parse(publishedAt))) {
      throw new ForemContractError(
        'invalid_cursor',
        'cursor needs a valid timestamp and id',
        'cursor',
      );
    }
    cursor = { score: c['score'], publishedAt, id };
  }
  return { mode: mode as ForemFeedMode, limit, tag, cursor };
}

export interface ForemArticleInput {
  readonly id?: string | null;
  readonly slug?: string | null;
  readonly kind?: 'post' | 'article' | 'question' | 'poll' | 'snippet' | 'media';
  readonly status?: 'draft' | 'published';
  readonly visibility?: 'public' | 'followers' | 'private';
  readonly title?: string;
  readonly body?: string;
  readonly excerpt?: string;
  readonly coverUrl?: string;
  readonly language?: 'bn' | 'en';
  readonly code?: string;
  readonly codeLanguage?: string;
  readonly frontmatter?: Record<string, unknown>;
  readonly organizationId?: string | null;
  readonly seriesId?: string | null;
  readonly seriesPosition?: number | null;
  readonly scheduledFor?: string | null;
  readonly canonicalUrl?: string;
  readonly isSensitive?: boolean;
  readonly allowComments?: boolean;
  readonly readingTime?: number;
  readonly tags?: readonly string[];
}

const ARTICLE_KINDS = ['post', 'article', 'question', 'poll', 'snippet', 'media'] as const;
const ARTICLE_STATUSES = ['draft', 'published'] as const;
const ARTICLE_VISIBILITIES = ['public', 'followers', 'private'] as const;

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  fallback: T,
): T {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ForemContractError('invalid_article_field', `${field} is not supported`, field);
  }
  return value as T;
}

function booleanField(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') {
    throw new ForemContractError('invalid_article_field', `${field} must be boolean`, field);
  }
  return value;
}

function uuidField(value: unknown, field: string): string | null {
  const text = stringField(value, field, 100);
  if (text === null || text === '') return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
    throw new ForemContractError('invalid_article_field', `${field} must be a UUID`, field);
  }
  return text;
}

export interface ParsedForemArticle {
  readonly id: string | null;
  readonly slug: string | null;
  readonly data: Record<string, unknown>;
  /** Null means omitted (preserve on edit); an empty array explicitly clears. */
  readonly tags: string[] | null;
  readonly scheduledFor: string | null;
}

/**
 * Validate and normalize the camelCase body accepted by save_article.
 * With `{ partial: true }`, omitted keys are omitted from `data`, so an edit
 * cannot accidentally erase the existing article. Body and code whitespace is
 * preserved; only identifiers, titles and URLs are trimmed.
 */
export function parseForemArticleInput(
  input: unknown,
  options: { readonly partial?: boolean } = {},
): ParsedForemArticle {
  const value = object(input);
  if (value === null) {
    throw new ForemContractError('invalid_article', 'article payload must be an object', 'article');
  }
  const partial = options.partial === true;
  const present = (key: string): boolean => !partial || has(value, key);
  const kind = oneOf(value['kind'], ARTICLE_KINDS, 'kind', 'article');
  const status = oneOf(value['status'], ARTICLE_STATUSES, 'status', 'draft');
  const visibility = oneOf(value['visibility'], ARTICLE_VISIBILITIES, 'visibility', 'public');
  const language = oneOf(value['language'], ['bn', 'en'] as const, 'language', 'bn');
  const title = stringField(value['title'], 'title', FOREM_LIMITS.title) ?? '';
  // Do not trim Markdown or source code: leading/trailing whitespace can be
  // semantically meaningful inside fenced blocks.
  const body = stringField(value['body'], 'body', FOREM_LIMITS.body, false) ?? '';
  const excerpt = stringField(value['excerpt'], 'excerpt', FOREM_LIMITS.excerpt) ?? '';
  const code = stringField(value['code'], 'code', FOREM_LIMITS.code, false) ?? '';
  const codeLanguage =
    stringField(value['codeLanguage'], 'codeLanguage', FOREM_LIMITS.codeLanguage) ?? '';
  const kindWasSupplied = has(value, 'kind');
  if (!partial && (kind === 'article' || kind === 'question') && title.length < 3) {
    throw new ForemContractError('title_required', 'article title is required', 'title');
  }
  if (
    partial &&
    kindWasSupplied &&
    has(value, 'title') &&
    (kind === 'article' || kind === 'question') &&
    title.length < 3
  ) {
    throw new ForemContractError('title_required', 'article title is required', 'title');
  }
  if (!partial && kind === 'article' && body.trim() === '') {
    throw new ForemContractError('body_required', 'article body is required', 'body');
  }
  if (
    partial &&
    kindWasSupplied &&
    has(value, 'body') &&
    kind === 'article' &&
    body.trim() === ''
  ) {
    throw new ForemContractError('body_required', 'article body is required', 'body');
  }
  if (!partial && kind === 'snippet' && code.trim() === '') {
    throw new ForemContractError('code_required', 'snippet code is required', 'code');
  }
  if (
    partial &&
    kindWasSupplied &&
    has(value, 'code') &&
    kind === 'snippet' &&
    code.trim() === ''
  ) {
    throw new ForemContractError('code_required', 'snippet code is required', 'code');
  }

  const data: Record<string, unknown> = {};
  const put = (key: string, fieldValue: unknown, defaultValue: unknown): void => {
    if (present(key)) data[key] = fieldValue === null ? defaultValue : fieldValue;
  };
  put('kind', kind, kind);
  put('status', status, status);
  put('visibility', visibility, visibility);
  put('title', title, title);
  put('body', body, body);
  put('excerpt', excerpt, excerpt);
  put('coverUrl', httpsUrl(value['coverUrl'], 'coverUrl') ?? '', '');
  put('language', language, language);
  put('code', code, code);
  put('codeLanguage', codeLanguage, codeLanguage);
  put('canonicalUrl', httpsUrl(value['canonicalUrl'], 'canonicalUrl') ?? '', '');
  put('isSensitive', booleanField(value['isSensitive'], 'isSensitive', false), false);
  put('allowComments', booleanField(value['allowComments'], 'allowComments', true), true);

  const readingTime = value['readingTime'] === undefined ? 1 : value['readingTime'];
  if (typeof readingTime !== 'number' || !Number.isFinite(readingTime)) {
    throw new ForemContractError(
      'invalid_article_field',
      'readingTime must be a number',
      'readingTime',
    );
  }
  put('readingTime', Math.min(Math.max(Math.trunc(readingTime), 1), 180), 1);

  if (present('frontmatter')) {
    const frontmatter = value['frontmatter'] ?? {};
    if (object(frontmatter) === null) {
      throw new ForemContractError(
        'invalid_frontmatter',
        'frontmatter must be an object',
        'frontmatter',
      );
    }
    assertSafeJson(frontmatter, 'frontmatter');
    if (
      new TextEncoder().encode(JSON.stringify(frontmatter)).byteLength >
      FOREM_LIMITS.frontmatterBytes
    ) {
      throw new ForemContractError(
        'invalid_frontmatter',
        'frontmatter is too large',
        'frontmatter',
      );
    }
    data['frontmatter'] = frontmatter;
  } else if (!partial) {
    data['frontmatter'] = {};
  }

  const seriesPosition = value['seriesPosition'];
  if (
    seriesPosition !== undefined &&
    seriesPosition !== null &&
    (typeof seriesPosition !== 'number' ||
      !Number.isFinite(seriesPosition) ||
      seriesPosition < 1 ||
      seriesPosition > 10_000)
  ) {
    throw new ForemContractError(
      'invalid_article_field',
      'seriesPosition must be between 1 and 10000',
      'seriesPosition',
    );
  }
  if (present('seriesPosition')) data['seriesPosition'] = seriesPosition ?? null;

  let scheduledFor: string | null = null;
  if (present('scheduledFor')) {
    scheduledFor = stringField(value['scheduledFor'], 'scheduledFor', 40);
    if (scheduledFor !== null && scheduledFor !== '') {
      if (Number.isNaN(Date.parse(scheduledFor))) {
        throw new ForemContractError(
          'invalid_schedule',
          'scheduledFor must be a timestamp',
          'scheduledFor',
        );
      }
      const due = Date.parse(scheduledFor);
      if (due <= Date.now() || due > Date.now() + FOREM_LIMITS.scheduleDays * 86_400_000) {
        throw new ForemContractError(
          'invalid_schedule',
          'schedule must be in the future and within one year',
          'scheduledFor',
        );
      }
      data['scheduledFor'] = scheduledFor;
      data['status'] = 'draft';
    } else {
      data['scheduledFor'] = null;
    }
  }

  for (const key of ['organizationId', 'seriesId'] as const) {
    if (present(key)) data[key] = uuidField(value[key], key);
  }

  let tags: string[] | null = null;
  if (present('tags')) {
    const rawTags = value['tags'] ?? [];
    if (!Array.isArray(rawTags) || rawTags.length > 20) {
      throw new ForemContractError(
        'invalid_tags',
        'tags must be an array of at most 20 entries',
        'tags',
      );
    }
    tags = rawTags.map((tag: unknown) => {
      const normalized = stringField(tag, 'tag', FOREM_LIMITS.tagLength);
      if (
        normalized === null ||
        normalized.length < 2 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(normalized)
      ) {
        throw new ForemContractError('invalid_tag', 'tag contains unsupported characters', 'tags');
      }
      return normalized.toLowerCase();
    });
    if (new Set(tags).size !== tags.length) {
      throw new ForemContractError('invalid_tags', 'tags must be unique', 'tags');
    }
  }

  const id = uuidField(value['id'], 'id');
  const slug = stringField(value['slug'], 'slug', 120) ?? null;
  if (slug !== null && !/^[a-z0-9][a-z0-9-]{2,119}$/.test(slug)) {
    throw new ForemContractError(
      'invalid_article_field',
      'slug contains unsupported characters',
      'slug',
    );
  }
  return { id, slug: slug?.toLowerCase() ?? null, data, tags, scheduledFor };
}

export interface ForemReactionSummary {
  readonly total: number;
  readonly counts: Readonly<Partial<Record<ForemReaction, number>>>;
  readonly viewerReactions: readonly ForemReaction[];
}

/** Fail closed on malformed reaction envelopes instead of rendering bad counts. */
export function parseForemReactionSummary(input: unknown): ForemReactionSummary | null {
  const value = object(input);
  if (value === null) return null;
  const total = value['total'];
  const rawCounts = object(value['counts']);
  const rawViewer = value['viewerReactions'];
  if (
    typeof total !== 'number' ||
    !Number.isInteger(total) ||
    total < 0 ||
    rawCounts === null ||
    !Array.isArray(rawViewer) ||
    !rawViewer.every(isForemReaction) ||
    new Set(rawViewer).size !== rawViewer.length
  )
    return null;
  const counts: Record<string, number> = {};
  let countTotal = 0;
  for (const [kind, count] of Object.entries(rawCounts)) {
    if (
      !isForemReaction(kind) ||
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count <= 0
    )
      return null;
    counts[kind] = count;
    countTotal += count;
  }
  if (countTotal !== total || !rawViewer.every((kind) => (counts[kind] ?? 0) > 0)) return null;
  return {
    total,
    counts: counts as ForemReactionSummary['counts'],
    viewerReactions: [...rawViewer],
  };
}
