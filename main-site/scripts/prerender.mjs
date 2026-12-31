#!/usr/bin/env node
/**
 * Build-time prerender.
 *
 * Vite produces one `index.html` with an empty root element. A crawler that
 * does not run scripts — and plenty still do not, including most link
 * preview fetchers — sees nothing in it. This step writes one real HTML file
 * per public route, with the page's own head and a readable summary of the
 * page inside the root element, which React replaces on hydration.
 *
 * The head is produced by the same rules as `src/lib/seo/engine.ts`, and a
 * test asserts the two agree, so the HTML served to a crawler and the HTML
 * rendered for a visitor cannot drift apart.
 *
 * Outputs (into dist/): one index.html per route, sitemap.xml, robots.txt.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const distDir = resolve(appRoot, 'dist');
const routesFile = resolve(appRoot, 'src/lib/seo/static-routes.json');
// Opening paragraphs live outside the client bundle (they can run to full
// legal-page length): prerender merges them onto routes by path at build
// time, so the shipped JS never pays for text only a crawler reads.
const openingsFile = resolve(appRoot, 'src/lib/seo/prerender-openings.json');

const SITE_URL = process.env.SITE_URL ?? 'https://www.bsdc.info.bd';
const SITE_NAME = 'BSDC DEVELOPER COMMUNITY';
const SITE_TAGLINE = 'A fast, open developer network built in Bangladesh for the world';
const HOME_TITLE = 'BSDC DEVELOPER COMMUNITY — Official Portal';
const CRUNCHBASE_URL = 'https://www.crunchbase.com/organization/rrc-development';
const KNOWS_ABOUT = [
  'Software Engineering',
  'Web Development',
  'Mobile App Development',
  'Open Source Software',
  'Cloud Computing',
  'Artificial Intelligence',
  'Bangladesh Tech Ecosystem',
];
const ORGANIZATION_DESCRIPTION =
  'BSDC Developer Community — Bangladesh Software Development Community — is an open ' +
  'software development community platform based in Bangladesh and operated by RRC ' +
  'Development. It provides public posts and articles, developer profiles, groups and ' +
  'communities, events, jobs and freelance work, open-source projects, courses, and a ' +
  'marketplace for Bangladeshi and worldwide software developers.';
const BRAND_SUFFIX =
  /[\s|—–-]+(?:BSDC(?:\s+DEVELOPER\s+COMMUNITY)?|Bangladesh Software Development Community)\s*$/i;

/** Cuts a sentence to fit a search result, on a word boundary (engine.clipText). */
export function clipText(text, limit) {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= limit || limit < 2) return flat;
  const cut = flat.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  const body = space > limit / 2 ? cut.slice(0, space) : cut;
  return `${body.replace(/[\s,;:.-]+$/, '')}…`;
}

/** `{Page} | BSDC DEVELOPER COMMUNITY` — identical to engine.formatSeoTitle. */
export function formatSeoTitle(title, path = '') {
  const cleanPath = String(path ?? '').split('?')[0] || '/';
  if (cleanPath === '/') return HOME_TITLE;
  const base = String(title ?? '')
    .replace(BRAND_SUFFIX, '')
    .trim()
    .replace(/[\s|—–-]+$/, '');
  return base === '' ? SITE_NAME : `${base} | ${SITE_NAME}`;
}

/** Verification tokens from the build environment (engine reads VITE_ names). */
export function verificationMetaTags(env = process.env) {
  const table = [
    ['google-site-verification', 'VITE_GOOGLE_SITE_VERIFICATION', 'GOOGLE_SITE_VERIFICATION'],
    ['msvalidate.01', 'VITE_BING_VERIFICATION', 'BING_VERIFICATION'],
    ['yandex-verification', 'VITE_YANDEX_VERIFICATION', 'YANDEX_VERIFICATION'],
    ['p:domain_verify', 'VITE_PINTEREST_VERIFICATION', 'PINTEREST_VERIFICATION'],
  ];
  const tags = [];
  for (const [name, viteKey, plainKey] of table) {
    const content = String(env[viteKey] ?? env[plainKey] ?? '').trim();
    if (content !== '') {
      tags.push(`<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}" />`);
    }
  }
  return tags;
}

