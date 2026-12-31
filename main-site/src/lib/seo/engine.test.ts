import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DISALLOWED_PATHS,
  STATIC_ROUTES,
  type StaticRoute,
  absoluteUrl,
  breadcrumbJsonLd,
  buildProductJsonLd,
  buildProfilePageJsonLd,
  buildSoftwareApplicationJsonLd,
  buildVideoObjectJsonLd,
  buildVendorStoreJsonLd,
  canonicalPath,
  clipText,
  escapeHtml,
  escapeXml,
  findStaticRoute,
  formatSeoTitle,
  headTags,
  isPrivatePath,
  jsonFeedPathFromRss,
  metaForPath,
  pruneJsonLd,
  robotsTxt,
  rssXml,
  sitemapIndexXml,
  sitemapXml,
  staticSitemap,
} from './engine';
import {
  modulePreloadHrefs,
  renderHead,
  renderPage,
  renderRobots,
  renderShell,
  renderSitemap,
  // The build script is plain JavaScript on purpose: it runs with bare node
  // before anything is compiled. It is imported here, through its hand
  // written declaration file, so the HTML it writes is held to the same
  // assertions as the HTML the application renders.
} from '../../../scripts/prerender.mjs';
import { en } from '../../i18n/locales/en';
import openingsJson from './prerender-openings.json';

const ORIGIN = 'https://www.bsdc.info.bd';
const OPENINGS = openingsJson as unknown as Record<string, readonly string[]>;

/** The hero a route claims — or a failure that says which route had none. */
function heroOf(route: StaticRoute) {
  const hero = route.hero;
  if (hero === undefined) throw new Error(`${route.path} carries no hero`);
  return hero;
}

describe('one canonical form for a URL', () => {
  it('folds the ways a link can be written into one', () => {
    expect(canonicalPath('/About/')).toBe('/about');
    expect(canonicalPath('about')).toBe('/about');
    expect(canonicalPath('//shop///thing//')).toBe('/shop/thing');
    expect(canonicalPath('/post#comments')).toBe('/post');
    expect(canonicalPath('')).toBe('/');
  });

  it('drops the parameters that identify a campaign, not a page', () => {
    expect(canonicalPath('/jobs?utm_source=newsletter&utm_medium=email')).toBe('/jobs');
    expect(canonicalPath('/p/a?fbclid=xyz')).toBe('/p/a');
    expect(canonicalPath('/search?q=react&utm_campaign=x')).toBe('/search?q=react');
  });

  it('keeps the parameters that identify a page, in a stable order', () => {
    expect(canonicalPath('/search?page=2&q=rust')).toBe('/search?page=2&q=rust');
    expect(canonicalPath('/search?q=rust&page=2')).toBe('/search?page=2&q=rust');
  });

  it('builds an absolute URL without doubling the slash on the home page', () => {
    expect(absoluteUrl('/', ORIGIN)).toBe('https://www.bsdc.info.bd/');
    expect(absoluteUrl('/about/', `${ORIGIN}/`)).toBe('https://www.bsdc.info.bd/about');
  });
});

describe('pages that must never be indexed', () => {
  it('recognises a private area and everything under it', () => {
    expect(isPrivatePath('/messages')).toBe(true);
    expect(isPrivatePath('/messages/abc')).toBe(true);
    expect(isPrivatePath('/Settings/')).toBe(true);
    expect(isPrivatePath('/admin/analytics')).toBe(true);
    expect(isPrivatePath('/jobs')).toBe(false);
  });

  it('treats a record editor as private without swallowing the record itself', () => {
    expect(isPrivatePath('/projects/padma-river-monitor/edit')).toBe(true);
    expect(isPrivatePath('/create')).toBe(true);
    // A member may publish a project whose slug is `edit`, so that permalink has
    // to stay crawlable and only the path below it is an editor. The database is
    // asked the same question by scripts/db-prove/t37.mjs.
    expect(isPrivatePath('/projects/edit')).toBe(false);
    expect(isPrivatePath('/projects/edit/edit')).toBe(true);
  });

  it('names an area rather than every word that begins with those letters', () => {
    expect(isPrivatePath('/auth')).toBe(true);
    expect(isPrivatePath('/author/raha')).toBe(false);
    expect(isPrivatePath('/cartography')).toBe(false);
    expect(isPrivatePath('/createbridge')).toBe(false);
  });

  it('withholds them in the metadata rather than hoping a component remembers', () => {
    expect(metaForPath('/messages/123').robots).toBe('noindex,nofollow');
    expect(metaForPath('/jobs').robots).toBe('index,follow,max-image-preview:large');
  });

  it('never lists a private path in a sitemap, even if asked to', () => {
    const xml = sitemapXml([{ loc: '/settings' }, { loc: '/jobs' }], ORIGIN);
    expect(xml).not.toContain('/settings');
    expect(xml).toContain('/jobs');
  });
});

