import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '..');
const readRepo = (rel: string) => readFileSync(resolve(repoRoot, rel), 'utf8');

const STAFF_RPCS = [
  'ad_credit_queue',
  'admin_audit',
  'admin_overview',
  'admin_people',
  'admin_person_ip_addresses',
  'analytics_growth',
  'analytics_moderation',
  'analytics_retention',
  'analytics_revenue',
  'analytics_top_content',
  'claim_bootstrap_role',
  'claim_report',
  'create_report_snapshot',
  'decide_ad_credit_request',
  'mk_admin_decide_application',
  'mk_admin_decide_credit_purchase',
  'mk_admin_list_applications',
  'mk_admin_list_credit_purchases',
  'mk_admin_list_packages',
  'mk_admin_set_package',
  'mk_admin_set_setting',
  'moderation_queue',
  'my_permissions',
  'permanently_ban_account',
  'permanently_ban_ip',
  'plugin_registry',
  'report_snapshot',
  'report_snapshots_list',
  'resolve_report',
  'revoke_permanent_ip_ban',
  'set_account_status',
  'set_plugin_enabled',
  'set_plugin_rollout',
  'set_user_role',
] as const;

describe('Response 9 — Corporate Spatial Emerald 2.0, vf-site & Android :feature:staff RBAC parity', () => {
  it('registers :feature:staff module in Gradle settings, :app deps, and BsdcAppContainer', () => {
    expect(readRepo('android-app/settings.gradle.kts')).toContain('include(":feature:staff")');
    expect(readRepo('android-app/app/build.gradle.kts')).toContain('project(":feature:staff")');
    expect(
      readRepo('android-app/app/src/main/kotlin/bd/info/bsdc/app/di/BsdcAppContainer.kt'),
    ).toContain('val staffRepository: StaffRepository');
  });

  it('implements all 34 main-site staff/admin RPCs inside Android StaffRepository with mandatory reasons', () => {
    const repo = readRepo(
      'android-app/feature/staff/src/main/kotlin/bd/info/bsdc/app/feature/staff/StaffRepository.kt',
    );
    for (const rpc of STAFF_RPCS) {
      expect(repo).toContain(`"${rpc}"`);
    }
    expect(repo).toContain('private fun requireReason(');
  });

  it('enforces strict server-verified RBAC gating and 403 rejection in StaffConsoleScreen & AccountDrawer', () => {
    const screen = readRepo(
      'android-app/feature/staff/src/main/kotlin/bd/info/bsdc/app/feature/staff/StaffConsoleScreen.kt',
    );
    expect(screen).toContain('403 — Access Denied');
    expect(screen).toContain('repository.loadAuthority()');
    expect(screen).toContain('destructiveUnlocked');

    const drawer = readRepo(
      'android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAccountDrawerSheet.kt',
    );
    expect(drawer).toContain(
      'if (signedIn && !staffRoleLabel.isNullOrBlank() && onOpenStaffConsole != null)',
    );

    const shell = readRepo('android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt');
    expect(shell).toContain('container.platformApi.fetchMyRole()');
    expect(shell).toContain('composable<BsdcRoute.StaffConsole>');
  });

  it('upgrades corporate-kit with Spatial Emerald 2.0 tokens, SlaAlertIsland, and live focus re-verification', () => {
    const css = readRepo('corporate-kit/src/ui/styles.css');
    expect(css).toContain('Spatial Emerald 2.0');
    expect(css).toContain('--c-brand: #1b4332;');
    expect(css).toContain('.kit-sla-island');
    expect(css).toContain('.kit-holo-shield');

    const session = readRepo('corporate-kit/src/data/session.tsx');
    expect(session).toContain('visibilitychange');
    expect(session).toContain("window.addEventListener('focus', onResume)");

    const kitIndex = readRepo('corporate-kit/src/index.ts');
    expect(kitIndex).toContain("export * from './ui/SlaAlertIsland'");
  });

  it('upgrades vf-site with live camera QR scanner, standalone PDF SHA-256 check, and holographic seal', () => {
    const vfApp = readRepo('vf-site/src/App.tsx');
    expect(vfApp).toContain('<QrScannerCard');
    expect(vfApp).toContain('<LocalPdfSha256Card />');
    expect(vfApp).toContain('<HolographicSeal');
  });

  it('preserves D-06 AdminWebOnly safety guard in AppLinkUriRouter.java', () => {
    const router = readRepo(
      'android-app/core/common/src/main/java/bd/info/bsdc/app/core/common/AppLinkUriRouter.java',
    );
    expect(router).toContain('AdminWebOnly');
  });

  it('keeps only explicit browser Web-Push and central-admin billboard RPCs in the parity baseline', () => {
    const baseline = JSON.parse(readRepo('scripts/parity-baseline.json')) as {
      webOnlyRpcs: string[];
      androidOnlyRpcs: string[];
    };
    expect(baseline.androidOnlyRpcs).toEqual([]);
    expect(baseline.webOnlyRpcs).toEqual([
      'admin_billboard_delete',
      'admin_billboard_list',
      'admin_billboard_metrics',
      'admin_billboard_review',
      'admin_billboard_upsert',
      'my_push_subscriptions',
      'push_public_config',
      'record_post_view',
      'register_push_subscription',
      'unregister_push_subscription',
    ]);
  });
});
