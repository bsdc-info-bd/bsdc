import {
  escapeHtml,
  HOME_FEED_SELECTOR,
  homeFeedQuery,
  renderHomeFeed,
  renderHomeFeedJsonLd,
  renderHomeFeedPreload,
  type HomeFeedPost,
} from '../src/lib/seo/home-feed';
import { isEdgeNoindexPath, matchAppRoute } from '../src/lib/seo/app-routes';
import { evaluateEdgeIp, isPreviewOrLocalHost, type EdgeIpEnv } from './_edge-ip-security';
import {
  countTags,
  DIRECTORY_FEED_BY_PATH,
  DIRECTORY_FEED_LIMIT,
  DIRECTORY_TAG_LIMIT,
  directoryFeedRestQuery,
  directoryFeedRpc,
  renderDirectoryFeed,
  renderDirectoryFeedJsonLd,
  type DirectoryFeedKey,
} from './_lib/directory-feed';
import {
  articleMetaFromEntity,
  buildEdgeRecordGraph,
  clipText,
  asNumber,
  asString,
  asStringArray,
  bodyParagraphsHtml,
  detectBot,
  isSeoPreviewRequest,
  ogImageUrl,
  ogTypeForSeoPath,
  organizationNode,
  pruneJsonLd,
  verificationMetaTags,
  websiteNode,
  type VerificationEnv,
} from './_lib/seo';

export { detectBot, isSeoPreviewRequest } from './_lib/seo';
import {
  fetchWithTimeout,
  resolveSupabasePublic,
  rpc,
  siteOrigin,
  supabaseAnonHeaders,
  type RpcEnv,
} from './_rpc';

/**
 * Cloudflare Pages Function — middleware for every request.
 *
 * Two jobs, both of which only the edge can do.
 *
 * A URL that has moved is answered with a redirect before the single-page
 * application loads, so the visitor makes one request and the search engine
 * sees a proper 301 rather than a 200 followed by a client-side jump.
 *
 * A URL whose content lives in the database — a post, a product, a course —
 * is served the application shell with its own title, description and share
 * image written into the head. React writes the same values again on
 * hydration; the difference is that a crawler or a link preview fetcher that
 * never runs a script now gets them too.
 *
 * Every HTML response is classified by User-Agent (`x-bsdc-seo-bot`:
 * search | social | preview | human) and `?__seo_preview=1` forces the
 * crawler view for instant verification of any URL. Record pages with no
 * uploaded cover image point `og:image` at the dynamic `/api/og` card.
 *
 * The home page gets the same treatment for its feed: the newest public posts
 * are written into the shell as real articles and as an ItemList, so the front
 * door of the site is readable before anybody signs in — and readable to
 * something that will never sign in at all. That response is cached at the
 * edge for five minutes, which is what keeps it fast.
 */
interface SeoRow {
  path: string;
  title: string;
  description: string;
  image_url: string;
  canonical: string;
  robots: string;
  source: string;
  updated_at?: string | null;
}

interface RedirectRow {
  target: string;
  status: number;
}

/**
 * Addresses whose title, description and image live in the database. Every one
 * of these is looked up with seo_for_path, which answers for a missing record as
 * well, so a crawler never gets the site's home description for a page that is
 * not there. Member permalinks (/@name, and the bare /name form) are looked up
 * through the route match, not this list.
 */
/** Static SPA destinations whose metadata still comes from Postgres. */
const DATABASE_SEO_PAGES = new Set(['/badges', '/leaderboard', '/digest']);

const RECORD_PAGES = [
  /^\/p\/[^/]+$/,
  /^\/p\/[^/]+\/comments\/[^/]+$/,
  /^\/shop\/[^/]+$/,
  /^\/marketplace\/shop\/[^/]+$/,
  /^\/marketplace\/vendor\/[^/]+$/,
  /^\/marketplace\/product\/[^/]+$/,
  /^\/learn\/[^/]+$/,
  /^\/g\/[^/]+$/,
  /^\/g\/[^/]+\/c\/[^/]+$/,
  /^\/projects\/[^/]+$/,
  /^\/jobs\/[^/]+$/,
  /^\/events\/[^/]+$/,
  /^\/freelance\/[^/]+$/,
  /^\/tag\/[^/]+$/,
  /^\/badge\/[^/]+$/,
  /^\/notices(?:\/[^/]+)?$/,
  /^\/news(?:\/[^/]+)?$/,
  /^\/c\/[^/]+$/,
  /^\/cert\/[^/]+$/,
];

function isRecordPage(pathname: string): boolean {
  return RECORD_PAGES.some((pattern) => pattern.test(pathname));
}

/**
 * Translates nested SPA routes onto the `seo_for_path` lookup key understood by
 * Postgres (`0106`), while preserving the visitor's own `canonical` path.
 *
 * Without this mapping:
 *   - `/g/<slug>/c/<channel>` passed `slug/c/channel` into `groups.slug` and
 *     matched `v_path like '/g/%'` → false HTTP 404 (`source: 'missing'`).
 *   - `/marketplace/vendor/<slug>` fell through to the generic site description
 *     instead of reading the vendor's active `/marketplace/shop/<slug>` card.
 */
export function seoLookupPathFor(pathname: string): string {
  const channelMatch = /^\/g\/([^/]+)\/c\/[^/]+$/.exec(pathname);
  if (channelMatch?.[1]) return `/g/${channelMatch[1]}`;
  const vendorMatch = /^\/marketplace\/vendor\/([^/]+)$/.exec(pathname);
  if (vendorMatch?.[1]) return `/marketplace/shop/${vendorMatch[1]}`;
  return pathname;
}

/**
 * Public build-artifact assets that contain zero member data and must never
 * block on an edge IP RPC round-trip (eliminates 10–25 cold-start RPC calls
 * per page view and keeps icons, manifests, and Android App Links reachable).
 */
