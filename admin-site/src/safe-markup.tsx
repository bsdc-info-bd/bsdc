import { createElement, useMemo, type ReactNode } from 'react';
import { BILLBOARD_ALLOWED_MARKUP, hasUnsafeBillboardUrlCharacters } from './billboards';

const SAFE_CSS =
  /^(color|background-color|border-color|border-radius|font-size|font-weight|line-height|letter-spacing|text-align|text-decoration|margin|margin-top|margin-right|margin-bottom|margin-left|padding|padding-top|padding-right|padding-bottom|padding-left|width|max-width|display|gap)$/i;

/** HTML void elements: they take attributes only, never children. */
const VOID_MARKUP_TAGS = new Set(['img', 'br', 'hr']);

export function safeUrl(value: string, image = false): string | undefined {
  const clean = value.trim();
  if (!clean || hasUnsafeBillboardUrlCharacters(clean)) return undefined;
  if (!image && clean.startsWith('/') && !clean.startsWith('//')) return clean;
  return /^https:\/\//i.test(clean) ? clean : undefined;
}

function safeStyle(value: string): Record<string, string> | undefined {
  const declarations: Record<string, string> = {};
  for (const part of value.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const raw = part.slice(colon + 1).trim();
    if (!SAFE_CSS.test(property) || /url\s*\(|expression\s*\(|javascript\s*:|@import/i.test(raw))
      continue;
    if (!/^[a-z0-9 .%#(),-]+$/i.test(raw)) continue;
    const reactProperty = property.replace(/-([a-z])/g, (_, letter: string) =>
      letter.toUpperCase(),
    );
    declarations[reactProperty] = raw;
  }
  return Object.keys(declarations).length > 0 ? declarations : undefined;
}

/**
 * Create one allowlisted element.
 *
 * Void elements (`img`, `br`, `hr`) must never receive `children`: React throws
 * "img is a void element tag and must neither have `children` nor use
 * `dangerouslySetInnerHTML`" (minified error #137) even when the children are
 * only an empty array, because an empty array is still a non-null `children`
 * prop. Non-void elements get children only when the subtree produced at least
 * one node, for the same reason.
 */
export function safeElement(
  tag: string,
  props: Record<string, unknown>,
  children: readonly ReactNode[],
): ReactNode {
  if (!BILLBOARD_ALLOWED_MARKUP.has(tag)) return children.length > 0 ? <>{children}</> : null;
  if (VOID_MARKUP_TAGS.has(tag) || children.length === 0) return createElement(tag, props);
  return createElement(tag, props, children);
}

/** Render an allowlisted subset as React nodes; no author HTML is injected. */
export function SafeMarkup({ html }: { html: string }): ReactNode {
  const root = useMemo(() => {
    if (typeof DOMParser === 'undefined' || !html) return null;
    return new DOMParser().parseFromString(html, 'text/html').body;
  }, [html]);
  if (!root) return null;

  const render = (node: ChildNode, key: string): ReactNode => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (
      ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta'].includes(
        tag,
      )
    )
      return null;
    const children = [...element.childNodes]
      .map((child, index) => render(child, `${key}-${index}`))
      .filter((child): child is ReactNode => child !== null);
    const props: Record<string, unknown> = { key };
    if (tag === 'a') {
      const href = safeUrl(element.getAttribute('href') ?? '');
      if (href)
        Object.assign(props, {
          href,
          target: href.startsWith('/') ? undefined : '_blank',
          rel: 'nofollow noopener noreferrer',
        });
    }
    if (tag === 'img') {
      const src = safeUrl(element.getAttribute('src') ?? '', true);
      if (src)
        Object.assign(props, { src, alt: element.getAttribute('alt') ?? '', loading: 'lazy' });
    }
    const style = safeStyle(element.getAttribute('style') ?? '');
    if (style) props.style = style;
    return safeElement(tag, props, children);
  };
  return <>{[...root.childNodes].map((node, index) => render(node, `markup-${index}`))}</>;
}
