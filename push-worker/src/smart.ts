/**
 * Personalized recommendations, kept separate from device delivery.
 *
 * The database owns visibility, blocks, deduplication and the per-member cap.
 * This module only turns its secret-gated candidate rows into a small batch of
 * ordinary notification requests. No service-role key or second push transport
 * is needed here.
 */
import { callRpc, DatabaseUnavailable } from './api';
import type { Env } from './env';
import { safePath as safeNotificationPath } from './notifications';
import { bearerOf, jsonResponse, readJsonBody, sameSecret } from './support';

export const SMART_RELEVANT_SCORE = 20;
export const SMART_INSTANT_SCORE = 70;
export const SMART_DAILY_SHARDS = 2;
export const SMART_DAILY_USER_LIMIT = 10;
export const SMART_DAILY_CONTENT_LIMIT = 40;
export const SMART_DUE_CONTENT_LIMIT = 100;
/** At most five catalog items per cron invocation (at most 22 RPCs in the
 * worst case: one candidate read plus three 200-item commit batches each). */
export const SMART_DUE_SCAN_BATCH_LIMIT = 5;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set(['post', 'comment', 'job']);

export type SmartContentKind = 'post' | 'comment' | 'job';
export type SmartSource = 'instant' | 'daily';

export interface SmartContent {
  content_kind: SmartContentKind;
  content_id: string;
  actor_uid: string;
  post_id: string | null;
  comment_id: string | null;
  title: string;
  body: string;
  language: string;
  is_sensitive: boolean;
  tags: string[];
  target_url: string;
  published_at: string;
}

export interface SmartProfile {
  uid: string;
  language: string;
  skills: string[];
  interests: string[];
  muted_tags: string[];
  languages: string[];
  show_sensitive: boolean;
  affinity: Record<string, number>;
  followed_tags: string[];
  followed_authors: string[];
  fallback_enabled: boolean;
  target: number;
  smart_count: number;
  local_date: string;
}

export interface SmartRecommendation {
  uid: string;
  kind: SmartContentKind;
  content_id: string;
  score: number;
  source: SmartSource;
}

export interface CommitResult {
  committed: number;
  skipped: number;
  rejected: number;
}

export interface SmartIngestResult extends CommitResult {
  candidates: number;
}

export interface DailyCandidateRow {
  uid: string;
  profile: unknown;
  candidates: unknown;
  desired_count: number;
}

interface DailyPage {
  rows: DailyCandidateRow[];
  lastUid: string;
  count: number;
}

interface DailyContentPage {
  rows: unknown[];
  cursor: Record<string, unknown> | null;
}

export interface SmartDailyStats extends CommitResult {
  members: number;
  shards: number;
  errors: number;
}

export interface SmartDueStats extends CommitResult {
  scanned: number;
  errors: number;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

function boolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nullableId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function safePath(value: unknown): string {
  const path = text(value);
  // Use the same repeated-decoding and traversal checks as ordinary pushes.
  return path.length === 0 ? '' : safeNotificationPath(path, '');
}

export function smartContent(value: unknown): SmartContent | null {
  const row = object(value);
  const kind = text(row['content_kind']);
  const id = text(row['content_id']);
  const url = safePath(row['target_url']);
  if (!KINDS.has(kind) || !UUID_PATTERN.test(id) || url.length === 0) return null;
  return {
    content_kind: kind as SmartContentKind,
    content_id: id,
    actor_uid: text(row['actor_uid']),
    post_id: nullableId(row['post_id']),
    comment_id: nullableId(row['comment_id']),
    title: text(row['title']).slice(0, 240),
    body: text(row['body']).slice(0, 4000),
    language: text(row['language']).toLowerCase(),
    is_sensitive: boolean(row['is_sensitive'], false),
    tags: strings(row['tags']),
    target_url: url,
    published_at: text(row['published_at']),
  };
}

function affinity(value: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, raw] of Object.entries(object(value))) {
    const score = number(raw, Number.NaN);
    if (Number.isFinite(score)) result[normalizeTag(key)] = score;
  }
  return result;
}

