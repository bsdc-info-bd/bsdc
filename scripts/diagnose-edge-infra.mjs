#!/usr/bin/env node
/**
 * Read-only inventory of the Cloudflare edge that fronts BSDC production.
 *
 * Runs from a GitHub runner (full internet + GitHub Actions secrets) and asks
 * the Cloudflare API what is actually deployed and how the hostnames are
 * attached. It never writes anything, never prints a credential, and prints
 * only public facts: DNS record names/types/proxied flags, Pages project and
 * custom-domain names, Workers script names and custom-domain bindings, and
 * the HTTP status of each public origin.
 *
 * Findings are printed and condensed into one `::notice` annotation so they
 * survive hosts where the hosted job log download is unavailable.
 */
const API = 'https://api.cloudflare.com/client/v4';
const ZONE_NAME = 'bsdc.info.bd';
const PAGES_PROJECTS = ['bsdc', 'bsdc-vf'];
const MESH_WORKERS = [
  'bsdc-push',
  'bsdc-push-mail',
  'bsdc-push-web',
  'bsdc-push-fcm',
  'bsdc-push-digest',
  'bsdc-push-msg',
  'bsdc-push-load-1',
  'bsdc-push-load-2',
];
const ASSET_LINK_ORIGINS = [
  'https://www.bsdc.info.bd',
  'https://bsdc.info.bd',
  'https://vf.main.bsdc.info.bd',
  'https://vf.bsdc.info.bd',
  'https://news.bsdc.info.bd',
];
const PUSH_HEALTH_URL = 'https://push.api.bsdc.info.bd/health';

const findings = [];
function note(name, detail) {
  const line = `${name}=${detail}`;
  findings.push(line);
  console.log(`${name}: ${detail}`);
}

const tokens = [
  ['workers', (process.env.CLOUDFLARE_WORKERS_API_TOKEN || '').trim()],
  ['api', (process.env.CLOUDFLARE_API_TOKEN || '').trim()],
];
const account = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();

async function cf(path, token = tokens.find(([, value]) => value)?.[1] ?? '') {
  const response = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const ok = response.ok && body?.success === true;
  const errors = Array.isArray(body?.errors)
    ? body.errors.map((entry) => `${entry?.code ?? '?'}:${entry?.message ?? ''}`).join(';')
    : '';
  return { status: response.status, ok, result: body?.result, errors };
}

async function probe(url, options = {}) {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': 'bsdc-edge-diagnose/1.0', ...(options.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text().catch(() => '');
    return { status: response.status, text: text.slice(0, 3_000) };
  } catch (error) {
    return { status: 0, text: error instanceof Error ? error.message : String(error) };
  }
}

