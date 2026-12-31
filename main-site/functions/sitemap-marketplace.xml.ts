import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-marketplace.xml — active marketplace products and shops. */
export const onRequestGet = namedSitemapHandler(['marketproducts', 'shops']);