export function smartProfile(uid: string, value: unknown): SmartProfile {
  const row = object(value);
  const target = Math.min(20, Math.max(5, Math.trunc(number(row['target'], 5))));
  const count = Math.max(0, Math.trunc(number(row['smart_count'], 0)));
  return {
    uid,
    language: text(row['language'], 'en').toLowerCase(),
    skills: strings(row['skills']),
    interests: strings(row['interests']),
    muted_tags: strings(row['muted_tags']),
    languages: strings(row['languages']).map((item) => item.toLowerCase()),
    show_sensitive: boolean(row['show_sensitive'], false),
    affinity: affinity(row['affinity']),
    followed_tags: strings(row['followed_tags']),
    followed_authors: strings(row['followed_authors']),
    fallback_enabled: boolean(row['fallback_enabled'], true),
    target,
    smart_count: count,
    local_date: text(row['local_date']),
  };
}

/** Instant rows carry profile and content in one flat PostgREST row. */
export function instantProfile(row: Record<string, unknown>, uid: string): SmartProfile {
  return smartProfile(uid, {
    language: row['profile_language'],
    skills: row['skills'],
    interests: row['interests'],
    muted_tags: row['muted_tags'],
    languages: row['languages'],
    show_sensitive: row['show_sensitive'],
    affinity: row['affinity'],
    followed_tags: row['followed_tags'],
    followed_authors: row['followed_authors'],
  });
}

export function normalizeTag(value: string): string {
  return value.trim().toLowerCase().replace(/^#/, '');
}

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .map((part) => part.trim())
      .filter((part) => part.length > 0),
  );
}

function overlaps(left: readonly string[], right: ReadonlySet<string>): boolean {
  return left.some((item) => right.has(normalizeTag(item)));
}

/** Readability is checked again at commit time by the database. */
export function isReadable(profile: SmartProfile, content: SmartContent): boolean {
  if (profile.uid.length === 0 || content.actor_uid === profile.uid) return false;
  if (content.is_sensitive && !profile.show_sensitive) return false;
  if (
    content.language.length > 0 &&
    content.language !== profile.language &&
    !profile.languages.includes(content.language)
  ) {
    return false;
  }
  const muted = new Set(profile.muted_tags.map(normalizeTag));
  return !overlaps(content.tags, muted);
}

/**
 * A small, explainable score in [0, 100]. It uses tags first and text second;
 * it never calls a model or sends member signals to another service.
 */
export function scoreSmartContent(profile: SmartProfile, content: SmartContent): number {
  if (!isReadable(profile, content)) return 0;
  const contentTags = new Set(content.tags.map(normalizeTag).filter(Boolean));
  const words = tokens(`${content.title} ${content.body}`);
  const profileTags = new Set(
    [
      ...profile.interests,
      ...profile.skills,
      ...profile.followed_tags,
      ...Object.keys(profile.affinity),
    ]
      .map(normalizeTag)
      .filter(Boolean),
  );
  const followedTags = new Set(profile.followed_tags.map(normalizeTag).filter(Boolean));
  const matchedTags = [...contentTags].filter(
    (tag) => profileTags.has(tag) || followedTags.has(tag) || profile.affinity[tag] !== undefined,
  );
  const matchedWords = [...words].filter((word) => profileTags.has(word));
  const followedAuthor = profile.followed_authors.includes(content.actor_uid);
  if (matchedTags.length === 0 && matchedWords.length === 0 && !followedAuthor) return 0;

  let score = 10;
  score += Math.min(54, matchedTags.length * 18);
  score += Math.min(18, matchedWords.length * 6);
  let affinityBonus = 0;
  for (const tag of matchedTags) {
    affinityBonus += Math.min(12, Math.max(0, profile.affinity[tag] ?? 0) * 2);
  }
  score += Math.min(24, affinityBonus);
  if (followedAuthor) score += 12;
  score += Math.min(16, [...contentTags].filter((tag) => followedTags.has(tag)).length * 8);
  return Math.max(0, Math.min(100, Math.round(score)));
}

