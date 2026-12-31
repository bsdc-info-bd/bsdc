/**
 * The shared edge SEO library.
 *
 * One implementation of the things an edge response needs and a browser
 * bundle must never carry: crawler / link-preview recognition, the
 * `?__seo_preview=1` debug switch, the sitewide Knowledge Graph nodes, the
 * per-entity JSON-LD builders for database-backed records, the dynamic OG
 * image URL, search-engine verification tags, and the IndexNow protocol.
 *
 * The client mirror of the pure builders lives in `src/lib/seo/engine.ts`;
 * `engine.test.ts` and `_lib/seo.test.ts` assert that both sides emit the
 * same shapes, so a crawler and a hydrated visitor cannot be told different
 * stories about the same URL.
 */
import { SITE, SOCIAL_URLS } from '../../src/lib/site';

/* -------------------------------------------------------------------------- */
/* Brand facts (single source of truth stays in src/lib/site.ts)              */
/* -------------------------------------------------------------------------- */

export const SITE_NAME = SITE.name;
export const SITE_TAGLINE = SITE.tagline.en;
export const HOME_TITLE = 'BSDC DEVELOPER COMMUNITY — Official Portal';
export const TWITTER_HANDLE = '@bsdcrrc';
export const PUBLISHER_NAME = SITE.parentOrganization;
export const CRUNCHBASE_URL = 'https://www.crunchbase.com/organization/rrc-development';
export const OWNER_SITE = SITE.owner.site;

export const KNOWS_ABOUT: readonly string[] = [
  'Software Engineering',
  'Web Development',
  'Mobile App Development',
  'Open Source Software',
  'Cloud Computing',
  'Artificial Intelligence',
  'Bangladesh Tech Ecosystem',
];

/** `sameAs` for the Organization entity: every verified official account. */
export const KNOWLEDGE_GRAPH_SAME_AS: readonly string[] = [
  ...new Set([
    ...SOCIAL_URLS,
    SITE.repository,
    SITE.altUrl,
    'https://github.com/bsdc-info-bd/bsdc',
    CRUNCHBASE_URL,
  ]),
];

export const ORGANIZATION_DESCRIPTION =
  'BSDC Developer Community — Bangladesh Software Development Community — is an open ' +
  'software development community platform based in Bangladesh and operated by RRC ' +
  'Development. It provides public posts and articles, developer profiles, groups and ' +
  'communities, events, jobs and freelance work, open-source projects, courses, and a ' +
  'marketplace for Bangladeshi and worldwide software developers.';

/* -------------------------------------------------------------------------- */
/* Small pure helpers (edge-local copies; no DOM, no bundler-only APIs)       */
/* -------------------------------------------------------------------------- */

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function clipText(text: string, limit: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= limit || limit < 2) return flat;
  const cut = flat.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  const body = space > limit / 2 ? cut.slice(0, space) : cut;
  return `${body.replace(/[\s,;:.-]+$/, '')}…`;
}

/** Drops empty values: an empty property in JSON-LD is a validation warning. */
export function pruneJsonLd(node: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      const cleaned: unknown[] = [];
      for (const entry of value) {
        if (entry === null || entry === undefined || entry === '') continue;
        if (typeof entry === 'object' && !Array.isArray(entry)) {
          const prunedItem = pruneJsonLd(entry as Record<string, unknown>);
          if (Object.keys(prunedItem).length > 0) cleaned.push(prunedItem);
        } else {
          cleaned.push(entry);
        }
      }
      if (cleaned.length === 0) continue;
      out[key] = cleaned;
      continue;
    }
    if (typeof value === 'object') {
      const nested = pruneJsonLd(value as Record<string, unknown>);
      if (Object.keys(nested).length === 0) continue;
      out[key] = nested;
      continue;
    }
    out[key] = value;
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Crawler & link-preview detection                                           */
/* -------------------------------------------------------------------------- */

export type BotCategory = 'search' | 'social' | 'preview' | 'human';

export interface BotMatch {
  readonly isBot: boolean;
  readonly category: BotCategory;
  /** The matched token, lower-cased — recorded in a response header. */
  readonly token: string;
}

const SEARCH_BOTS: readonly string[] = [
  'googlebot',
  'bingbot',
  'slurp',
  'duckduckbot',
  'baiduspider',
  'yandexbot',
  'applebot',
  'petalbot',
  'semrushbot',
  'ahrefsbot',
  'mj12bot',
  'dotbot',
  'blexbot',
  'meta-externalagent',
];