describe('what a page says about itself', () => {
  it('has a title and a description for every static route', () => {
    for (const route of STATIC_ROUTES) {
      expect(route.title.length).toBeGreaterThan(10);
      expect(route.title.length).toBeLessThanOrEqual(70);
      expect(route.description.length).toBeGreaterThan(50);
      expect(route.description.length).toBeLessThanOrEqual(180);
      expect(route.path).toBe(canonicalPath(route.path));
    }
  });

  it('never lists the same route twice', () => {
    const paths = STATIC_ROUTES.map((route) => route.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('falls back to the site description for a page nobody has written copy for', () => {
    expect(findStaticRoute('/not-a-route')).toBeNull();
    expect(metaForPath('/not-a-route').description.length).toBeGreaterThan(10);
  });

  it('cuts overlong text on a word boundary', () => {
    expect(clipText('Bangladesh Software Development Community', 20).endsWith('…')).toBe(true);
    expect(clipText('  spaced   out ', 50)).toBe('spaced out');
  });
});

describe('escaping', () => {
  it('escapes the five characters XML cares about', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;');
  });

  it('escapes HTML without inventing entities', () => {
    expect(escapeHtml('A & B <c> "d"')).toBe('A &amp; B &lt;c&gt; &quot;d&quot;');
  });
});

describe('the files crawlers fetch', () => {
  it('writes a valid static sitemap covering every public route', () => {
    const xml = staticSitemap(ORIGIN);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml.match(/<url>/g)).toHaveLength(STATIC_ROUTES.length);
    expect(xml).toContain('<loc>https://www.bsdc.info.bd/</loc>');
    expect(xml).toContain('<priority>1.0</priority>');
  });

  it('omits a lastmod it cannot vouch for', () => {
    expect(sitemapXml([{ loc: '/a', lastmod: 'who knows' }], ORIGIN)).not.toContain('<lastmod>');
    expect(sitemapXml([{ loc: '/a', lastmod: '2026-02-03T00:00:00Z' }], ORIGIN)).toContain(
      '<lastmod>2026-02-03</lastmod>',
    );
  });

  it('writes a sitemap index of files', () => {
    const xml = sitemapIndexXml([{ loc: '/sitemaps/posts-1.xml', lastmod: null }], ORIGIN);
    expect(xml).toContain('<loc>https://www.bsdc.info.bd/sitemaps/posts-1.xml</loc>');
  });

  it('disallows every private area in robots.txt and points at the sitemap', () => {
    const txt = robotsTxt(ORIGIN);
    for (const path of DISALLOWED_PATHS) expect(txt).toContain(`Disallow: ${path}`);
    expect(txt).toContain('Sitemap: https://www.bsdc.info.bd/sitemap.xml');
  });

  it('writes an RSS feed with escaped titles and RFC 822 dates', () => {
    const xml = rssXml(
      [
        {
          path: '/p/hello',
          title: 'Tabs & spaces',
          summary: 'A short post about whitespace.',
          published: '2026-03-04T05:06:07Z',
          author: 'Ayesha Rahman',
        },
      ],
      ORIGIN,
    );
    expect(xml).toContain('<title>Tabs &amp; spaces</title>');
    expect(xml).toContain('<pubDate>Wed, 04 Mar 2026 05:06:07 GMT</pubDate>');
    expect(xml).toContain('<guid isPermaLink="true">https://www.bsdc.info.bd/p/hello</guid>');
  });

  it('leaves out a date it cannot parse rather than writing Invalid Date', () => {
    const xml = rssXml(
      [{ path: '/p/a', title: 'A', summary: 'B', published: 'soon', author: 'C' }],
      ORIGIN,
    );
    expect(xml).not.toContain('pubDate');
  });
});

describe('structured data', () => {
  it('drops empty properties rather than emitting them', () => {
    expect(pruneJsonLd({ a: 'x', b: '', c: null, d: [], e: { f: '' }, g: { h: 'i' } })).toEqual({
      a: 'x',
      g: { h: 'i' },
    });
  });

  it('numbers breadcrumbs from one and makes every item absolute', () => {
    const json = JSON.parse(
      breadcrumbJsonLd(
        [
          { name: 'Home', path: '/' },
          { name: 'Jobs', path: '/jobs' },
        ],
        ORIGIN,
      ),
    ) as { itemListElement: { position: number; item: string }[] };
    expect(json.itemListElement[0]?.position).toBe(1);
    expect(json.itemListElement[1]?.item).toBe('https://www.bsdc.info.bd/jobs');
  });
});

describe('the build-time prerender and the application agree', () => {
  const home = STATIC_ROUTES[0]!;

  it('produces exactly the head the engine would produce', () => {
    expect(renderHead(home, ORIGIN)).toBe(headTags(metaForPath(home.path), ORIGIN));
  });

  it('agrees for every route, which is the point of the assertion', () => {
    for (const route of STATIC_ROUTES) {
      expect(renderHead(route, ORIGIN)).toBe(headTags(metaForPath(route.path), ORIGIN));
    }
  });

  it('writes the same sitemap and robots.txt as the engine', () => {
    expect(renderSitemap(STATIC_ROUTES, ORIGIN)).toBe(staticSitemap(ORIGIN));
    expect(renderRobots(DISALLOWED_PATHS, ORIGIN)).toBe(robotsTxt(ORIGIN));
  });

  it('preloads every direct route dependency without walking into shared chunks', () => {
    const directImports = Array.from({ length: 15 }, (_, index) => `icon-${index}`);
    const manifest = {
      'src/routes/PlaygroundPage.tsx': {
        file: 'assets/PlaygroundPage.js',
        imports: directImports,
      },
      ...Object.fromEntries(
        directImports.map((key, index) => [
          key,
          { file: `assets/icon-${index}.js`, imports: ['shared-grandchild'] },
        ]),
      ),
      'shared-grandchild': { file: 'assets/shared-grandchild.js' },
    };

    expect(modulePreloadHrefs({ component: 'PlaygroundPage' }, manifest)).toEqual([
      '/assets/PlaygroundPage.js',
      ...directImports.map((_key, index) => `/assets/icon-${index}.js`),
    ]);
  });

  it('puts words inside the root element for a crawler that runs no scripts', () => {
    const shell = renderShell(home, STATIC_ROUTES);
    // Styled with the page's own classes rather than a bare tag: the shell is
    // the no-JavaScript page and the first paint, so it has to render at the
    // size the real heading will render at. See renderShell.
    expect(shell).toContain(`<h1 class="mt-2 text-4xl">${heroOf(home).title}</h1>`);
    expect(shell).toContain('class="fab-container');
    expect(shell).toContain('text-base text-muted');
    expect(shell).toContain('href="/jobs"');
    expect(shell).not.toContain(`href="${home.path}"`);
  });

  it('paints the hero the page will paint, so LCP is the words and not the script', () => {
    // LCP compares paint *areas*, so a shell that loses to the page it stands in for
    // hands the metric to the script: the score becomes "when did the JavaScript
    // finish". Two quiet regressions do that — the wording drifts (the shell once
    // carried the site's name while the page rendered a longer sentence, which wrapped
    // to a second line and covered more), or the component changes size. So the words
    // are checked against the English catalogue and the classes against the source of
    // the component that owns each shape.
    const locale = readFileSync(resolve(process.cwd(), 'src/i18n/locales/en.ts'), 'utf8');
    const owners: Record<string, string> = {
      home: 'src/routes/HomePage.tsx',
      listHero: 'src/design-system/ListHero.tsx',
      sectionHeading: 'src/design-system/SectionHeading.tsx',
    };
    const withHero = STATIC_ROUTES.filter((route) => route.hero !== undefined);
    expect(withHero.map((route) => route.path).sort()).toEqual([
      '/',
      '/learn',
      '/playground',
      '/projects',
    ]);
    for (const route of withHero) {
      const hero = heroOf(route);
      const shell = renderShell(route, STATIC_ROUTES);
      const ownerPath = owners[hero.shape];
      if (ownerPath === undefined) throw new Error(`the ${hero.shape} shape names no owner`);
      // The page's own file is an owner as well: a shell block that stands in for
      // the page's editor pane is styled with the page's classes, not the heading's.
      const owner = [
        ownerPath,
        `src/routes/${route.component}.tsx`,
        'src/design-system/Alert.tsx',
        'src/design-system/TextareaField.tsx',
      ]
        .map((one) => readFileSync(resolve(process.cwd(), one), 'utf8'))
        .join('\n');

      // The words are the page's words, not a summary of them.
      expect(locale).toContain(`'${hero.title}'`);
      expect(locale).toContain(`'${hero.description}'`);
      expect(shell).toContain(`>${hero.title}</h1>`);
      expect(shell).toContain(`>${hero.description}</p>`);
      if (hero.snippet !== undefined) {
        // The starter code is the page's, not an invention of the shell, and the label
        // is the field's own word from the catalogue the page reads.
        expect(owner).toContain(hero.snippet.code);
        expect(locale).toContain(`'${hero.snippet.label}'`);
        expect(shell).toContain(`>${hero.snippet.label}</p>`);
      }

      // And every class the shell puts on the hero's own elements is a class the
      // component that owns the shape still uses.
      // The hero block alone: the opening paragraphs and the section pills below it
      // belong to the shell, not to the page's heading, and their classes are the
      // shell's own business.
      const heroStart = shell.indexOf('>', shell.indexOf('fab-container')) + 1;
      const stops = [shell.indexOf('<nav class="mt-5"'), shell.indexOf('<div class="mt-6')].filter(
        (index) => index >= 0,
      );
      const heroMarkup = shell.slice(
        heroStart,
        stops.length > 0 ? Math.min(...stops) : shell.length,
      );
      const classes = [
        ...new Set(
          [...heroMarkup.matchAll(/class="([^"]+)"/g)]
            .flatMap((match) => (match[1] ?? '').split(' '))
            .filter((one) => one !== ''),
        ),
      ];
      expect(classes.length).toBeGreaterThan(3);
      for (const one of classes) {
        expect(owner).toContain(one);
      }
    }
  });

  it('keeps the playground safety callout ahead of its editor in the first paint', () => {
    const route = STATIC_ROUTES.find((candidate) => candidate.path === '/playground');
    if (!route?.callout) throw new Error('the playground route needs its first-screen callout');
    const shell = renderShell(route, STATIC_ROUTES);
    const page = readFileSync(resolve(process.cwd(), 'src/routes/PlaygroundPage.tsx'), 'utf8');
    const locale = readFileSync(resolve(process.cwd(), 'src/i18n/locales/en.ts'), 'utf8');
    const calloutIndex = shell.indexOf(`>${route.callout.title}</p>`);
    const bodyIndex = shell.indexOf(`>${route.callout.body}</p>`);
    const editorIndex = shell.indexOf('<pre class="w-full rounded-xl');
    const interactiveCalloutIndex = page.indexOf('<Alert tone="info"');
    const interactiveEditorIndex = page.indexOf('<TextareaField');

    expect(locale).toContain(`sandboxTitle: '${route.callout.title}'`);
    expect(locale).toContain(`'${route.callout.body}'`);
    expect(calloutIndex).toBeGreaterThan(-1);
    expect(bodyIndex).toBeGreaterThan(calloutIndex);
    expect(editorIndex).toBeGreaterThan(bodyIndex);
    expect(interactiveCalloutIndex).toBeGreaterThan(-1);
    expect(interactiveEditorIndex).toBeGreaterThan(interactiveCalloutIndex);
    expect(shell).toContain('role="status" class="flex gap-2 rounded-card border p-3');
  });

  it('replaces the template head and root rather than appending to them', () => {
    const template = [
      '<!doctype html><html><head><title>Old</title>',
      '<meta name="description" content="Old" />',
      '<meta name="robots" content="index,follow" />',
      '<link rel="canonical" href="https://www.bsdc.info.bd/" />',
      '<meta property="og:title" content="Old" />',
      '<meta name="twitter:title" content="Old" />',
      '</head><body><div id="root"></div></body></html>',
    ].join('\n');
    const html = renderPage(template, home, STATIC_ROUTES, ORIGIN);
    expect(html).not.toContain('content="Old"');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html.match(/name="robots"/g)).toHaveLength(1);
    expect(html).toContain('application/ld+json');
    expect(html).toContain(
      '<h1 class="mt-2 text-4xl">A fast, open developer network built in Bangladesh for the world</h1>',
    );
  });

  it('leaves the real template with exactly one of each head tag', () => {
    const template = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const html = renderPage(template, STATIC_ROUTES[1]!, STATIC_ROUTES, ORIGIN);
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html.match(/property="og:url"/g)).toHaveLength(1);
    expect(html.match(/name="twitter:image"/g)).toHaveLength(1);
    expect(html).toContain('href="https://www.bsdc.info.bd/about"');
  });
});

