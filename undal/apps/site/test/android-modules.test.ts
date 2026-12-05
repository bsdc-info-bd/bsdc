/**
 * The module graph, tested where Gradle cannot be.
 *
 * Gradle enforces the layering at compile time on a machine with a JDK. There is no JDK in
 * this sandbox, so for the length of a response the arrows can point the wrong way and
 * nothing says a word — and the way they break is quiet (an `okhttp` line added to `:ui`,
 * a `android.util.Log` in a money formatter). These tests pin both directions: that the
 * real tree is clean, and that each rule would fire if it were not.
 */
import { describe, expect, it } from 'vitest';
import {
  LAYERS,
  audit,
  cycle,
  declaredModules,
  imports,
  moduleDependencies,
} from '../../../scripts/audit-android-modules.mjs';

describe('the Android module graph', () => {
  it('declares the four modules the layering describes', () => {
    expect(declaredModules()).toEqual(['core', 'data', 'ui', 'app']);
    expect(LAYERS.map((layer) => layer.module)).toEqual(['core', 'data', 'ui', 'app']);
  });

  it('points every arrow one way', () => {
    expect(cycle(LAYERS)).toBeNull();
  });

  it('checks the built tree: no layer imports a layer above it', () => {
    expect(audit()).toEqual([]);
  });

  it('declares only the module dependencies each layer may have', () => {
    expect(moduleDependencies('core')).toEqual([]);
    expect(moduleDependencies('data')).toEqual(['core']);
    expect(moduleDependencies('ui')).toEqual(['core']);
    expect(moduleDependencies('app')).toEqual(['core', 'data', 'ui']);
  });

  it('would catch :core reaching for Android', () => {
    const rule = LAYERS[0]?.forbidden.find((entry) => entry.pattern.test('android.util.Log'));
    expect(rule?.why).toContain('pure Kotlin');
  });

  it('would catch :ui reaching for the network client', () => {
    const ui = LAYERS.find((layer) => layer.module === 'ui')!;
    expect(ui.forbidden.some((entry) => entry.pattern.test('okhttp3.OkHttpClient'))).toBe(true);
    expect(ui.forbidden.some((entry) => entry.pattern.test('bd.info.undal.app.net.ApiClient'))).toBe(
      true,
    );
  });

  it('reads imports and not prose about imports', () => {
    const source = [
      'package a',
      '// import okhttp3.OkHttpClient — this is a comment, and it is not a dependency',
      'import bd.info.undal.app.core.Money',
    ].join('\n');
    expect(imports(source)).toEqual(['bd.info.undal.app.core.Money']);
  });

  it('refuses a layering with a cycle', () => {
    expect(
      cycle([
        { module: 'core', may: ['ui'] },
        { module: 'ui', may: ['core'] },
      ]),
    ).toContain('may not depend on');
  });
});
