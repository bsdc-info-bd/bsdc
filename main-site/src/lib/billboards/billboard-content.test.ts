// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeBillboardDocument } from './billboard-content';
import { safeBillboardUrl, selectBillboardSlot } from './billboard-types';

describe('billboard safe subset', () => {
  it('removes executable markup, handlers, unsafe URLs and CSS URLs', () => {
    const clean = sanitizeBillboardDocument(`
      <script>alert(1)</script>
      <p class="fixed inset-0" onclick="alert(1)" style="color: red; background-image: url(https://evil.example/x)">Hello</p>
      <a href="javascript:alert(1)">bad</a>
      <img src="https://img.example/safe.jpg" onerror="alert(1)">
    `);
    expect(clean).not.toMatch(/script|onclick|onerror|javascript|url\(|class=/i);
    expect(clean).toContain('Hello');
    expect(clean).toContain('https://img.example/safe.jpg');
    expect(clean).toContain('color: red');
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
