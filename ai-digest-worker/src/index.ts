/**
 * bsdc-ai-tips entrypoint: one cron, three HTTP verbs worth of surface.
 *
 *   scheduled        daily generation run (budget → pool → publish → fan out)
 *   GET  /health     liveness + model + caps (no secrets, no database)
 *   GET  /status     today's budget snapshot (bearer-gated)
 *   POST /run        manual run, same code path as the cron (bearer-gated)
 *
 * The bearer is `PUSH_FLUSH_SECRET` — the same string the database checks in
 * every RPC body — compared in constant time and never logged or echoed.
 */
import { callRpcForStatus, sameSecret } from './http';
import { runDailyGeneration, type BudgetSnapshot } from './generator';
import { dailyGenerationCap, DEFAULT_MODEL, modelOf, type Env } from './env';
import { NEURON_BUDGET } from './budget';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function authorized(request: Request, env: Env): boolean {
  const header = request.headers.get('authorization') ?? '';
  const presented = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : header.trim();
  return presented !== '' && sameSecret(presented, env.PUSH_FLUSH_SECRET ?? '');
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      runDailyGeneration(env)
        .then((result) => {
          console.warn(
            `ai-tips run: pool=${result.plan.pool} (${result.plan.reason}) attempted=${result.attempted} inserted=${result.inserted} skipped=${result.skippedInvalid} neurons~${result.neuronsEstimate} fanout=${result.fanoutCreated}`,
          );
        })
        .catch(() => {
          console.error('ai-tips run failed: unexpected error');
        }),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      return json({
        ok: true,
        worker: 'bsdc-ai-tips',
        model: modelOf(env),
        dailyGenerationCap: dailyGenerationCap(env),
        neuronBudgetEstimate: NEURON_BUDGET,
        defaultModel: DEFAULT_MODEL,
      });
    }
    if (url.pathname === '/status' && request.method === 'GET') {
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
      const rows = await callRpcForStatus<BudgetSnapshot[]>(env, 'ai_daily_budget', {
        p_secret: env.PUSH_FLUSH_SECRET,
      }).catch(() => null);
      return json({ budget: rows?.[0] ?? null, neuronBudgetEstimate: NEURON_BUDGET });
    }
    if (url.pathname === '/run' && request.method === 'POST') {
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
      const result = await runDailyGeneration(env).catch(() => null);
      if (result === null) return json({ error: 'run failed' }, 502);
      return json({ ok: true, ...result });
    }
    return json({ error: 'not found' }, 404);
  },
};