// Keep in sync with SOCIAL_URLS in src/lib/site.ts.
const SOCIAL_SAME_AS = [
  'https://www.facebook.com/bsdc.rrc/',
  'https://x.com/bsdcrrc',
  'https://youtube.com/@bsdc-rrc',
  'https://github.com/bsdc-info-bd',
  'https://www.bsdc.info.bd/@bsdc_team',
  'https://hopenity.com/bsdc.info.bd',
  'https://dev.to/bsdc',
  'https://daily.dev/rrcdev',
  'https://news.bsdc.info.bd',
  'https://github.com/bsdc-info-bd/bsdc',
  'https://github.com/bsdc-info-bd',
];

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function absoluteUrl(path, origin = SITE_URL) {
  const base = origin.replace(/\/+$/, '');
  return path === '/' ? `${base}/` : `${base}${path}`;
}

export function alternateLangUrl(canonical, lang) {
  try {
    const parsed = new URL(canonical);
    parsed.searchParams.set('lang', lang);
    return parsed.toString();
  } catch {
    return `${canonical}${canonical.includes('?') ? '&' : '?'}lang=${lang}`;
  }
}

/**
 * The stamp of the deployment these documents were built by: the CI commit sha
 * when the build has one, `dev` otherwise. `public/recover.js` compares it with
 * the stamp of the deployment that is live now (`/build-id.json`) and heals a
 * document a cache kept across a deploy. It is written here, into every
 * prerendered head, because the prerender replaces the template head whole —
 * a stamp left in `index.html` would never ship.
 */
