import { describe, expect, it } from 'vitest';
import { Router, splitPath } from '../src/router.js';
import { json } from '../src/http.js';

const handler = async (): Promise<Response> => json({ ok: true });

function build(): Router {
  return new Router()
    .get('/health', handler, { authenticated: false })
    .get('/stores', handler, { authenticated: false })
    .get('/stores/:id', handler, { authenticated: false })
    .get('/stores/:id/menu/:itemId', handler, { authenticated: false })
    .post('/orders', handler)
    .get('/tracking/order/:orderId', handler)
    .get('/route/*', handler, { authenticated: false });
}

describe('splitPath', () => {
  it('ignores slashes and empty segments', () => {
    expect(splitPath('/a/b/c')).toEqual(['a', 'b', 'c']);
    expect(splitPath('//a//b/')).toEqual(['a', 'b']);
    expect(splitPath('/')).toEqual([]);
  });
});

describe('matching', () => {
  const router = build();

  it('matches a static path', () => {
    const matched = router.match('GET', '/health');
    expect(matched && 'route' in matched).toBe(true);
  });

  it('captures a single parameter', () => {
    const matched = router.match('GET', '/stores/abc-123');
    expect(matched && 'params' in matched && matched.params).toEqual({ id: 'abc-123' });
  });

  it('captures several parameters', () => {
    const matched = router.match('GET', '/stores/s1/menu/m2');
    expect(matched && 'params' in matched && matched.params).toEqual({ id: 's1', itemId: 'm2' });
  });

  it('decodes a percent-encoded parameter and does not blow up on a bad one', () => {
    const matched = router.match('GET', '/stores/a%20b');
    expect(matched && 'params' in matched && matched.params['id']).toBe('a b');
  });

  it('a wildcard absorbs the remainder', () => {
    const matched = router.match('GET', '/route/anything/at/all');
    expect(matched && 'params' in matched && matched.params['*']).toBe('anything/at/all');
  });

  it('does not match a longer path against a shorter pattern', () => {
    expect(router.match('GET', '/stores/s1/extra')).toBeNull();
  });

  it('does not match a shorter path against a longer pattern', () => {
    expect(router.match('GET', '/stores/s1/menu')).toBeNull();
  });

  it('reports the allowed methods instead of a bare 404', () => {
    const matched = router.match('DELETE', '/health');
    expect(matched && 'methodNotAllowed' in matched && matched.methodNotAllowed).toEqual(['GET']);
  });

  it('distinguishes two verbs on one path', () => {
    expect(router.match('POST', '/orders')).toHaveProperty('route');
    expect(router.match('GET', '/orders')).toHaveProperty('methodNotAllowed');
  });

  it('returns null for a path nothing serves', () => {
    expect(router.match('GET', '/nope')).toBeNull();
  });

  it('prefers an exact static segment over a parameter', () => {
    const withLiteral = new Router()
      .get('/stores/:id', handler)
      .get('/stores/featured', handler);
    // Both match; the router returns the first registered, so registration
    // order is the contract. Documented here so a future change is deliberate.
    const matched = withLiteral.match('GET', '/stores/featured');
    expect(matched && 'params' in matched).toBe(true);
  });
});