export function isPublicBuildAssetPath(pathname: string): boolean {
  return (
    /^\/(?:assets|audio|fonts|icons|og|\.well-known)\//.test(pathname) ||
    pathname === '/favicon.ico' ||
    pathname === '/favicon.svg' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/robots.txt' ||
    pathname === '/sw.js' ||
    pathname === '/apple-touch-icon.png' ||
    /\.(?:js|mjs|css|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|wav|mp3|ogg|map|webmanifest)$/i.test(
      pathname,
    )
  );
}

class SetText {
  constructor(private readonly value: string) {}
  element(element: Element): void {
    element.setInnerContent(this.value);
  }
}

class ReplaceInner {
  constructor(private readonly html: string) {}
  element(element: Element): void {
    element.setInnerContent(this.html, { html: true });
  }
}

class AppendHtml {
  constructor(private readonly html: string) {}
  element(element: Element): void {
    element.append(this.html, { html: true });
  }
}

class SetAttribute {
  constructor(
    private readonly name: string,
    private readonly value: string,
  ) {}
  element(element: Element): void {
    element.setAttribute(this.name, this.value);
  }
}

class RemoveElement {
  element(element: Element): void {
    element.remove();
  }
}

function edgeAlternateLangUrl(canonical: string, lang: 'bn' | 'en'): string {
  try {
    const parsed = new URL(canonical);
    parsed.searchParams.set('lang', lang);
    return parsed.toString();
  } catch {
    return `${canonical}${canonical.includes('?') ? '&' : '?'}lang=${lang}`;
  }
}

function ogTypeForPath(seoPath: string): string {
  return ogTypeForSeoPath(seoPath);
}

/**
 * The JSON-LD graph for a database-backed record. Comment permalinks keep
 * their dedicated Comment shape (the parent post is the `about`); every
 * other record delegates to the shared edge builders in `_lib/seo.ts`,
 * which enrich the node from `seo_entity_for_path` when it is available
 * and fall back to the generic WebPage shape when it is not.
 */
export function edgeRecordJsonLd(
  seoPath: string,
  meta: SeoRow,
  canonical: string,
  image: string,
  origin: string,
  entity?: Record<string, unknown> | null,
): string {
  const base = origin.replace(/\/+$/, '');
  if (meta.source === 'comment') {
    const modified =
      typeof meta.updated_at === 'string' && meta.updated_at.trim().length > 0
        ? { dateModified: meta.updated_at.trim() }
        : {};
    const parentCanonical = canonical.split('/comments/')[0] || canonical;
    const graph = pruneJsonLd({
      '@context': 'https://schema.org',
      '@graph': [
        organizationNode(origin),
        websiteNode(origin),
        {
          '@type': 'Comment',
          '@id': canonical,
          url: canonical,
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
          text: meta.description,
          image,
          ...modified,
          about: { '@type': 'CreativeWork', url: parentCanonical },
          publisher: { '@id': `${base}/#organization` },
        },
      ],
    });
    return `<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, '\\u003c')}</script>`;
  }
  return buildEdgeRecordGraph({
    seoPath,
    meta: {
      title: meta.title,
      description: meta.description,
      source: meta.source,
      updated_at: meta.updated_at,
    },
    canonical,
    image,
    origin,
    entity: entity ?? null,
  });
}

