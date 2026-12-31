import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildEdgeRecordGraph,
  bodyParagraphsHtml,
  buildEntityNode,
  buildJsonFeed,
  crumbsForPath,
  detectBot,
  isSeoPreviewRequest,
  isValidIndexNowKey,
  ogImageUrl,
  ogTypeForSeoPath,
  submitIndexNow,
  verificationMetaTags,
  type EdgeSeoMeta,
} from './seo';

const ORIGIN = 'https://site.example';
const META: EdgeSeoMeta = {
  title: 'A page — BSDC',
  description: 'A description of the page.',
  source: 'post',
  updated_at: '2026-12-01T10:00:00.000Z',
};

function graphOf(html: string): Record<string, unknown>[] {
  const json = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
  return (JSON.parse(json) as { '@graph': Record<string, unknown>[] })['@graph'];
}

function nodeOfType(graph: readonly Record<string, unknown>[], type: string) {
  return graph.find((node) => node['@type'] === type);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('crawler and link-preview detection', () => {
  it('classifies search engines, social previews and humans', () => {
    expect(
      detectBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'),
    ).toEqual({
      isBot: true,
      category: 'search',
      token: 'googlebot',
    });
    expect(
      detectBot('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)').category,
    ).toBe('search');
    expect(detectBot('facebookexternalhit/1.1').category).toBe('social');
    expect(detectBot('Twitterbot/1.0').category).toBe('social');
    expect(detectBot('WhatsApp/2.23.24.76 A').category).toBe('social');
    expect(detectBot('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)').category).toBe(
      'social',
    );
    expect(detectBot('LinkedInBot/1.0').category).toBe('social');
    expect(detectBot('Mozilla/5.0 Applebot/0.1').category).toBe('search');
    expect(
      detectBot(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
      ),
    ).toEqual({ isBot: false, category: 'human', token: '' });
    expect(detectBot(null).category).toBe('human');
    expect(detectBot('').isBot).toBe(false);
  });

  it('forces the crawler view with ?__seo_preview=1 only', () => {
    expect(isSeoPreviewRequest(new URL('https://site.example/p/x?__seo_preview=1'))).toBe(true);
    expect(isSeoPreviewRequest(new URL('https://site.example/p/x?__seo_preview=0'))).toBe(false);
    expect(isSeoPreviewRequest(new URL('https://site.example/p/x'))).toBe(false);
  });
});

describe('breadcrumbs derived from the path', () => {
  it('walks Home > Section > Page for nested records', () => {
    const crumbs = crumbsForPath('/jobs/react-developer', 'React Developer');
    expect(crumbs).toEqual([
      { name: 'Home', path: '/' },
      { name: 'Jobs', path: '/jobs' },
      { name: 'React Developer', path: '/jobs/react-developer' },
    ]);
  });

  it('keeps a profile as Home > Page', () => {
    expect(crumbsForPath('/@ada', 'Ada')).toEqual([
      { name: 'Home', path: '/' },
      { name: 'Ada', path: '/@ada' },
    ]);
    expect(crumbsForPath('/', '')).toEqual([{ name: 'Home', path: '/' }]);
  });
});

describe('edge Knowledge Graph entities', () => {
  it('emits an enriched Organization and WebSite on every record page', () => {
    const graph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/p/hello',
        meta: META,
        canonical: `${ORIGIN}/p/hello`,
        image: `${ORIGIN}/og/og-image.png`,
        origin: ORIGIN,
        entity: null,
      }),
    );
    const org = nodeOfType(graph, 'Organization') as Record<string, unknown>;
    expect(org['@id']).toBe(`${ORIGIN}/#organization`);
    expect(org['description']).toContain('operated by RRC');
    expect(org['knowsAbout']).toContain('Open Source Software');
    expect(org['sameAs']).toContain('https://www.crunchbase.com/organization/rrc-development');
    expect(org['sameAs']).toContain('https://github.com/bsdc-info-bd/bsdc');
    const parent = org['parentOrganization'] as Record<string, unknown>;
    expect(parent['sameAs']).toEqual(['https://www.crunchbase.com/organization/rrc-development']);
    const founder = org['founder'] as Record<string, unknown>;
    expect(founder['name']).toBe('Rizwan Rahim Chowdhury');
    expect(founder['jobTitle']).toBe('CEO & Founder');

    const site = nodeOfType(graph, 'WebSite') as Record<string, unknown>;
    const action = site['potentialAction'] as Record<string, unknown>;
    expect(action['@type']).toBe('SearchAction');
  });

  it('builds a JobPosting with salary, location rules and dates', () => {
    const graph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/jobs/react-developer',
        meta: META,
        canonical: `${ORIGIN}/jobs/react-developer`,
        image: `${ORIGIN}/og/og-image.png`,
        origin: ORIGIN,
        entity: {
          kind: 'job',
          title: 'React Developer',
          description: 'Build interfaces.',
          body: 'Build interfaces with React.',
          company: 'Acme Ltd',
          job_type: 'full_time',
          work_mode: 'remote',
          city: '',
          country: 'BD',
          salary_min: 60000,
          salary_max: 90000,
          salary_currency: 'BDT',
          salary_period: 'month',
          skills: ['React', 'TypeScript'],
          published_at: '2026-12-01T00:00:00.000Z',
          expires_at: '2027-01-01T00:00:00.000Z',
        },
      }),
    );
    const job = nodeOfType(graph, 'JobPosting') as Record<string, unknown>;
    expect(job['title']).toBe('React Developer');
    expect(job['employmentType']).toBe('FULL_TIME');
    expect(job['jobLocationType']).toBe('TELECOMMUTE');
    expect(job['datePosted']).toBe('2026-12-01T00:00:00.000Z');
    expect(job['validThrough']).toBe('2027-01-01T00:00:00.000Z');
    const salary = job['baseSalary'] as Record<string, unknown>;
    expect(salary['currency']).toBe('BDT');
    expect((salary['value'] as Record<string, unknown>)['minValue']).toBe(60000);

    const crumbs = nodeOfType(graph, 'BreadcrumbList') as Record<string, unknown>;
    const items = crumbs['itemListElement'] as Record<string, unknown>[];
    expect(items.map((item) => item['position'])).toEqual([1, 2, 3]);
    expect(items[2]?.['item']).toBe(`${ORIGIN}/jobs/react-developer`);
  });

  it('builds a Product with taka price, stock state and rating', () => {
    const graph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/marketplace/product/abc',
        meta: META,
        canonical: `${ORIGIN}/marketplace/product/abc`,
        image: 'https://i.ibb.co.example/p.jpg',
        origin: ORIGIN,
        entity: {
          kind: 'product',
          id: 'abc',
          sku: 'abc',
          name: 'Mechanical Keyboard',
          description: 'Hot-swap board.',
          price: 4250,
          currency: 'BDT',
          stock: 7,
          brand: 'Dhaka Gear',
          vendor_name: 'Dhaka Gear',
          rating_value: 4.8,
          review_count: 12,
        },
      }),
    );
    const product = nodeOfType(graph, 'Product') as Record<string, unknown>;
    expect(product['@id']).toBe(`${ORIGIN}/marketplace/product/abc#product`);
    const offers = product['offers'] as Record<string, unknown>;
    expect(offers['price']).toBe(4250);
    expect(offers['priceCurrency']).toBe('BDT');
    expect(offers['availability']).toBe('https://schema.org/InStock');
    expect(offers['hasMerchantReturnPolicy']).toBeDefined();
    expect(offers['shippingDetails']).toBeDefined();
    expect((product['aggregateRating'] as Record<string, unknown>)['ratingValue']).toBe(4.8);
  });

  it('builds ProfilePage > Person and QAPage for question posts', () => {
    const profileGraph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/@ada',
        meta: META,
        canonical: `${ORIGIN}/@ada`,
        image: 'https://i.ibb.co.example/a.jpg',
        origin: ORIGIN,
        entity: {
          kind: 'profile',
          display_name: 'Ada Lovelace',
          username: 'ada',
          bio: 'Engineer.',
          skills: ['TypeScript'],
          website: 'https://ada.example',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      }),
    );
    const page = nodeOfType(profileGraph, 'ProfilePage') as Record<string, unknown>;
    const person = page['mainEntity'] as Record<string, unknown>;
    expect(person['@type']).toBe('Person');
    expect(person['@id']).toBe(`${ORIGIN}/@ada`);
    expect(person['knowsAbout']).toEqual(['TypeScript']);

    const qaGraph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/p/how-to-test',
        meta: META,
        canonical: `${ORIGIN}/p/how-to-test`,
        image: `${ORIGIN}/og/og-image.png`,
        origin: ORIGIN,
        entity: {
          kind: 'post',
          post_kind: 'question',
          title: 'How do I test edge functions?',
          description: 'Question body.',
          body: 'Question body.',
          language: 'en',
          author_name: 'Ada',
          author_username: 'ada',
          published_at: '2026-12-01T00:00:00.000Z',
          comments_count: 3,
          tags: ['testing'],
        },
      }),
    );
    const qa = nodeOfType(qaGraph, 'QAPage') as Record<string, unknown>;
    expect(qa).toBeDefined();
    const question = qa['mainEntity'] as Record<string, unknown>;
    expect(question['@type']).toBe('Question');
    expect(question['answerCount']).toBe(3);
  });

  it('keeps a path-based fallback so an unmigrated RPC never degrades a page', () => {
    const graph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/badge/debugging-pro',
        meta: META,
        canonical: `${ORIGIN}/badge/debugging-pro`,
        image: `${ORIGIN}/og/og-image.png`,
        origin: ORIGIN,
        entity: null,
      }),
    );
    expect(nodeOfType(graph, 'Achievement')).toBeDefined();
    const serialized = JSON.stringify(graph);
    expect(serialized).not.toContain('example.com');
    expect(serialized).not.toContain('undefined');
    for (const node of graph) {
      const id = node['@id'];
      if (typeof id === 'string') expect(id.startsWith(`${ORIGIN}/`)).toBe(true);
    }
  });
});

