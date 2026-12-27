import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import {
  SMART_INSTANT_SCORE,
  handleSmartIngest,
  planDailyRecommendations,
  planInstantRecommendations,
  scoreSmartContent,
  smartContent,
  smartDailyDue,
  smartProfile,
  runSmartDaily,
  runSmartDueContent,
  type DailyCandidateRow,
  type SmartContent,
  type SmartProfile,
} from './smart';

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;

function profile(overrides: Record<string, unknown> = {}): SmartProfile {
  return smartProfile('member-1', {
    language: 'en',
    skills: ['Python', 'React'],
    interests: ['react'],
    languages: ['en'],
    affinity: { react: 6 },
    followed_tags: [],
    followed_authors: [],
    fallback_enabled: true,
    target: 5,
    smart_count: 0,
    ...overrides,
  });
}

function content(overrides: Partial<SmartContent> = {}): SmartContent {
  const value = smartContent({
    content_kind: 'post',
    content_id: id('217'),
    actor_uid: 'author-1',
    post_id: id('217'),
    comment_id: null,
    title: 'Python React discussion',
    body: 'Python and React are discussed here',
    language: 'en',
    is_sensitive: false,
    tags: ['python', 'react'],
    target_url: '/p/python-react',
    published_at: '2026-12-23T10:00:00Z',
    ...overrides,
  });
  if (value === null) throw new Error('invalid test content');
  return value;
}

function instantRow(member: SmartProfile, item: SmartContent): Record<string, unknown> {
  return {
    uid: member.uid,
    profile_language: member.language,
    skills: member.skills,
    interests: member.interests,
    muted_tags: member.muted_tags,
    languages: member.languages,
    show_sensitive: member.show_sensitive,
    affinity: member.affinity,
    followed_tags: member.followed_tags,
    followed_authors: member.followed_authors,
    ...item,
  };
}

describe('smart recommendation scoring', () => {
  it('scores a strong interest match highly enough for an instant alert', () => {
    const member = profile();
    const item = content();
    expect(scoreSmartContent(member, item)).toBeGreaterThanOrEqual(SMART_INSTANT_SCORE);
  });

  it('applies the same instant threshold to strong job matches', () => {
    const member = profile();
    const item = content({
      content_kind: 'job',
      content_id: id('222'),
      post_id: null,
      target_url: '/jobs/python-react',
    });
    expect(scoreSmartContent(member, item)).toBeGreaterThanOrEqual(SMART_INSTANT_SCORE);
    expect(planInstantRecommendations([instantRow(member, item)])).toHaveLength(1);
  });

  it('does not turn unrelated community activity into an instant alert', () => {
    const member = profile();
    const item = content({
      content_id: id('218'),
      title: 'Community news',
      body: 'A general community update',
      tags: ['news'],
    });
    expect(scoreSmartContent(member, item)).toBe(0);
    expect(planInstantRecommendations([instantRow(member, item)])).toEqual([]);
  });

  it('honors muted tags and sensitive-content preferences', () => {
    const muted = profile({ muted_tags: ['python'] });
    expect(scoreSmartContent(muted, content())).toBe(0);
    const sensitive = content({ is_sensitive: true });
    expect(scoreSmartContent(profile(), sensitive)).toBe(0);
    expect(scoreSmartContent(profile({ show_sensitive: true }), sensitive)).toBeGreaterThan(0);
  });

  it('fail-closed on external, protocol-relative, and malformed permalinks', () => {
    const item = content();
    for (const targetUrl of [
      'https://example.test/phish',
      '//example.test/phish',
      '/p/\\phish',
      '/p/line\nbreak',
    ]) {
      expect(smartContent({ ...item, target_url: targetUrl })).toBeNull();
    }
    expect(smartContent({ ...item, target_url: '/p/safe?from=push' })).not.toBeNull();
  });
});

describe('daily fallback planning', () => {
  const strong = content();
  const medium = content({
    content_id: id('219'),
    title: 'Python news',
    body: 'A Python update',
    tags: ['python'],
  });
  const general = content({
    content_id: id('220'),
    title: 'Community news',
    body: 'General community activity',
    tags: ['news'],
  });

  function row(desiredCount: number, fallbackEnabled = true): DailyCandidateRow {
    return {
      uid: 'member-1',
      profile: profile({ fallback_enabled: fallbackEnabled }),
      candidates: [general, medium, strong],
      desired_count: desiredCount,
    };
  }

  it('uses relevant matches before general activity', () => {
    const planned = planDailyRecommendations(row(2));
    expect(planned.map((item) => item.content_id)).toEqual([strong.content_id, medium.content_id]);
    expect(planned.every((item) => item.score >= 20)).toBe(true);
  });

  it('fills unused slots with general activity only after relevant matches are exhausted', () => {
    const planned = planDailyRecommendations(row(3));
    expect(planned).toHaveLength(3);
    expect(planned[2]?.content_id).toBe(general.content_id);
    expect(planned[2]?.score).toBeLessThan(20);
  });

  it('leaves slots unused when fallback is disabled', () => {
    expect(planDailyRecommendations(row(5, false))).toHaveLength(2);
  });
});