function compareRelevant(
  left: { content: SmartContent; score: number },
  right: { content: SmartContent; score: number },
): number {
  if (left.score !== right.score) return right.score - left.score;
  const leftDate = left.content.published_at;
  const rightDate = right.content.published_at;
  if (leftDate !== rightDate) return rightDate.localeCompare(leftDate);
  return left.content.content_id.localeCompare(right.content.content_id);
}

function recommendation(
  profile: SmartProfile,
  content: SmartContent,
  score: number,
  source: SmartSource,
): SmartRecommendation {
  return {
    uid: profile.uid,
    kind: content.content_kind,
    content_id: content.content_id,
    score,
    source,
  };
}

/** Only strong matches are eligible for the realtime webhook path. */
export function planInstantRecommendations(rows: readonly unknown[]): SmartRecommendation[] {
  const output: SmartRecommendation[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    const row = object(raw);
    const uid = text(row['uid']);
    const content = smartContent(row);
    if (uid.length === 0 || content === null) continue;
    const profile = instantProfile(row, uid);
    const score = scoreSmartContent(profile, content);
    const key = `${uid}\u0000${content.content_kind}\u0000${content.content_id}`;
    if (score < SMART_INSTANT_SCORE || seen.has(key)) continue;
    seen.add(key);
    output.push(recommendation(profile, content, score, 'instant'));
  }
  return output;
}

/**
 * Fill one member's desired slots with relevant items first. General activity
 * is considered only when the relevant pool cannot fill those slots.
 */
export function planDailyRecommendations(row: DailyCandidateRow): SmartRecommendation[] {
  const record = object(row);
  const uid = text(record['uid']);
  if (uid.length === 0 || !Array.isArray(record['candidates'])) return [];
  const profile = smartProfile(uid, record['profile']);
  const desired = Math.max(0, Math.min(20, Math.trunc(number(record['desired_count'], 0))));
  const scored = record['candidates']
    .map((raw) => smartContent(raw))
    .filter((content): content is SmartContent => content !== null && isReadable(profile, content))
    .map((content) => ({ content, score: scoreSmartContent(profile, content) }));
  const relevant = scored
    .filter((item) => item.score >= SMART_RELEVANT_SCORE)
    .sort(compareRelevant);
  const output = relevant
    .slice(0, desired)
    .map((item) => recommendation(profile, item.content, item.score, 'daily'));
  if (output.length < desired && profile.fallback_enabled) {
    const fallback = scored
      .filter((item) => item.score < SMART_RELEVANT_SCORE)
      .sort(compareRelevant)
      .slice(0, desired - output.length);
    output.push(
      ...fallback.map((item) => recommendation(profile, item.content, item.score, 'daily')),
    );
  }
  return output;
}

function emptyCommitResult(): CommitResult {
  return { committed: 0, skipped: 0, rejected: 0 };
}

/** Commit in the RPC's 200-item bound and sum the per-batch outcomes. */
export async function commitSmartRecommendations(
  env: Env,
  recommendations: readonly SmartRecommendation[],
  at: string,
): Promise<CommitResult> {
  const total = emptyCommitResult();
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  for (let start = 0; start < recommendations.length; start += 200) {
    const result = await callRpc<unknown>(env, 'personalization_commit_batch', {
      p_secret: secret,
      p_recommendations: recommendations.slice(start, start + 200),
      p_at: at,
    });
    const row = object(result);
    if (
      typeof row['committed'] !== 'number' ||
      typeof row['skipped'] !== 'number' ||
      typeof row['rejected'] !== 'number'
    ) {
      throw new DatabaseUnavailable(502, 'the database returned an invalid commit result');
    }
    total.committed += row['committed'];
    total.skipped += row['skipped'];
    total.rejected += row['rejected'];
  }
  return total;
}