describe('dynamic OG urls, og types and verification tags', () => {
  it('encodes the dynamic card URL', () => {
    const url = ogImageUrl(ORIGIN, {
      title: 'Hello & welcome',
      description: 'A test',
      type: 'article',
      path: '/p/hello',
    });
    expect(url.startsWith(`${ORIGIN}/api/og?`)).toBe(true);
    expect(url).toContain('title=Hello');
    expect(url).toContain('path=%2Fp%2Fhello');
  });

  it('maps paths to og types', () => {
    expect(ogTypeForSeoPath('/p/x')).toBe('article');
    expect(ogTypeForSeoPath('/@ada')).toBe('profile');
    expect(ogTypeForSeoPath('/jobs/x')).toBe('product');
    expect(ogTypeForSeoPath('/marketplace/product/1')).toBe('product');
    expect(ogTypeForSeoPath('/about')).toBe('website');
  });

  it('emits only configured verification tokens', () => {
    expect(verificationMetaTags({})).toEqual([]);
    expect(
      verificationMetaTags({ VITE_GOOGLE_SITE_VERIFICATION: 'abc123', BING_VERIFICATION: 'xyz' }),
    ).toEqual([
      '<meta name="google-site-verification" content="abc123" />',
      '<meta name="msvalidate.01" content="xyz" />',
    ]);
  });
});

