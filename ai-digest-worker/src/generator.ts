/**
 * The batch generator: prompt → strict-JSON tips → publish → record → fan out.
 *
 * The 1B model is a weak instruction follower, so the pipeline is defensive
 * at every seam: JSON is extracted from whatever wrapping came back, every
 * field is re-validated and clipped to the schema the database enforces,
 * invalid items are counted and skipped (never aborting the batch), and the
 * publish RPC re-validates server-side — the model is never trusted.
 *
 * Distribution (`ai_fanout_tips`) runs after publishing and costs no
 * inference; the resulting notifications enter the existing push mesh
 * through the ordinary insert trigger, so Web Push and FCM delivery —
 * including the Part 2 engagement quota — applies unchanged.
 */
import { estimateNeuronsForGeneration, planPoolSize, type PoolPlan } from './budget';
import { dailyGenerationCap, modelOf, type Env } from './env';
import { slugifyTitle, uniqueSlug } from './slug';

export type TipDifficulty = 'beginner' | 'intermediate' | 'advanced';

export interface GeneratedTip {
  title: string;
  slug: string;
  summary: string;
  markdown_body: string;
  category_tags: string[];
  difficulty: TipDifficulty;
}

export interface BudgetSnapshot {
  active_users: number;
  published_tips: number;
  tips_today: number;
  generations_today: number;
  neurons_estimate_today: number;
  run_date: string;
}

export interface GenerationRunResult {
  plan: PoolPlan;
  attempted: number;
  valid: number;
  inserted: number;
  skippedInvalid: number;
  tokensEstimate: number;
  neuronsEstimate: number;
  fanoutCreated: number;
}

/** Topic seeds rotated by generation index so consecutive runs diversify. */
const TOPIC_SEEDS: readonly string[] = [
  'JavaScript closures and event-loop timing',
  'TypeScript strict mode pitfalls',
  'React Server Components vs client components',
  'Kotlin coroutines and structured concurrency',
  'Android Jetpack Compose state hoisting',
  'PostgreSQL indexing for slow queries',
  'Supabase Row Level Security patterns',
  'Cloudflare Workers request lifecycle',
  'HTTP caching headers that actually work',
  'Git rebasing without losing work',
  'Rust ownership in one example',
  'Go error wrapping conventions',
  'Python dataclasses vs plain dictionaries',
  'Docker layer caching mistakes',
  'Linux systemd service basics',
  'Accessibility labels for icon buttons',
  'SQL window functions for reports',
  'Webhooks: retries, signatures and idempotency',
  'Vite build optimisations',
  'Testing with Vitest fake timers',
];

/** Clip at a word boundary so a headline never ends mid-word. */
function clipWords(value: string, limit: number): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > limit * 0.5 ? cut.slice(0, lastSpace) : cut).trim();
}

const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,23}$/;

function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim().toLowerCase();
    if (!TAG_PATTERN.test(tag) || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function sanitizeDifficulty(value: unknown): TipDifficulty {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return v === 'intermediate' || v === 'advanced' ? v : 'beginner';
}

/**
 * Parse one model response into a validated tip, or null when the response
 * cannot be trusted. Pure and exported for tests.
 */
export function parseGeneratedTip(raw: string, seedIndex: number): GeneratedTip | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const title = typeof record['title'] === 'string' ? clipWords(record['title'], 60) : '';
  const summary = typeof record['summary'] === 'string' ? clipWords(record['summary'], 140) : '';
  const markdown =
    typeof record['markdown_body'] === 'string' ? record['markdown_body'].trim() : '';
  if (title === '' || summary === '' || markdown.length < 120) return null;
  const tags = sanitizeTags(record['category_tags']);
  if (tags.length === 0) return null;
  const proposedSlug =
    typeof record['slug'] === 'string' && record['slug'].trim() !== ''
      ? record['slug']
      : slugifyTitle(title);
  void seedIndex;
  return {
    title,
    slug: proposedSlug,
    summary,
    markdown_body: markdown,
    category_tags: tags,
    difficulty: sanitizeDifficulty(record['difficulty']),
  };
}

export function buildPrompt(seedIndex: number, nonce: number): string {
  const topic = TOPIC_SEEDS[Math.abs(seedIndex) % TOPIC_SEEDS.length];
  return [
    `Write one standalone micro tech tip about: ${topic} (variation ${nonce}).`,
    'Reply with ONLY a JSON object, no prose before or after, with exactly these fields:',
    '- "title": punchy headline, at most 60 characters',
    '- "slug": url-safe kebab-case slug derived from the title',
    '- "summary": one plain sentence, at most 140 characters, no markdown',
    '- "markdown_body": markdown with a short explanation and one fenced code block with a real, runnable example',
    '- "category_tags": array of 2-5 lowercase developer topics like ["javascript", "testing"]',
    '- "difficulty": one of "beginner", "intermediate", "advanced"',
  ].join('\n');
}

/**
 * Minimal secret-gated RPC client (same contract as the push mesh: anon key
 * in headers, flush secret in the body, bounded timeout, fixed error text).
 */