/** Run the same instant planner for a webhook or the due-content cron scan. */
export async function ingestSmartContent(
  env: Env,
  kind: string,
  id: string,
  at: string,
): Promise<SmartIngestResult> {
  if (!KINDS.has(kind) || !UUID_PATTERN.test(id)) {
    throw new DatabaseUnavailable(502, 'invalid smart content identity');
  }
  const rows = await callRpc<unknown>(env, 'personalization_instant_candidates', {
    p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
    p_kind: kind,
    p_id: id,
  });
  if (!Array.isArray(rows)) throw new DatabaseUnavailable(502, 'invalid candidate response');
  const recommendations = planInstantRecommendations(rows);
  const result =
    recommendations.length === 0
      ? emptyCommitResult()
      : await commitSmartRecommendations(env, recommendations, at);
  return { candidates: rows.length, ...result };
}

/** The database webhook enters here; it never returns candidate or member data. */
export async function handleSmartIngest(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405);
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) return jsonResponse({ error: 'push is not configured' }, 503);
  if (!sameSecret(bearerOf(request), secret)) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await readJsonBody(request);
  const kind = text(body?.['kind']);
  const id = text(body?.['id']);
  if (!KINDS.has(kind) || !UUID_PATTERN.test(id)) {
    return jsonResponse({ error: 'invalid content' }, 400);
  }
  try {
    const result = await ingestSmartContent(env, kind, id, new Date().toISOString());
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    const status = error instanceof DatabaseUnavailable && error.status === 503 ? 503 : 502;
    return jsonResponse(
      { error: status === 503 ? 'database is not configured' : 'database unavailable' },
      status,
    );
  }
}

async function dailyRows(
  env: Env,
  at: string,
  shard: number,
  of: number,
  after: string,
): Promise<DailyPage> {
  const rows = await callRpc<unknown>(env, 'personalization_daily_candidates', {
    p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
    p_at: at,
    p_shard: shard,
    p_of: of,
    p_user_limit: SMART_DAILY_USER_LIMIT,
    p_after_uid: after,
  });
  if (!Array.isArray(rows)) throw new DatabaseUnavailable(502, 'invalid daily candidate response');
  const parsed = rows.map((row): DailyCandidateRow => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new DatabaseUnavailable(502, 'invalid daily candidate row');
    }
    const record = object(row);
    const uid = text(record['uid']);
    const desired = record['desired_count'];
    if (
      uid.length === 0 ||
      !Array.isArray(record['candidates']) ||
      typeof desired !== 'number' ||
      !Number.isInteger(desired) ||
      desired < 0 ||
      desired > 20 ||
      record['profile'] === null ||
      typeof record['profile'] !== 'object' ||
      Array.isArray(record['profile'])
    ) {
      throw new DatabaseUnavailable(502, 'invalid daily candidate row');
    }
    return row as DailyCandidateRow;
  });
  return {
    rows: parsed,
    lastUid: parsed.length === 0 ? '' : parsed[parsed.length - 1]!.uid,
    count: rows.length,
  };
}

/** A content cursor is deliberately independent of the display URL. */
function contentCursor(raw: unknown): Record<string, unknown> {
  const row = object(raw);
  const kind = text(row['content_kind']);
  const id = text(row['content_id']);
  const published = text(row['published_at']);
  if (
    !KINDS.has(kind) ||
    !UUID_PATTERN.test(id) ||
    published.length === 0 ||
    Number.isNaN(Date.parse(published))
  ) {
    throw new DatabaseUnavailable(502, 'daily content page has an invalid cursor');
  }
  return { published_at: published, content_kind: kind, content_id: id };
}

function contentKey(raw: unknown): string {
  const cursor = contentCursor(raw);
  return `${text(cursor['content_kind'])}\\u0000${text(cursor['content_id'])}`;
}

/** Scan one bounded batch through the same instant planner as `/ingest`.
 *
 * The database keeps unfinished rows pending after the discovery window. A
 * later cron invocation therefore makes progress without draining an
 * unbounded backlog or exceeding the Worker's subrequest budget.
 */