export function edgeRecordShell(
  meta: SeoRow,
  origin: string,
  image?: string,
  entity?: Record<string, unknown> | null,
): string {
  const base = origin.replace(/\/+$/, '');
  const sections = [
    ['/', 'Home'],
    ['/marketplace', 'Marketplace'],
    ['/jobs', 'Jobs'],
    ['/freelance', 'Freelance'],
    ['/projects', 'Projects'],
    ['/learn', 'Learning'],
    ['/groups', 'Groups'],
    ['/events', 'Events'],
  ]
    .map(([href, label]) => `<li><a href="${base}${href}">${label}</a></li>`)
    .join('');

  const cover =
    image !== undefined &&
    /^https:\/\/[^\s"'<>]+$/.test(image) &&
    !image.endsWith('/og/og-image.png')
      ? `<figure><img src="${escapeHtml(image)}" alt="${escapeHtml(meta.title)}" width="1200" height="630" /></figure>`
      : '';

  // The record itself, complete: byline, the full body (0231) as paragraphs,
  // and the structured facts a reader needs without the app. An entity the
  // database could not enrich (or a pre-0231 deployment) degrades to the
  // meta description paragraph — never to an empty shell.
  const e = entity ?? {};
  const kind = asString(e.kind);
  const facts: string[] = [];
  const fact = (label: string, value: string): void => {
    if (value.trim() !== '') {
      facts.push(`<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>`);
    }
  };
  const listFact = (label: string, values: readonly string[]): void => {
    const clean = values.map((value) => value.trim()).filter((value) => value !== '');
    if (clean.length > 0) fact(label, clean.join(', '));
  };
  const linkFact = (label: string, url: string): void => {
    if (/^https:\/\/[^\s"'<>]+$/.test(url)) {
      facts.push(
        `<li><strong>${escapeHtml(label)}:</strong> <a href="${escapeHtml(url)}">${escapeHtml(url.replace(/^https?:\/\//, ''))}</a></li>`,
      );
    }
  };
  const amount = (value: number | null): string =>
    value === null ? '' : value.toLocaleString('en-US');
  const rangeOrSingle = (lo: string, hi: string): string =>
    lo !== '' && hi !== '' && lo !== hi ? `${lo}\u2013${hi}` : lo || hi;

  const bodyHtml = bodyParagraphsHtml(asString(e.body) || asString(e.bio));
  const lead = bodyHtml === '' ? `<p>${escapeHtml(meta.description)}</p>` : bodyHtml;

  const username = asString(e.author_username) || asString(e.username);
  const authorName = asString(e.author_name) || asString(e.display_name);
  const bylineParts: string[] = [];
  if (authorName !== '') {
    bylineParts.push(
      /^[A-Za-z0-9_.-]+$/.test(username)
        ? `By <a href="${base}/@${encodeURIComponent(username)}">${escapeHtml(authorName)}</a>`
        : `By ${escapeHtml(authorName)}`,
    );
  }
  const published = asString(e.published_at);
  if (published !== '') {
    bylineParts.push(
      `<time datetime="${escapeHtml(published)}">${escapeHtml(published.slice(0, 10))}</time>`,
    );
  }
  const byline = bylineParts.length > 0 ? `<p>${bylineParts.join(' \u00b7 ')}</p>` : '';

  switch (kind) {
    case 'post': {
      const tags = asStringArray(e.tags).filter((tag) => /^[a-z0-9-]+$/.test(tag));
      if (tags.length > 0) {
        facts.push(
          `<li><strong>Tags:</strong> ${tags.map((tag) => `<a href="${base}/tag/${tag}">#${escapeHtml(tag)}</a>`).join(' \u00b7 ')}</li>`,
        );
      }
      break;
    }
    case 'profile': {
      listFact('Skills', asStringArray(e.skills));
      listFact('Interests', asStringArray(e.interests));
      fact('Location', asString(e.location));
      linkFact('Website', asString(e.website));
      fact('Followers', amount(asNumber(e.followers_count)));
      fact('Posts', amount(asNumber(e.posts_count)));
      break;
    }
    case 'job': {
      fact('Company', asString(e.company));
      fact(
        'Type',
        [asString(e.job_type).replace(/_/g, ' '), asString(e.work_mode), asString(e.level)]
          .filter((part) => part !== '')
          .join(' \u00b7 '),
      );
      fact(
        'Location',
        [asString(e.city), asString(e.country)].filter((part) => part !== '').join(', '),
      );
      fact(
        'Salary',
        [
          rangeOrSingle(amount(asNumber(e.salary_min)), amount(asNumber(e.salary_max))),
          `${asString(e.salary_currency)}${asString(e.salary_period) !== '' ? `/${asString(e.salary_period)}` : ''}`,
        ]
          .filter((part) => part !== '')
          .join(' '),
      );
      listFact('Skills', asStringArray(e.skills));
      break;
    }
    case 'gig': {
      fact(
        'Budget',
        [
          rangeOrSingle(amount(asNumber(e.budget_min)), amount(asNumber(e.budget_max))),
          asString(e.currency),
        ]
          .filter((part) => part !== '')
          .join(' '),
      );
      fact(
        'Duration',
        asNumber(e.duration_days) !== null ? `${asNumber(e.duration_days)} days` : '',
      );
      listFact('Skills', asStringArray(e.skills));
      break;
    }
    case 'product': {
      const price = asNumber(e.price);
      fact('Price', price !== null ? `${amount(price)} ${asString(e.currency) || 'BDT'}` : '');
      fact('Seller', asString(e.vendor_name) || asString(e.brand));
      fact('Availability', asString(e.status).replace(/_/g, ' '));
      break;
    }
    case 'vendor': {
      fact('Location', asString(e.place_label) || asString(e.city));
      break;
    }
    case 'event': {
      fact('Starts', asString(e.starts_at).replace('T', ' ').slice(0, 16));
      fact('Mode', asString(e.mode));
      fact('Venue', [asString(e.venue), asString(e.city)].filter((part) => part !== '').join(', '));
      break;
    }
    case 'project': {
      listFact('Tech', asStringArray(e.tech));
      fact('License', asString(e.license));
      linkFact('Code', asString(e.repo_url));
      linkFact('Demo', asString(e.demo_url));
      break;
    }
    case 'course': {
      fact('Level', asString(e.level));
      fact('Lessons', amount(asNumber(e.lesson_count)));
      fact(
        'Duration',
        asNumber(e.duration_minutes) !== null ? `${asNumber(e.duration_minutes)} minutes` : '',
      );
      break;
    }
    case 'group': {
      fact('Members', amount(asNumber(e.members_count)));
      fact('Posts', amount(asNumber(e.posts_count)));
      break;
    }
    default:
      break;
  }
  const factsHtml = facts.length > 0 ? `<ul>${facts.join('')}</ul>` : '';

  return [
    '<article>',
    cover,
    `<h1>${escapeHtml(meta.title)}</h1>`,
    byline,
    lead,
    factsHtml,
    '</article>',
    `<nav aria-label="Sections"><ul>${sections}</ul></nav>`,
  ].join('');
}
/** The newest public posts, as the anonymous visitor would read them. */
async function fetchHomeFeed(env: RpcEnv, limit: number): Promise<HomeFeedPost[]> {
  const target = resolveSupabasePublic(env);
  if (target === null) return [];
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/${homeFeedQuery(limit)}`,
      { headers: supabaseAnonHeaders(target.key) },
      5_000,
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return [];
    }
    const rows = (await response.json()) as HomeFeedPost[];
    return Array.isArray(rows) ? rows : [];
  } catch {
    // An unreachable database costs the feed copy, never the page.
    return [];
  }
}

type DirectoryRow = Readonly<Record<string, unknown>>;

/**
 * A directory landing's first listing, read the way the browser reads it:
 * the public RPC for the sections that have one, the same RLS-filtered REST
 * read otherwise, and tag counts aggregated here from the newest published
 * public posts. Any failure is an empty list — the prerendered shell (with
 * the page's own opening copy) is served exactly as built.
 */
async function fetchDirectoryFeed(env: RpcEnv, key: DirectoryFeedKey): Promise<DirectoryRow[]> {
  const rpcCall = directoryFeedRpc(key, DIRECTORY_FEED_LIMIT);
  if (rpcCall !== null) {
    const rows = await rpc<DirectoryRow[]>(env, rpcCall.name, { ...rpcCall.args });
    return Array.isArray(rows) ? rows : [];
  }
  const query = directoryFeedRestQuery(key, key === 'tags' ? 200 : DIRECTORY_FEED_LIMIT);
  if (query === null) return [];
  const target = resolveSupabasePublic(env);
  if (target === null) return [];
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/${query}`,
      {
        headers: supabaseAnonHeaders(target.key),
      },
      5_000,
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return [];
    }
    const rows = (await response.json()) as DirectoryRow[];
    if (!Array.isArray(rows)) return [];
    return key === 'tags' ? countTags(rows, DIRECTORY_TAG_LIMIT) : rows;
  } catch {
    return [];
  }
}