const SOCIAL_BOTS: readonly string[] = [
  'facebot',
  'facebookexternalhit',
  'twitterbot',
  'linkedinbot',
  'whatsapp',
  'discordbot',
  'slackbot',
  'telegrambot',
  'kakaotalk',
  'line',
  'pinterest',
  'redditbot',
  'vkshare',
];

const PREVIEW_BOTS: readonly string[] = [
  'googleother',
  'google-read-aloud',
  'apis-google',
  'embedly',
  'quora link preview',
  'showyoubot',
  'outbrain',
  'w3c_validator',
  'baidubot',
  'yandex',
];

/**
 * Classifies a User-Agent. The middleware rewrites record pages for every
 * reader (a human without JavaScript gets the same crawlable shell), but the
 * category is still recorded — it is what makes `?__seo_preview=1` comparable
 * to a real Googlebot fetch, and it keeps crawler traffic observable in logs.
 */
export function detectBot(userAgent: string | null | undefined): BotMatch {
  const ua = (userAgent ?? '').toLowerCase();
  if (ua === '') return { isBot: false, category: 'human', token: '' };
  for (const token of SEARCH_BOTS) {
    if (ua.includes(token)) return { isBot: true, category: 'search', token };
  }
  for (const token of SOCIAL_BOTS) {
    if (ua.includes(token)) return { isBot: true, category: 'social', token };
  }
  for (const token of PREVIEW_BOTS) {
    if (ua.includes(token)) return { isBot: true, category: 'preview', token };
  }
  return { isBot: false, category: 'human', token: '' };
}

export const SEO_PREVIEW_PARAM = '__seo_preview';

/** `?__seo_preview=1` forces the crawler view for instant verification. */
export function isSeoPreviewRequest(url: URL): boolean {
  return url.searchParams.get(SEO_PREVIEW_PARAM) === '1';
}

/* -------------------------------------------------------------------------- */
/* Knowledge Graph sitewide nodes                                             */
/* -------------------------------------------------------------------------- */

export function organizationNode(origin: string): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  return pruneJsonLd({
    '@type': 'Organization',
    '@id': `${base}/#organization`,
    name: SITE_NAME,
    alternateName: [SITE.shortName, SITE.fullName, 'BSDC Dev Community'],
    legalName: SITE.fullName,
    url: `${base}/`,
    logo: {
      '@type': 'ImageObject',
      '@id': `${base}/#logo`,
      url: `${base}/icons/icon-512.png`,
      contentUrl: `${base}/icons/icon-512.png`,
      width: 512,
      height: 512,
      caption: SITE_NAME,
    },
    image: { '@id': `${base}/#logo` },
    description: ORGANIZATION_DESCRIPTION,
    email: SITE.emails.primary,
    founder: {
      '@type': 'Person',
      '@id': `${base}/#founder`,
      name: SITE.owner.name,
      jobTitle: 'CEO & Founder',
      url: OWNER_SITE,
    },
    parentOrganization: {
      '@type': 'Organization',
      '@id': `${base}/#parent-organization`,
      name: PUBLISHER_NAME,
      url: `${base}/`,
      sameAs: [CRUNCHBASE_URL],
    },
    address: { '@type': 'PostalAddress', addressCountry: 'BD' },
    areaServed: { '@type': 'Country', name: 'Bangladesh' },
    knowsAbout: [...KNOWS_ABOUT],
    knowsLanguage: ['bn', 'en'],
    contactPoint: [
      {
        '@type': 'ContactPoint',
        contactType: 'customer support',
        email: SITE.emails.primary,
        areaServed: ['BD', 'Worldwide'],
        availableLanguage: ['English', 'Bengali'],
      },
      {
        '@type': 'ContactPoint',
        contactType: 'sales',
        email: SITE.emails.secondary,
        availableLanguage: ['English', 'Bengali'],
      },
    ],
    sameAs: [...KNOWLEDGE_GRAPH_SAME_AS],
  });
}

export function websiteNode(origin: string): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  return pruneJsonLd({
    '@type': 'WebSite',
    '@id': `${base}/#website`,
    url: `${base}/`,
    name: SITE_NAME,
    alternateName: [SITE.shortName, 'BSDC Dev Community'],
    description: SITE_TAGLINE,
    inLanguage: ['bn-BD', 'en-US'],
    publisher: { '@id': `${base}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${base}/search?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  });
}

export interface BreadcrumbCrumb {
  readonly name: string;
  readonly path: string;
}

export function breadcrumbNode(
  crumbs: readonly BreadcrumbCrumb[],
  canonical: string,
  origin: string,
): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  return pruneJsonLd({
    '@type': 'BreadcrumbList',
    '@id': `${canonical}#breadcrumb`,
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: crumb.path.startsWith('http') ? crumb.path : `${base}${crumb.path}`,
    })),
  });
}

