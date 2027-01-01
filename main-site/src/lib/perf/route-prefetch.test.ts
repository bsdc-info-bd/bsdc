import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  createRoutePrefetcher,
  prefetchAllowed,
  prefetchKeyFor,
  prefetchPrimaryRoutes,
  ROUTE_LOADERS,
  type PrefetchConnection,
} from './route-prefetch';

function fakeLoaders() {
  const calls: string[] = [];
  const loaders: Record<string, () => Promise<unknown>> = {};
  for (const key of Object.keys(ROUTE_LOADERS)) {
    loaders[key] = () => {
      calls.push(key);
      return Promise.resolve({});
    };
  }
  return { loaders, calls };
}

describe('prefetchKeyFor (which chunk a pathname warms)', () => {
  it('resolves exact static paths', () => {
    expect(prefetchKeyFor('/jobs')).toBe('/jobs');
    expect(prefetchKeyFor('/')).toBe('/');
    expect(prefetchKeyFor('/marketplace?sort=new')).toBe('/marketplace');
  });

  it('prefers specific patterns over the generic handle', () => {
    expect(prefetchKeyFor('/jobs/senior-dev')).toBe('/jobs/:slug');
    expect(prefetchKeyFor('/tag/react')).toBe('/tag/:slug');
    expect(prefetchKeyFor('/marketplace/product/abc-123')).toBe('/marketplace/product/:id');
  });

  it('falls back to the profile handle for single segments', () => {
    expect(prefetchKeyFor('/some-developer')).toBe('/:handle');
    expect(prefetchKeyFor('/u/uid-123')).toBe('/u/:uid');
  });

  it('returns null for unregistered deep paths', () => {
    expect(prefetchKeyFor('/settings/account')).toBeNull();
    expect(prefetchKeyFor('/jobs/a/b/c')).toBeNull();
    expect(prefetchKeyFor('')).toBeNull();
  });
});

describe('prefetchAllowed (spending discipline)', () => {
  const saveData: PrefetchConnection = { saveData: true };
  const slow: PrefetchConnection = { effectiveType: '2g' };
  const fast: PrefetchConnection = { effectiveType: '4g' };

  it('blocks everything under Save-Data', () => {
    expect(prefetchAllowed('intent', saveData)).toBe(false);
    expect(prefetchAllowed('idle', saveData)).toBe(false);
  });

  it('blocks idle warmth on 2g but allows strong intent signals', () => {
    expect(prefetchAllowed('idle', slow)).toBe(false);
    expect(prefetchAllowed('intent', slow)).toBe(true);
  });

  it('allows both on a fast connection or when unknown', () => {
    expect(prefetchAllowed('idle', fast)).toBe(true);
    expect(prefetchAllowed('idle', null)).toBe(true);
    expect(prefetchAllowed('intent', undefined)).toBe(true);
  });
});

describe('createRoutePrefetcher', () => {
  it('starts each chunk once and reports it warm', () => {
    const { loaders, calls } = fakeLoaders();
    const prefetcher = createRoutePrefetcher(loaders, () => ({ effectiveType: '4g' }));
    expect(prefetcher.prefetch('/jobs')).toBe(true);
    expect(prefetcher.prefetch('/jobs')).toBe(true);
    expect(prefetcher.prefetch('/jobs/other-post')).toBe(true);
    expect(calls).toEqual(['/jobs', '/jobs/:slug']);
    expect(prefetcher.has('/jobs/late-role')).toBe(true);
  });

  it('un-warms a failed chunk so a real navigation retries it', async () => {
    const loaders = {
      '/jobs': () => Promise.reject(new Error('chunk 404')),
    };
    const prefetcher = createRoutePrefetcher(loaders, () => null);
    expect(prefetcher.prefetch('/jobs')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prefetcher.has('/jobs')).toBe(false);
  });

  it('does not spend data when the connection forbids it', () => {
    const { loaders, calls } = fakeLoaders();
    const prefetcher = createRoutePrefetcher(loaders, () => ({ saveData: true }));
    expect(prefetcher.prefetch('/jobs')).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('prefetchPrimaryRoutes (idle warmth)', () => {
  it('warms the primary set minus the current page, sequentially', async () => {
    const { loaders, calls } = fakeLoaders();
    const prefetcher = createRoutePrefetcher(loaders, () => ({ effectiveType: '4g' }));
    const holder: { callback: (() => void) | null } = { callback: null };
    const cancel = prefetchPrimaryRoutes(
      '/jobs',
      {
        schedule(callback) {
          holder.callback = callback;
          return () => undefined;
        },
      },
      loaders,
      prefetcher,
    );
    holder.callback?.();
    await vi.waitFor(() => {
      expect(calls.length).toBeGreaterThan(3);
    });
    cancel();
    expect(calls).not.toContain('/jobs');
    expect(calls[0]).toBe('/marketplace');
    expect(new Set(calls).size).toBe(calls.length);
  });
});

describe('registry parity with the router', () => {
  it('every prefetcher loader is a lazy import App.tsx already declares', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const appSource = readFileSync(resolve(here, '../../App.tsx'), 'utf8');
    const prefetchSource = readFileSync(resolve(here, 'route-prefetch.ts'), 'utf8');
    const specifiers = [...prefetchSource.matchAll(/import\(['"]([^'"]+)['"]\)/g)].map(
      (match) => match[1] as string,
    );
    expect(specifiers.length).toBe(Object.keys(ROUTE_LOADERS).length);
    for (const specifier of specifiers) {
      // The router must name the same specifier so Vite serves one shared
      // chunk for the prefetched module and the lazy route, not two.
      expect(appSource, specifier).toContain(specifier);
    }
  });
});
