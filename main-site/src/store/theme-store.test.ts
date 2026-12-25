import { beforeEach, describe, expect, it } from 'vitest';
import { resolveTheme, THEME_STORAGE_KEY, useThemeStore } from './theme-store';

describe('theme store', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useThemeStore.getState().setPreference('light');
  });

  it('normalizes every legacy preference to the fixed light theme', () => {
    expect(resolveTheme('dark')).toBe('light');
    expect(resolveTheme('high-contrast')).toBe('light');
    expect(resolveTheme('system')).toBe('light');
    expect(resolveTheme('light')).toBe('light');
  });

  it('normalizes a legacy saved preference and updates the document', () => {
    useThemeStore.getState().setPreference('dark');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
  });

  it('never toggles into a dark or high-contrast theme', () => {
    useThemeStore.getState().toggle();
    expect(useThemeStore.getState().resolved).toBe('light');
    useThemeStore.getState().toggle();
    expect(useThemeStore.getState().resolved).toBe('light');
  });
});
