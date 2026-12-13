"""Exercise deploy failure and first-run paths without production credentials."""

import importlib.util
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

SPEC = importlib.util.spec_from_file_location('deploy_edge', Path(__file__).resolve().parents[1] / 'scripts/deploy-edge.py')
edge = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(edge)


class DeployEdgeTests(unittest.TestCase):
    def test_targets_include_only_the_requested_deployables(self):
        all_workers, pages = edge.plan()
        # Named, not counted. A count passes when one Worker is swapped for another, and
        # R46 is exactly the change that adds one: `admin` took the operator's routes off
        # `core`. The order is the deploy order `plan()` returns — alphabetical, with the
        # gateway last so its public targets are live before it forwards to them.
        self.assertEqual(
            list(all_workers),
            [
                'undal-admin',
                'undal-core',
                'undal-dispatch',
                'undal-hybrid-core',
                'undal-notifications',
                'undal-realtime',
                'undal-tracking',
                'undal-hybrid',
            ],
        )
        self.assertEqual(list(all_workers)[-1], 'undal-hybrid')
        self.assertEqual(pages, [{'dir': 'site', 'name': 'undal-site'}])
        self.assertEqual(edge.plan(target='pages'), ({}, pages))
        self.assertEqual(edge.plan(target='workers'), (all_workers, []))
        workers, pages = edge.plan(target='hybrid')
        self.assertEqual(list(workers), ['undal-hybrid'])
        self.assertEqual(pages, [])

    def test_new_web_requires_explicit_deploy_opt_in(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            web = root / 'apps/web/package.json'
            web.parent.mkdir(parents=True)
            web.write_text(json.dumps({'name': '@undal/web', 'undalPagesDeploy': False}))
            with self.assertRaisesRegex(ValueError, 'No deployables'):
                edge.plan(root, target='pages')
            web.write_text(json.dumps({'name': '@undal/web', 'undalPagesDeploy': True}))
            self.assertEqual(edge.plan(root, target='pages')[1], [{'dir': 'web', 'name': 'undal-mn-bsdc'}])

    def test_direct_web_deploy_cannot_bypass_the_opt_in(self):
        with tempfile.TemporaryDirectory() as work, patch.object(edge, 'ROOT', Path(work)):
            web = Path(work) / 'apps/web/package.json'
            web.parent.mkdir(parents=True)
            web.write_text(json.dumps({'undalPagesDeploy': False}))
            with patch.object(edge, 'Cloudflare') as cloudflare:
                with self.assertRaisesRegex(ValueError, 'not enabled'):
                    edge.deploy_pages('web')
                cloudflare.assert_not_called()

    def test_admin_requires_opt_in_in_plan_and_direct_deploy(self):
        with tempfile.TemporaryDirectory() as work, patch.object(edge, 'ROOT', Path(work)):
            root = Path(work)
            package = root / 'apps/admin/package.json'
            package.parent.mkdir(parents=True)
            for flag in (False, 'true', None):
                package.write_text(json.dumps({'undalPagesDeploy': flag}))
                with self.assertRaisesRegex(ValueError, 'No deployables'):
                    edge.plan(root, target='pages')
                with patch.object(edge, 'Cloudflare') as cloudflare:
                    with self.assertRaisesRegex(ValueError, 'not enabled'):
                        edge.deploy_pages('admin')
                    cloudflare.assert_not_called()
            package.write_text(json.dumps({'undalPagesDeploy': True}))
            self.assertEqual(edge.plan(root, target='pages')[1], [{'dir': 'admin', 'name': 'undal-admin-bsdc'}])

    def test_worker_release_holds_block_before_any_cloudflare_access(self):
        with patch.object(edge, 'Cloudflare') as cloudflare, patch.object(edge, 'configure_d1') as d1:
            for target in ('all', 'workers'):
                with self.subTest(target=target), self.assertRaisesRegex(ValueError, 'Worker release is on hold'):
                    edge.deploy_workers(target)
            cloudflare.assert_not_called()
            d1.assert_not_called()

    def test_release_gate_has_no_environment_bypass_and_allows_unrelated_targets(self):
        with patch.dict(edge.os.environ, {'UNDAL_RELEASE_OVERRIDE': 'true'}, clear=True):
            with self.assertRaisesRegex(ValueError, 'quote integrity'):
                edge.check_worker_release(edge.plan(target='workers')[0])
            edge.check_worker_release(edge.plan(target='hybrid')[0])
            edge.check_worker_release(edge.plan(target='pages')[0])

    def test_gate_cli_blocks_worker_target_before_credentials_and_allows_pages(self):
        script = str(SPEC.origin)
        env = {**os.environ, 'UNDAL_RELEASE_OVERRIDE': 'true'}
        blocked = subprocess.run([sys.executable, script, 'gate', '--target', 'workers'],
                                 env=env, text=True, capture_output=True, check=False)
        self.assertEqual(blocked.returncode, 1)
        self.assertIn('Worker release is on hold', blocked.stderr)
        allowed = subprocess.run([sys.executable, script, 'gate', '--target', 'pages'],
                                 env=env, text=True, capture_output=True, check=False)
        self.assertEqual(allowed.returncode, 0)

    def test_missing_binding_target_stops_the_plan(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            for path, _ in edge.plan()[0].values():
                if path.parent.name != 'tracking':
                    destination = root / 'workers' / path.parent.name / 'wrangler.toml'
                    destination.parent.mkdir(parents=True)
                    destination.write_text(path.read_text())
                    main = destination.parent / 'src/index.ts'
                    main.parent.mkdir()
                    main.touch()
            with self.assertRaisesRegex(ValueError, r'TRACKING targets missing undal-tracking'):
                edge.plan(root)

    def test_cycles_get_private_targets_without_overwriting_existing_workers(self):
        cf = Mock()
        existing = {'undal-dispatch'}
        created = set()

        def get(path):
            name = path.split('/')[-2]
            if name not in existing:
                raise edge.CloudflareError('GET', path, 404, [{'code': 10007}])
            return {}

        def deploy(args, cwd):
            config = json.loads(Path(args[-1]).read_text())
            self.assertEqual(set(config), {'name', 'main', 'compatibility_date', 'workers_dev', 'preview_urls'})
            self.assertFalse(config['workers_dev'])
            self.assertFalse(config['preview_urls'])
            self.assertIn('503', (cwd / config['main']).read_text())
            created.add(config['name'])
            existing.add(config['name'])

        cf.request.side_effect = get
        cf.run.side_effect = deploy
        workers, _ = edge.plan()
        with tempfile.TemporaryDirectory() as work:
            edge.bootstrap_missing(cf, workers, Path(work))
            edge.bootstrap_missing(cf, workers, Path(work))
        self.assertEqual(created, {'undal-realtime', 'undal-tracking', 'undal-notifications'})
        self.assertEqual(cf.run.call_count, 3)

    def test_permission_errors_are_not_treated_as_missing_targets(self):
        cf = Mock()
        cf.request.side_effect = edge.CloudflareError('GET', '/example', 403, [{'code': 10000}])
        with self.assertRaisesRegex(edge.CloudflareError, 'HTTP 403'):
            edge.lookup(cf, '/example', 10007)
        cf.run.assert_not_called()

    def test_d1_is_resolved_and_schema_applied_before_deploy(self):
        path, config = edge.plan()[0]['undal-tracking']
        cf = Mock()
        with patch.object(edge.subprocess, 'run') as resolve:
            resolve.side_effect = lambda *args, **kwargs: cf.run.assert_not_called()
            edge.configure_d1(cf, path, config)
        self.assertIn('ensure-d1.mjs', resolve.call_args.args[0][1])
        args = cf.run.call_args.args[0]
        self.assertEqual(args[:3], ['d1', 'execute', 'DB'])
        self.assertIn('--remote', args)
        self.assertIn(str(path.parent / 'schema.sql'), args)

    def test_secret_scopes_and_runtime_cron_name(self):
        env = {'UNDAL_CRON_SECRET': 'cron', 'SUPABASE_URL': 'url', 'UNDAL_INTERNAL_SECRET': 'internal',
               'FIREBASE_PROJECT_ID': 'bsdc-bd', 'FIREBASE_SERVICE_ACCOUNT_BSDC_BD': json.dumps({
                   'project_id': 'bsdc-bd', 'client_email': 'email', 'private_key': 'key'})}
        tracking = edge.secret_payload('tracking', env)
        self.assertEqual(tracking['CRON_SECRET'], 'cron')
        self.assertNotIn('UNDAL_CRON_SECRET', tracking)
        self.assertNotIn('FIREBASE_PRIVATE_KEY', tracking)
        self.assertEqual(edge.secret_payload('notifications', env)['FIREBASE_PRIVATE_KEY'], 'key')
        self.assertNotIn('FIREBASE_PRIVATE_KEY', edge.secret_payload('notifications', {
            **env, 'FIREBASE_PROJECT_ID': 'another-project'}))
        self.assertEqual(edge.secret_payload('hybrid', env), {})

    def test_health_checks_identity_and_bindings_not_just_ok_key(self):
        healthy = {'ok': True, 'worker': 'tracking', 'dependencies': {'DB': 'bound'}}
        edge.check_health(healthy, 'tracking', ['DB'])
        for bad in ({**healthy, 'ok': False}, {**healthy, 'worker': 'hybrid'},
                    {**healthy, 'dependencies': {'DB': 'missing'}}):
            with self.assertRaises(ValueError):
                edge.check_health(bad, 'tracking', ['DB'])

    def test_pages_refuses_to_publish_as_a_preview(self):
        cf = Mock()
        cf.request.return_value = {'production_branch': 'preview'}
        with tempfile.TemporaryDirectory() as work, patch.object(edge, 'ROOT', Path(work)):
            dist = Path(work) / 'apps/site/dist'
            dist.mkdir(parents=True)
            (dist / 'index.html').touch()
            with patch.object(edge, 'Cloudflare', return_value=cf):
                with self.assertRaisesRegex(ValueError, 'production branch to main'):
                    edge.deploy_pages('site')
        cf.run.assert_not_called()
