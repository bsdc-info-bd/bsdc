/** Bindings and configuration for the AI tips generator. */
export interface Env {
  /** Workers AI native binding (free tier: 10,000 Neurons/day). */
  AI: Ai;
  /** Supabase project URL, e.g. https://xxxx.supabase.co. */
  SUPABASE_URL: string;
  /**
   * The publishable/anon key. This worker never holds a privileged key:
   * every database call is a secret-gated RPC whose body carries
   * `PUSH_FLUSH_SECRET`, exactly like the push mesh.
   */
  SUPABASE_ANON_KEY: string;
  /** Same string stored in `bsdc.push_settings` as `flush_secret`. */
  PUSH_FLUSH_SECRET: string;
  /** Workers AI model id. Defaults to the 1B instruct model (cheapest tier). */
  AI_MODEL?: string;
  /** Absolute daily generation ceiling as a string var (default 1500). */
  AI_DAILY_GENERATION_CAP?: string;
}

export const DEFAULT_MODEL = '@cf/meta/llama-3.2-1b-instruct';

export function modelOf(env: Env): string {
  const model = (env.AI_MODEL ?? '').trim();
  return model === '' ? DEFAULT_MODEL : model;
}

export function dailyGenerationCap(env: Env): number {
  const parsed = Number.parseInt(env.AI_DAILY_GENERATION_CAP ?? '', 10);
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, DAILY_GENERATION_CAP);
  return DAILY_GENERATION_CAP;
}

/** Hard ceiling mirrored in budget.ts; kept here to avoid a cycles-prone import. */
export const DAILY_GENERATION_CAP = 1500;
