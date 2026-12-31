import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-profiles.xml — every public, discoverable developer profile. */
export const onRequestGet = namedSitemapHandler(['profiles']);