describe('enterprise title, canonical and head signals', () => {
  it('formats every title the same way, idempotently', () => {
    expect(formatSeoTitle('Privacy Policy — BSDC', '/privacy')).toBe(
      'Privacy Policy | BSDC DEVELOPER COMMUNITY',
    );
    expect(formatSeoTitle('Privacy Policy | BSDC DEVELOPER COMMUNITY', '/privacy')).toBe(
      'Privacy Policy | BSDC DEVELOPER COMMUNITY',
    );
    expect(formatSeoTitle('Anything', '/')).toBe('BSDC DEVELOPER COMMUNITY — Official Portal');
    expect(formatSeoTitle('', '/about')).toBe('BSDC DEVELOPER COMMUNITY');
    expect(metaForPath('/').title).toBe('BSDC DEVELOPER COMMUNITY — Official Portal');
    expect(metaForPath('/about').title.endsWith('| BSDC DEVELOPER COMMUNITY')).toBe(true);
  });

  it('never lets the SEO-preview switch into a canonical URL', () => {
    expect(canonicalPath('/p/hello?__seo_preview=1&utm_source=news')).toBe('/p/hello');
    expect(canonicalPath('/p/hello?lang=en&__seo_preview=1')).toBe('/p/hello?lang=en');
  });

  it('emits the full technical and social head on every static route', () => {
    const head = headTags(metaForPath('/about'), ORIGIN);
    for (const fragment of [
      '<meta name="application-name" content="BSDC DEVELOPER COMMUNITY" />',
      '<meta name="apple-mobile-web-app-title" content="BSDC DEVELOPER COMMUNITY" />',
      '<meta name="publisher" content="RRC Development" />',
      '<meta name="bingbot"',
      '<meta property="og:image:type" content="image/png" />',
      '<meta name="twitter:creator" content="@bsdcrrc" />',
      '<title>About BSDC — who we are and who runs it | BSDC DEVELOPER COMMUNITY</title>',
    ]) {
      expect(head).toContain(fragment);
    }
    // No placeholder verification meta is ever invented.
    expect(head).not.toContain('google-site-verification');
    expect(head).not.toContain('example.com');
    expect(head).not.toContain('undefined');
  });

  it('declares explicit crawler groups in robots.txt', () => {
    const txt = robotsTxt(ORIGIN);
    expect(txt).toContain('User-agent: Googlebot');
    expect(txt).toContain('User-agent: Bingbot');
    expect(txt).toContain('User-agent: facebookexternalhit');
    expect(txt).toContain('Disallow: /api/');
    expect(txt).toContain('Disallow: /auth/');
  });
});

