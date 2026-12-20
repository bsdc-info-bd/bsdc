#!/usr/bin/env python3
"""Plan and publish the Undal edge. Python 3.11+ (stdlib only)."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import tomllib
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

ROOT = Path(__file__).resolve().parents[1]
WRANGLER = ['npx', '--yes', 'wrangler@4.171.0']
PAGES = {'site': 'undal-site', 'web': 'undal-mn-bsdc', 'admin': 'undal-admin-bsdc'}
BACKEND = ('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'FIREBASE_PROJECT_ID')
INTERNAL = ('UNDAL_INTERNAL_SECRET',)
CRON = ('CRON_SECRET',)
FCM = ('FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY')
MEDIA = ('IMGBB_API_KEY', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_UPLOAD_PRESET',
         'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET')
# Required and optional per Worker. No other Worker receives the FCM signer or media keys.
SECRETS = {
    # R46: the operator's surface, on its own hostname. It gets the media credentials
    # because an invoice PDF is rendered, uploaded to Cloudinary and attached in one act,
    # and the signature must be minted server-side. No CRON: the clocks live on `realtime`,
    # `hybrid-core` and `tracking`, and the three routes a clock calls here present
    # `UNDAL_INTERNAL_SECRET` instead. No FCM: this Worker never pushes.
    'admin': (BACKEND + INTERNAL, MEDIA),
    'core': (BACKEND + INTERNAL, MEDIA),
    'dispatch': (BACKEND + INTERNAL, ()),
    'hybrid-core': (BACKEND + INTERNAL + CRON, ()),
    'hybrid': ((), ('UNDAL_HYBRID_DOMAIN',)),
    'notifications': (BACKEND + INTERNAL + FCM, ()),
    'realtime': (BACKEND + INTERNAL + CRON, ()),
    'tracking': (BACKEND + INTERNAL + CRON, ()),
}
ALIASES = {'CRON_SECRET': 'UNDAL_CRON_SECRET'}


def plan(root=ROOT, target='all'):
    workers = {}
    for path in sorted((root / 'workers').glob('*/wrangler.toml')):
        config = tomllib.loads(path.read_text())
        directory = path.parent.name
        name = config['name']
        if name != f'undal-{directory}' or directory not in SECRETS:
            raise ValueError(f'{path}: add a matching Worker name and an explicit secret policy')
        if not (path.parent / config['main']).is_file():
            raise ValueError(f'{name}: missing Worker entry point {config["main"]}')
        routes = config.get('routes', [])
        if not routes or any(not route.get('custom_domain') or not re.fullmatch(
            r'[a-z0-9.-]+\.api\.undal\.bsdc\.info\.bd', route['pattern']
        ) for route in routes):
            raise ValueError(f'{name}: expected a BSDC Undal custom domain')
        workers[name] = (path, config)
    for name, (_, config) in workers.items():
        for binding in config.get('services', []):
            if binding['service'] not in workers:
                raise ValueError(f'{name}: {binding["binding"]} targets missing {binding["service"]}')
    # Bootstrap resolves cycles. Keep gateway last to put its public targets live first.
    workers = dict(sorted(workers.items(), key=lambda item: item[0] == 'undal-hybrid'))
    pages = []
    for directory, name in PAGES.items():
        package = root / 'apps' / directory / 'package.json'
        if not package.is_file():
            continue
        # Replacement apps are opt-in until their respective production gates pass.
        # The existing site retains its established deployment behaviour.
        if directory in ('web', 'admin') and json.loads(package.read_text()).get('undalPagesDeploy') is not True:
            continue
        pages.append({'dir': directory, 'name': name})
    if target == 'hybrid':
        workers = {name: pair for name, pair in workers.items() if name == 'undal-hybrid'}
    if target in ('workers', 'hybrid'):
        pages = []
    if target == 'pages':
        workers = {}
    if not (workers or pages):
        raise ValueError(f'No deployables selected for {target}')
    return workers, pages


# These are code-reviewed release holds, not environment switches. Removing one
# requires the corresponding implementation and independent proof; an Actions
# variable or a missing secret must not silently turn a known blocker green.
WORKER_RELEASE_HOLDS = {
    'undal-core': 'checkout quote integrity and changed-price confirmation are not enforced',
    'undal-admin': 'staff MFA is not bound to the authorized backend session',
}


def check_worker_release(workers):
    blocked = [(name, WORKER_RELEASE_HOLDS[name]) for name in workers if name in WORKER_RELEASE_HOLDS]
    if blocked:
        reasons = '; '.join(f'{name}: {reason}' for name, reason in blocked)
        raise ValueError(f'Worker release is on hold: {reasons}; see docs/undal/11-release-runbook.md')


class CloudflareError(RuntimeError):
    def __init__(self, method, path, status, errors):
        self.codes = {item.get('code') for item in errors}
        super().__init__(f'Cloudflare {method} {path}: HTTP {status}; {errors}')


class Cloudflare:
    def __init__(self, workers=False):
        self.account = os.environ.get('CLOUDFLARE_ACCOUNT_ID')
        self.token = (os.environ.get('CLOUDFLARE_WORKERS_API_TOKEN') if workers else None) or \
            os.environ.get('CLOUDFLARE_API_TOKEN')
        if not self.account or not self.token:
            raise ValueError('Set CLOUDFLARE_ACCOUNT_ID and the Cloudflare API token for this target')

    def request(self, path, data=None):
        method = 'GET' if data is None else 'POST'
        req = Request(f'https://api.cloudflare.com/client/v4/accounts/{self.account}{path}',
                      data=None if data is None else json.dumps(data).encode(), method=method,
                      headers={'Authorization': f'Bearer {self.token}', 'Content-Type': 'application/json'})
        try:
            with urlopen(req, timeout=30) as response:
                payload = json.load(response)
                if payload['success']:
                    return payload['result']
                raise CloudflareError(method, path, response.status, payload.get('errors', []))
        except HTTPError as error:
            try:
                errors = json.load(error).get('errors', [])
            except ValueError:
                errors = []
            raise CloudflareError(method, path, error.code, errors) from None

    def run(self, args, cwd, extra=None):
        # Never put a secret on the command line. Omit colour in CI annotations.
        env = {**os.environ, 'CLOUDFLARE_API_TOKEN': self.token, 'NO_COLOR': '1',
               'WRANGLER_SEND_METRICS': 'false', **(extra or {})}
        result = subprocess.run([*WRANGLER, *args], cwd=cwd, env=env, check=False,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        print(result.stdout, end='', flush=True)
        if result.returncode:
            # Keep the real API error available even if Actions log downloads are unavailable.
            detail = ' '.join(result.stdout.split()[-300:])
            raise RuntimeError(f'Wrangler {args[0]} failed (exit {result.returncode}): {detail[-2200:]}')


def lookup(cf, path, *missing_codes):
    try:
        return cf.request(path)
    except CloudflareError as error:
        if not error.codes.intersection(missing_codes):
            raise
        return None


def bootstrap_missing(cf, workers, temp):
    referenced = {binding['service'] for _, config in workers.values()
                  for binding in config.get('services', [])}
    # Do not touch existing scripts. A placeholder has no routes, previews, triggers,
    # bindings or secrets; if called by a binding mid-deploy it explicitly returns 503.
    (temp / 'unavailable.mjs').write_text('export default {fetch: () => new Response('
                                          '"Undal service is being deployed", {status: 503})};\n')
    for name in sorted(referenced):
        if lookup(cf, f'/workers/scripts/{name}/settings', 10007, 10090) is not None:
            continue
        stub = temp / f'{name}.json'
        stub.write_text(json.dumps({'name': name, 'main': 'unavailable.mjs',
                                    'compatibility_date': '2024-11-01', 'workers_dev': False,
                                    'preview_urls': False}))
        print(f'Creating private service-binding target {name}', flush=True)
        cf.run(['deploy', '--config', str(stub)], temp)


def secret_payload(directory, env):
    required, optional = SECRETS[directory]
    secrets = {name: env[ALIASES.get(name, name)] for name in (*required, *optional)
               if env.get(ALIASES.get(name, name))}
    # Reuse BSDC's existing service account only when it matches the chosen Firebase project.
    # Never send the combined account to another Worker or log the parsed values.
    raw_account = env.get('FIREBASE_SERVICE_ACCOUNT_BSDC_BD')
    if directory == 'notifications' and raw_account and not any(key in secrets for key in FCM):
        try:
            account = json.loads(raw_account)
        except ValueError:
            raise ValueError('FIREBASE_SERVICE_ACCOUNT_BSDC_BD must be a JSON service account') from None
        if isinstance(account, dict) and account.get('project_id') == secrets.get('FIREBASE_PROJECT_ID'):
            for key, field in zip(FCM, ('client_email', 'private_key')):
                value = account.get(field)
                if isinstance(value, str) and value:
                    secrets[key] = value
    return secrets


def configure_d1(cf, path, config):
    for db in config.get('d1_databases', []):
        if db['database_name'] != 'undal-tracking':
            raise ValueError(f'No schema application configured for D1 {db["database_name"]}')
        subprocess.run(['node', str(ROOT / 'scripts/ensure-d1.mjs'), '--name', db['database_name'],
                        '--location', 'apac', '--write-config', str(path)], check=True,
                       env={**os.environ, 'D1_DATABASE_ID': os.environ.get('UNDAL_D1_TRACKING_DATABASE_ID', '')})
        cf.run(['d1', 'execute', db['binding'], '--config', str(path), '--remote',
                '--file', str(path.parent / 'schema.sql'), '-y'], path.parent)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


# The smoke checks say who they are. Cloudflare's managed rules and Bot Fight
# Mode block a default `Python-urllib/<version>` agent on many accounts, and from
# here that is indistinguishable from a broken deployment: a 403 on every
# hostname at once, including a Pages URL that has nothing to do with Workers.
SMOKE_USER_AGENT = 'undal-deploy-smoke/1.0 (+https://github.com/bsdc-info-bd/bsdc)'

# A refusal from Cloudflare's edge and a refusal from a Worker are different
# failures with different owners, and the job log that would separate them cannot
# be downloaded from a sandbox (the results-receiver host is unreachable), so the
# answer has to travel inside the check annotation. `server` and `cf-ray` are on
# every Cloudflare response, `cf-mitigated` names the WAF or bot rule that blocked
# the request, `www-authenticate` and `location` mark a Cloudflare Access
# application sitting in front of the hostname, and the body prefix separates
# Cloudflare's own error page from a Worker's JSON.
DIAGNOSTIC_HEADERS = ('server', 'cf-ray', 'cf-mitigated', 'cf-cache-status',
                      'www-authenticate', 'location', 'content-type')


def describe_refusal(error):
    """One line saying who refused and why, small enough for an annotation."""
    if not isinstance(error, HTTPError):
        return f'{type(error).__name__}: {error}'
    parts = [f'HTTP {error.code}']
    for name in DIAGNOSTIC_HEADERS:
        value = error.headers.get(name)
        if value:
            parts.append(f'{name}={value}')
    try:
        body = error.read(600).decode('utf-8', 'replace')
    except OSError:
        body = ''
    body = ' '.join(body.split())
    if body:
        parts.append(f'body="{body[:280]}"')
    return '; '.join(parts)


def annotation_text(message):
    """Escape what a workflow command would otherwise interpret."""
    return str(message).replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')


def smoke(url, verify, attempts=20):
    # First-time custom-domain DNS and TLS provisioning is asynchronous. Don't turn
    # a redirect, HTML error page, or "ok": false into a passing health check.
    opener = build_opener(NoRedirect())
    detail = 'no attempt completed'
    for attempt in range(1, attempts + 1):
        try:
            request = Request(url, headers={'Cache-Control': 'no-cache',
                                            'User-Agent': SMOKE_USER_AGENT})
            with opener.open(request, timeout=10) as response:
                if response.status != 200:
                    raise ValueError(f'expected HTTP 200, got {response.status}')
                verify(response)
            print(f'Smoke check passed: {url}', flush=True)
            return
        except (HTTPError, URLError, TimeoutError, ValueError) as error:
            detail = describe_refusal(error)
            print(f'{url} (attempt {attempt}/{attempts}): {detail}', flush=True)
            if attempt < attempts:
                time.sleep(9)
    raise RuntimeError(
        f'{url} failed its smoke check after {attempts} attempts: {detail}') from None


def check_health(payload, directory, required):
    if not isinstance(payload, dict) or payload.get('ok') is not True or payload.get('worker') != directory:
        raise ValueError(f'expected the {directory} Worker and ok=true')
    dependencies = payload.get('dependencies')
    if not isinstance(dependencies, dict):
        raise ValueError('missing dependency report')
    missing = [key for key in required if dependencies.get(key) != 'bound']
    if missing:
        raise ValueError('missing required bindings: ' + ', '.join(missing))


def deploy_workers(target):
    workers, _ = plan(target=target)
    check_worker_release(workers)  # before credentials, D1 writes, bootstrap or upload
    cf = Cloudflare(workers=True)
    with tempfile.TemporaryDirectory(prefix='undal-workers-') as work:
        temp = Path(work)
        payload_file = temp / 'secrets.json'
        # Fail early for missing required secrets unless this Worker already holds them.
        for name, (path, _) in workers.items():
            required, _ = SECRETS[path.parent.name]
            absent = set(required) - secret_payload(path.parent.name, os.environ).keys()
            if absent:
                existing = lookup(cf, f'/workers/scripts/{name}/secrets', 10007, 10090) or []
                absent -= {item['name'] for item in existing if item['type'] == 'secret_text'}
            if absent:
                raise ValueError(f'{name}: configure Actions secrets ' + ', '.join(
                    ALIASES.get(key, key) for key in sorted(absent)))
        for path, config in workers.values():
            configure_d1(cf, path, config)
        bootstrap_missing(cf, workers, temp)
        for path, _ in workers.values():
            secrets = secret_payload(path.parent.name, os.environ)
            payload_file.write_text(json.dumps(secrets))
            args = ['deploy', '--config', str(path)]
            if secrets:
                args += ['--secrets-file', str(payload_file)]
            cf.run(args, path.parent)
    # Check only after all real scripts and bindings are deployed, including the cycles.
    def verify_worker(item):
        path, config = item
        failures = []
        directory = path.parent.name
        required = [key for key in SECRETS[directory][0] if key not in FCM]
        if directory == 'notifications':
            required.append('FIREBASE_SERVICE_ACCOUNT')
        required += [b['binding'] for kind in ('services', 'd1_databases') for b in config.get(kind, [])]
        for route in config['routes']:
            try:
                smoke(f'https://{route["pattern"]}/health',
                      lambda res: check_health(json.load(res), directory, required))
            except RuntimeError as error:
                print(f'::error title=Worker health::{annotation_text(error)}', flush=True)
                failures.append(directory)
        return failures

    with ThreadPoolExecutor(max_workers=7) as pool:
        failures = [name for result in pool.map(verify_worker, workers.values()) for name in result]
    if failures:
        raise RuntimeError('Worker smoke tests failed: ' + ', '.join(failures))


def deploy_pages(directory):
    project = PAGES[directory]
    if directory in ('web', 'admin'):
        package = ROOT / 'apps' / directory / 'package.json'
        if not package.is_file() or json.loads(package.read_text()).get('undalPagesDeploy') is not True:
            raise ValueError(f'{project}: replacement deployment is not enabled')
    dist = ROOT / 'apps' / directory / 'dist'
    if not (dist / 'index.html').is_file():
        raise ValueError(f'{project}: missing {dist / "index.html"}')
    cf = Cloudflare()
    path = f'/pages/projects/{project}'
    info = lookup(cf, path, 8000007)
    if info is None:
        info = cf.request('/pages/projects', {'name': project, 'production_branch': 'main'})
    if info['production_branch'] != 'main':
        raise ValueError(f'{project}: set the Cloudflare Pages production branch to main before publishing')
    with tempfile.TemporaryDirectory(prefix='undal-pages-') as work:
        output = Path(work) / 'wrangler.jsonl'
        cf.run(['pages', 'deploy', str(dist), '--project-name', project, '--branch', 'main'],
               dist.parent, {'WRANGLER_OUTPUT_FILE_PATH': str(output)})
        records = [json.loads(line) for line in output.read_text().splitlines()]
    deployment = next((row for row in records if row.get('type') == 'pages-deploy-detailed'), {})
    url = urlsplit(deployment.get('url', ''))
    if (deployment.get('pages_project') != project or deployment.get('environment') != 'production'
            or url.scheme != 'https' or not url.hostname or not url.hostname.endswith('.' + info['subdomain'])):
        raise ValueError(f'{project}: Wrangler did not report a production deployment URL')
    smoke(deployment['url'], check_html)
    if directory == 'site':
        for filename in ('assetlinks.json', 'apple-app-site-association'):
            asset = '.well-known/' + filename
            expected = json.loads((dist / asset).read_text())
            smoke(deployment['url'].rstrip('/') + '/' + asset,
                  lambda response: check_association(response, expected))


def check_association(response, expected):
    if response.headers.get_content_type() != 'application/json' or json.load(response) != expected:
        raise ValueError('association file is not served as the JSON from this build')


def check_html(response):
    if response.headers.get_content_type() != 'text/html' or b'<html' not in response.read(65536).lower():
        raise ValueError('expected a rendered HTML page')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('plan', 'gate', 'dry-run', 'workers', 'pages'))
    parser.add_argument('--target', choices=('all', 'workers', 'pages', 'hybrid'), default='all')
    parser.add_argument('--project', choices=PAGES)
    args = parser.parse_args()
    if args.action == 'pages':
        if not args.project:
            parser.error('pages requires --project')
        deploy_pages(args.project)
    elif args.action == 'workers':
        deploy_workers(args.target)
    else:
        workers, pages = plan(target=args.target)
        if args.action == 'gate':
            check_worker_release(workers)
            print('No Worker release holds for the selected target')
        elif args.action == 'dry-run':
            with tempfile.TemporaryDirectory(prefix='undal-dry-run-') as work:
                for path, _ in workers.values():
                    subprocess.run([*WRANGLER, 'deploy', '--dry-run', '--outdir',
                                    str(Path(work) / path.parent.name)], cwd=path.parent, check=True)
        else:
            outputs = {'workers': json.dumps(bool(workers)), 'pages': json.dumps(pages)}
            print(f'Workers: {list(workers)}; Pages: {pages}')
            if os.environ.get('GITHUB_OUTPUT'):
                with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
                    for key, value in outputs.items():
                        print(f'{key}={value}', file=output)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        raise SystemExit(f'::error title=Undal edge deploy::{annotation_text(error)}') from None