export function buildStamp() {
  const sha = (process.env.VITE_BUILD_SHA ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : 'dev';
}

/** The head of one page: identical to `headTags(metaForPath(path))` in the engine. */
export function renderHead(route, origin = SITE_URL) {
  const canonical = absoluteUrl(route.path, origin);
  const image = `${origin.replace(/\/+$/, '')}/og/og-image.png`;
  const title = formatSeoTitle(clipText(route.title, 62), route.path);
  const robots = 'index,follow,max-image-preview:large';
  return [
    `<meta name="bsdc-build" content="${escapeHtml(buildStamp())}" />`,
    ...verificationMetaTags(),
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(route.description)}" />`,
    `<meta name="application-name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta name="apple-mobile-web-app-title" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta name="author" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta name="publisher" content="RRC Development" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta name="robots" content="${robots}" />`,
    `<meta name="googlebot" content="${robots}" />`,
    `<meta name="bingbot" content="${robots}" />`,
    `<link rel="alternate" hreflang="bn" href="${escapeHtml(alternateLangUrl(canonical, 'bn'))}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(alternateLangUrl(canonical, 'en'))}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta property="og:type" content="${escapeHtml(route.type)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(route.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:secure_url" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:locale" content="bn_BD" />`,
    `<meta property="og:locale:alternate" content="en_US" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:site" content="@bsdcrrc" />`,
    `<meta name="twitter:creator" content="@bsdcrrc" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(route.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
  ].join('\n    ');
}

/**
 * The stylesheet the template links, inlined into each page.
 *
 * A `<link rel="stylesheet">` is render-blocking: nothing paints until it
 * arrives, and on a mobile connection that is one more round trip in front of
 * the first pixel. The file is the whole design system for every route — it is
 * needed everywhere, it weighs ~11 kB compressed, and the HTML that carries it
 * is already being fetched, so inlining removes a request instead of adding
 * one. Critical-CSS extraction would split the same file in two and still leave
 * a request for the rest.
 */
export function inlineStyles(html, cssByHref) {
  return html.replace(/[ \t]*<link[^>]*rel="stylesheet"[^>]*>[ \t]*\n?/g, (tag) => {
    const href = /href="([^"]+)"/.exec(tag)?.[1];
    const css = href ? cssByHref.get(href) : undefined;
    if (css === undefined) return tag;
    return `<style>${css}</style>\n`;
  });
}

/** Every stylesheet the template links, keyed by its href. */
export async function readStylesheets(template, distDir) {
  const hrefs = [...template.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)]
    .map((match) => /href="([^"]+)"/.exec(match[0])?.[1])
    .filter((href) => typeof href === 'string' && href.startsWith('/'));
  const styles = new Map();
  for (const href of hrefs) {
    try {
      styles.set(href, await readFile(join(distDir, href.replace(/^\//, '')), 'utf8'));
    } catch {
      // A stylesheet that is not on disk stays a link; the page still works.
    }
  }
  return styles;
}

/**
 * The chunks a page needs to render, from Vite's build manifest.
 *
 * The route components are lazy: the entry script runs, discovers `import()`,
 * and only then asks for the page. That is a second round trip in front of the
 * first screen, and the prerender step knows the answer already — it is writing
 * that page. The route's own chunk and the chunks it imports statically are
 * named in the head, so the browser fetches them alongside the entry instead of
 * after it.
 */
export function modulePreloadHrefs(route, manifest, seen = new Set()) {
  const key = `src/routes/${route.component}.tsx`;
  const entry = manifest[key];
  if (!entry) return [];
  const hrefs = [];
  const maxPreloads = 32;
  const url = (file) => (file.startsWith('assets/') ? `/${file}` : `/assets/${file}`);
  // Preload the page chunk and its direct static imports: those modules must
  // resolve before React can paint the route, and real pages can have more than
  // ten (the playground currently has fifteen). Do not recurse into those
  // chunks: shared imports can fan out to dozens of feature/icon chunks before
  // the browser knows whether the route needs them. The finite cap protects a
  // malformed or unexpectedly broad manifest without cutting off ordinary
  // first-level graphs.
  const visit = (chunk, depth) => {
    if (!chunk || depth > 1 || hrefs.length >= maxPreloads) return;
    for (const file of [chunk.file, ...(chunk.css ?? [])]) {
      if (!file || seen.has(file) || hrefs.length >= maxPreloads) continue;
      seen.add(file);
      hrefs.push(url(file));
    }
    for (const imported of chunk.imports ?? []) visit(manifest[imported], depth + 1);
  };
  visit(entry, 0);
  return hrefs;
}

/** The `<link rel="modulepreload">` tags for one page. */
export function modulePreloadTags(hrefs) {
  return hrefs
    .map((href) => `<link rel="modulepreload" crossorigin href="${escapeHtml(href)}" />`)
    .join('\n    ');
}

/** The JSON-LD graph every page carries, with the page itself added to it. */
export function renderJsonLd(route, origin = SITE_URL) {
  const base = origin.replace(/\/+$/, '');
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${base}/#organization`,
      name: SITE_NAME,
      alternateName: ['BSDC', 'Bangladesh Software Development Community', 'BSDC Dev Community'],
      legalName: 'Bangladesh Software Development Community',
      url: `${base}/`,
      description: ORGANIZATION_DESCRIPTION,
      logo: {
        '@type': 'ImageObject',
        '@id': `${base}/#logo`,
        url: `${base}/icons/icon-512.png`,
        contentUrl: `${base}/icons/icon-512.png`,
        width: 512,
        height: 512,
        caption: SITE_NAME,
      },
      founder: {
        '@type': 'Person',
        '@id': `${base}/#founder`,
        name: 'Rizwan Rahim Chowdhury',
        jobTitle: 'CEO & Founder',
        url: 'https://rrc.cloud.bsdc.info.bd',
      },
      parentOrganization: {
        '@type': 'Organization',
        '@id': `${base}/#parent-organization`,
        name: 'RRC Development',
        url: `${base}/`,
        sameAs: [CRUNCHBASE_URL],
      },
      address: { '@type': 'PostalAddress', addressCountry: 'BD' },
      knowsAbout: KNOWS_ABOUT,
      sameAs: SOCIAL_SAME_AS,
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: 'hello@bsdc.info.bd',
          areaServed: ['BD', 'Worldwide'],
          availableLanguage: ['English', 'Bengali'],
        },
        {
          '@type': 'ContactPoint',
          contactType: 'sales',
          email: 'rrc@bsdc.info.bd',
          availableLanguage: ['English', 'Bengali'],
        },
      ],
    },
    {
      '@type': 'WebSite',
      '@id': `${base}/#website`,
      url: `${base}/`,
      name: SITE_NAME,
      alternateName: 'BSDC',
      description: SITE_TAGLINE,
      publisher: { '@id': `${base}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${base}/search?q={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    },
    {
      '@type': 'WebPage',
      '@id': `${absoluteUrl(route.path, origin)}#webpage`,
      url: absoluteUrl(route.path, origin),
      name: formatSeoTitle(clipText(route.title, 62), route.path),
      description: route.description,
      isPartOf: { '@id': `${base}/#website` },
      ...(route.path === '/about' ? { mainEntity: { '@id': `${base}/#organization` } } : {}),
    },
    ...(route.path !== '/'
      ? [
          {
            '@type': 'BreadcrumbList',
            '@id': `${absoluteUrl(route.path, origin)}#breadcrumb`,
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
              {
                '@type': 'ListItem',
                position: 2,
                name: route.heading,
                item: absoluteUrl(route.path, origin),
              },
            ],
          },
        ]
      : []),
  ];
  return `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph,
  })}</script>`;
}