export async function runSmartDueContent(
  env: Env,
  at: number | string = Date.now(),
): Promise<SmartDueStats> {
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  const total: SmartDueStats = { scanned: 0, committed: 0, skipped: 0, rejected: 0, errors: 0 };
  const rows = await callRpc<unknown>(env, 'personalization_due_content_batch', {
    p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
    p_at: iso,
    p_limit: SMART_DUE_SCAN_BATCH_LIMIT,
  });
  if (!Array.isArray(rows) || rows.length > SMART_DUE_SCAN_BATCH_LIMIT) {
    throw new DatabaseUnavailable(502, 'invalid due content response');
  }

  const seen = new Set<string>();
  const completed: Record<string, unknown>[] = [];
  for (const raw of rows) {
    const key = contentKey(raw);
    if (seen.has(key)) throw new DatabaseUnavailable(502, 'due content cursor did not advance');
    seen.add(key);
    total.scanned += 1;
    const row = object(raw);
    try {
      const result = await ingestSmartContent(
        env,
        text(row['content_kind']),
        text(row['content_id']),
        iso,
      );
      total.committed += result.committed;
      total.skipped += result.skipped;
      total.rejected += result.rejected;
      // Rejected items stay pending for a later policy/catalog retry. Skips
      // are safe to complete because the recommendation ledger already won.
      if (result.rejected === 0) completed.push(contentCursor(raw));
    } catch (error) {
      total.errors += 1;
      if (error instanceof DatabaseUnavailable && error.status === 503) throw error;
    }
  }

  if (completed.length > 0) {
    try {
      const marked = await callRpc<unknown>(env, 'personalization_due_content_complete', {
        p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
        p_items: completed,
      });
      if (typeof marked !== 'number') {
        throw new DatabaseUnavailable(502, 'invalid due content completion result');
      }
    } catch (error) {
      total.errors += 1;
      if (error instanceof DatabaseUnavailable && error.status === 503) throw error;
    }
  }
  return total;
}

async function dailyContentRows(
  env: Env,
  uid: string,
  at: string,
  after: Record<string, unknown>,
): Promise<DailyContentPage> {
  const rows = await callRpc<unknown>(env, 'personalization_daily_content', {
    p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
    p_uid: uid,
    p_at: at,
    p_after: after,
    p_limit: SMART_DAILY_CONTENT_LIMIT,
  });
  if (!Array.isArray(rows) || rows.length > SMART_DAILY_CONTENT_LIMIT) {
    throw new DatabaseUnavailable(502, 'invalid daily content response');
  }
  for (const row of rows) contentCursor(row);
  return {
    rows,
    cursor: rows.length === 0 ? null : contentCursor(rows[rows.length - 1]),
  };
}

