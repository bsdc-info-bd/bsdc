import { render, screen } from '@testing-library/react';
import { MemoryRouter, type useRouteError } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as I18nModule from 'react-i18next';
import type * as ChunkRecovery from '@/lib/site/chunk-recovery';
import { readScreenErrors, resetScreenErrorsForTests } from '@/lib/site/error-ledger';
import {
  markSoftRetry,
  resetSoftRecoveryForTests,
  shouldSoftRetry,
} from '@/lib/site/soft-recovery';

const state: { error: unknown; recover: ReturnType<typeof vi.fn> } = vi.hoisted(() => ({
  error: null,
  recover: vi.fn(),
}));

type RouterModule = { useRouteError: typeof useRouteError };

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<RouterModule>();
  return { ...actual, useRouteError: () => state.error };
});
vi.mock('@/lib/site/chunk-recovery', async (importOriginal) => {
  const actual = await importOriginal<typeof ChunkRecovery>();
  return { ...actual, recoverFromStaleBuild: state.recover };
});
vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  };
});

const { default: RouteErrorBoundary } = await import('./RouteErrorBoundary');

function show(error: unknown) {
  state.error = error;
  return render(
    <MemoryRouter>
      <RouteErrorBoundary />
    </MemoryRouter>,
  );
}

/**
 * The error screen is the last resort. It used to be the *first* thing a
 * visitor saw after a deploy — this checks the cases stay apart, because
 * reporting "your saved work is fine, just reload" for a real bug would be
 * worse than reporting the bug. A genuine failure retries itself exactly once
 * (soft recovery), then reports with manual controls; a stale build recovers
 * through the chunk-recovery path instead.
 */
describe('RouteErrorBoundary', () => {
  beforeEach(() => {
    state.recover.mockClear();
    resetSoftRecoveryForTests();
    resetScreenErrorsForTests();
  });

  it('explains a stale build and recovers instead of blaming the page', () => {
    show(new TypeError('Failed to fetch dynamically imported module: /assets/AboutPage-x.js'));
    expect(screen.getByText('errors.staleBuildTitle')).toBeTruthy();
    expect(screen.getByText('errors.staleBuildBody')).toBeTruthy();
    expect(state.recover).toHaveBeenCalledTimes(1);
  });

  it('auto-retries a genuine failure once and records the attempt', () => {
    show(new Error('Rendered more hooks than during the previous render'));
    expect(screen.getByText('errors.autoRetry')).toBeTruthy();
    // The ledger is written before the retry fires, so a second failure can
    // never loop: it lands on the manual report instead.
    expect(shouldSoftRetry('/')).toBe(false);
    expect(state.recover).not.toHaveBeenCalled();
  });

  it('reports a genuine page failure once the automatic retry was spent', () => {
    markSoftRetry('/', Date.now());
    show(new Error('Rendered more hooks than during the previous render'));
    expect(screen.getByText('errors.boundaryTitle')).toBeTruthy();
    expect(screen.getByText('errors.boundaryBody')).toBeTruthy();
    expect(state.recover).not.toHaveBeenCalled();
  });

  it('actually records the error the screen says it recorded', () => {
    markSoftRetry('/', Date.now());
    show(new Error('the exact failure'));
    const records = readScreenErrors();
    expect(records.length).toBe(1);
    expect(records[0]?.path).toBe('/');
    expect(records[0]?.message).toBe('the exact failure');
    expect(window.BSDC_LAST_ROUTE_ERROR?.message).toBe('the exact failure');
  });

  it('always offers a way back to the home page', () => {
    markSoftRetry('/', Date.now());
    show(new Error('anything'));
    expect(screen.getByText('common.backHome').closest('a')?.getAttribute('href')).toBe('/');
    expect(screen.getByText('common.retry')).toBeTruthy();
  });
});
