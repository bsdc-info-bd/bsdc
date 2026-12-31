import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { SITE, SOCIAL_URLS } from '@/lib/site';
import {
  CRUNCHBASE_URL,
  KNOWS_ABOUT,
  ORGANIZATION_DESCRIPTION,
  alternateLangUrl,
  canonicalPath,
  clipText,
  formatSeoTitle,
  isPrivatePath,
  jsonFeedPathFromRss,
  pruneJsonLd,
  verificationMetaTagsFromEnv,
} from '@/lib/seo/engine';

export interface SeoProps {
  title: string;
  description: string;
  /** Path beginning with "/" — combined with the canonical site origin. */
  path: string;
  image?: string;
  imageAlt?: string;
  type?: 'website' | 'article' | 'profile' | 'product';
  noindex?: boolean;
  keywords?: readonly string[];
  /** `article:section` for article-typed pages. */
  section?: string;
  /** `article:tag` values for article-typed pages. */
  tags?: readonly string[];
  publishedTime?: string;
  modifiedTime?: string;
  author?: string;
  /** Optional RSS alternate for a post or tag feed. */
  feedPath?: string;
  breadcrumbs?: readonly { readonly name: string; readonly path: string }[];
  /** Extra JSON-LD nodes merged into the page graph. */
  jsonLd?: Record<string, unknown>[];
}

function absoluteUrl(path: string): string {
  return new URL(path, SITE.url).toString();
}

function sanitizeGraphNode(node: Record<string, unknown>): Record<string, unknown> {
  const rest = Object.fromEntries(Object.entries(node).filter(([key]) => key !== '@context'));
  return pruneJsonLd(rest);
}

/**
 * Per-route SEO: title, description, canonical, hreflang alternates, Open
 * Graph, Twitter cards, article meta, and a full Schema.org `@graph`
 * (`Organization`, `WebSite`, `WebPage`, optional `BreadcrumbList`, and
 * route-specific entities).
 */