describe('JSON Feed', () => {
  it('builds spec-shaped items from the shared post rows', () => {
    const feed = buildJsonFeed(
      [
        {
          slug: 'hello',
          title: 'Hello',
          excerpt: 'A summary',
          body: 'Full body',
          cover_url: 'https://i.ibb.co.example/c.jpg',
          published_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-02T00:00:00.000Z',
          language: 'en',
          author_name: 'Ada',
          author_username: 'ada',
          tags: ['react'],
          comments_count: 2,
        },
      ],
      ORIGIN,
    );
    expect(feed.version).toBe('https://jsonfeed.org/version/1.1');
    const items = feed.items as Record<string, unknown>[];
    expect(items[0]?.['id']).toBe(`${ORIGIN}/p/hello`);
    expect(items[0]?.['summary']).toBe('A summary');
    expect(items[0]?.['tags']).toEqual(['react']);
    const authors = items[0]?.['authors'] as Record<string, unknown>[];
    expect(authors[0]?.['url']).toBe(`${ORIGIN}/@ada`);
  });
});

describe('IndexNow submission', () => {
  it('validates keys and posts host, key and keyLocation', async () => {
    expect(isValidIndexNowKey('5f6041ad86678167338c3ddd308d12a3')).toBe(true);
    expect(isValidIndexNowKey('short')).toBe(false);
    expect(isValidIndexNowKey('has spaces in it ok')).toBe(false);

    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('ok', { status: 200 }));
    const result = await submitIndexNow(
      { INDEXNOW_KEY: '5f6041ad86678167338c3ddd308d12a3' },
      ORIGIN,
      [`${ORIGIN}/p/hello`, `${ORIGIN}/p/hello`],
      fetchMock as unknown as typeof fetch,
    );
    expect(result).toEqual({ ok: true, status: 200, submitted: 1 });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body['host']).toBe('site.example');
    expect(body['keyLocation']).toBe(`${ORIGIN}/5f6041ad86678167338c3ddd308d12a3.txt`);
    expect(body['urlList']).toEqual([`${ORIGIN}/p/hello`]);

    const refused = await submitIndexNow(
      { INDEXNOW_KEY: 'bad' },
      ORIGIN,
      [`${ORIGIN}/p/hello`],
      fetchMock as unknown as typeof fetch,
    );
    expect(refused.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('enterprise graph depth: honest ratings, speakable articles, counters', () => {
  const articleEntity = {
    kind: 'post',
    post_kind: 'article',
    title: 'Deep Dive',
    body: 'one two three four five six seven',
    language: 'en',
    published_at: '2026-12-01T00:00:00.000Z',
    tags: ['react'],
    author_username: 'ada',
    author_name: 'Ada',
    comments_count: 3,
    likes_count: 9,
  };
  const articleNode = () =>
    buildEntityNode({
      seoPath: '/p/deep-dive',
      meta: META,
      canonical: `${ORIGIN}/p/deep-dive`,
      image: `${ORIGIN}/cover.jpg`,
      origin: ORIGIN,
      entity: articleEntity,
    }) as Record<string, unknown>;

  it('describes the article image as a captioned ImageObject', () => {
    expect(articleNode()['image']).toEqual({
      '@type': 'ImageObject',
      url: `${ORIGIN}/cover.jpg`,
      caption: 'Deep Dive',
    });
  });

  it('adds wordCount, timeRequired and speakable for articles (client parity)', () => {
    const node = articleNode();
    expect(node['@type']).toBe('BlogPosting');
    expect(node['wordCount']).toBe(7);
    expect(node['timeRequired']).toBe('PT1M');
    expect(node['speakable']).toEqual({
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', 'article p'],
    });
    expect(node['isPartOf']).toEqual({ '@id': `${ORIGIN}/#website` });
    expect(node['interactionStatistic']).toBeUndefined();
  });

  it('gives forum posts Like/Comment counters instead of article fields', () => {
    const node = buildEntityNode({
      seoPath: '/p/deep-dive',
      meta: META,
      canonical: `${ORIGIN}/p/deep-dive`,
      image: `${ORIGIN}/cover.jpg`,
      origin: ORIGIN,
      entity: { ...articleEntity, post_kind: 'post' },
    }) as Record<string, unknown>;
    expect(node['@type']).toBe('DiscussionForumPosting');
    expect(node['speakable']).toBeUndefined();
    expect(node['wordCount']).toBeUndefined();
    const stats = node['interactionStatistic'] as Record<string, unknown>[];
    expect(stats).toHaveLength(2);
    expect(stats[0]).toMatchObject({
      interactionType: 'https://schema.org/LikeAction',
      userInteractionCount: 9,
    });
    expect(stats[1]).toMatchObject({
      interactionType: 'https://schema.org/CommentAction',
      userInteractionCount: 3,
    });
  });

  it('uses an ImageObject for the fallback Article shape too', () => {
    const node = buildEntityNode({
      seoPath: '/p/deep-dive',
      meta: META,
      canonical: `${ORIGIN}/p/deep-dive`,
      image: `${ORIGIN}/cover.jpg`,
      origin: ORIGIN,
      entity: null,
    }) as Record<string, unknown>;
    expect(node['@type']).toBe('Article');
    expect(node['image']).toMatchObject({ '@type': 'ImageObject', url: `${ORIGIN}/cover.jpg` });
  });

  it('never lends a vendor rating to a COD product, but honours real ones', () => {
    const base = {
      seoPath: '/marketplace/product/abc',
      meta: META,
      canonical: `${ORIGIN}/marketplace/product/abc`,
      image: `${ORIGIN}/p.jpg`,
      origin: ORIGIN,
    };
    const cod = buildEntityNode({
      ...base,
      entity: {
        kind: 'product',
        name: 'Rice',
        title: 'Rice',
        price: 450,
        stock: 5,
        status: 'in_stock',
        vendor_name: 'Store',
      },
    }) as Record<string, unknown>;
    expect(cod['aggregateRating']).toBeUndefined();

    const legacy = buildEntityNode({
      ...base,
      entity: {
        kind: 'product',
        name: 'Widget',
        title: 'Widget',
        price: 250,
        stock: 5,
        status: 'active',
        vendor_name: 'Legacy Shop',
        rating_value: 4.5,
        review_count: 2,
      },
    }) as Record<string, unknown>;
    expect(legacy['aggregateRating']).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.5,
      reviewCount: 2,
    });
  });

  it('carries the vendor aggregateRating on the Store, with no priceRange filler', () => {
    const base = {
      seoPath: '/marketplace/shop/acme',
      meta: META,
      canonical: `${ORIGIN}/marketplace/shop/acme`,
      image: `${ORIGIN}/p.jpg`,
      origin: ORIGIN,
    };
    const rated = buildEntityNode({
      ...base,
      entity: { kind: 'vendor', name: 'Acme', rating_value: 4, review_count: 2 },
    }) as Record<string, unknown>;
    expect(rated['@type']).toBe('Store');
    expect(rated['aggregateRating']).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4,
      reviewCount: 2,
    });
    expect(rated).not.toHaveProperty('priceRange');

    const quiet = buildEntityNode({
      ...base,
      entity: { kind: 'vendor', name: 'Quiet', review_count: 0, rating_value: null },
    }) as Record<string, unknown>;
    expect(quiet['aggregateRating']).toBeUndefined();
    expect(quiet).not.toHaveProperty('priceRange');
  });

  it('counts followers on the Person only when the profile carries the count', () => {
    const base = {
      seoPath: '/@ada',
      meta: META,
      canonical: `${ORIGIN}/@ada`,
      image: `${ORIGIN}/a.jpg`,
      origin: ORIGIN,
    };
    const followed = buildEntityNode({
      ...base,
      entity: { kind: 'profile', display_name: 'Ada', username: 'ada', followers_count: 42 },
    }) as Record<string, unknown>;
    const person = followed['mainEntity'] as Record<string, unknown>;
    expect(person['interactionStatistic']).toEqual([
      {
        '@type': 'InteractionCounter',
        interactionType: 'https://schema.org/FollowAction',
        userInteractionCount: 42,
      },
    ]);

    const quiet = buildEntityNode({
      ...base,
      entity: { kind: 'profile', display_name: 'Ada', username: 'ada', followers_count: 0 },
    }) as Record<string, unknown>;
    expect(
      (quiet['mainEntity'] as Record<string, unknown>)['interactionStatistic'],
    ).toBeUndefined();
  });

  it('marks job postings as directly applicable on BSDC', () => {
    const node = buildEntityNode({
      seoPath: '/jobs/react-dev',
      meta: META,
      canonical: `${ORIGIN}/jobs/react-dev`,
      image: `${ORIGIN}/p.jpg`,
      origin: ORIGIN,
      entity: {
        kind: 'job',
        title: 'React Dev',
        company: 'Acme',
        job_type: 'full_time',
        work_mode: 'remote',
        id: 'job-1',
      },
    }) as Record<string, unknown>;
    expect(node['@type']).toBe('JobPosting');
    expect(node['directlyApply']).toBe(true);
  });

  it('keeps every @id unique and absolute across the whole graph', () => {
    const graph = graphOf(
      buildEdgeRecordGraph({
        seoPath: '/p/deep-dive',
        meta: META,
        canonical: `${ORIGIN}/p/deep-dive`,
        image: `${ORIGIN}/cover.jpg`,
        origin: ORIGIN,
        entity: articleEntity,
      }),
    );
    // A definition carries @type beside its @id; a bare { '@id': ... } node is
    // a reference and may legitimately repeat. Definitions must be unique and
    // every reference must resolve to a definition in the same graph.
    const definitions: string[] = [];
    const references: string[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        if (typeof record['@id'] === 'string') {
          if ('@type' in record) definitions.push(record['@id']);
          else references.push(record['@id'] as string);
        }
        Object.values(record).forEach(walk);
      }
    };
    walk(graph);
    expect(definitions.length).toBeGreaterThan(3);
    expect(new Set(definitions).size).toBe(definitions.length);
    for (const ref of references) expect(definitions).toContain(ref);
    for (const id of [...definitions, ...references]) {
      expect(id.startsWith(ORIGIN)).toBe(true);
    }
    expect(JSON.stringify(graph)).not.toContain('undefined');
    expect(nodeOfType(graph, 'BreadcrumbList')).toBeDefined();
  });
});

describe('bodyParagraphsHtml (the record’s own words, server-side)', () => {
  it('breaks blank lines into paragraphs and folds single newlines', () => {
    const html = bodyParagraphsHtml('First para\ncontinues here.\n\nSecond para.');
    expect(html).toBe('<p>First para continues here.</p><p>Second para.</p>');
  });

  it('escapes markup so a body can never inject elements', () => {
    const html = bodyParagraphsHtml('Hello <script>alert(1)</script> & bye');
    expect(html).toBe('<p>Hello &lt;script&gt;alert(1)&lt;/script&gt; &amp; bye</p>');
    expect(html).not.toContain('<script>');
  });

  it('carries a long body in full up to the documented cap', () => {
    const body = `${'x'.repeat(14990)}TAIL`;
    const html = bodyParagraphsHtml(body);
    expect(html).toContain('TAIL');
    expect(bodyParagraphsHtml('y'.repeat(70_000), 60_000)).toHaveLength(60_007);
  });

  it('returns empty for a blank body so callers can fall back', () => {
    expect(bodyParagraphsHtml('   \n\n  ')).toBe('');
    expect(bodyParagraphsHtml('')).toBe('');
  });
});
