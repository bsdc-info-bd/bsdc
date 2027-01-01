import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as I18nModule from 'react-i18next';
import { readScreenErrors, resetScreenErrorsForTests } from '@/lib/site/error-ledger';
import { ModuleErrorBoundary } from './ModuleErrorBoundary';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  };
});

function Boom(): never {
  throw new Error('creative exploded');
}

afterEach(() => {
  resetScreenErrorsForTests();
  vi.restoreAllMocks();
});

describe('ModuleErrorBoundary', () => {
  it('renders children when nothing throws', () => {
    render(
      <ModuleErrorBoundary moduleName="billboard">
        <p>Healthy module</p>
      </ModuleErrorBoundary>,
    );
    expect(screen.getByText('Healthy module')).toBeTruthy();
  });

  it('stands in the provided fallback when the module throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ModuleErrorBoundary moduleName="billboard" fallback={<p>House unit</p>}>
        <Boom />
      </ModuleErrorBoundary>,
    );
    expect(screen.getByText('House unit')).toBeTruthy();
  });

  it('shows the compact retry notice by default and records the failure', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ModuleErrorBoundary moduleName="ad-slot">
        <Boom />
      </ModuleErrorBoundary>,
    );
    expect(screen.getByText('errors.moduleBody')).toBeTruthy();
    expect(screen.getByText('common.retry')).toBeTruthy();
    const recorded = readScreenErrors().map((entry) => entry.path);
    expect(recorded).toContain('module:ad-slot');
  });
});