/**
 * Derives crumbs from a path: Home, then each known section, then the page.
 * Segment labels come from a fixed table, never from a database title, so a
 * breadcrumb can never inject markup into JSON-LD.
 */
const SECTION_LABELS: Record<string, string> = {
  p: 'Posts',
  jobs: 'Jobs',
  freelance: 'Freelance',
  marketplace: 'Marketplace',
  shop: 'Shop',
  learn: 'Learning',
  groups: 'Groups',
  g: 'Groups',
  events: 'Events',
  projects: 'Projects',
  news: 'News',
  notices: 'Notices',
  badges: 'Badges',
  badge: 'Badges',
  tag: 'Tags',
  tags: 'Tags',
  cert: 'Verification',
  c: 'Communities',
};

export function crumbsForPath(pathname: string, pageName: string): BreadcrumbCrumb[] {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);
  const crumbs: BreadcrumbCrumb[] = [{ name: 'Home', path: '/' }];
  if (segments.length === 0) return crumbs;
  const first = segments[0] ?? '';
  if (first.startsWith('@')) {
    crumbs.push({ name: pageName, path: pathname });
    return crumbs;
  }
  const sectionLabel = SECTION_LABELS[first];
  if (segments.length > 1 && sectionLabel) {
    crumbs.push({ name: sectionLabel, path: `/${first}` });
  }
  if (segments.length === 1 && sectionLabel && !(pathname === `/${first}` && pageName === '')) {
    // A section landing page (/jobs) is its own last crumb.
    crumbs.push({ name: pageName || sectionLabel, path: pathname });
  } else if (segments.length > 1) {
    crumbs.push({ name: pageName, path: pathname });
  }
  return crumbs;
}

/* -------------------------------------------------------------------------- */
/* Entity JSON-LD builders (input = seo_entity_for_path jsonb)                */
/* -------------------------------------------------------------------------- */

export interface EdgeSeoMeta {
  readonly title: string;
  readonly description: string;
  readonly source: string;
  readonly updated_at?: string | null;
}

function personNode(
  fields: Record<string, unknown>,
  canonical: string,
  origin: string,
  image: string,
): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  const username = asString(fields.author_username) || asString(fields.username);
  const name = asString(fields.author_name) || asString(fields.display_name);
  const avatar = asString(fields.author_avatar) || asString(fields.avatar_url);
  const website = asString(fields.website);
  return pruneJsonLd({
    '@type': 'Person',
    '@id': username ? `${base}/@${encodeURIComponent(username)}` : `${canonical}#person`,
    name,
    alternateName: username ? `@${username}` : undefined,
    description: asString(fields.bio) || asString(fields.author_bio),
    url: username ? `${base}/@${encodeURIComponent(username)}` : canonical,
    image: avatar || image,
    jobTitle: asString(fields.job_title),
    knowsAbout: asStringArray(fields.skills),
    ...((asNumber(fields.followers_count) ?? 0) > 0
      ? {
          interactionStatistic: [
            {
              '@type': 'InteractionCounter',
              interactionType: 'https://schema.org/FollowAction',
              userInteractionCount: asNumber(fields.followers_count) ?? 0,
            },
          ],
        }
      : {}),
    ...(website ? { sameAs: [website] } : {}),
    address: asString(fields.location)
      ? {
          '@type': 'PostalAddress',
          addressLocality: asString(fields.location),
          addressCountry: 'BD',
        }
      : undefined,
  });
}

/**
 * ImageObject node for a page's hero image. A bare URL string validates, but
 * a captioned ImageObject is what rich results and image search reward —
 * and it can never invent dimensions the record does not know.
 */
function imageObjectNode(url: string, caption: string): Record<string, unknown> {
  return pruneJsonLd({
    '@type': 'ImageObject',
    url,
    caption: caption || undefined,
  });
}

const EMPLOYMENT_TYPE: Record<string, string> = {
  full_time: 'FULL_TIME',
  part_time: 'PART_TIME',
  contract: 'CONTRACTOR',
  internship: 'INTERN',
};

const SALARY_UNIT: Record<string, string> = { hour: 'HOUR', month: 'MONTH', year: 'YEAR' };

/**
 * The one node that describes the record itself. When the database could not
 * supply a rich entity (`entity` empty), the generic WebPage/Article shape the
 * middleware has always emitted is preserved — a crawler is never worse off
 * than before enrichment shipped.
 */
