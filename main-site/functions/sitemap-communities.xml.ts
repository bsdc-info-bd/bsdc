import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-communities.xml — public groups and open-source projects. */
export const onRequestGet = namedSitemapHandler(['groups', 'projects']);
