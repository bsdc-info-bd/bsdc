import assert from 'node:assert/strict';
import test from 'node:test';
import { parseProjectDependencies, validateModuleBoundaries, validateRepositoryModuleBoundaries } from './verify-module-dependencies.mjs';

function fixture() {
  const settingsText = [
    'include(":app")',
    'include(":core:model")',
    'include(":core:common")',
    'include(":core:designsystem")',
    'include(":core:database")',
    'include(":core:network")',
    'include(":core:push")',
    'include(":feature:feed")',
    'include(":feature:news")',
  ].join('\n');
  const buildScripts = {
    ':app': 'implementation(project(":feature:feed"))',
    ':core:model': 'dependencies { }',
    ':core:common': 'api(project(":core:model"))',
    ':core:designsystem': 'implementation(project(":core:model"))',
    ':core:database': 'implementation(project(":core:model"))',
    ':core:network': 'api(project(":core:model"))',
    ':core:push': 'api(project(":core:network"))',
    ':feature:feed': 'implementation(project(":core:model"))',
    ':feature:news': 'implementation(project(":core:model"))',
  };
  return { settingsText, buildScripts };
}

test('current repository module graph follows the checked-in boundaries', () => {
  const report = validateRepositoryModuleBoundaries();
  assert.deepEqual(report.errors, []);
  assert.equal(report.modules.length, 22);
});

test('rejects peer-feature and core-to-UI dependencies', () => {
  const input = fixture();
  input.buildScripts[':feature:news'] += '\nimplementation(project(":feature:feed"))';
  input.buildScripts[':core:push'] += '\nimplementation(project(":feature:feed"))';

  const report = validateModuleBoundaries(input);

  assert.ok(report.errors.some((error) => error.includes(':feature:news must not depend on peer/application module :feature:feed')));
  assert.ok(report.errors.some((error) => error.includes(':core:push must not depend on presentation module :feature:feed')));
});

test('rejects data dependencies from design system and Compose in data-only core modules', () => {
  const input = fixture();
  input.buildScripts[':core:designsystem'] += '\nimplementation(project(":core:network"))';
  input.buildScripts[':core:network'] += '\nimplementation(libs.androidx.compose.ui)';
  input.buildScripts[':core:database'] += '\nimplementation(libs.androidx.compose.material3)';

  const report = validateModuleBoundaries(input);

  assert.ok(report.errors.some((error) => error.includes(':core:designsystem must not depend on data/platform module :core:network')));
  assert.ok(report.errors.some((error) => error.includes(':core:network must not apply or depend on Jetpack Compose')));
  assert.ok(report.errors.some((error) => error.includes(':core:database must not apply or depend on Jetpack Compose')));
});

test('rejects project dependencies that are not declared in settings.gradle.kts', () => {
  const input = fixture();
  input.buildScripts[':feature:feed'] += '\nimplementation(project(":feature:missing"))';

  const report = validateModuleBoundaries(input);

  assert.ok(report.errors.some((error) => error.includes('depends on undeclared project :feature:missing')));
});

test('parser recognizes Gradle project dependencies in supported configurations', () => {
  assert.deepEqual(
    parseProjectDependencies('api(project(":core:model")); testImplementation(project(path = ":core:common"))'),
    [':core:model', ':core:common'],
  );
});