export function buildEntityNode(input: {
  readonly seoPath: string;
  readonly meta: EdgeSeoMeta;
  readonly canonical: string;
  readonly image: string;
  readonly origin: string;
  readonly entity?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const { seoPath, meta, canonical, image, origin } = input;
  const base = origin.replace(/\/+$/, '');
  const entity = asRecord(input.entity);
  const kind = asString(entity.kind) || asString(entity.entity_kind);
  const modified =
    asString(entity.modified_at) ||
    (typeof meta.updated_at === 'string' && meta.updated_at.trim() !== '' ? meta.updated_at : '');

  if (Object.keys(entity).length === 0 || kind === '') {
    // No rich entity (RPC not deployed yet, or a kind it does not enrich):
    // keep the path-based shape the middleware has always emitted.
    const fallbackType = seoPath.startsWith('/p/')
      ? 'Article'
      : seoPath.startsWith('/projects/')
        ? 'SoftwareSourceCode'
        : seoPath.startsWith('/badge/')
          ? 'Achievement'
          : seoPath.startsWith('/@')
            ? 'ProfilePage'
            : 'WebPage';
    return pruneJsonLd({
      '@type': fallbackType,
      '@id': `${canonical}#webpage`,
      url: canonical,
      name: meta.title,
      headline: fallbackType === 'Article' ? meta.title : undefined,
      description: meta.description,
      image: fallbackType === 'Article' ? imageObjectNode(image, meta.title) : image,
      ...(modified ? { dateModified: modified } : {}),
      isPartOf: { '@id': `${base}/#website` },
      publisher: { '@id': `${base}/#organization` },
      ...(fallbackType === 'ProfilePage'
        ? {
            mainEntity: {
              '@type': 'Person',
              name: meta.title,
              description: meta.description,
              url: canonical,
              image,
            },
          }
        : {}),
    });
  }

  const title = asString(entity.title) || asString(entity.name) || meta.title;
  const description = asString(entity.description) || meta.description;
  const published = asString(entity.published_at);
  const author = personNode(entity, canonical, origin, image);
  const tags = asStringArray(entity.tags);

  switch (kind) {
    case 'post': {
      const isQuestion = asString(entity.post_kind) === 'question';
      const schemaType = isQuestion
        ? 'QAPage'
        : asString(entity.post_kind) === 'article'
          ? 'BlogPosting'
          : asString(entity.post_kind) === 'snippet'
            ? 'TechArticle'
            : 'DiscussionForumPosting';
      const bodyText = asString(entity.body);
      const wordCount =
        bodyText.trim() === ''
          ? 0
          : bodyText
              .trim()
              .split(/\s+/)
              .filter((token) => token.length > 0).length;
      const isArticleLike = schemaType === 'BlogPosting' || schemaType === 'TechArticle';
      const article = pruneJsonLd({
        '@type': schemaType,
        '@id': `${canonical}#post`,
        headline: clipText(title, 110),
        description,
        ...(description ? { text: clipText(bodyText, 1000) } : {}),
        url: canonical,
        image: imageObjectNode(image, title),
        ...(isArticleLike && wordCount > 0
          ? {
              wordCount,
              timeRequired: `PT${Math.max(1, Math.ceil(wordCount / 220))}M`,
            }
          : {}),
        ...(isArticleLike
          ? {
              speakable: {
                '@type': 'SpeakableSpecification',
                cssSelector: ['h1', 'article p'],
              },
            }
          : {}),
        ...(schemaType === 'DiscussionForumPosting'
          ? {
              interactionStatistic: [
                {
                  '@type': 'InteractionCounter',
                  interactionType: 'https://schema.org/LikeAction',
                  userInteractionCount: asNumber(entity.likes_count) ?? 0,
                },
                {
                  '@type': 'InteractionCounter',
                  interactionType: 'https://schema.org/CommentAction',
                  userInteractionCount: asNumber(entity.comments_count) ?? 0,
                },
              ],
            }
          : {}),
        ...(published ? { datePublished: published } : {}),
        ...(modified ? { dateModified: modified } : {}),
        mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
        isPartOf: { '@id': `${base}/#website` },
        author,
        publisher: { '@id': `${base}/#organization` },
        inLanguage: asString(entity.language) || 'bn',
        articleSection: tags[0] || 'Software Engineering',
        keywords: tags.join(', '),
        commentCount: asNumber(entity.comments_count) ?? undefined,
        isAccessibleForFree: true,
      });
      if (isQuestion) {
        return pruneJsonLd({
          '@type': 'QAPage',
          '@id': `${canonical}#qapage`,
          url: canonical,
          mainEntity: {
            ...article,
            '@type': 'Question',
            '@id': `${canonical}#question`,
            name: clipText(title, 110),
            text: asString(entity.body) || description,
            answerCount: asNumber(entity.comments_count) ?? 0,
          },
        });
      }
      return article;
    }
    case 'profile':
      return pruneJsonLd({
        '@type': 'ProfilePage',
        '@id': `${canonical}#profile`,
        url: canonical,
        mainEntity: personNode({ ...entity, display_name: title }, canonical, origin, image),
        ...(published ? { dateCreated: published } : {}),
        ...(modified ? { dateModified: modified } : {}),
      });
    case 'job': {
      const remote = asString(entity.work_mode) === 'remote';
      const salaryMin = asNumber(entity.salary_min);
      const salaryMax = asNumber(entity.salary_max);
      return pruneJsonLd({
        '@type': 'JobPosting',
        '@id': `${canonical}#job`,
        title,
        description: asString(entity.body) || description,
        url: canonical,
        ...(published ? { datePosted: published } : {}),
        ...(asString(entity.expires_at) ? { validThrough: asString(entity.expires_at) } : {}),
        employmentType: EMPLOYMENT_TYPE[asString(entity.job_type)] ?? 'FULL_TIME',
        hiringOrganization: {
          '@type': 'Organization',
          name: asString(entity.company) || PUBLISHER_NAME,
          ...(asString(entity.company) ? {} : { '@id': `${base}/#organization` }),
        },
        ...(remote
          ? {
              jobLocationType: 'TELECOMMUTE',
              applicantLocationRequirements: {
                '@type': 'Country',
                name: 'Bangladesh',
              },
            }
          : {
              jobLocation: {
                '@type': 'Place',
                address: {
                  '@type': 'PostalAddress',
                  addressLocality: asString(entity.city),
                  addressCountry: asString(entity.country) || 'BD',
                },
              },
            }),
        ...(salaryMin !== null || salaryMax !== null
          ? {
              baseSalary: {
                '@type': 'MonetaryAmount',
                currency: asString(entity.salary_currency) || 'BDT',
                value: {
                  '@type': 'QuantitativeValue',
                  minValue: salaryMin ?? salaryMax,
                  maxValue: salaryMax ?? salaryMin,
                  unitText: SALARY_UNIT[asString(entity.salary_period)] ?? 'MONTH',
                },
              },
            }
          : {}),
        skills: asStringArray(entity.skills).join(', ') || undefined,
        directlyApply: true,
        identifier: asString(entity.id) || undefined,
      });
    }
    case 'gig': {
      const budgetMin = asNumber(entity.budget_min);
      const budgetMax = asNumber(entity.budget_max);
      return pruneJsonLd({
        '@type': 'Service',
        '@id': `${canonical}#gig`,
        name: title,
        description,
        url: canonical,
        serviceType: asStringArray(entity.skills).join(', ') || 'Freelance service',
        provider: author,
        ...(budgetMin !== null || budgetMax !== null
          ? {
              offers: {
                '@type': 'Offer',
                priceCurrency: asString(entity.currency) || 'BDT',
                price: budgetMin ?? budgetMax,
                ...(budgetMax !== null && budgetMin !== null && budgetMax !== budgetMin
                  ? {
                      priceSpecification: {
                        '@type': 'PriceSpecification',
                        minPrice: budgetMin,
                        maxPrice: budgetMax,
                      },
                    }
                  : {}),
                availability: 'https://schema.org/InStock',
              },
            }
          : {}),
        ...(published ? { datePosted: published } : {}),
      });
    }
    case 'product': {
      const price = asNumber(entity.price);
      const inStock = (asNumber(entity.stock) ?? 0) > 0 || asString(entity.status) === 'in_stock';
      const ratingValue = asNumber(entity.rating_value);
      const reviewCount = asNumber(entity.review_count);
      return pruneJsonLd({
        '@type': 'Product',
        '@id': `${canonical}#product`,
        name: title,
        description,
        url: canonical,
        image,
        sku: asString(entity.sku) || asString(entity.id) || undefined,
        brand: {
          '@type': 'Brand',
          name: asString(entity.brand) || asString(entity.vendor_name) || SITE_NAME,
        },
        category: asString(entity.category) || undefined,
        ...(price !== null
          ? {
              offers: {
                '@type': 'Offer',
                url: canonical,
                priceCurrency: asString(entity.currency) || 'BDT',
                price,
                availability: inStock
                  ? 'https://schema.org/InStock'
                  : 'https://schema.org/OutOfStock',
                itemCondition: 'https://schema.org/NewCondition',
                ...(asString(entity.vendor_name)
                  ? { seller: { '@type': 'Organization', name: asString(entity.vendor_name) } }
                  : {}),
                hasMerchantReturnPolicy: {
                  '@type': 'MerchantReturnPolicy',
                  applicableCountry: 'BD',
                  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
                },
                shippingDetails: {
                  '@type': 'OfferShippingDetails',
                  shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'BD' },
                },
              },
            }
          : {}),
        ...(ratingValue !== null && (reviewCount ?? 0) > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number(ratingValue.toFixed(2)),
                reviewCount,
              },
            }
          : {}),
      });
    }
    case 'event': {
      const mode = asString(entity.mode);
      const venue = asString(entity.venue);
      const city = asString(entity.city);
      const place = {
        '@type': 'Place',
        name: venue || city,
        address: {
          '@type': 'PostalAddress',
          addressLocality: city,
          addressCountry: 'BD',
        },
      };
      const virtual = { '@type': 'VirtualLocation', url: canonical };
      return pruneJsonLd({
        '@type': 'Event',
        '@id': `${canonical}#event`,
        name: title,
        description,
        url: canonical,
        image,
        startDate: asString(entity.starts_at),
        endDate: asString(entity.ends_at),
        eventStatus: 'https://schema.org/EventScheduled',
        eventAttendanceMode:
          mode === 'online'
            ? 'https://schema.org/OnlineEventAttendanceMode'
            : mode === 'in_person'
              ? 'https://schema.org/OfflineEventAttendanceMode'
              : 'https://schema.org/MixedEventAttendanceMode',
        location: mode === 'online' ? virtual : mode === 'in_person' ? place : [place, virtual],
        organizer: author,
        offers: {
          '@type': 'Offer',
          url: canonical,
          priceCurrency: 'BDT',
          price: 0,
          availability: 'https://schema.org/InStock',
        },
      });
    }
    case 'project':
      return pruneJsonLd({
        '@type': 'SoftwareSourceCode',
        '@id': `${canonical}#project`,
        name: title,
        description: asString(entity.tagline) || description,
        url: canonical,
        image,
        ...(asString(entity.repo_url) ? { codeRepository: asString(entity.repo_url) } : {}),
        ...(asString(entity.demo_url)
          ? { targetProduct: { '@type': 'SoftwareApplication', url: asString(entity.demo_url) } }
          : {}),
        programmingLanguage: asStringArray(entity.tech),
        author,
        ...(asString(entity.license) ? { license: asString(entity.license) } : {}),
        ...(published ? { dateCreated: published } : {}),
        ...(modified ? { dateModified: modified } : {}),
      });
    case 'course':
      return pruneJsonLd({
        '@type': 'Course',
        '@id': `${canonical}#course`,
        name: title,
        description,
        url: canonical,
        image,
        inLanguage: asString(entity.language) || 'bn',
        educationalLevel: asString(entity.level) || undefined,
        provider: { '@id': `${base}/#organization` },
        ...(asNumber(entity.duration_minutes) !== null
          ? {
              timeRequired: `PT${Math.max(1, Math.round(asNumber(entity.duration_minutes) ?? 1))}M`,
            }
          : {}),
        hasCourseInstance: {
          '@type': 'CourseInstance',
          courseMode: 'online',
        },
      });
    case 'group':
      return pruneJsonLd({
        '@type': 'Organization',
        '@id': `${canonical}#group`,
        name: title,
        description,
        url: canonical,
        image,
        inLanguage: asString(entity.language) || 'bn',
        parentOrganization: { '@id': `${base}/#organization` },
        founder: author,
      });
    case 'vendor':
      return pruneJsonLd({
        '@type': 'Store',
        '@id': `${canonical}#store`,
        name: title,
        description,
        url: canonical,
        image,
        ...((asNumber(entity.rating_value) ?? 0) > 0 && (asNumber(entity.review_count) ?? 0) > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number((asNumber(entity.rating_value) ?? 0).toFixed(2)),
                reviewCount: asNumber(entity.review_count) ?? 0,
              },
            }
          : {}),
        currenciesAccepted: 'BDT',
        address: {
          '@type': 'PostalAddress',
          addressLocality: asString(entity.city) || asString(entity.place_label),
          addressCountry: 'BD',
        },
        parentOrganization: { '@id': `${base}/#organization` },
      });
    case 'tag':
    case 'collection':
    default:
      return pruneJsonLd({
        '@type': 'CollectionPage',
        '@id': `${canonical}#collection`,
        url: canonical,
        name: title,
        description,
        image,
        isPartOf: { '@id': `${base}/#website` },
        publisher: { '@id': `${base}/#organization` },
        ...(seoPath.startsWith('/tag/') ? { keywords: title.replace(/^#/, '') } : {}),
      });
  }
}

/** The full `<script>` graph string the middleware appends to `<head>`. */
/**
 * A record's own words as crawlable paragraphs for the edge shell: blank
 * lines break paragraphs, single newlines fold, everything is escaped, and
 * the total is capped so a pathological body cannot bloat the document.
 * Markdown markers stay as text — the hydrated app renders rich text; the
 * shell's job is that the words themselves are server-side, complete, and
 * readable with no script at all.
 */
export function bodyParagraphsHtml(body: string, maxChars = 60_000): string {
  const paragraphs = body
    .slice(0, maxChars)
    .split(/\n{2,}/)
    .map((part) => part.replace(/\s*\n\s*/g, ' ').trim())
    .filter((part) => part !== '');
  return paragraphs.map((part) => `<p>${escapeHtml(part)}</p>`).join('');
}

export function buildEdgeRecordGraph(input: {
  readonly seoPath: string;
  readonly meta: EdgeSeoMeta;
  readonly canonical: string;
  readonly image: string;
  readonly origin: string;
  readonly entity?: Record<string, unknown> | null;
}): string {
  const crumbs = crumbsForPath(new URL(input.canonical).pathname, clipText(input.meta.title, 60));
  const graph = pruneJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      organizationNode(input.origin),
      websiteNode(input.origin),
      buildEntityNode(input),
      ...(crumbs.length > 1 ? [breadcrumbNode(crumbs, input.canonical, input.origin)] : []),
    ],
  });
  return `<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, '\\u003c')}</script>`;
}

