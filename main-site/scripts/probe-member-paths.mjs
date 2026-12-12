#!/usr/bin/env node
/**
 * Read-only production probe for the signed-in member data path.
 *
 * Every check is a plain GET/POST an anonymous visitor could make; nothing is
 * written and no member data is printed — only counts and statuses. Run after
 * a production deploy so the log says whether the platform's member-facing
 * reads actually work, instead of waiting for a screenshot of a retry wall.
 *
 * Env:
 *   PROBE_BASE_URL  (default https://www.bsdc.info.bd)
 *   SUPABASE_ANON_KEY / PROBE_ANON_KEY  (optional; REST probes are skipped without it)
 */
const baseUrl = (process.env.PROBE_BASE_URL || 'https://www.bsdc.info.bd').replace(/\/+$/, '');
// The browser client talks to Supabase's own origin for /rest/v1; the site
// origin does not proxy PostgREST, so REST probes target that URL directly.
const restBase = (process.env.PROBE_SUPABASE_URL || '').replace(/\/+$/, '');
const anonKey = process.env.PROBE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function probe(name, url, options, expectStatus, parse) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);
    const text = await response.text();
    if (response.status !== expectStatus) {
      record(
        name,
        false,
        `expected ${expectStatus}, got ${response.status}: ${text.slice(0, 160)}`,
      );
      return;
    }
    let detail = `${response.status}`;
    if (parse) {
      try {
        detail = parse(JSON.parse(text)) ?? detail;
      } catch {
        // A probe that cannot parse a 200 body still saw the right status.
      }
    }
    record(name, true, detail);
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
  }
}

const restHeaders = {
  apikey: anonKey,
  Authorization: `Bearer ${anonKey}`,
};

await probe('health', `${baseUrl}/api/health`, {}, 200, (body) => `commit=${body?.commit ?? '?'}`);

await probe(
  'session endpoint rejects anonymous (401, not 429/503)',
  `${baseUrl}/api/security/session`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
  401,
);

await probe(
  'claims endpoint rejects anonymous (401)',
  `${baseUrl}/api/auth/claims`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
  401,
);

if (anonKey && restBase) {
  await probe(
    'rest profiles readable anon',
    `${restBase}/rest/v1/profiles?select=uid&limit=1`,
    { headers: restHeaders },
    200,
    (rows) => `rows=${Array.isArray(rows) ? rows.length : '?'}`,
  );
  await probe(
    'rest posts readable anon',
    `${restBase}/rest/v1/posts?select=id&limit=1`,
    { headers: restHeaders },
    200,
    (rows) => `rows=${Array.isArray(rows) ? rows.length : '?'}`,
  );
  await probe(
    'home feed rpc answers anon',
    `${restBase}/rest/v1/rpc/feed_candidates?p_limit=5`,
    { headers: restHeaders },
    200,
    (rows) => `rows=${Array.isArray(rows) ? rows.length : '?'}`,
  );
} else {
  record(
    'rest probes',
    false,
    `skipped (anon key: ${anonKey ? 'yes' : 'no'}, supabase url: ${restBase ? 'yes' : 'no'})`,
  );
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} probes passed.`);
if (failed.length > 0) {
  console.error(`Failing: ${failed.map((result) => result.name).join(', ')}`);
  process.exit(1);
}
