/**
 * The routing table, on its own.
 *
 * No Worker, no fetch: what a path resolves to, under which domain, with which
 * query string. The near-miss cases are the ones worth having — `/orders` capturing
 * `/orders-archive` is the bug a prefix table invites, and it is invisible until it
 * happens in production on a path nobody tested.
 */
import { describe, expect, it } from 'vitest';
import { GATEWAY_ROUTES, WORKER_ORIGINS } from '@undal/shared-config';
import { originFor, parseOverrides, resolveTarget, withApiVersion } from '../src/services/gateway.js';

describe('resolveTarget', () => {
  it('routes each prefix to the Worker the table names', () => {
    for (const route of GATEWAY_ROUTES) {
      const found = resolveTarget('GET', route.prefix, '');
      expect(found?.worker, route.prefix).toBe(route.target);
    }
  });

  it('matches on whole segments, so a neighbour is not captured', () => {
    expect(resolveTarget('GET', '/v1/orders-archive', '')).toBeNull();
    expect(resolveTarget('GET', '/v1/orders/9f2c', '')).not.toBeNull();
    expect(resolveTarget('GET', '/v1/orders', '')?.worker).toBe('core');
  });

  it('does not route a bare prefix or an unknown path', () => {
    expect(resolveTarget('GET', '/v1', '')).toBeNull();
    expect(resolveTarget('GET', '/', '')).toBeNull();
    expect(resolveTarget('GET', '/store/abc', '')).toBeNull();
  });

  it('carries the query string across, because dropping it asks a different question', () => {
    const found = resolveTarget('GET', '/v1/vendor/orders', '?status=ready&page=2');
    expect(found?.path).toBe('/v1/vendor/orders?status=ready&page=2');
    expect(`${found?.origin}${found?.path}`).toBe(
      'https://core.api.undal.bsdc.info.bd/v1/vendor/orders?status=ready&page=2',
    );
  });

  it('sends admin and vendor paths to different Workers despite the shared prefix', () => {
    expect(resolveTarget('GET', '/v1/admin/invoices', '')?.worker).toBe('admin');
    expect(resolveTarget('GET', '/v1/vendor/stores', '')?.worker).toBe('core');
  });
});

describe('originFor', () => {
  it('uses the built-in origin when nothing is configured', () => {
    expect(originFor('core', undefined, {})).toBe(WORKER_ORIGINS.core);
    expect(originFor('core', '', {})).toBe(WORKER_ORIGINS.core);
  });

  it('rewrites the host for the domain switch and keeps the api.undal shape', () => {
    expect(originFor('core', 'example.com', {})).toBe('https://core.api.undal.example.com');
    expect(originFor('hybridCore', 'example.com', {})).toBe(
      'https://hybrid-core.api.undal.example.com',
    );
  });

  it('prefers an explicit override over the domain switch', () => {
    expect(originFor('core', 'example.com', { core: 'https://core.staging.test' })).toBe(
      'https://core.staging.test',
    );
  });
});

describe('parseOverrides', () => {
  it('accepts an empty value as "no overrides"', () => {
    expect(parseOverrides('')).toEqual({ overrides: {}, problem: null });
    expect(parseOverrides(undefined)).toEqual({ overrides: {}, problem: null });
  });

  it('refuses a worker that does not exist, rather than silently ignoring it', () => {
    const { overrides, problem } = parseOverrides('{"nope":"https://x.test"}');
    expect(overrides).toEqual({});
    expect(problem).toContain('unknown worker');
  });

  it('refuses a non-https origin', () => {
    expect(parseOverrides('{"core":"http://x.test"}').problem).toContain('non-https');
    expect(parseOverrides('{"core":"https://x.test/path"}').problem).toContain('non-https');
  });

  it('refuses malformed JSON and an array', () => {
    expect(parseOverrides('{').problem).toContain('not valid JSON');
    expect(parseOverrides('[]').problem).toContain('must be an object');
  });

  it('strips a trailing slash so a joined URL never doubles it', () => {
    expect(parseOverrides('{"core":"https://x.test/"}').overrides.core).toBe('https://x.test');
  });
});

describe('withApiVersion', () => {
  it('adds the prefix once and never strips one', () => {
    expect(withApiVersion('/orders', 'v1')).toBe('/v1/orders');
    expect(withApiVersion('/v1/orders', 'v1')).toBe('/v1/orders');
    expect(withApiVersion('/v1', 'v1')).toBe('/v1');
    expect(withApiVersion('orders', 'v1')).toBe('/v1/orders');
  });

  it('does not mistake a near-prefix for the version', () => {
    expect(withApiVersion('/v10/orders', 'v1')).toBe('/v1/v10/orders');
  });
});