/**
 * What sits inside #root until React takes over. It is the page in words:
 * a heading, a sentence, and links to every other public page, so a crawler
 * that never runs a script can still find the whole site.
 */
/**
 * The hero, in the shape the page itself will render it.
 *
 * LCP is the *largest* contentful paint: a later element replaces an earlier one only
 * when it covers more. So the first paint has to be the hero at the hero's own size,
 * in the hero's own container, or the score measures when the JavaScript finished
 * rather than when the words appeared. These are the three shapes the public pages
 * open with, copied exactly — and `engine.test.ts` fails if a class string here stops
 * appearing in the component it came from, which is what makes copying them here safe
 * instead of rendering the component at build time.
 */
const HERO_SHAPES = {
  home: ({ eyebrow, title, description }) =>
    [
      '<div class="rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-8">',
      '<div class="max-w-[60ch] sm:pe-44">',
      eyebrow
        ? `<p class="text-xs font-semibold uppercase tracking-wide text-green-700">${escapeHtml(eyebrow)}</p>`
        : '',
      `<h1 class="mt-2 text-4xl">${escapeHtml(title)}</h1>`,
      `<p class="mt-3 text-base text-muted">${escapeHtml(description)}</p>`,
      '</div>',
      '</div>',
    ]
      .filter(Boolean)
      .join(''),
  listHero: ({ title, description }) =>
    [
      '<header class="relative mb-6 overflow-hidden rounded-3xl bsdc-hero p-5 shadow-lg sm:p-8">',
      '<div class="relative flex flex-wrap items-start gap-4">',
      '<span aria-hidden="true" class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-on-hero/15 ring-1 ring-on-hero/25 backdrop-blur"></span>',
      '<div class="min-w-0 flex-1">',
      `<p class="text-xs font-semibold uppercase tracking-wider text-on-hero/75">${escapeHtml(title)}</p>`,
      `<h1 class="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">${escapeHtml(title)}</h1>`,
      `<p class="mt-2 max-w-2xl text-sm leading-6 text-on-hero/90">${escapeHtml(description)}</p>`,
      '</div>',
      '</div>',
      '</header>',
    ].join(''),
  // The component renders an `h2`; the shell keeps the `h1`, at the same size. A
  // crawler's document wants one top-level heading, and paint area — which is what
  // LCP compares — comes from the classes, not from the tag.
  sectionHeading: ({ title, description }) =>
    [
      '<div class="mb-3 flex flex-wrap items-end justify-between gap-2">',
      '<div class="min-w-0">',
      `<h1 class="text-2xl">${escapeHtml(title)}</h1>`,
      `<p class="mt-1 max-w-prose text-sm text-muted">${escapeHtml(description)}</p>`,
      '</div>',
      '</div>',
    ].join(''),
};

/** Directory landings whose first listing the edge injects server-side
 * (the home feed pattern, per section) — see functions/_lib/directory-feed.ts.
 * The marker key travels in `data-prerender-feed` for the middleware. */
const SECTION_FEED_KEYS = {
  '/jobs': 'jobs',
  '/freelance': 'freelance',
  '/learn': 'learn',
  '/groups': 'groups',
  '/events': 'events',
  '/projects': 'projects',
  '/tags': 'tags',
};