describe('smart scheduling', () => {
  it('retries a local boundary on a bounded five-minute grid', () => {
    expect(smartDailyDue(Date.parse('2026-12-23T00:00:00Z'))).toBe(true);
    expect(smartDailyDue(Date.parse('2026-12-23T00:05:00Z'))).toBe(true);
    expect(smartDailyDue(Date.parse('2026-12-23T00:01:00Z'))).toBe(false);
  });
});

const secret = 'a'.repeat(48);
const workerEnv: Env = {
  SUPABASE_URL: 'https://database.test',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  PUSH_FLUSH_SECRET: secret,
};

afterEach(() => vi.unstubAllGlobals());

describe('smart worker HTTP and cron adapters', () => {
  it('feeds newly due content through the same instant planner', async () => {
    const member = profile();
    const item = content();
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        calls.push(name);
        if (name === 'personalization_due_content_batch') {
          return new Response(
            JSON.stringify([
              {
                content_kind: 'post',
                content_id: item.content_id,
                published_at: item.published_at,
              },
            ]),
            { status: 200 },
          );
        }
        if (name === 'personalization_instant_candidates') {
          return new Response(JSON.stringify([instantRow(member, item)]), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          return new Response('{"committed":1,"skipped":0,"rejected":0}', { status: 200 });
        }
        if (name === 'personalization_due_content_complete') {
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const stats = await runSmartDueContent(workerEnv, Date.parse('2026-12-23T10:00:00Z'));
    expect(stats).toMatchObject({ scanned: 1, committed: 1, errors: 0 });
    expect(calls).toEqual([
      'personalization_due_content_batch',
      'personalization_instant_candidates',
      'personalization_commit_batch',
      'personalization_due_content_complete',
    ]);
  });

  it('bounds a due scan to five items and completes the whole batch once', async () => {
    const member = profile();
    const items = Array.from({ length: 5 }, (_, index) =>
      content({
        content_id: id(String(300 + index)),
        post_id: id(String(300 + index)),
        published_at: '2026-12-23T10:00:00Z',
      }),
    );
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ name, args });
        if (name === 'personalization_due_content_batch') {
          return new Response(
            JSON.stringify(
              items.map((item) => ({
                content_kind: item.content_kind,
                content_id: item.content_id,
                published_at: item.published_at,
              })),
            ),
            { status: 200 },
          );
        }
        if (name === 'personalization_instant_candidates') {
          const item = items.find((candidate) => candidate.content_id === args['p_id']);
          return new Response(JSON.stringify(item ? [instantRow(member, item)] : []), {
            status: 200,
          });
        }
        if (name === 'personalization_commit_batch') {
          return new Response('{"committed":1,"skipped":0,"rejected":0}', { status: 200 });
        }
        if (name === 'personalization_due_content_complete')
          return new Response('5', { status: 200 });
        return new Response('not found', { status: 404 });
      }),
    );

    const stats = await runSmartDueContent(workerEnv, Date.parse('2026-12-23T10:00:00Z'));
    expect(stats).toMatchObject({ scanned: 5, committed: 5, errors: 0 });
    expect(calls.filter((call) => call.name === 'personalization_due_content_batch')).toHaveLength(
      1,
    );
    expect(calls[0]?.args['p_limit']).toBe(5);
    const completion = calls.find((call) => call.name === 'personalization_due_content_complete');
    expect(completion?.args['p_items']).toHaveLength(5);
  });

  it('leaves rejected due items pending while completing successful items', async () => {
    const member = profile();
    const good = content({ content_id: id('310'), post_id: id('310') });
    const rejected = content({ content_id: id('311'), post_id: id('311') });
    let completedItems: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (name === 'personalization_due_content_batch') {
          return new Response(
            JSON.stringify(
              [good, rejected].map((item) => ({
                content_kind: item.content_kind,
                content_id: item.content_id,
                published_at: item.published_at,
              })),
            ),
            { status: 200 },
          );
        }
        if (name === 'personalization_instant_candidates') {
          const item = args['p_id'] === good.content_id ? good : rejected;
          return new Response(JSON.stringify([instantRow(member, item)]), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          const recommendations = args['p_recommendations'] as { content_id: string }[];
          const isRejected = recommendations.some(
            (item) => item.content_id === rejected.content_id,
          );
          return new Response(
            JSON.stringify(
              isRejected
                ? { committed: 0, skipped: 0, rejected: 1 }
                : { committed: 1, skipped: 0, rejected: 0 },
            ),
            { status: 200 },
          );
        }
        if (name === 'personalization_due_content_complete') {
          completedItems = args['p_items'] as unknown[];
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const stats = await runSmartDueContent(workerEnv, Date.parse('2026-12-23T10:00:00Z'));
    expect(stats).toMatchObject({ scanned: 2, committed: 1, rejected: 1, errors: 0 });
    expect(completedItems).toHaveLength(1);
    expect(completedItems[0]).toMatchObject({ content_id: good.content_id });
  });

  it('authenticates the content webhook and commits only strong candidates', async () => {
    const member = profile();
    const item = content();
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ name, args });
        if (name === 'personalization_instant_candidates') {
          return new Response(JSON.stringify([instantRow(member, item)]), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          return new Response(JSON.stringify({ committed: 1, skipped: 0, rejected: 0 }), {
            status: 200,
          });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const response = await handleSmartIngest(
      new Request('https://push.test/ingest', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}` },
        body: JSON.stringify({ kind: 'post', id: item.content_id }),
      }),
      workerEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ committed: 1, candidates: 1 });
    expect(calls.map((call) => call.name)).toEqual([
      'personalization_instant_candidates',
      'personalization_commit_batch',
    ]);
    expect(calls[1]?.args['p_secret']).toBe(secret);
  });

  it('refuses a webhook with the wrong bearer secret before reading the database', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await handleSmartIngest(
      new Request('https://push.test/ingest', {
        method: 'POST',
        headers: { authorization: 'Bearer wrong' },
        body: JSON.stringify({ kind: 'post', id: id('217') }),
      }),
      workerEnv,
    );
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('plans both daily shards and sends a bounded commit batch', async () => {
    const member = profile();
    const strongItem = content();
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ name, args });
        if (name === 'personalization_daily_candidates') {
          const rows =
            args['p_shard'] === 0
              ? [
                  {
                    uid: member.uid,
                    profile: member,
                    candidates: [strongItem],
                    desired_count: 1,
                  },
                ]
              : [];
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          return new Response(JSON.stringify({ committed: 1, skipped: 0, rejected: 0 }), {
            status: 200,
          });
        }
        if (name === 'personalization_complete_daily') {
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const at = Date.parse('2026-12-23T00:00:00Z');
    const stats = await runSmartDaily(workerEnv, at);
    expect(stats).toMatchObject({ committed: 1, members: 1, shards: 2, errors: 0 });
    expect(calls.filter((call) => call.name === 'personalization_daily_candidates')).toHaveLength(
      2,
    );
    const completion = calls.find((call) => call.name === 'personalization_complete_daily');
    expect(completion?.args['p_uids']).toEqual([member.uid]);
    const commit = calls.find((call) => call.name === 'personalization_commit_batch');
    expect(commit?.args['p_at']).toBe(new Date(at).toISOString());
    expect(commit?.args['p_recommendations']).toHaveLength(1);
  });

  it('leaves a rejected page incomplete for the next retry', async () => {
    const calls: string[] = [];
    const member = profile();
    const strongItem = content();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        calls.push(name);
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (name === 'personalization_daily_candidates') {
          const rows =
            args['p_shard'] === 0
              ? [
                  {
                    uid: member.uid,
                    profile: member,
                    candidates: [strongItem],
                    desired_count: 1,
                  },
                ]
              : [];
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          return new Response(JSON.stringify({ committed: 0, skipped: 0, rejected: 1 }), {
            status: 200,
          });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const stats = await runSmartDaily(workerEnv, Date.parse('2026-12-23T00:00:00Z'));
    expect(stats).toMatchObject({ rejected: 1, errors: 0 });
    expect(calls).not.toContain('personalization_complete_daily');
  });

  it('retries a rejected page on the next pass and completes only after acceptance', async () => {
    const member = profile();
    const strongItem = content();
    let commitAttempt = 0;
    let completions = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (name === 'personalization_daily_candidates') {
          const rows =
            args['p_shard'] === 0
              ? [{ uid: member.uid, profile: member, candidates: [strongItem], desired_count: 1 }]
              : [];
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          commitAttempt += 1;
          return new Response(
            JSON.stringify(
              commitAttempt === 1
                ? { committed: 0, skipped: 0, rejected: 1 }
                : { committed: 1, skipped: 0, rejected: 0 },
            ),
            { status: 200 },
          );
        }
        if (name === 'personalization_complete_daily') {
          completions += 1;
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const at = Date.parse('2026-12-23T00:00:00Z');
    const first = await runSmartDaily(workerEnv, at);
    expect(first).toMatchObject({ rejected: 1, errors: 0 });
    expect(completions).toBe(0);
    const second = await runSmartDaily(workerEnv, at);
    expect(second).toMatchObject({ committed: 1, errors: 0 });
    expect(completions).toBe(1);
  });

  it('finds relevant content beyond the first forty general items before using fallback', async () => {
    const member = profile();
    const strongItem = content();
    const generalItems = Array.from({ length: 40 }, (_, index) =>
      content({
        content_id: id(String(1000 + index)),
        post_id: id(String(1000 + index)),
        title: 'General community update',
        body: 'No matching interest here',
        tags: ['news'],
        published_at: '2026-12-23T10:00:00Z',
      }),
    );
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    let committed: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ name, args });
        if (name === 'personalization_daily_candidates') {
          const rows =
            args['p_shard'] === 0
              ? [
                  {
                    uid: member.uid,
                    profile: member,
                    candidates: generalItems,
                    desired_count: 2,
                  },
                ]
              : [];
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (name === 'personalization_daily_content') {
          return new Response(JSON.stringify([strongItem]), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          committed = args['p_recommendations'] as Record<string, unknown>[];
          return new Response(
            JSON.stringify({ committed: committed.length, skipped: 0, rejected: 0 }),
            { status: 200 },
          );
        }
        if (name === 'personalization_complete_daily') {
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const stats = await runSmartDaily(workerEnv, Date.parse('2026-12-23T00:00:00Z'));
    expect(stats).toMatchObject({ committed: 2, errors: 0 });
    expect(calls.filter((call) => call.name === 'personalization_daily_content')).toHaveLength(1);
    expect(committed[0]?.['content_id']).toBe(strongItem.content_id);
    expect(committed.some((item) => item['content_id'] !== strongItem.content_id)).toBe(true);
  });

  it('stops instead of looping when a user cursor does not advance', async () => {
    const member = profile();
    const strongItem = content();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        if (name === 'personalization_daily_candidates') {
          return new Response(
            JSON.stringify(
              Array.from({ length: 10 }, (_, index) => ({
                uid: `member-${String(index).padStart(2, '0')}`,
                profile: member,
                candidates: [strongItem],
                desired_count: 1,
              })),
            ),
            { status: 200 },
          );
        }
        if (name === 'personalization_commit_batch') {
          return new Response('{"committed":1,"skipped":0,"rejected":0}', { status: 200 });
        }
        if (name === 'personalization_complete_daily') return new Response('1', { status: 200 });
        return new Response('not found', { status: 404 });
      }),
    );
    const stats = await runSmartDaily(workerEnv, Date.parse('2026-12-23T00:00:00Z'));
    expect(stats.errors).toBeGreaterThan(0);
  });

  it('drains later user pages instead of starving members beyond the first ten', async () => {
    const member = profile();
    const strongItem = content();
    const cursors: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const name = url.split('/rest/v1/rpc/')[1] ?? '';
        const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (name === 'personalization_daily_candidates') {
          const shard = args['p_shard'];
          const after = String(args['p_after_uid'] ?? '');
          if (shard === 0) cursors.push(after);
          const rows =
            shard === 0 && after === ''
              ? Array.from({ length: 10 }, (_, index) => ({
                  uid: `member-${String(index).padStart(2, '0')}`,
                  profile: member,
                  candidates: [strongItem],
                  desired_count: 1,
                }))
              : shard === 0 && after === 'member-09'
                ? [
                    {
                      uid: 'member-10',
                      profile: member,
                      candidates: [strongItem],
                      desired_count: 1,
                    },
                  ]
                : [];
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        if (name === 'personalization_commit_batch') {
          const recommendations = args['p_recommendations'] as unknown[];
          return new Response(
            JSON.stringify({ committed: recommendations.length, skipped: 0, rejected: 0 }),
            { status: 200 },
          );
        }
        if (name === 'personalization_complete_daily') {
          return new Response('1', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const stats = await runSmartDaily(workerEnv, Date.parse('2026-12-23T00:00:00Z'));
    expect(cursors).toEqual(['', 'member-09']);
    expect(stats).toMatchObject({ committed: 11, members: 11, errors: 0 });
  });
});
