/**
 * Neuron budget + pool sizing — the economics of the generator, in one place.
 *
 * Two facts shape everything here:
 *
 *  1. Generation is decoupled from distribution. A tip is generated ONCE and
 *     then matched to members by SQL tag overlap, so the thousandth member
 *     (or the ten-millionth) costs zero additional inference. Cost is a
 *     function of the daily pool, never of the audience size.
 *
 *  2. The Workers AI free tier grants 10,000 Neurons/day. The pool planner
 *     therefore runs three independent brakes and stops at the smallest:
 *       - the user-count tier (50 / 100 / 200 / 500 / 1,000 unique items),
 *       - the absolute daily generation cap (1,500), and
 *       - the Neuron circuit breaker: at most ~6 estimated Neurons per
 *         generation (short prompt + `max_tokens` ≤ 512 on a 1B model;
 *         measured usage, when the runtime reports it, replaces the
 *         estimate via `estimateNeuronsForGeneration`), tripping at 9,000
 *         estimated Neurons — 1,500 generations × 6 = 9,000, inside the
 *         free tier with headroom to spare at any audience size.
 *
 * Every function here is pure: the daily counters come from
 * `ai_daily_budget` (migration 0233) and are passed in.
 */

export const DAILY_GENERATION_CAP = 1500;
export const NEURON_BUDGET = 9000;
export const NEURONS_PER_GENERATION_ESTIMATE = 6;
/** Tokens per estimated Neuron when the runtime reports usage. */
const TOKENS_PER_NEURON = 150;

export const POOL_TIERS: readonly number[] = [50, 100, 200, 500, 1000];

/**
 * Unique items to generate per day for an audience of `activeUsers`.
 * Below 50 members the pool is one-per-member; from 50 up it steps through
 * fixed tiers so a 60-member community and a 60-million-member one differ by
 * at most the tier count, never by orders of magnitude.
 */
export function tierForUsers(activeUsers: number): number {
  const u = Math.max(0, Math.floor(activeUsers));
  if (u < 50) return u;
  if (u < 500) return 50;
  if (u < 5_000) return 100;
  if (u < 50_000) return 200;
  if (u < 1_000_000) return 500;
  return 1000;
}

export interface PoolPlan {
  /** Generations to attempt this run (0 when a brake is engaged). */
  pool: number;
  /** True when the Neuron circuit breaker stopped the run. */
  circuitOpen: boolean;
  /** Which brake bound the pool (or why the run stopped). */
  reason: 'tier' | 'generation-cap' | 'neuron-budget' | 'empty-audience';
}

/**
 * Plan one run. `generatedToday`/`neuronsToday` are today's counters from
 * `ai_daily_budget`; `cap` is the deployment ceiling (default 1,500).
 */
export function planPoolSize(input: {
  activeUsers: number;
  generatedToday: number;
  neuronsToday: number;
  cap?: number;
}): PoolPlan {
  const cap = Math.min(
    Math.max(1, Math.floor(input.cap ?? DAILY_GENERATION_CAP)),
    DAILY_GENERATION_CAP,
  );
  const neuronsToday = Math.max(0, Math.floor(input.neuronsToday));
  if (neuronsToday >= NEURON_BUDGET) {
    return { pool: 0, circuitOpen: true, reason: 'neuron-budget' };
  }
  const tier = tierForUsers(input.activeUsers);
  if (tier <= 0) {
    return { pool: 0, circuitOpen: false, reason: 'empty-audience' };
  }
  const byCap = cap - Math.max(0, Math.floor(input.generatedToday));
  const byNeurons = Math.floor((NEURON_BUDGET - neuronsToday) / NEURONS_PER_GENERATION_ESTIMATE);
  const pool = Math.max(0, Math.min(tier, byCap, byNeurons));
  const reason: PoolPlan['reason'] =
    pool < tier ? (byCap <= byNeurons ? 'generation-cap' : 'neuron-budget') : 'tier';
  return { pool, circuitOpen: pool === 0 && reason === 'neuron-budget', reason };
}

/**
 * Estimated Neuron draw of one generation. When the AI runtime reports token
 * usage we price from it (~150 tokens per Neuron at these prompt sizes);
 * otherwise the conservative per-generation estimate is used so the breaker
 * still engages on unmetered responses.
 */
export function estimateNeuronsForGeneration(usageTokens?: number): number {
  if (usageTokens !== undefined && Number.isFinite(usageTokens) && usageTokens > 0) {
    return Math.max(1, Math.ceil(usageTokens / TOKENS_PER_NEURON));
  }
  return NEURONS_PER_GENERATION_ESTIMATE;
}