export function renderShell(route, routes) {
  const links = routes
    .filter((other) => other.path !== route.path)
    .map(
      (other) =>
        `<li><a class="fab-tap inline-flex rounded-full border border-border bg-surface px-3 py-1.5 text-sm text-muted" href="${other.path}">${escapeHtml(other.heading)}</a></li>`,
    )
    .join('');
  // The home page keeps the marker the edge function fills with the live
  // feed; every other route is complete as it stands.
  const feedKey = route.path === '/' ? 'home' : SECTION_FEED_KEYS[route.path];
  const feedMarker = feedKey !== undefined ? `<div data-prerender-feed="${feedKey}"></div>` : '';
  /**
   * Styled with the page's own classes, not bare tags.
   *
   * Two reasons, and the second is the one that matters. First, this markup is
   * the no-JavaScript page: it should look like BSDC rather than like a plain
   * document. Second, it is the largest thing on the screen before React runs,
   * and an unstyled heading is a *different size* from the styled one — so the
   * moment React painted the real hero, the browser recorded a second, later
   * largest paint and the page's LCP became "when did the JavaScript finish"
   * instead of "when did the content appear". Rendered at the same width, in
   * the same classes, the replacement does not repaint anything larger.
   *
   * The stylesheet is inlined into every page (see `inlineStyles`), so these
   * classes are already on the critical path and cost nothing extra.
   */
  /**
   * The page's own opening, in full.
   *
   * `summary` is one sentence about the page; `opening` is the page — the
   * paragraphs a reader sees first, taken from the same locale bundle the
   * application renders. Without them the shell was shorter than the page it
   * was standing in for, and the browser recorded the application's later,
   * taller paint as the largest content on the screen: LCP became "when did
   * the JavaScript finish" on every text page. With them the first paint is
   * the page, and it is the page for a reader whose scripts never run.
   */
  const opening = (route.opening ?? [])
    .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
    .join('');
  const shape = route.hero ? HERO_SHAPES[route.hero.shape] : undefined;
  const hero = shape ? shape(route.hero) : '';
  // A page whose first screen is a tool — the playground's editor — paints a block
  // far larger than any heading, so the shell has to cover the tool too or LCP moves
  // to the script. The starter snippet is real content for a reader whose scripts
  // never run, sized with the field's own classes; the fixed height is the pane the
  // hydrated page reserves, and it is a style rather than a class because no
  // component needs a min-height it does not get from `rows`.
  const callout = route.callout
    ? [
        `<div role="status" class="flex gap-2 rounded-card border p-3 border-blue/30 bg-blue-soft text-text mt-4">`,
        '<span aria-hidden="true" class="mt-0.5 shrink-0"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg></span>',
        '<div class="min-w-0">',
        `<p class="text-sm font-semibold">${escapeHtml(route.callout.title)}</p>`,
        `<div class="mt-1 text-sm text-muted"><p>${escapeHtml(route.callout.body)}</p></div>`,
        '</div>',
        '</div>',
      ].join('')
    : '';
  const snippet = route.hero?.snippet
    ? [
        '<div class="mt-4">',
        `<p class="mb-1 block text-sm font-medium">${escapeHtml(route.hero.snippet.label)}</p>`,
        `<pre class="w-full rounded-xl border border-border bg-bg p-3 text-sm font-mono" style="min-height:21.5rem"><code>${escapeHtml(
          route.hero.snippet.code,
        )}</code></pre>`,
        '</div>',
      ].join('')
    : '';
  const heading = route.path === '/' ? 'text-4xl' : 'text-3xl';
  return [
    '<div data-prerender="true">',
    feedMarker,
    '<section class="fab-container py-6 sm:py-10">',
    hero === ''
      ? [
          `<h1 class="${heading}">${escapeHtml(route.heading)}</h1>`,
          `<p class="mt-3 max-w-[60ch] text-base text-muted">${escapeHtml(route.summary)}</p>`,
        ].join('')
      : hero + callout + snippet,
    opening === '' ? '' : `<div class="mt-6 max-w-[72ch] text-base">${opening}</div>`,
    `<nav class="mt-5" aria-label="Sections"><ul class="flex flex-wrap gap-2">${links}</ul></nav>`,
    '</section>',
    '</div>',
  ].join('');
}

/**
 * Strips the placeholder head the template carries. A page with two
 * canonical links or two og:title tags is worse than a page with none: the
 * crawler picks one and nobody can predict which.
 */