/* -------------------------------------------------------------------------- */
/* Dynamic OG images                                                          */
/* -------------------------------------------------------------------------- */

export interface OgCardInput {
  readonly title: string;
  readonly description?: string;
  readonly type?: string;
  readonly path?: string;
}

/** `/api/og` URL for a record with no custom cover image. */
export function ogImageUrl(origin: string, input: OgCardInput): string {
  const params = new URLSearchParams();
  params.set('title', clipText(input.title, 120));
  if (input.description) params.set('description', clipText(input.description, 200));
  if (input.type) params.set('type', input.type);
  if (input.path) params.set('path', input.path);
  return `${origin.replace(/\/+$/, '')}/api/og?${params.toString()}`;
}

/** OG `type` for a path prefix, shared by the middleware and /api/og. */
export function ogTypeForSeoPath(seoPath: string): string {
  if (/^\/(p|learn|news)\//.test(seoPath)) return 'article';
  if (seoPath.startsWith('/@')) return 'profile';
  if (/^\/(jobs|freelance|shop|marketplace\/product)\//.test(seoPath)) return 'product';
  if (seoPath.startsWith('/projects/')) return 'website';
  return 'website';
}

/** Article timestamps/tags for `article:*` meta, read from the rich entity. */
export function articleMetaFromEntity(entity: Record<string, unknown> | null | undefined): {
  published: string;
  modified: string;
  section: string;
  tags: string[];
} {
  const fields = asRecord(entity);
  return {
    published: asString(fields.published_at),
    modified: asString(fields.modified_at),
    section: asStringArray(fields.tags)[0] ?? '',
    tags: asStringArray(fields.tags).slice(0, 8),
  };
}

/* -------------------------------------------------------------------------- */
/* Search-engine verification tags (env-driven, never hard-coded)             */
/* -------------------------------------------------------------------------- */

export interface VerificationEnv {
  readonly GOOGLE_SITE_VERIFICATION?: string;
  readonly VITE_GOOGLE_SITE_VERIFICATION?: string;
  readonly BING_VERIFICATION?: string;
  readonly VITE_BING_VERIFICATION?: string;
  readonly YANDEX_VERIFICATION?: string;
  readonly VITE_YANDEX_VERIFICATION?: string;
  readonly PINTEREST_VERIFICATION?: string;
  readonly VITE_PINTEREST_VERIFICATION?: string;
}

const VERIFICATION_NAMES: readonly (readonly [string, string, string])[] = [
  ['google-site-verification', 'GOOGLE_SITE_VERIFICATION', 'VITE_GOOGLE_SITE_VERIFICATION'],
  ['msvalidate.01', 'BING_VERIFICATION', 'VITE_BING_VERIFICATION'],
  ['yandex-verification', 'YANDEX_VERIFICATION', 'VITE_YANDEX_VERIFICATION'],
  ['p:domain_verify', 'PINTEREST_VERIFICATION', 'VITE_PINTEREST_VERIFICATION'],
];

/** `<meta>` elements for whichever verification tokens are configured. */
export function verificationMetaTags(env: VerificationEnv): string[] {
  const record = env as Record<string, string | undefined>;
  const tags: string[] = [];
  for (const [name, plain, vite] of VERIFICATION_NAMES) {
    const value = (record[plain] ?? record[vite] ?? '').trim();
    if (value === '') continue;
    tags.push(`<meta name="${name}" content="${escapeHtml(value)}" />`);
  }
  return tags;
}

/* -------------------------------------------------------------------------- */
/* JSON Feed (https://www.jsonfeed.org/version/1.1)                           */
/* -------------------------------------------------------------------------- */

export interface JsonFeedPost {
  readonly slug: string;
  readonly title: string;
  /** The `excerpt` column name `rss_posts` (and the legacy fallback) return. */
  readonly excerpt: string;
  readonly body: string;
  readonly cover_url: string;
  readonly published_at: string | null;
  readonly updated_at: string;
  readonly language: string;
  readonly author_name: string;
  readonly author_username: string | null;
  readonly tags: string[];
  readonly comments_count: number;
}

export function buildJsonFeed(
  posts: readonly JsonFeedPost[],
  origin: string,
  feedTitle?: string,
): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  return {
    version: 'https://jsonfeed.org/version/1.1',
    title: feedTitle ?? SITE_NAME,
    home_page_url: `${base}/`,
    feed_url: `${base}/feed.json`,
    description: SITE_TAGLINE,
    language: 'bn-BD',
    icon: `${base}/icons/icon-512.png`,
    favicon: `${base}/favicon-32.png`,
    authors: [
      {
        name: SITE_NAME,
        url: `${base}/`,
      },
    ],
    items: posts.map((post) => {
      const url = `${base}/p/${post.slug}`;
      const published = post.published_at ?? post.updated_at;
      const datePublished = Number.isNaN(Date.parse(published ?? '')) ? undefined : published;
      return pruneJsonLd({
        id: url,
        url,
        title: post.title.trim() || clipText(post.excerpt || post.body, 80) || 'BSDC Post',
        content_text: clipText(post.body || post.excerpt, 4000),
        summary: clipText(post.excerpt || post.body, 400),
        image: post.cover_url.startsWith('https://') ? post.cover_url : undefined,
        date_published: datePublished,
        date_modified: post.updated_at,
        language: post.language === 'en' ? 'en' : 'bn',
        tags: post.tags.filter((tag) => tag.length > 0),
        authors: [
          {
            name: post.author_name.trim() || post.author_username || 'BSDC member',
            ...(post.author_username
              ? { url: `${base}/@${encodeURIComponent(post.author_username)}` }
              : {}),
          },
        ],
        external_url: url,
      });
    }),
  };
}

/* -------------------------------------------------------------------------- */
/* IndexNow (https://www.indexnow.org)                                        */
/* -------------------------------------------------------------------------- */

export interface IndexNowEnv {
  readonly INDEXNOW_KEY?: string;
  readonly INDEXNOW_SECRET?: string;
  readonly PUSH_FLUSH_SECRET?: string;
}

export const INDEXNOW_ENDPOINT = 'https://api.indexNow.org/indexnow';
export const INDEXNOW_KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;

/** The secret that gates the flush endpoint; falls back to the push secret. */
export function indexNowSecret(env: IndexNowEnv): string {
  return (env.INDEXNOW_SECRET ?? env.PUSH_FLUSH_SECRET ?? '').trim();
}

export function isValidIndexNowKey(key: string): boolean {
  return INDEXNOW_KEY_PATTERN.test(key);
}

/**
 * Submits URLs to IndexNow. `host` is derived from the origin actually serving
 * the key file, because IndexNow verifies ownership against that host.
 * Returns a small report; never throws.
 */
export async function submitIndexNow(
  env: IndexNowEnv,
  origin: string,
  urls: readonly string[],
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; submitted: number }> {
  const key = (env.INDEXNOW_KEY ?? '').trim();
  const clean = [...new Set(urls.map((url) => url.trim()).filter((url) => url.length > 0))].slice(
    0,
    500,
  );
  if (!isValidIndexNowKey(key) || clean.length === 0) {
    return { ok: false, status: 0, submitted: 0 };
  }
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return { ok: false, status: 0, submitted: 0 };
  }
  const keyLocation = `${origin.replace(/\/+$/, '')}/${key}.txt`;
  try {
    const response = await fetchFn(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation, urlList: clean }),
    });
    void response.body?.cancel().catch(() => undefined);
    return { ok: response.ok, status: response.status, submitted: clean.length };
  } catch {
    return { ok: false, status: 0, submitted: 0 };
  }
}