async function main() {
  const tokenSummaries = tokens.map(([name, value]) => `${name}=${value ? 'present' : 'missing'}`);
  note('cloudflare-credentials', `${tokenSummaries.join(' ')} account=${account ? 'present' : 'missing'}`);

  let activeToken = '';
  for (const [name, value] of tokens) {
    if (!value) {
      note(`token-verify/${name}`, 'missing');
      continue;
    }
    const verify = await cf('/user/tokens/verify', value);
    note(
      `token-verify/${name}`,
      `status=${verify.status} ok=${verify.ok}${verify.errors ? ` errors=${verify.errors.slice(0, 180)}` : ''}`,
    );
    if (verify.ok && !activeToken) activeToken = value;
  }
  if (!activeToken) activeToken = tokens.find(([, value]) => value)?.[1] ?? '';

  if (activeToken && account) {
    const scripts = await cf(`/accounts/${account}/workers/scripts`, activeToken);
    if (scripts.ok && Array.isArray(scripts.result)) {
      const names = scripts.result.map((entry) => entry?.id).filter(Boolean).sort();
      const present = MESH_WORKERS.filter((name) => names.includes(name));
      const missing = MESH_WORKERS.filter((name) => !names.includes(name));
      note('workers-scripts', `total=${names.length} mesh=${present.length}/8 missing=${missing.join(',') || 'none'}`);
    } else {
      note('workers-scripts', `status=${scripts.status} ${scripts.errors.slice(0, 180)}`);
    }

    const workerDomains = await cf(`/accounts/${account}/workers/domains`, activeToken);
    if (workerDomains.ok && Array.isArray(workerDomains.result)) {
      const mapped = workerDomains.result
        .map((entry) => `${entry?.hostname ?? '?'}->${entry?.service ?? '?'}`)
        .sort();
      note('workers-domains', mapped.join(',') || 'none');
    } else {
      note('workers-domains', `status=${workerDomains.status} ${workerDomains.errors.slice(0, 180)}`);
    }

    for (const project of PAGES_PROJECTS) {
      const domains = await cf(`/accounts/${account}/pages/projects/${project}/domains`, activeToken);
      if (domains.ok && Array.isArray(domains.result)) {
        const names = domains.result
          .map((entry) => `${entry?.name ?? '?'}(${entry?.status ?? '?'})`)
          .sort();
        note(`pages-domains/${project}`, names.join(',') || 'none');
      } else {
        note(`pages-domains/${project}`, `status=${domains.status} ${domains.errors.slice(0, 180)}`);
      }
    }
  } else {
    note('workers-scripts', 'skipped (no token/account in this run)');
  }

  for (const [name, value] of tokens) {
    if (!value) continue;
    const zones = await cf(`/zones?name=${encodeURIComponent(ZONE_NAME)}`, value);
    if (zones.ok && Array.isArray(zones.result) && zones.result.length > 0) {
      const zone = zones.result[0];
      note(`zone/${name}`, `id=${zone.id} status=${zone.status} plan=${zone.plan?.name ?? '?'}`);
      const dns = await cf(`/zones/${zone.id}/dns_records?per_page=100`, value);
      if (dns.ok && Array.isArray(dns.result)) {
        const relevant = dns.result
          .filter((record) => {
            const label = String(record?.name ?? '').toLowerCase();
            return label === ZONE_NAME || label.endsWith(`.${ZONE_NAME}`);
          })
          .map((record) => {
            const content =
              record?.type === 'A' || record?.type === 'AAAA' || record?.type === 'CNAME'
                ? `:${String(record.content).slice(0, 80)}`
                : '';
            return `${record.name}/${record.type}${content}/proxied=${record.proxied}`;
          })
          .sort();
        note(`dns-records/${name}`, relevant.join(' | ') || 'none');
        const meshHosts = dns.result
          .map((record) => String(record?.name ?? '').toLowerCase())
          .filter((label) => label.endsWith(`.api.${ZONE_NAME}`))
          .sort();
        note(`dns-api-hosts/${name}`, [...new Set(meshHosts)].join(',') || 'none');
        break;
      }
      note(`dns-records/${name}`, `status=${dns.status} ${dns.errors.slice(0, 180)}`);
      break;
    }
    note(`zone/${name}`, `status=${zones.status} ${zones.errors.slice(0, 180)}`);
  }

  if (!tokens.some(([, value]) => value)) note('zone', 'skipped (no token in this run)');

  // HTTP view from the runner: what does the public internet actually see?
  for (const origin of ASSET_LINK_ORIGINS) {
    const result = await probe(`${origin}/.well-known/assetlinks.json`);
    const hasPackage = result.text.includes('bd.info.bsdc.app');
    const shape = result.text.trim().startsWith('[') ? 'json-array' : 'not-json-array';
    note(`assetlinks ${origin}`, `status=${result.status} package=${hasPackage} body=${shape}`);
  }

  const health = await probe(PUSH_HEALTH_URL);
  let healthSummary = health.text.slice(0, 240).replace(/\s+/g, ' ');
  try {
    const parsed = JSON.parse(health.text);
    healthSummary = JSON.stringify({
      worker: parsed.worker,
      status: parsed.status,
      mesh: parsed.mesh,
      workers: parsed.workers,
      alarm: parsed.alarm,
      internalSecret: parsed.internalSecret,
    });
  } catch {
    // keep the text head
  }
  note('push-health', `status=${health.status} ${healthSummary}`);

  const summary = findings.join(' | ').replace(/[\n\r]+/g, ' ');
  console.log(`::notice title=Edge infra diagnosis::${summary}`);

  for (const origin of ASSET_LINK_ORIGINS) {
    const result = await probe(`${origin}/.well-known/assetlinks.json`);
    if (result.status < 200 || result.status >= 300 || !result.text.includes('bd.info.bsdc.app')) {
      console.log(
        `::warning title=App Links origin not serving the release certificate::${origin}/.well-known/assetlinks.json answered HTTP ${result.status} without package bd.info.bsdc.app.`,
      );
    }
  }
}

main().catch((error) => {
  console.error(`edge infra diagnosis failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