function isStaticAssetPath(pathname: string): boolean {
  return (
    /^\/(?:api|__|assets|audio|fonts|icons|\.well-known)\//.test(pathname) ||
    /\.(?:js|mjs|css|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|wav|mp3|ogg|map|json|webmanifest|txt|xml)$/i.test(
      pathname,
    )
  );
}

function safeRedirectTarget(rawTarget: string, origin: string, search: string): string | null {
  const trimmed = rawTarget.trim();
  if (trimmed === '' || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (trimmed.startsWith('/')) {
    try {
      const resolved = new URL(`${trimmed}${search}`, origin);
      if (resolved.origin !== origin) return null;
      return resolved.href;
    } catch {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'bsdc.info.bd' || host.endsWith('.bsdc.info.bd')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function restrictedResponse(
  request: Request,
  reason: string | null,
  legalNotice: string | null,
): Response {
  const isApi = new URL(request.url).pathname.startsWith('/api/');
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
  if (isApi) {
    return new Response(JSON.stringify({ blocked: true, reason, legalNotice }), {
      status: 403,
      headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
    });
  }
  if (!request.headers.get('accept')?.includes('text/html')) {
    return new Response('Access to BSDC is restricted for this network address.', {
      status: 403,
      headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const title = 'BSDC access restricted';
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#7f1018;color:#fff;font:16px/1.65 system-ui,-apple-system,Segoe UI,sans-serif;display:grid;place-items:center;padding:24px}.notice{width:min(100%,760px);border:1px solid #ffffff70;border-radius:18px;padding:clamp(24px,5vw,48px);background:#951a24;box-shadow:0 24px 80px #30080b80}h1{font-size:clamp(2rem,7vw,3.5rem);line-height:1.08;margin:0 0 20px}p{max-width:68ch}.label{font-size:.82rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#ffd7d7}a{color:white;text-decoration:underline}footer{margin-top:28px;border-top:1px solid #ffffff55;padding-top:18px;font-size:.9rem;color:#ffe8e8}</style></head><body><main class="notice" role="main"><p class="label">BSDC DEVELOPER COMMUNITY</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(legalNotice || 'Access from this network has been restricted under the platform rules.')}</p>${reason ? `<p><strong>Recorded reason:</strong> ${escapeHtml(reason)}</p>` : ''}<footer>This is a platform access notice, not a court judgment. If you believe this restriction is mistaken, contact BSDC support through an unblocked network and include the time you saw this notice.</footer></main></body></html>`;
  return new Response(body, {
    status: 403,
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  });
}

function securityCheckUnavailableResponse(request: Request, reason: string): Response {
  const headers: Record<string, string> = {
    'cache-control': 'no-store',
    'retry-after': '30',
    'x-robots-tag': 'noindex, nofollow',
    'x-bsdc-edge-ip': reason,
    'x-content-type-options': 'nosniff',
  };
  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith('/api/')) {
    return new Response(
      JSON.stringify({ error: 'Network access checks are temporarily unavailable.' }),
      {
        status: 503,
        headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
      },
    );
  }
  if (!request.headers.get('accept')?.includes('text/html')) {
    return new Response(
      'BSDC is temporarily unavailable while network access checks are unavailable.',
      {
        status: 503,
        headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
      },
    );
  }
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>BSDC temporarily unavailable</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1411;color:#ecfdf5;font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;padding:24px}.card{width:min(100%,520px);border:1px solid #10b98140;border-radius:18px;padding:32px;background:#101f1a;box-shadow:0 24px 64px #00000066}.eyebrow{font-size:.78rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#34d399;margin:0 0 10px}h1{font-size:clamp(1.6rem,4.5vw,2.1rem);line-height:1.18;margin:0 0 12px}p{margin:0 0 20px;color:#d1fae5}a.btn{display:inline-block;padding:10px 20px;border-radius:10px;background:#10b981;color:#052e1c;font-weight:700;text-decoration:none}a.btn:hover{background:#34d399}</style></head><body><main class="card" role="main"><p class="eyebrow">BSDC DEVELOPER COMMUNITY</p><h1>BSDC is temporarily unavailable</h1><p>We cannot verify network access right now. Please try again in a few moments.</p><a class="btn" href="">Try again</a></main></body></html>',
    { status: 503, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } },
  );
}

/** Clones headers safely so immutable responses (e.g. `Response.redirect`) never throw. */
function attachResponseHeaders(response: Response, extra: Record<string, string>): Response {
  const entries = Object.entries(extra);
  if (entries.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of entries) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * The cache invariants a deploy cannot live without, applied to every response
 * above whatever `_headers` expresses per path.
 *
 * A document served from a cache is a document that asks for chunk names the
 * next deployment does not ship: every module script then answers with a 404
 * HTML page ("Failed to load module script ... text/html") and the site renders
 * with no styles and no content while the very same build works fine on a
 * preview alias nobody had cached. Two rules therefore hold everywhere:
 *
 *   1. Every HTML document revalidates on each navigation (`no-cache`). A
 *      document may still live at the edge (`s-maxage`) — the home feed is one
 *      query per five minutes for everybody — but a browser must never be
 *      handed a document stale: `stale-while-revalidate` on a document is
 *      precisely how a pre-deploy shell survives the deploy that replaces it.
 *   2. A build asset that does not exist answers `no-store`. Caching an
 *      absence under the year-long immutable `/assets/*` rule would pin a 404
 *      HTML page in front of a hash a later deployment ships again.
 *
 * Responses that already carry `no-store` (the Firebase auth helper, the
 * playground runner) are deliberate and are left exactly as they are.
 */
export function applyCachePolicy(pathname: string, response: Response): Response {
  const contentType = response.headers.get('content-type') ?? '';
  const isHtml = contentType.includes('text/html');
  const missingAsset = isPublicBuildAssetPath(pathname) && response.status >= 400;
  if (!isHtml && !missingAsset) return response;
  const current = response.headers.get('cache-control') ?? '';
  if (!missingAsset && current.includes('no-store')) return response;
  const headers = new Headers(response.headers);
  if (missingAsset) {
    headers.set('cache-control', 'no-store');
  } else {
    const edge = /s-maxage=(\d+)/.exec(current);
    headers.set(
      'cache-control',
      edge?.[1] ? `public, max-age=0, must-revalidate, s-maxage=${edge[1]}` : 'no-cache',
    );
    // The crawlable shell differs by reader (bot vs human), so a shared
    // cache must key HTML on the User-Agent or one reader inherits the
    // other's document.
    const vary = headers.get('vary') ?? '';
    const varyParts = vary
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part !== '');
    if (!varyParts.includes('*') && !varyParts.includes('user-agent')) {
      headers.set('vary', vary === '' ? 'User-Agent' : `${vary}, User-Agent`);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const runOnRequest: PagesFunction<EdgeIpEnv> = async (context) => {
  const url = new URL(context.request.url);
  const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
  const isPreviewOrLocal = isPreviewOrLocalHost(url.hostname);
  const extraHeaders: Record<string, string> = {};
  // Crawler / link-preview classification. The rewrite below runs for every
  // reader (a human without JavaScript gets the same crawlable shell), but
  // the category is recorded on every response, and ?__seo_preview=1 forces
  // the crawler view so any URL can be verified exactly as a bot sees it.
  const bot = detectBot(context.request.headers.get('user-agent'));
  extraHeaders['x-bsdc-seo-bot'] = bot.category;
  if (bot.token !== '') extraHeaders['x-bsdc-seo-bot-token'] = bot.token;
  if (isSeoPreviewRequest(url)) extraHeaders['x-bsdc-seo-preview'] = '1';

  // Prevent search engines from indexing branch or commit preview aliases.
  if (isPreviewOrLocal && url.hostname.toLowerCase().endsWith('.pages.dev')) {
    extraHeaders['x-robots-tag'] = 'noindex, nofollow';
  }

  // Always let health probes and public static build artifacts through without
  // blocking on edge-IP verification (zero user data; prevents 10–25 cold RPCs
  // per page view and keeps uptime monitors & Android App Links reachable).
  const isHealthProbe =
    pathname === '/api/health' &&
    (context.request.method === 'GET' || context.request.method === 'HEAD');
  if (isHealthProbe || isPublicBuildAssetPath(pathname)) {
    const assetResponse = await context.next();
    return attachResponseHeaders(assetResponse, extraHeaders);
  }

  // Cloudflare overwrites CF-Connecting-IP at its edge. On canonical production
  // hosts (`bsdc.info.bd`, `*.bsdc.info.bd`, `bsdc.pages.dev`) and any unknown
  // host, missing config or an unavailable RPC MUST fail closed so an outage
  // cannot silently disable permanent IP bans.
  //
  // On explicit non-production preview/local hosts (`*.bsdc.pages.dev`,
  // `localhost`, `127.0.0.1`), Cloudflare Pages isolates Preview secrets from
  // Production: when configured, real IP ban enforcement STILL runs (HTTP 403);
  // when Preview secrets or `cf-connecting-ip` are absent, serve the preview
  // with an explicit `x-bsdc-edge-ip` diagnostic header instead of HTTP 503.
  const clientIp = context.request.headers.get('cf-connecting-ip')?.trim() ?? '';
  if (!clientIp) {
    if (!isPreviewOrLocal) {
      return securityCheckUnavailableResponse(context.request, 'missing-client-ip');
    }
    extraHeaders['x-bsdc-edge-ip'] = 'preview-no-client-ip';
  } else {
    const check = await evaluateEdgeIp(clientIp, context.env);
    if (check.status === 'ok') {
      if (check.decision.banned) {
        return restrictedResponse(
          context.request,
          check.decision.reason,
          check.decision.legalNotice,
        );
      }
      if (check.stale) {
        extraHeaders['x-bsdc-edge-ip'] = 'stale-allow';
      }
    } else {
      const reason = check.status === 'unconfigured' ? check.reason : check.status;
      if (!isPreviewOrLocal) {
        return securityCheckUnavailableResponse(context.request, reason);
      }
      extraHeaders['x-bsdc-edge-ip'] = `preview-${reason}`;
    }
  }

  // Never run SEO/database redirects in front of auth callbacks, feeds or assets.
  if (pathname === '/playground/runner' || isStaticAssetPath(pathname)) {
    const passthrough = await context.next();
    return attachResponseHeaders(passthrough, extraHeaders);
  }

  // 1. Has this URL moved?
  if (context.request.method === 'GET' && pathname !== '/') {
    const moved = await rpc<RedirectRow[]>(context.env, 'follow_redirect', { p_path: pathname });
    const row = Array.isArray(moved) ? moved[0] : null;
    if (row && row.target) {
      const target = safeRedirectTarget(
        row.target,
        siteOrigin(context.env, context.request),
        url.search,
      );
      if (target !== null) {
        return attachResponseHeaders(Response.redirect(target, row.status || 301), extraHeaders);
      }
    }
  }

  const response = await context.next();
  const contentType = response.headers.get('content-type') ?? '';

  // 1b. The home page carries the live feed in its HTML.
  if (
    pathname === '/' &&
    context.request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html')
  ) {
    try {
      const posts = await fetchHomeFeed(context.env, 12);
      if (posts.length > 0) {
        const origin = siteOrigin(context.env, context.request);
        const transformed = new HTMLRewriter()
          .on(HOME_FEED_SELECTOR, new ReplaceInner(renderHomeFeed(posts, origin)))
          // The preload first: the browser needs it before it starts the bundle,
          // and the JSON-LD can wait behind it.
          .on('head', new AppendHtml(renderHomeFeedPreload(posts)))
          .on('head', new AppendHtml(renderHomeFeedJsonLd(posts, origin)))
          .on(
            'head',
            new AppendHtml(
              verificationMetaTags(context.env as unknown as VerificationEnv).join('\n    '),
            ),
          )
          .transform(response);
        // Five minutes at the edge: the page is the same for everybody, and the
        // feed is one query per five minutes rather than one per visitor. The
        // browser side is `max-age=0, must-revalidate` on purpose — a document
        // served stale across a deploy asks for chunk names that no longer
        // exist, which renders the whole site without styles or scripts.
        return attachResponseHeaders(transformed, {
          ...extraHeaders,
          'cache-control':
            'public, max-age=0, must-revalidate, s-maxage=60, stale-while-revalidate=300',
        });
      }
    } catch {
      // Never crash the home page if edge feed hydration hits a transient error.
    }
    return attachResponseHeaders(response, extraHeaders);
  }

  // 1c. Directory landings carry their first real listing in the HTML —
  // the home-feed pattern per section. The prerender marked the slot; the
  // database's own public read fills it. Empty stays exactly as built.
  const directoryKey = DIRECTORY_FEED_BY_PATH[pathname];
  if (
    directoryKey !== undefined &&
    context.request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html')
  ) {
    try {
      const rows = await fetchDirectoryFeed(context.env, directoryKey);
      const origin = siteOrigin(context.env, context.request);
      const feedHtml = renderDirectoryFeed(directoryKey, rows, origin);
      if (feedHtml !== '') {
        const transformed = new HTMLRewriter()
          .on(`div[data-prerender-feed="${directoryKey}"]`, new ReplaceInner(feedHtml))
          .on('head', new AppendHtml(renderDirectoryFeedJsonLd(directoryKey, rows, origin)))
          .transform(response);
        return attachResponseHeaders(transformed, {
          ...extraHeaders,
          'cache-control':
            'public, max-age=0, must-revalidate, s-maxage=60, stale-while-revalidate=300',
        });
      }
    } catch {
      // Never crash a directory landing over its listing copy.
    }
    return attachResponseHeaders(response, extraHeaders);
  }

  // 1d. AI tip pages carry their own crawlable shell. A tip is a standalone
  // published entity (0233) whose title/summary are known only in the
  // database, so the generic route meta would describe the whole site on
  // every tip URL. Fetch the one row and rewrite the shell's meta + JSON-LD
  // to the tip itself; a missing tip falls through to the generic handling
  // (and the SPA's own not-found state), never to a fabricated description.
  const tipSlugMatch = /^\/tips\/([a-z0-9][a-z0-9-]{2,79})$/.exec(pathname);
  if (
    tipSlugMatch !== null &&
    context.request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html')
  ) {
    try {
      const tipRows = await rpc<
        Array<{
          slug: string;
          title: string;
          summary: string;
          category_tags: string[];
          difficulty: string;
          published_at: string | null;
          updated_at: string;
        }>
      >(context.env, 'get_ai_tip', { p_slug: tipSlugMatch[1] });
      const tip = tipRows?.[0];
      if (tip !== undefined && tip !== null) {
        const origin = siteOrigin(context.env, context.request);
        const canonical = `${origin}/tips/${tip.slug}`;
        const graph = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'TechArticle',
              '@id': canonical,
              headline: tip.title,
              description: tip.summary,
              datePublished: tip.published_at ?? undefined,
              dateModified: tip.updated_at,
              proficiencyLevel: tip.difficulty,
              articleSection: tip.category_tags,
              author: { '@type': 'Organization', name: 'BSDC' },
              publisher: { '@type': 'Organization', name: 'BSDC' },
              mainEntityOfPage: canonical,
            },
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'AI tech tips', item: `${origin}/tips` },
                { '@type': 'ListItem', position: 2, name: tip.title, item: canonical },
              ],
            },
          ],
        };
        const jsonLd =
          '<script type="application/ld+json">' +
          JSON.stringify(graph).replace(/</g, '\\u003c') +
          '</script>';
        const transformed = new HTMLRewriter()
          .on('title', new SetText(tip.title))
          .on('meta[name="description"]', new SetAttribute('content', clipText(tip.summary, 300)))
          .on('meta[property="og:type"]', new SetAttribute('content', 'article'))
          .on('meta[property="og:title"]', new SetAttribute('content', tip.title))
          .on(
            'meta[property="og:description"]',
            new SetAttribute('content', clipText(tip.summary, 300)),
          )
          .on('meta[property="og:url"]', new SetAttribute('content', canonical))
          .on('meta[name="twitter:title"]', new SetAttribute('content', tip.title))
          .on(
            'meta[name="twitter:description"]',
            new SetAttribute('content', clipText(tip.summary, 300)),
          )
          .on(
            'meta[name="robots"]',
            new SetAttribute('content', 'index,follow,max-image-preview:large'),
          )
          .on('link[rel="canonical"]', new SetAttribute('href', canonical))
          .on('script[type="application/ld+json"]', new RemoveElement())
          .on('head', new AppendHtml(jsonLd))
          .transform(response);
        return attachResponseHeaders(transformed, {
          ...extraHeaders,
          'cache-control':
            'public, max-age=0, must-revalidate, s-maxage=60, stale-while-revalidate=300',
        });
      }
    } catch {
      // Never crash a tip page over its meta shell.
    }
    return attachResponseHeaders(response, extraHeaders);
  }

  if (!contentType.includes('text/html')) {
    return attachResponseHeaders(response, extraHeaders);
  }

  // 2. Is there a page at this address at all?
  // An address no route answers is a 404 with the shell's own not-found view,
  // never the site's home description served as a 200. This is the soft-404 fix.
  const route = matchAppRoute(pathname);
  if (route === null) return attachResponseHeaders(answerNotFound(response), extraHeaders);

  const origin = siteOrigin(context.env, context.request);

  if (route.kind === 'static' && context.request.method === 'GET' && pathname !== route.path) {
    return attachResponseHeaders(
      Response.redirect(`${origin}${route.path}${url.search}`, 301),
      extraHeaders,
    );
  }

  // 2b. Private, editor, search, and verification-code routes without their own
  // prerendered file fall back to `dist/index.html`, which carries the home
  // page's `index,follow` meta. Mark them `noindex,nofollow` right at the edge.
  if (isEdgeNoindexPath(pathname)) {
    const noindexUrl = `${origin}${pathname}`;
    extraHeaders['x-robots-tag'] = 'noindex, nofollow';
    const transformed = new HTMLRewriter()
      .on('meta[name="robots"]', new SetAttribute('content', 'noindex,nofollow'))
      .on('link[rel="canonical"]', new SetAttribute('href', noindexUrl))
      .on('meta[property="og:url"]', new SetAttribute('content', noindexUrl))
      .on(
        'link[rel="alternate"][hreflang="bn"]',
        new SetAttribute('href', edgeAlternateLangUrl(noindexUrl, 'bn')),
      )
      .on(
        'link[rel="alternate"][hreflang="en"]',
        new SetAttribute('href', edgeAlternateLangUrl(noindexUrl, 'en')),
      )
      .on('link[rel="alternate"][hreflang="x-default"]', new SetAttribute('href', noindexUrl))
      .on('script[type="application/ld+json"]', new RemoveElement())
      .on('div[data-prerender="true"]', new ReplaceInner(''))
      .transform(response);
    return attachResponseHeaders(transformed, extraHeaders);
  }

  // 3. Does the page it is about to serve know what it is about?
  let seoPath: string | null = null;
  if (route.kind === 'handle') seoPath = `/@${route.handle}`;
  else if ((route.kind === 'param' && isRecordPage(pathname)) || DATABASE_SEO_PAGES.has(pathname)) {
    // The three achievement hub pages are static SPA routes, but their titles,
    // descriptions, robots directives and JSON-LD are database-backed just like
    // a badge detail. Without this branch they would inherit the home metadata.
    seoPath = pathname;
  }
  if (seoPath === null) return attachResponseHeaders(response, extraHeaders);

  try {
    const lookupPath = seoLookupPathFor(seoPath);
    const isCommentPermalink = /^\/p\/[^/]+\/comments\/[^/]+$/.test(lookupPath);
    const rows = await rpc<SeoRow[]>(
      context.env,
      isCommentPermalink ? 'comment_seo_for_path' : 'seo_for_path',
      { p_path: lookupPath },
    );
    const meta = Array.isArray(rows) ? rows[0] : null;
    if (!meta) return attachResponseHeaders(response, extraHeaders);

    const canonicalPath =
      lookupPath !== seoPath ? seoPath : meta.canonical === '' ? seoPath : meta.canonical;
    const canonical = `${origin}${canonicalPath}`;
    // Rich entity (author, dates, price, skills…) for the JSON-LD graph and
    // article meta. A missing/unmigrated RPC returns null and the generic
    // graph below is used — enrichment must never break the page.
    const entityValue =
      meta.robots === 'noindex' || meta.source === 'missing'
        ? null
        : await rpc<unknown>(context.env, 'seo_entity_for_path', { p_path: lookupPath });
    const entity: Record<string, unknown> | null =
      entityValue !== null && typeof entityValue === 'object' && !Array.isArray(entityValue)
        ? (entityValue as Record<string, unknown>)
        : Array.isArray(entityValue) &&
            entityValue[0] !== null &&
            typeof entityValue[0] === 'object'
          ? (entityValue[0] as Record<string, unknown>)
          : null;
    const rawImage = typeof meta.image_url === 'string' ? meta.image_url.trim() : '';
    const image =
      rawImage === ''
        ? `${origin}/og/og-image.png`
        : rawImage.startsWith('https://')
          ? rawImage
          : /^http:\/\//i.test(rawImage)
            ? rawImage.replace(/^http:\/\//i, 'https://')
            : `${origin}${rawImage.startsWith('/') ? rawImage : `/${rawImage}`}`;
    const isNoindex = meta.robots === 'noindex' || meta.source === 'missing';
    if (isNoindex) {
      extraHeaders['x-robots-tag'] = 'noindex, nofollow';
    } else {
      extraHeaders['link'] = `<${canonical}>; rel="canonical"`;
    }
    // No uploaded cover -> the dynamic /api/og card carries this record's
    // own title instead of the generic site image.
    const hasCustomImage =
      rawImage !== '' && rawImage !== '/og/og-image.png' && !image.endsWith('/og/og-image.png');
    const effectiveImage =
      !isNoindex && !hasCustomImage
        ? ogImageUrl(origin, {
            title: meta.title,
            description: meta.description,
            type: ogTypeForPath(seoPath),
            path: seoPath,
          })
        : image;
    const dynamicOg = effectiveImage !== image;

    let rewriter = new HTMLRewriter()
      .on('title', new SetText(meta.title))
      .on('meta[name="description"]', new SetAttribute('content', meta.description))
      .on('meta[property="og:type"]', new SetAttribute('content', ogTypeForPath(seoPath)))
      .on('meta[property="og:title"]', new SetAttribute('content', meta.title))
      .on('meta[property="og:description"]', new SetAttribute('content', meta.description))
      .on('meta[property="og:url"]', new SetAttribute('content', canonical))
      .on('meta[property="og:image"]', new SetAttribute('content', effectiveImage))
      .on('meta[property="og:image:alt"]', new SetAttribute('content', clipText(meta.title, 120)))
      .on('meta[name="twitter:image:alt"]', new SetAttribute('content', clipText(meta.title, 120)))
      .on('meta[property="og:image:secure_url"]', new SetAttribute('content', effectiveImage))
      .on(
        'meta[property="og:image:type"]',
        new SetAttribute('content', dynamicOg ? 'image/svg+xml' : 'image/png'),
      )
      .on('meta[name="twitter:title"]', new SetAttribute('content', meta.title))
      .on('meta[name="twitter:description"]', new SetAttribute('content', meta.description))
      .on('meta[name="twitter:image"]', new SetAttribute('content', effectiveImage))
      .on(
        'meta[name="robots"]',
        new SetAttribute(
          'content',
          isNoindex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large',
        ),
      )
      .on('link[rel="canonical"]', new SetAttribute('href', canonical))
      .on(
        'link[rel="alternate"][hreflang="bn"]',
        new SetAttribute('href', edgeAlternateLangUrl(canonical, 'bn')),
      )
      .on(
        'link[rel="alternate"][hreflang="en"]',
        new SetAttribute('href', edgeAlternateLangUrl(canonical, 'en')),
      )
      .on('link[rel="alternate"][hreflang="x-default"]', new SetAttribute('href', canonical))
      .on('script[type="application/ld+json"]', new RemoveElement())
      .on(
        'div[data-prerender="true"]',
        new ReplaceInner(
          isNoindex
            ? ''
            : edgeRecordShell(meta, origin, hasCustomImage ? image : undefined, entity),
        ),
      );

    if (!isNoindex) {
      rewriter = rewriter.on(
        'head',
        new AppendHtml(edgeRecordJsonLd(seoPath, meta, canonical, effectiveImage, origin, entity)),
      );
      const articleMeta = articleMetaFromEntity(entity);
      const articleTags = [
        articleMeta.published !== ''
          ? `<meta property="article:published_time" content="${articleMeta.published}" />`
          : '',
        articleMeta.modified !== ''
          ? `<meta property="article:modified_time" content="${articleMeta.modified}" />`
          : '',
        articleMeta.section !== ''
          ? `<meta property="article:section" content="${escapeHtml(articleMeta.section)}" />`
          : '',
        ...articleMeta.tags.map(
          (tag) => `<meta property="article:tag" content="${escapeHtml(tag)}" />`,
        ),
      ].filter((tag) => tag !== '');
      if (articleTags.length > 0) {
        rewriter = rewriter.on('head', new AppendHtml(articleTags.join('\n    ')));
      }
    }
    const verificationTags = verificationMetaTags(context.env as unknown as VerificationEnv);
    if (verificationTags.length > 0) {
      rewriter = rewriter.on('head', new AppendHtml(verificationTags.join('\n    ')));
    }

    const described = rewriter.transform(response);

    // A record that was looked up and is not there is answered with 404, the same
    // as an address no route claims, so the status tells a crawler the truth.
    const finalResponse =
      meta.source === 'missing' ? withStatus(described, 404, 'no-store') : described;
    return attachResponseHeaders(finalResponse, extraHeaders);
  } catch {
    return attachResponseHeaders(response, extraHeaders);
  }
};

/**
 * Every answer of the middleware passes through the deployment cache policy:
 * documents always revalidate, and an asset that is not there is never cached.
 */
export const onRequest: PagesFunction<EdgeIpEnv> = async (context) => {
  const response = await runOnRequest(context);
  return applyCachePolicy(new URL(context.request.url).pathname, response);
};

/** The shell's own not-found view, with a 404 status and a noindex directive. */
function answerNotFound(response: Response): Response {
  const title = 'Page not found — BSDC';
  const description = 'The page you requested does not exist on BSDC.';
  const rewritten = new HTMLRewriter()
    .on('title', new SetText(title))
    .on('meta[name="description"]', new SetAttribute('content', description))
    .on('meta[property="og:title"]', new SetAttribute('content', title))
    .on('meta[property="og:description"]', new SetAttribute('content', description))
    .on('meta[name="twitter:title"]', new SetAttribute('content', title))
    .on('meta[name="twitter:description"]', new SetAttribute('content', description))
    .on('meta[name="robots"]', new SetAttribute('content', 'noindex,nofollow'))
    .on('link[rel="canonical"]', new RemoveElement())
    .on('link[rel="alternate"][hreflang]', new RemoveElement())
    .on('meta[property="og:url"]', new RemoveElement())
    .on('script[type="application/ld+json"]', new RemoveElement())
    .on('div[data-prerender="true"]', new ReplaceInner('<h1>Page not found</h1>'))
    .transform(response);
  return withStatus(rewritten, 404, 'no-store');
}

function withStatus(response: Response, status: number, cacheControl?: string): Response {
  const headers = new Headers(response.headers);
  if (cacheControl) headers.set('cache-control', cacheControl);
  return new Response(response.body, { status, headers });
}