describe('route-entity JSON-LD builders', () => {
  it('builds a pruned Product with offers only when a price exists', () => {
    const priced = buildProductJsonLd(
      {
        name: 'Keyboard',
        description: 'Hot-swap.',
        path: '/marketplace/product/1',
        price: 4250,
        currency: 'BDT',
        sku: 'kb-1',
        brand: 'Dhaka Gear',
        inStock: true,
        ratingValue: 4.8,
        reviewCount: 12,
      },
      ORIGIN,
    );
    expect(priced['@type']).toBe('Product');
    expect(priced['@id']).toBe(`${ORIGIN}/marketplace/product/1#product`);
    const offers = priced['offers'] as Record<string, unknown>;
    expect(offers['price']).toBe(4250);
    expect(offers['availability']).toBe('https://schema.org/InStock');
    expect(JSON.stringify(priced)).not.toContain('example.com');

    const bare = buildProductJsonLd({ name: 'Keyboard', path: '/shop/keyboard' }, ORIGIN);
    expect(bare['offers']).toBeUndefined();
    expect(bare['image']).toBeUndefined();
  });

  it('builds ProfilePage, SoftwareApplication and VideoObject nodes', () => {
    const profile = buildProfilePageJsonLd(
      {
        name: 'Ada Lovelace',
        username: 'ada',
        path: '/@ada',
        description: 'Engineer.',
        knowsAbout: ['TypeScript', 'React'],
        website: 'https://ada.example',
      },
      ORIGIN,
    );
    expect(profile['@type']).toBe('ProfilePage');
    const person = profile['mainEntity'] as Record<string, unknown>;
    expect(person['@id']).toBe(`${ORIGIN}/@ada`);
    expect(person['knowsAbout']).toEqual(['TypeScript', 'React']);
    expect(person['sameAs']).toEqual(['https://ada.example']);

    const software = buildSoftwareApplicationJsonLd(
      {
        name: 'Playground',
        path: '/playground',
        codeRepository: 'https://github.com/bsdc-info-bd/bsdc',
        programmingLanguage: ['TypeScript'],
      },
      ORIGIN,
    );
    expect(software['@type']).toBe('SoftwareApplication');
    expect(software['operatingSystem']).toBe('Web');
    expect((software['offers'] as Record<string, unknown>)['price']).toBe(0);

    const video = buildVideoObjectJsonLd(
      {
        name: 'Intro',
        thumbnailUrl: 'https://i.ibb.co.example/t.jpg',
        uploadDate: '2026-12-01T00:00:00.000Z',
        embedUrl: 'https://www.youtube.com/embed/abc',
      },
      ORIGIN,
    );
    expect(video['@type']).toBe('VideoObject');
    expect(video['uploadDate']).toBe('2026-12-01T00:00:00.000Z');
    expect(JSON.stringify(video)).not.toContain('undefined');
  });
});