function relevantCount(profile: SmartProfile, candidates: readonly unknown[]): number {
  let count = 0;
  for (const raw of candidates) {
    const content = smartContent(raw);
    if (
      content !== null &&
      isReadable(profile, content) &&
      scoreSmartContent(profile, content) >= SMART_RELEVANT_SCORE
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * Scan all pages until either the relevant target is filled or the catalog is
 * exhausted. Only then may the pure planner add its general-activity fallback.
 */
async function planDailyMember(
  env: Env,
  row: DailyCandidateRow,
  at: string,
): Promise<SmartRecommendation[]> {
  const record = object(row);
  const uid = text(record['uid']);
  if (uid.length === 0) return [];
  const desired = Math.max(0, Math.min(20, Math.trunc(number(record['desired_count'], 0))));
  if (desired === 0) return [];
  const initial = Array.isArray(record['candidates']) ? record['candidates'] : [];
  if (initial.length > SMART_DAILY_CONTENT_LIMIT) {
    throw new DatabaseUnavailable(502, 'daily content page exceeds its bound');
  }
  const candidates = [...initial];
  const seen = new Set<string>();
  for (const raw of initial) {
    const key = contentKey(raw);
    if (seen.has(key)) throw new DatabaseUnavailable(502, 'daily content cursor repeated an item');
    seen.add(key);
  }
  let cursor =
    initial.length === SMART_DAILY_CONTENT_LIMIT
      ? contentCursor(initial[initial.length - 1]!)
      : null;
  const profile = smartProfile(uid, record['profile']);
  while (cursor !== null) {
    if (relevantCount(profile, candidates) >= desired) break;
    const page = await dailyContentRows(env, uid, at, cursor);
    if (page.rows.length === 0) break;
    for (const raw of page.rows) {
      const key = contentKey(raw);
      if (seen.has(key)) throw new DatabaseUnavailable(502, 'daily content cursor did not advance');
      seen.add(key);
      candidates.push(raw);
    }
    cursor = page.rows.length === SMART_DAILY_CONTENT_LIMIT ? page.cursor : null;
  }
  return planDailyRecommendations({
    uid,
    profile: record['profile'],
    candidates,
    desired_count: desired,
  });
}

async function completeDailyPlans(
  env: Env,
  rows: readonly DailyCandidateRow[],
  at: string,
): Promise<void> {
  const uids = rows.map((row) => row.uid).filter((uid) => uid.length > 0);
  if (uids.length === 0) return;
  await callRpc<unknown>(env, 'personalization_complete_daily', {
    p_secret: (env.PUSH_FLUSH_SECRET ?? '').trim(),
    p_uids: uids,
    p_at: at,
  });
}

async function runDailySlice(
  env: Env,
  at: string,
  shard: number,
  of: number,
): Promise<SmartDailyStats> {
  const total: SmartDailyStats = {
    committed: 0,
    skipped: 0,
    rejected: 0,
    members: 0,
    shards: 1,
    errors: 0,
  };
  let after = '';
  for (;;) {
    const page = await dailyRows(env, at, shard, of, after);
    if (page.count === 0) break;
    const recommendations: SmartRecommendation[] = [];
    for (const row of page.rows) {
      recommendations.push(...(await planDailyMember(env, row, at)));
    }
    const result =
      recommendations.length === 0
        ? emptyCommitResult()
        : await commitSmartRecommendations(env, recommendations, at);
    total.committed += result.committed;
    total.skipped += result.skipped;
    total.rejected += result.rejected;
    total.members += page.rows.length;
    // A partially rejected page is deliberately left incomplete so the next
    // pass can fill its remaining slots. Clean pages are not scanned again.
    if (result.rejected === 0) await completeDailyPlans(env, page.rows, at);
    // Keyset pagination remains stable while committed members disappear from
    // the next query. The raw page cursor also handles malformed rows safely.
    if (after !== '' && page.lastUid <= after) {
      throw new DatabaseUnavailable(502, 'daily candidate cursor did not advance');
    }
    after = page.lastUid;
    if (page.count < SMART_DAILY_USER_LIMIT) break;
  }
  return total;
}

/**
 * Run both database shards. If one shard cannot be read, the surviving/all
 * shard pass covers the full uid space; the commit ledger makes that retry
 * idempotent. Errors are counted rather than hiding the ordinary push pass.
 */
export async function runSmartDaily(
  env: Env,
  at: number | string = Date.now(),
): Promise<SmartDailyStats> {
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  const total: SmartDailyStats = { ...emptyCommitResult(), members: 0, shards: 0, errors: 0 };
  await Promise.all(
    Array.from({ length: SMART_DAILY_SHARDS }, async (_, shard) => {
      try {
        const result = await runDailySlice(env, iso, shard, SMART_DAILY_SHARDS);
        total.committed += result.committed;
        total.skipped += result.skipped;
        total.rejected += result.rejected;
        total.members += result.members;
        total.shards += 1;
      } catch {
        try {
          // `of=1` is the failover coverage for either failed shard. A
          // successful sibling may already have committed some of these rows;
          // the database returns skipped for those retries.
          const result = await runDailySlice(env, iso, 0, 1);
          total.committed += result.committed;
          total.skipped += result.skipped;
          total.rejected += result.rejected;
          total.members += result.members;
          total.shards += 1;
        } catch {
          total.errors += 1;
        }
      }
    }),
  );
  return total;
}

/** Avoid two database scans on every cron tick; each local boundary hour is retried. */
export function smartDailyDue(at: number): boolean {
  return new Date(at).getUTCMinutes() % 5 === 0;
}
