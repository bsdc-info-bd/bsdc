import { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { safeElement } from './safe-markup';

describe('safeElement', () => {
  it('never hands children to a void element, even an empty array', () => {
    // React throws "img is a self-closing/void element tag and must neither
    // have `children` nor use `dangerouslySetInnerHTML`" (minified error #137
    // in the browser) for this exact pattern, because an empty array is still
    // a non-null children prop. The old SafeMarkup produced it for every
    // billboard body that contained an image.
    expect(() =>
      renderToStaticMarkup(createElement('img', { src: 'https://i.ibb.co/x/y.png' }, [])),
    ).toThrow();

    const element = safeElement('img', { src: 'https://i.ibb.co/x/y.png' }, []);
    expect(isValidElement(element)).toBe(true);
    expect((element as ReactElement).props.children).toBeUndefined();
    expect(renderToStaticMarkup(element as ReactElement)).toBe(
      '<img src="https://i.ibb.co/x/y.png"/>',
    );
  });

  it('never hands children to br or hr either', () => {
    for (const tag of ['br', 'hr']) {
      const element = safeElement(tag, {}, ['leftover']);
      expect(isValidElement(element)).toBe(true);
      expect((element as ReactElement).props.children).toBeUndefined();
    }
  });

  it('passes real children to container elements', () => {
    const element = safeElement('p', {}, ['Hello']);
    expect(isValidElement(element)).toBe(true);
    expect(renderToStaticMarkup(element as ReactElement)).toBe('<p>Hello</p>');
  });

  it('omits the children prop when a container has no visible children', () => {
    const element = safeElement('p', {}, []);
    expect(isValidElement(element)).toBe(true);
    expect((element as ReactElement).props.children).toBeUndefined();
    expect(renderToStaticMarkup(element as ReactElement)).toBe('<p></p>');
  });

  it('unwraps children of tags outside the allowlist', () => {
    const unwrapped = safeElement('table', {}, ['kept']);
    expect(isValidElement(unwrapped)).toBe(true);
    expect((unwrapped as ReactElement).props.children).toEqual(['kept']);
    expect(safeElement('table', {}, [])).toBeNull();
  });
});