describe('JSON Feed discovery and honest store ratings', () => {
  it('derives the JSON Feed twin of an RSS path, query included', () => {
    expect(jsonFeedPathFromRss('/rss.xml')).toBe('/feed.json');
    expect(jsonFeedPathFromRss('/rss.xml?tag=react')).toBe('/feed.json?tag=react');
    expect(jsonFeedPathFromRss('/feed.json')).toBeNull();
    expect(jsonFeedPathFromRss('/about')).toBeNull();
  });

  it('never fills priceRange with a currency code on the Store node', () => {
    const store = buildVendorStoreJsonLd({
      slug: 'acme-store',
      name: 'Acme Store',
      ratingValue: 4.5,
      reviewCount: 2,
    });
    expect(store).not.toHaveProperty('priceRange');
    expect(store['aggregateRating']).toMatchObject({ ratingValue: 4.5, reviewCount: 2 });
  });
});

describe('prerender openings carry each page\u2019s own copy (no empty shells)', () => {
  it('opens /about with the entity paragraph React renders first', () => {
    const about = STATIC_ROUTES.find((route) => route.path === '/about');
    if (!about) throw new Error('missing /about static route');
    const opening = OPENINGS['/about'];
    expect(opening?.[0]).toBe(en.about.entityBody);
    expect(opening?.[1]).toBe(en.about.missionBody);
    const shell = renderShell({ ...about, opening }, STATIC_ROUTES);
    expect(shell).toContain(escapeHtml(en.about.entityBody));
    expect(shell.indexOf(escapeHtml(en.about.missionBody))).toBeGreaterThan(
      shell.indexOf(escapeHtml(en.about.entityBody)),
    );
  });

  it('keeps every opening paragraph verbatim catalogue copy', () => {
    const catalogue = new Set<string>();
    const visit = (value: unknown): void => {
      if (typeof value === 'string') catalogue.add(value);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(visit);
    };
    visit(en);
    expect(Object.keys(OPENINGS).length).toBeGreaterThanOrEqual(16);
    for (const [path, paragraphs] of Object.entries(OPENINGS)) {
      expect(paragraphs.length, path).toBeGreaterThan(0);
      for (const paragraph of paragraphs) {
        expect(catalogue.has(paragraph), `${path}: ${paragraph.slice(0, 48)}`).toBe(true);
      }
    }
  });

  it('gives every static route except the marketplace a non-empty opening', () => {
    for (const route of STATIC_ROUTES) {
      if (route.path === '/marketplace') continue;
      expect(OPENINGS[route.path]?.length ?? 0, route.path).toBeGreaterThan(0);
    }
  });
});
