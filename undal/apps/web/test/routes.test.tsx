import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { parseHTML } from 'linkedom';
import { App } from '../src/App';
import { routeFor, languagePath, storePath } from '../src/lib/routes';

const id = '12345678-1234-1234-1234-123456789abc';
describe('routes and prerendered content', () => {
  it('identifies locale and valid store paths without treating unknown routes as home', () => {
    expect(routeFor('/')).toEqual({ page: 'home', locale: 'bn' });
    expect(routeFor('/en/')).toEqual({ page: 'home', locale: 'en' });
    expect(routeFor(`/en/store/${id}/`)).toEqual({ page: 'store', locale: 'en', id });
    expect(languagePath(routeFor(`/en/store/${id}/`))).toBe(`/store/${id}/`);
    expect(routeFor('/store/not-a-uuid/').page).toBe('notFound');
    expect(routeFor('/arbitrary/').page).toBe('notFound');
    expect(() => storePath('en', '../wallet')).toThrow();
  });
  it.each(['/','/en/','/store/','/en/store/'])('renders a nonempty main for %s', (path) => {
    const { document } = parseHTML(`<div id="root">${renderToString(<App path={path} />)}</div>`);
    expect(document.querySelector('#root main')).not.toBeNull();
    expect(document.querySelector('#root main')?.textContent?.trim().length).toBeGreaterThan(15);
  });
  it('includes real page text in each language before JavaScript runs', () => {
    expect(renderToString(<App path="/" />)).toContain('প্রিয় স্বাদ');
    expect(renderToString(<App path="/en/" />)).toContain('A little closer');
  });
});
