import { hasUnsafeBillboardUrlCharacters } from './billboards';

/**
 * Preview URL gate for the two structured URL fields (image and CTA). Billboard
 * body markup is trusted staff creative and is rendered raw, but these fields
 * are interpolated into templates, so they keep the same contract the readers
 * apply (`safeBillboardUrl` / `safeBillboardImage` on the main site): any
 * HTTPS URL, or a root-relative path for the CTA only.
 */
export function safeUrl(value: string, image = false): string | undefined {
  const clean = value.trim();
  if (!clean || hasUnsafeBillboardUrlCharacters(clean)) return undefined;
  if (!image && clean.startsWith('/') && !clean.startsWith('//')) return clean;
  return /^https:\/\//i.test(clean) ? clean : undefined;
}
