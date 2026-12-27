import createDomPurify from 'dompurify';
import { hasUnsafeBillboardUrlCharacters } from './billboard-types';

const ALLOWED_TAGS = [
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'code',
  'pre',
  'span',
  'div',
  'h2',
  'h3',
  'h4',
  'img',
];
const ALLOWED_ATTR = ['href', 'title', 'alt', 'src', 'target', 'rel', 'style'];

/** Only layout-safe declarations are retained. No URL, expression, import, or remote fetch. */
const SAFE_CSS_PROPERTIES = new Set([
  'color',
  'background-color',
  'border-color',
  'border-radius',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'width',
  'max-width',
  'display',
  'gap',
]);
const SAFE_CSS_VALUE = /^(?:#[0-9a-f]{3,8}|[a-z0-9 .%#(),-]+)$/i;

function safeCss(value: string): string {
  return value
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .map((declaration) => {
      const separator = declaration.indexOf(':');
      if (separator < 1) return '';
      const property = declaration.slice(0, separator).trim().toLowerCase();
      const rawValue = declaration.slice(separator + 1).trim();
      if (!SAFE_CSS_PROPERTIES.has(property) || !SAFE_CSS_VALUE.test(rawValue)) return '';
      if (
        /url\s*\(|expression\s*\(|javascript\s*:|@import|behavior\s*:|-moz-binding/i.test(rawValue)
      )
        return '';
      return `${property}: ${rawValue}`;
    })
    .filter(Boolean)
    .join('; ');
}

/**
 * Billboard HTML is a small authoring subset, not arbitrary member markup.
 * Scripts, frames, event handlers, unsafe links/images and CSS URLs are removed
 * both by DOMPurify and by an explicit attribute policy.
 */
export function sanitizeBillboardHtml(html: string): string {
  if (typeof window === 'undefined') return '';
  const purifier = createDomPurify(window);
  return purifier.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
  });
}

/** A final DOM pass keeps sanitisation independent of DOMPurify's defaults. */
export function sanitizeBillboardDocument(html: string): string {
  const clean = sanitizeBillboardHtml(html);
  if (typeof document === 'undefined' || clean.length === 0) return clean;
  const template = document.createElement('template');
  template.innerHTML = clean;
  template.content.querySelectorAll('*').forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || name === 'class') element.removeAttribute(attribute.name);
      if (name === 'style') {
        const value = safeCss(attribute.value);
        if (value) element.setAttribute('style', value);
        else element.removeAttribute('style');
      }
      if (name === 'href' || name === 'src') {
        const value = attribute.value.trim();
        const allowed =
          name === 'href'
            ? (value.startsWith('/') && !value.startsWith('//')) || /^https:\/\//i.test(value)
            : /^https:\/\//i.test(value);
        if (!allowed || hasUnsafeBillboardUrlCharacters(value))
          element.removeAttribute(attribute.name);
      }
    }
    if (element.tagName === 'A') {
      element.setAttribute('rel', 'nofollow noopener noreferrer');
      if (/^https:\/\//i.test(element.getAttribute('href') ?? ''))
        element.setAttribute('target', '_blank');
    }
    if (element.tagName === 'IMG') {
      element.setAttribute('loading', 'lazy');
      element.setAttribute('decoding', 'async');
    }
  });
  return template.innerHTML;
}
