// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { activateBillboardScripts, prepareTrustedBillboardHtml } from './billboard-content';
import { safeBillboardUrl, selectBillboardSlot } from './billboard-types';

describe('trusted billboard creative', () => {
  it('presents staff-authored scripts, styles, frames, svg and handlers as written', () => {
    // @vitest-environment jsdom
    const raw = `
      <style>.bb{color:#0a7f4f}</style>
      <svg viewBox="0 0 10 10"><circle r="4"></circle></svg>
      <button onclick="alert(1)">Join</button>
      <script src="https://widget.example/embed.js"></script>
      <iframe src="https://www.youtube.com/embed/x"></iframe>
    `;
    const prepared = prepareTrustedBillboardHtml(raw);
    expect(prepared).toContain('<style>');
    expect(prepared).toContain('<svg');
    expect(prepared).toContain('onclick="alert(1)"');
    expect(prepared).toContain('<script src="https://widget.example/embed.js">');
    expect(prepared).toContain('<iframe');
  });

  it('removes <base> so creative cannot rewrite page-relative URLs', () => {
    expect(
      prepareTrustedBillboardHtml('<base href="https://evil.example/"><p>hi</p>'),
    ).not.toContain('<base');
    expect(prepareTrustedBillboardHtml('<p>plain</p>')).toContain('plain');
  });

  it('replaces inert innerHTML scripts with live, marked nodes exactly once', () => {
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.innerHTML =
      '<div><script>window.__bbRuns = (window.__bbRuns ?? 0) + 1;</script></div>';
    // innerHTML-inserted scripts are inert: jsdom (like every browser) has not
    // executed the node the serializer wrote.
    expect(container.querySelectorAll('script[data-bsdc-script-activated]')).toHaveLength(0);
    activateBillboardScripts(container);
    // Each inert node became exactly one live, marked node (which the browser
    // then fetches/executes per the HTML script-processing model).
    const live = container.querySelectorAll('script[data-bsdc-script-activated="true"]');
    expect(live).toHaveLength(1);
    expect(live[0]?.textContent).toContain('__bbRuns');
    // A React re-render re-runs the activation effect over the same nodes:
    // no duplicates are ever created.
    activateBillboardScripts(container);
    expect(container.querySelectorAll('script')).toHaveLength(1);
  });

  it('keeps safe local and HTTPS destinations only', () => {
    expect(safeBillboardUrl('/p/example')).toBe('/p/example');
    expect(safeBillboardUrl('https://example.com/path')).toContain('https://example.com/path');
    expect(safeBillboardUrl('javascript:alert(1)')).toBeNull();
    expect(safeBillboardUrl('//evil.example/path')).toBeNull();
    expect(safeBillboardUrl('/')).toBe('/');
    expect(safeBillboardUrl('/p\\evil')).toBeNull();
    expect(safeBillboardUrl('/p\nnext')).toBeNull();
  });

  it('selects the next eligible slot after a remembered dismissal', () => {
    const items = [{ id: 'first' }, { id: 'second' }, { id: 'third' }];
    expect(selectBillboardSlot(items, 0, new Set(['first']))?.id).toBe('second');
    expect(selectBillboardSlot(items, 1, new Set(['first']))?.id).toBe('third');
    expect(selectBillboardSlot(items, 2, new Set(['first']))).toBeNull();
  });
});
