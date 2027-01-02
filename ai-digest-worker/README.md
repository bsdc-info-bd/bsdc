# bsdc-ai-tips — Workers AI tip generator

Generates a bounded daily pool of standalone micro-tech tips with
`@cf/meta/llama-3.2-1b-instruct`, publishes them as SEO entities at
`/tips/[slug]`, and distributes them through the push mesh by tag matching.
See `docs/push-forensic-blueprint.md` (Part 3 section) for the full design.

## Economics (why this cannot bill you)

- Generation is **decoupled from distribution**: a tip is generated once,
  then matched to members in SQL (`ai_fanout_tips`). Audience size never
  multiplies inference.
- Daily pool is sized by active members `U` through fixed tiers
  (50 / 100 / 200 / 500 / 1,000; one-per-member below 50), hard-capped at
  **1,500 generations/day**, with a Neuron circuit breaker at **9,000
  estimated Neurons** (≈6 per generation at `max_tokens` 512) — inside the
  10,000/day free tier at 50 users and at 100M users alike.
- Every run is logged (`bsdc.ai_generation_log` via `ai_record_generation`);
  the breaker reads today's counters from `ai_daily_budget`.

## Run

```bash
npm install
npm run typecheck && npm run lint && npm run test

# secrets (once): SUPABASE_URL, SUPABASE_ANON_KEY, PUSH_FLUSH_SECRET
npx wrangler secret put PUSH_FLUSH_SECRET
npm run deploy        # cron: 02:00 UTC daily
```

Manual trigger (bearer = `PUSH_FLUSH_SECRET`):

```bash
curl -X POST https://bsdc-ai-tips.<account>.workers.dev/run \
  -H "Authorization: Bearer $PUSH_FLUSH_SECRET"
curl https://bsdc-ai-tips.<account>.workers.dev/status \
  -H "Authorization: Bearer $PUSH_FLUSH_SECRET"
```

Prerequisite: migration `0233` applied in Supabase. Without it the budget
RPC 404s and the run fails safe (cron logs, nothing publishes).
