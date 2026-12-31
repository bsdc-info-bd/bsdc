import { namedSitemapHandler } from './_lib/sitemap';

/** /sitemap-jobs.xml — open jobs and freelance gigs (first page). */
export const onRequestGet = namedSitemapHandler(['jobs', 'gigs']);
