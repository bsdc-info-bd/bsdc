import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-tips.xml — every published AI tip (first page). */
export const onRequestGet = namedSitemapHandler(['tips']);