export function stripTemplateHead(template) {
  return template
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/[ \t]*<meta\s+name="description"[\s\S]*?\/>\s*/i, '')
    .replace(/[ \t]*<meta\s+name="robots"[^>]*>\s*/i, '')
    .replace(
      /[ \t]*<meta\s+name="(?:application-name|apple-mobile-web-app-title|publisher|author|googlebot|bingbot|google-site-verification|msvalidate\.01|yandex-verification|p:domain_verify)"[^>]*>\s*/gi,
      '',
    )
    .replace(/[ \t]*<link\s+rel="canonical"[^>]*>\s*/i, '')
    .replace(/[ \t]*<meta\s+property="og:[\s\S]*?\/>\s*/gi, '')
    .replace(/[ \t]*<meta\s+name="twitter:[\s\S]*?\/>\s*/gi, '')
    .replace(/[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/i, '')
    .replace(/[ \t]*<!--[\s\S]*?Defaults for the social preview[\s\S]*?-->\s*/i, '');
}

export function renderPage(template, route, routes, origin = SITE_URL) {
  const head = `${renderHead(route, origin)}\n    ${renderJsonLd(route, origin)}`;
  return stripTemplateHead(template)
    .replace('</head>', `  ${head}\n  </head>`)
    .replace(
      /<div id="root">(?:<div[^>]*><\/div>)?<\/div>/i,
      `<div id="root">${renderShell(route, routes)}</div>`,
    );
}

export function renderSitemap(routes, origin = SITE_URL) {
  const entries = routes
    .map((route) =>
      [
        '  <url>',
        `    <loc>${escapeXml(absoluteUrl(route.path, origin))}</loc>`,
        `    <changefreq>${escapeXml(route.changefreq)}</changefreq>`,
        `    <priority>${route.priority.toFixed(1)}</priority>`,
        '  </url>',
      ].join('\n'),
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

export function renderRobots(disallow, origin = SITE_URL) {
  const base = origin.replace(/\/+$/, '');
  const disallowed = [...new Set(['/api/', '/auth/', ...disallow])].sort();
  const coreDisallows = ['/api/', '/auth/', '/settings', '/messages'];
  const namedGroup = (agent) => [
    `User-agent: ${agent}`,
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
  ];
  return [
    '# BSDC DEVELOPER COMMUNITY',
    `# ${base}`,
    '',
    'User-agent: *',
    'Allow: /',
    ...disallowed.map((path) => `Disallow: ${path}`),
    '',
    '# Crawl the pages, not the search results.',
    'Disallow: /search?',
    '',
    '# Search engines: the same public web, the same private doors closed.',
    ...namedGroup('Googlebot'),
    ...namedGroup('Bingbot'),
    ...namedGroup('Applebot'),
    '# Link-preview fetchers may read every public page.',
    ...namedGroup('facebookexternalhit'),
    ...namedGroup('Twitterbot'),
    ...namedGroup('LinkedInBot'),
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

async function main() {
  const { routes, disallow } = JSON.parse(await readFile(routesFile, 'utf8'));
  let openings = {};
  try {
    openings = JSON.parse(await readFile(openingsFile, 'utf8'));
  } catch {
    // A missing openings file degrades to heading+summary shells, never a
    // failed build — the same posture as the optional Vite manifest below.
  }
  const template = await readFile(join(distDir, 'index.html'), 'utf8');
  let manifest = {};
  try {
    manifest = JSON.parse(await readFile(join(distDir, '.vite', 'manifest.json'), 'utf8'));
  } catch {
    // A build without the manifest still prerenders; the pages just keep the
    // entry script as the only script on the critical path.
  }
  const styles = await readStylesheets(template, distDir);

  for (const route of routes) {
    if (Array.isArray(openings[route.path])) route.opening = openings[route.path];
    // Anything the template already preloads (the entry chunk, the vendor
    // split) is not named twice.
    const preload = modulePreloadTags(
      modulePreloadHrefs(route, manifest).filter((href) => !template.includes(href)),
    );
    const html = inlineStyles(
      renderPage(template, route, routes).replace('</head>', `  ${preload}\n  </head>`),
      styles,
    );
    const target =
      route.path === '/'
        ? join(distDir, 'index.html')
        : join(distDir, route.path.slice(1), 'index.html');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html, 'utf8');
  }

  // The manifest is a build artefact, not a public file.
  await rm(join(distDir, '.vite'), { recursive: true, force: true });

  await writeFile(join(distDir, 'sitemap-static.xml'), renderSitemap(routes), 'utf8');
  await writeFile(join(distDir, 'robots.txt'), renderRobots(disallow), 'utf8');

  process.stdout.write(`prerendered ${routes.length} routes into dist/\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await main();
}