async function callRpc<T>(env: Env, name: string, args: Record<string, unknown>): Promise<T> {
  const base = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_ANON_KEY ?? '').trim();
  if (base === '' || key === '') {
    throw new Error('SUPABASE_URL or SUPABASE_ANON_KEY is not set');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key,
        ...(key.startsWith('sb_') ? {} : { authorization: `Bearer ${key}` }),
        'content-type': 'application/json',
        'x-bsdc-app': 'ai-tips-worker',
      },
      body: JSON.stringify(args),
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.text().catch(() => '');
      throw new Error(`the database answered ${response.status}`);
    }
    const text = await response.text();
    return (text === '' ? null : (JSON.parse(text) as T)) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface AiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

async function runOneGeneration(
  env: Env,
  model: string,
  seedIndex: number,
  nonce: number,
): Promise<{ tip: GeneratedTip | null; tokens: number }> {
  const output = (await env.AI.run(model as Parameters<Ai['run']>[0], {
    messages: [
      {
        role: 'system',
        content:
          'You write short, accurate developer tips as strict JSON. Never add commentary outside the JSON object.',
      },
      { role: 'user', content: buildPrompt(seedIndex, nonce) },
    ],
    max_tokens: 512,
    temperature: 0.7,
  })) as { response?: unknown; usage?: AiUsage };
  const text = typeof output.response === 'string' ? output.response : '';
  const usage = output.usage;
  const tokens =
    usage !== undefined
      ? Math.max(0, (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0))
      : 0;
  return { tip: parseGeneratedTip(text, seedIndex), tokens };
}

/**
 * One full daily run: budget → plan → generate (waves of 5) → publish →
 * record → fan out. Fail-soft per tip; a publish failure records what it
 * can and rethrows to the caller's logger (the next cron retries).
 */
export async function runDailyGeneration(
  env: Env,
  options: { now?: Date } = {},
): Promise<GenerationRunResult> {
  const now = options.now ?? new Date();
  const model = modelOf(env);
  const secret = env.PUSH_FLUSH_SECRET;

  const budgetRows = await callRpc<BudgetSnapshot[] | null>(env, 'ai_daily_budget', {
    p_secret: secret,
  });
  const budget = Array.isArray(budgetRows) ? budgetRows[0] : undefined;
  const plan = planPoolSize({
    activeUsers: budget?.active_users ?? 0,
    generatedToday: budget?.generations_today ?? 0,
    neuronsToday: budget?.neurons_estimate_today ?? 0,
    cap: dailyGenerationCap(env),
  });
  const result: GenerationRunResult = {
    plan,
    attempted: 0,
    valid: 0,
    inserted: 0,
    skippedInvalid: 0,
    tokensEstimate: 0,
    neuronsEstimate: 0,
    fanoutCreated: 0,
  };
  if (plan.pool <= 0) return result;

  const nonce = now.getUTCDate() * 1000 + now.getUTCHours();
  const generatedToday = budget?.generations_today ?? 0;
  const takenSlugs = new Set<string>();
  const tips: GeneratedTip[] = [];

  for (let waveStart = 0; waveStart < plan.pool; waveStart += 5) {
    const wave = Array.from(
      { length: Math.min(5, plan.pool - waveStart) },
      (_, i) => waveStart + i,
    );
    const outcomes = await Promise.all(
      wave.map((offset) =>
        runOneGeneration(env, model, generatedToday + offset, nonce + offset).catch(() => ({
          tip: null,
          tokens: 0,
        })),
      ),
    );
    for (const outcome of outcomes) {
      result.attempted += 1;
      result.tokensEstimate += outcome.tokens;
      result.neuronsEstimate += estimateNeuronsForGeneration(
        outcome.tokens > 0 ? outcome.tokens : undefined,
      );
      if (outcome.tip === null) {
        result.skippedInvalid += 1;
        continue;
      }
      const slug = uniqueSlug(outcome.tip.slug || outcome.tip.title, takenSlugs);
      takenSlugs.add(slug);
      tips.push({ ...outcome.tip, slug });
    }
  }
  result.valid = tips.length;

  if (tips.length > 0) {
    const published = await callRpc<Array<{ status: string }> | null>(env, 'ai_publish_tips', {
      p_secret: secret,
      p_tips: tips,
      p_model: model,
    });
    result.inserted = Array.isArray(published)
      ? published.filter((row) => row.status === 'published').length
      : 0;
  }

  await callRpc(env, 'ai_record_generation', {
    p_secret: secret,
    p_model: model,
    p_requested: result.attempted,
    p_inserted: result.inserted,
    p_skipped: result.skippedInvalid,
    p_tokens: result.tokensEstimate,
    p_neurons: result.neuronsEstimate,
  }).catch(() => null);

  const fanout = await callRpc<Array<{ created: boolean }> | null>(env, 'ai_fanout_tips', {
    p_secret: secret,
    p_limit: 500,
  }).catch(() => null);
  result.fanoutCreated = Array.isArray(fanout)
    ? fanout.filter((row) => row.created === true).length
    : 0;
  return result;
}