export function Seo({
  title,
  description,
  path,
  image = '/og/og-image.png',
  imageAlt,
  type = 'website',
  noindex = false,
  keywords,
  section,
  tags,
  publishedTime,
  modifiedTime,
  author,
  feedPath,
  breadcrumbs,
  jsonLd = [],
}: SeoProps) {
  const { i18n } = useTranslation();
  const language = i18n.language === 'bn' ? 'bn' : 'en';
  const canonical = absoluteUrl(canonicalPath(path));
  const jsonFeedPath = feedPath ? jsonFeedPathFromRss(feedPath) : null;
  const imageUrl = absoluteUrl(image);
  const withheld = noindex || isPrivatePath(path);
  // Clip the page's own words, then format: the brand suffix always survives.
  const clippedTitle = clipText(formatSeoTitle(clipText(title, 62), path), 100);
  const verificationTags = verificationMetaTagsFromEnv();
  const cleanTags = (tags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 8);
  const clippedDescription = clipText(description, 180);
  const resolvedImageAlt = clipText(imageAlt ?? clippedTitle, 140);
  const cleanKeywords = (keywords ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 12);

  const extraNodes = jsonLd.map(sanitizeGraphNode).filter((node) => Object.keys(node).length > 0);
  const hasExplicitBreadcrumb = extraNodes.some((node) => node['@type'] === 'BreadcrumbList');
  const breadcrumbNode =
    !hasExplicitBreadcrumb && breadcrumbs && breadcrumbs.length > 0
      ? pruneJsonLd({
          '@type': 'BreadcrumbList',
          '@id': `${canonical}#breadcrumb`,
          itemListElement: breadcrumbs.map((crumb, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: crumb.name,
            item: absoluteUrl(canonicalPath(crumb.path)),
          })),
        })
      : null;

  const pageNode = pruneJsonLd({
    '@type': 'WebPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    name: clippedTitle,
    description: clippedDescription,
    inLanguage: language === 'bn' ? 'bn-BD' : 'en-US',
    isPartOf: { '@id': `${SITE.url}/#website` },
    about: { '@id': `${SITE.url}/#organization` },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: imageUrl,
      width: 1200,
      height: 630,
      caption: resolvedImageAlt,
    },
    ...(publishedTime ? { datePublished: publishedTime } : {}),
    ...(modifiedTime ? { dateModified: modifiedTime } : {}),
    ...(breadcrumbNode ? { breadcrumb: { '@id': `${canonical}#breadcrumb` } } : {}),
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', 'meta[name="description"]'],
    },
  });

  const graph: Record<string, unknown>[] = [
    pruneJsonLd({
      '@type': 'Organization',
      '@id': `${SITE.url}/#organization`,
      name: SITE.name,
      alternateName: [SITE.shortName, SITE.fullName],
      legalName: SITE.fullName,
      url: SITE.url,
      logo: {
        '@type': 'ImageObject',
        '@id': `${SITE.url}/#logo`,
        url: absoluteUrl('/icons/icon-512.png'),
        contentUrl: absoluteUrl('/icons/icon-512.png'),
        width: 512,
        height: 512,
        caption: SITE.name,
      },
      image: { '@id': `${SITE.url}/#logo` },
      description: ORGANIZATION_DESCRIPTION,
      email: SITE.emails.primary,
      parentOrganization: {
        '@type': 'Organization',
        '@id': `${SITE.url}/#parent-organization`,
        name: SITE.parentOrganization,
        url: `${SITE.url}/`,
        sameAs: [CRUNCHBASE_URL],
      },
      founder: {
        '@type': 'Person',
        '@id': `${SITE.url}/#founder`,
        name: SITE.owner.name,
        jobTitle: 'CEO & Founder',
        url: SITE.owner.site,
      },
      areaServed: { '@type': 'Country', name: 'Bangladesh' },
      address: {
        '@type': 'PostalAddress',
        addressCountry: 'BD',
      },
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
          availableLanguage: ['Bengali', 'English'],
        },
        {
          '@type': 'ContactPoint',
          contactType: 'security',
          email: SITE.emails.primary,
          availableLanguage: ['Bengali', 'English'],
        },
      ],
      sameAs: [...new Set([...SOCIAL_URLS, SITE.repository, SITE.altUrl, CRUNCHBASE_URL])],
    }),
    pruneJsonLd({
      '@type': 'WebSite',
      '@id': `${SITE.url}/#website`,
      url: SITE.url,
      name: SITE.name,
      alternateName: SITE.shortName,
      description: SITE.tagline.en,
      inLanguage: ['bn-BD', 'en-US'],
      publisher: { '@id': `${SITE.url}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${SITE.url}/search?q={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    }),
    pageNode,
    ...(breadcrumbNode ? [breadcrumbNode] : []),
    ...extraNodes,
  ];

  return (
    <Helmet prioritizeSeoTags>
      <html lang={language} />
      <title>{clippedTitle}</title>
      <meta name="description" content={clippedDescription} />
      <meta name="application-name" content={SITE.name} />
      <meta name="apple-mobile-web-app-title" content={SITE.name} />
      <meta name="publisher" content={SITE.parentOrganization} />
      {verificationTags.map((tag) => (
        <meta key={tag.name} name={tag.name} content={tag.content} />
      ))}
      {cleanKeywords.length > 0 && <meta name="keywords" content={cleanKeywords.join(', ')} />}
      {author && <meta name="author" content={author} />}
      <link rel="canonical" href={canonical} />
      {feedPath ? (
        <>
          <link
            rel="alternate"
            type="application/rss+xml"
            title={`${clippedTitle} — RSS`}
            href={absoluteUrl(feedPath)}
          />
          {jsonFeedPath !== null ? (
            <link
              rel="alternate"
              type="application/feed+json"
              title={`${clippedTitle} — JSON Feed`}
              href={absoluteUrl(jsonFeedPath)}
            />
          ) : null}
        </>
      ) : null}
      <meta
        name="robots"
        content={
          withheld
            ? 'noindex,nofollow'
            : 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'
        }
      />
      <meta
        name="googlebot"
        content={
          withheld
            ? 'noindex,nofollow'
            : 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'
        }
      />
      <meta
        name="bingbot"
        content={
          withheld
            ? 'noindex,nofollow'
            : 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'
        }
      />

      <link rel="alternate" hrefLang="bn" href={alternateLangUrl(canonical, 'bn')} />
      <link rel="alternate" hrefLang="bn-BD" href={alternateLangUrl(canonical, 'bn')} />
      <link rel="alternate" hrefLang="en" href={alternateLangUrl(canonical, 'en')} />
      <link rel="alternate" hrefLang="x-default" href={canonical} />

      <meta property="og:site_name" content={SITE.name} />
      <meta property="og:type" content={type} />
      <meta property="og:title" content={clippedTitle} />
      <meta property="og:description" content={clippedDescription} />
      <meta property="og:url" content={canonical} />
      <meta property="og:image" content={imageUrl} />
      <meta property="og:image:secure_url" content={imageUrl} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={resolvedImageAlt} />
      <meta property="og:image:type" content="image/png" />
      <meta property="og:locale" content={language === 'bn' ? 'bn_BD' : 'en_US'} />
      <meta property="og:locale:alternate" content={language === 'bn' ? 'en_US' : 'bn_BD'} />
      {type === 'article' && publishedTime && (
        <meta property="article:published_time" content={publishedTime} />
      )}
      {type === 'article' && modifiedTime && (
        <meta property="article:modified_time" content={modifiedTime} />
      )}
      {type === 'article' && author && <meta property="article:author" content={author} />}
      {type === 'article' && section && <meta property="article:section" content={section} />}
      {type === 'article' &&
        cleanTags.map((tag) => <meta key={tag} property="article:tag" content={tag} />)}

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:site" content="@bsdcrrc" />
      <meta name="twitter:creator" content="@bsdcrrc" />
      <meta name="twitter:title" content={clippedTitle} />
      <meta name="twitter:description" content={clippedDescription} />
      <meta name="twitter:image" content={imageUrl} />
      <meta name="twitter:image:alt" content={resolvedImageAlt} />

      <script type="application/ld+json">
        {JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}
      </script>
    </Helmet>
  );
}
