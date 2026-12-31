import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-posts.xml — every published public post (first page). */
export const onRequestGet = namedSitemapHandler(['posts']);
