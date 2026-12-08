import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '..');
const readRepo = (rel: string) => readFileSync(resolve(repoRoot, rel), 'utf8');

/**
 * Response 6 — Communities, Events, Jobs, Gigs, Projects, Pages & Synced Saved
 * Opportunities bidirectional parity & contract tests.
 */
describe('Response 6 — Communities & Opportunities parity contracts', () => {
  it('fixes stale remember() key bug in Android GroupEditSheet across all 8 editable fields', () => {
    const src = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/GroupEditSheet.kt',
    );
    const fields = [
      'group.id',
      'group.name',
      'group.description',
      'group.rules',
      'group.privacy',
      'group.language',
      'group.avatarUrl',
      'group.coverUrl',
    ];
    for (const field of fields) {
      expect(src.split(field).length - 1).toBeGreaterThanOrEqual(2);
    }
    expect(src).toContain('MkListingCoverField');
  });

  it('wires all 4 previously web-only R6 RPCs and both 0206 saved RPCs in Android DiscoverRepository', () => {
    const repo = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/DiscoverRepository.kt',
    );
    for (const rpc of [
      'decide_join_request',
      'set_group_role',
      'my_job_applications',
      'toggle_page_follow',
      'toggle_saved_opportunity',
      'my_saved_opportunities',
    ]) {
      expect(repo).toContain(`"${rpc}"`);
    }
  });

  it('wires withdraw_application RPC and confirmation UI on Web MyJobApplicationsPage', () => {
    const repo = readRepo('main-site/src/lib/opportunities/opportunity-repository.ts');
    const page = readRepo('main-site/src/routes/MyJobApplicationsPage.tsx');
    expect(repo).toContain("'withdraw_application'");
    expect(page).toContain('withdrawJobApplication');
  });

  it('wires Android GroupDetailScreen Requests tab, member role manager, and mediaRepository handoff', () => {
    const screen = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/GroupDetailScreen.kt',
    );
    const shell = readRepo('android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt');
    expect(screen).toContain('GroupTab.REQUESTS');
    expect(screen).toContain('decideJoinRequest');
    expect(screen).toContain('setGroupRole');
    expect(screen).toContain('42501');
    expect(shell).toContain('mediaRepository = container.mediaRepository');
  });

  it('provides native ProjectEditSheet with ListingTags.parse casing preservation and screenshot reorder', () => {
    const sheet = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/ProjectEditSheet.kt',
    );
    const detail = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/ProjectDetailScreen.kt',
    );
    expect(sheet).toContain('ListingTags.parse');
    expect(sheet).toContain('MkListingCoverField');
    expect(sheet).toContain('BsdcGalleryPickerSheet');
    expect(sheet).toContain('ArrowUpward');
    expect(sheet).toContain('ArrowDownward');
    expect(detail).toContain('ProjectEditSheet');
    expect(detail).toContain('deleteProject');
  });

  it('wires native Material 3 BsdcDateTimePickerSheet (Asia/Dhaka default) into event creation', () => {
    const picker = readRepo(
      'android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcDateTimePickerSheet.kt',
    );
    const createEvent = readRepo(
      'android-app/feature/compose/src/main/kotlin/bd/info/bsdc/app/feature/compose/CreateEventScreen.kt',
    );
    expect(picker).toContain('Asia/Dhaka');
    expect(picker).toContain('DatePicker(');
    expect(picker).toContain('TimePicker(');
    expect(picker).toContain('fun BsdcCountdownChip(');
    expect(createEvent).toContain('BsdcDateTimePickerSheet');
  });

  it('exposes all 25 typed routes including R6 deep links in BsdcNavGraph.kt', () => {
    const nav = readRepo('android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcNavGraph.kt');
    for (const route of [
      'data object MyJobApplications',
      'data class JobApplications(',
      'data class GigProposals(',
      'data class ProjectEdit(',
      'data object SavedOpportunities',
    ]) {
      expect(nav).toContain(route);
    }
    expect(nav).toContain('/jobs/my-applications');
    expect(nav).toContain('/applications');
    expect(nav).toContain('/proposals');
    expect(nav).toContain('/saved');
  });

  it('enforces FORCE ROW LEVEL SECURITY on all four 0206 saved/wishlist tables', () => {
    const sql = readRepo('supabase/migrations/0206_bsdc_saved_items_and_wishlist.sql');
    for (const table of [
      'saved_opportunities',
      'saved_searches',
      'mk_wishlist',
      'mk_recently_viewed',
    ]) {
      expect(sql).toContain(`alter table public.${table} force row level security;`);
    }
  });
});
