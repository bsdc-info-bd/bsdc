import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import { parseGeneratedTip, runDailyGeneration } from './generator';

const SECRET = 's'.repeat(40);

const VALID_TIP = {
  title: 'Debounce search inputs the right way',
  slug: 'debounce-search-inputs',
  summary: 'Stop firing a request on every keystroke: wait 300ms after typing stops.',
  markdown_body:
    'Wrap the handler so it only runs after typing pauses.\n\n```ts\nfunction debounce(fn: () => void, ms = 300) {\n  let t: ReturnType<typeof setTimeout>;\n  return () => { clearTimeout(t); t = setTimeout(fn, ms); };\n}\n```\n\nCancel pending timers on unmount to avoid stale work.',
  category_tags: ['javascript', 'web'],
  difficulty: 'beginner',
};

function env(aiRun: unknown): Env {
  return {
    AI: { run: aiRun } as unknown as Env['AI'],
    SUPABASE_URL: 'https://proj.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    PUSH_FLUSH_SECRET: SECRET,
  } as Env;
}

interface RpcCall {
  name: string;
  body: Record<string, unknown>;
}

function stubRpcs(budget: Record<string, unknown>, publishedStatus = 'published'): RpcCall[] {
  const calls: RpcCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: { body?: string }) => {
      const url = String(input);
      const name = url.split('/rest/v1/rpc/')[1] ?? '';
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      calls.push({ name, body });
      let payload: unknown = null;
      if (name === 'ai_daily_budget') payload = [budget];
      else if (name === 'ai_publish_tips') {
        const tips = body['p_tips'] as Array<Record<string, unknown>>;
        payload = tips.map(() => ({ status: publishedStatus }));
      } else if (name === 'ai_fanout_tips') payload = [{ created: true }, { created: false }];
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseGeneratedTip', () => {
  it('accepts a clean JSON object', () => {
    const tip = parseGeneratedTip(JSON.stringify(VALID_TIP), 0);
    expect(tip?.slug).toBe('debounce-search-inputs');
    expect(tip?.difficulty).toBe('beginner');
    expect(tip?.category_tags).toEqual(['javascript', 'web']);
  });

  it('extracts JSON wrapped in prose and fences', () => {
    const wrapped = 'Here is your tip:\n```json\n' + JSON.stringify(VALID_TIP) + '\n```\nDone.';
    expect(parseGeneratedTip(wrapped, 0)?.title).toBe(VALID_TIP.title);
  });

  it('rejects non-JSON and truncated bodies', () => {
    expect(parseGeneratedTip('no json here', 0)).toBeNull();
    expect(
      parseGeneratedTip(JSON.stringify({ ...VALID_TIP, markdown_body: 'too short' }), 0),
    ).toBeNull();
    expect(parseGeneratedTip(JSON.stringify({ ...VALID_TIP, category_tags: [] }), 0)).toBeNull();
  });

  it('clips headline and summary to the notification schema', () => {
    const tip = parseGeneratedTip(
      JSON.stringify({
        ...VALID_TIP,
        title: 'x'.repeat(120),
        summary: 'y'.repeat(300),
      }),
      0,
    );
    expect(tip?.title.length).toBeLessThanOrEqual(60);
    expect(tip?.summary.length).toBeLessThanOrEqual(140);
  });

  it('sanitizes tags and defaults unknown difficulty', () => {
    const tip = parseGeneratedTip(
      JSON.stringify({
        ...VALID_TIP,
        category_tags: ['React', 'react', 'bad tag!', 'kotlin', 42],
        difficulty: 'wizard',
      }),
      0,
    );
    expect(tip?.category_tags).toEqual(['react', 'kotlin']);
    expect(tip?.difficulty).toBe('beginner');
  });
});

describe('runDailyGeneration', () => {
  it('sizes the pool to the audience (10 users → 10 generations)', async () => {
    const calls = stubRpcs({
      active_users: 10,
      published_tips: 0,
      tips_today: 0,
      generations_today: 0,
      neurons_estimate_today: 0,
      run_date: '2027-01-03',
    });
    const aiRun = vi.fn(async () => ({
      response: JSON.stringify(VALID_TIP),
      usage: { prompt_tokens: 200, completion_tokens: 300 },
    }));
    const result = await runDailyGeneration(env(aiRun));
    expect(result.plan.pool).toBe(10);
    expect(aiRun).toHaveBeenCalledTimes(10);
    expect(result.inserted).toBe(10);
    expect(result.fanoutCreated).toBe(1);
    expect(calls.map((c) => c.name)).toEqual([
      'ai_daily_budget',
      'ai_publish_tips',
      'ai_record_generation',
      'ai_fanout_tips',
    ]);
    const record = calls.find((c) => c.name === 'ai_record_generation');
    expect(record?.body['p_requested']).toBe(10);
    expect(record?.body['p_inserted']).toBe(10);
  });

  it('de-duplicates slugs inside the batch', async () => {
    const calls = stubRpcs({
      active_users: 3,
      published_tips: 0,
      tips_today: 0,
      generations_today: 0,
      neurons_estimate_today: 0,
      run_date: '2027-01-03',
    });
    const aiRun = vi.fn(async () => ({ response: JSON.stringify(VALID_TIP) }));
    await runDailyGeneration(env(aiRun));
    expect(aiRun).toHaveBeenCalledTimes(3);
    const publish = calls.find((c) => c.name === 'ai_publish_tips');
    const tips = publish?.body['p_tips'] as Array<{ slug: string }>;
    expect(tips.map((t) => t.slug)).toEqual([
      'debounce-search-inputs',
      'debounce-search-inputs-2',
      'debounce-search-inputs-3',
    ]);
  });

  it('skips invalid generations without aborting the batch', async () => {
    stubRpcs({
      active_users: 2,
      published_tips: 0,
      tips_today: 0,
      generations_today: 0,
      neurons_estimate_today: 0,
      run_date: '2027-01-03',
    });
    const aiRun = vi
      .fn()
      .mockResolvedValueOnce({ response: 'not json at all' })
      .mockResolvedValueOnce({ response: JSON.stringify(VALID_TIP) });
    const result = await runDailyGeneration(env(aiRun));
    expect(result.skippedInvalid).toBe(1);
    expect(result.inserted).toBe(1);
  });

  it('stops entirely when the Neuron circuit is open', async () => {
    stubRpcs({
      active_users: 100000,
      published_tips: 0,
      tips_today: 0,
      generations_today: 0,
      neurons_estimate_today: 9000,
      run_date: '2027-01-03',
    });
    const aiRun = vi.fn(async () => ({ response: JSON.stringify(VALID_TIP) }));
    const result = await runDailyGeneration(env(aiRun));
    expect(result.plan.circuitOpen).toBe(true);
    expect(result.attempted).toBe(0);
    expect(aiRun).not.toHaveBeenCalled();
  });
});
