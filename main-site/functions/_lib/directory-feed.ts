/**
 * Directory landings, written as HTML for a reader that does not run scripts.
 *
 * The home page has carried its live feed in the initial HTML since the
 * first edge injection (`src/lib/seo/home-feed.ts`); this module extends the
 * same contract to every public directory landing the prerender marks with
 * `data-prerender-feed="<key>"`: jobs, freelance gigs, courses, groups,
 * events, projects and the tag directory.
 *
 * The data is the database's own public read path — the same RPCs the
 * browser calls (`job_board`, `course_catalog`, `group_directory`,
 * `event_calendar`) or the same RLS-filtered REST reads (`gigs` open only,
 * `projects`, published public posts for tag counts) — fetched with the
 * anonymous key at the edge. Row level security decides what exists; this
 * module only decides how a row is spelled as an article.
 *
 * An empty result renders '' and the middleware leaves the prerendered
 * shell exactly as built: the page's own opening copy is always there, so
 * "nothing listed yet" is a sentence the page already carries in its real
 * copy, never a blank region invented here.
 */
import { asNumber, asString, asStringArray, clipText, escapeHtml } from './seo';

/** The keys the prerender writes into `data-prerender-feed`. */
export type DirectoryFeedKey =
  | 'jobs'
  | 'freelance'
  | 'learn'
  | 'groups'
  | 'events'
  | 'projects'
  | 'tags';

/** Landing path → feed key. Mirrors `SECTION_FEED_KEYS` in the prerender. */
export const DIRECTORY_FEED_BY_PATH: Readonly<Record<string, DirectoryFeedKey>> = {
  '/jobs': 'jobs',
  '/freelance': 'freelance',
  '/learn': 'learn',
  '/groups': 'groups',
  '/events': 'events',
  '/projects': 'projects',
  '/tags': 'tags',
};

/** How many entries a landing carries in its initial HTML. */
export const DIRECTORY_FEED_LIMIT = 12;

/** Tag directories show a little wider: they are pure navigation. */
export const DIRECTORY_TAG_LIMIT = 30;

type Row = Readonly<Record<string, unknown>>;

interface FeedMeta {
  readonly heading: string;
  readonly intro: string;
  readonly listName: string;
}

const META: Readonly<Record<DirectoryFeedKey, FeedMeta>> = {
  jobs: {
    heading: 'Open roles at BSDC member companies',
    intro:
      'Every role below is open now. Apply from the job page — no account is needed to read a posting.',
    listName: 'Open jobs at the BSDC Developer Community',
  },
  freelance: {
    heading: 'Open freelance gigs',
    intro:
      'Live briefs from clients across the community. Open a gig to read the full brief and propose.',
    listName: 'Open freelance gigs at the BSDC Developer Community',
  },
  learn: {
    heading: 'Courses you can start today',
    intro:
      'Published courses from BSDC instructors, newest first. Open a course to see its lessons.',
    listName: 'Courses at the BSDC Developer Community',
  },
  groups: {
    heading: 'Communities on BSDC',
    intro:
      'Public and open groups anyone can join today. Open a group to read its description and rules.',
    listName: 'Groups at the BSDC Developer Community',
  },
  events: {
    heading: 'Upcoming events',
    intro:
      'Meetups, workshops and community events, soonest first. Open an event for the venue and RSVP details.',
    listName: 'Events at the BSDC Developer Community',
  },
  projects: {
    heading: 'Projects built by members',
    intro:
      'Showcase projects from the community, most-starred first. Open a project for its story, stack and links.',
    listName: 'Projects at the BSDC Developer Community',
  },
  tags: {
    heading: 'Topics by how much the community writes about them',
    intro:
      'The busiest tags across published public posts. Open a tag to read everything filed under it.',
    listName: 'Tags at the BSDC Developer Community',
  },
};

function amount(value: number | null): string {
  return value === null ? '' : value.toLocaleString('en-US');
}

function range(lo: number | null, hi: number | null): string {
  const a = amount(lo);
  const b = amount(hi);
  if (a !== '' && b !== '' && a !== b) return `${a}–${b}`;
  return a || b;
}

function isoDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function slugHref(base: string, prefix: string, slug: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)) return null;
  return `${base}/${prefix}/${encodeURIComponent(slug)}`;
}

interface Entry {
  readonly href: string;
  readonly title: string;
  readonly body: string;
  /** Meta line text, or pre-escaped markup when `metaIsMarkup` (the events date). */
  readonly meta: string;
  readonly metaIsMarkup: boolean;
}

function entryFor(key: DirectoryFeedKey, row: Row, base: string): Entry | null {
  switch (key) {
    case 'jobs': {
      const slug = asString(row.slug);
      const href = slugHref(base, 'jobs', slug);
      const title = asString(row.title);
      if (href === null || title === '') return null;
      const salaryPeriod = asString(row.salary_period);
      const salary = [
        range(asNumber(row.salary_min), asNumber(row.salary_max)),
        `${asString(row.salary_currency)}${salaryPeriod !== '' ? `/${salaryPeriod}` : ''}`,
      ]
        .filter((part) => part !== '')
        .join(' ');
      const meta = [
        asString(row.company),
        [asString(row.job_type).replace(/_/g, ' '), asString(row.work_mode), asString(row.level)]
          .filter((part) => part !== '')
          .join(' · '),
        [
          asString(row.city),
          amount(asNumber(row.applications_count)) !== ''
            ? `${amount(asNumber(row.applications_count))} applications`
            : '',
        ]
          .filter((part) => part !== '')
          .join(' · '),
        salary,
        asStringArray(row.skills).join(', '),
      ]
        .filter((part) => part !== '')
        .join(' · ');
      return { href, title, body: '', meta, metaIsMarkup: false };
    }
    case 'freelance': {
      const href = slugHref(base, 'freelance', asString(row.slug));
      const title = asString(row.title);
      if (href === null || title === '') return null;
      const budget = [
        range(asNumber(row.budget_min), asNumber(row.budget_max)),
        asString(row.currency),
        row.is_hourly === true ? '/hour' : '',
      ]
        .filter((part) => part !== '')
        .join(' ');
      const meta = [
        budget,
        asNumber(row.duration_days) !== null ? `${asNumber(row.duration_days)} days` : '',
        `${amount(asNumber(row.proposals_count)) || '0'} proposals`,
        asStringArray(row.skills).join(', '),
      ]
        .filter((part) => part !== '')
        .join(' · ');
      return {
        href,
        title,
        body: clipText(asString(row.description), 220),
        meta,
        metaIsMarkup: false,
      };
    }
    case 'learn': {
      const href = slugHref(base, 'learn', asString(row.slug));
      const title = asString(row.title);
      if (href === null || title === '') return null;
      const meta = [
        asString(row.level),
        `${amount(asNumber(row.lesson_count)) || '0'} lessons`,
        asNumber(row.duration_minutes) !== null ? `${asNumber(row.duration_minutes)} min` : '',
        `${amount(asNumber(row.enrolled_count)) || '0'} enrolled`,
      ]
        .filter((part) => part !== '')
        .join(' · ');
      return { href, title, body: clipText(asString(row.summary), 220), meta, metaIsMarkup: false };
    }
    case 'groups': {
      const href = slugHref(base, 'g', asString(row.slug));
      const title = asString(row.name);
      if (href === null || title === '') return null;
      const meta = [
        asString(row.privacy),
        `${amount(asNumber(row.members_count)) || '0'} members`,
        `${amount(asNumber(row.posts_count)) || '0'} posts`,
      ]
        .filter((part) => part !== '')
        .join(' · ');
      return {
        href,
        title,
        body: clipText(asString(row.description), 220),
        meta,
        metaIsMarkup: false,
      };
    }
    case 'events': {
      const href = slugHref(base, 'events', asString(row.slug));
      const title = asString(row.title);
      if (href === null || title === '') return null;
      const day = isoDay(asString(row.starts_at));
      // The date is the one piece of real markup here; every other part is
      // escaped on its own before joining.
      const parts: string[] = [];
      if (day !== '') {
        parts.push(
          `<time datetime="${escapeHtml(asString(row.starts_at))}">${escapeHtml(day)}</time>`,
        );
      }
      const textual = [
        asString(row.mode),
        [asString(row.venue), asString(row.city)].filter((part) => part !== '').join(', '),
        `${amount(asNumber(row.going_count)) || '0'} going`,
      ]
        .filter((part) => part !== '')
        .map((part) => escapeHtml(part));
      const meta = [...parts, ...textual].join(' · ');
      return { href, title, body: '', meta, metaIsMarkup: true };
    }
    case 'projects': {
      const href = slugHref(base, 'projects', asString(row.slug));
      const title = asString(row.name);
      if (href === null || title === '') return null;
      const meta = [
        asStringArray(row.tech).join(', '),
        asString(row.license),
        `${amount(asNumber(row.stars_count)) || '0'} stars`,
      ]
        .filter((part) => part !== '')
        .join(' · ');
      const body = clipText(asString(row.tagline) || asString(row.description), 220);
      return { href, title, body, meta, metaIsMarkup: false };
    }
    case 'tags': {
      const tag = asString(row.tag);
      if (!/^[a-z0-9-]+$/.test(tag)) return null;
      const count = asNumber(row.count);
      return {
        href: `${base}/tag/${tag}`,
        title: `#${tag}`,
        body: '',
        meta: count !== null ? `${amount(count)} posts` : '',
        metaIsMarkup: false,
      };
    }
    default:
      return null;
  }
}

/**
 * One directory listing as crawlable articles. '' for no usable rows — the
 * caller then leaves the prerendered shell untouched.
 */
export function renderDirectoryFeed(
  key: DirectoryFeedKey,
  rows: readonly Row[],
  origin: string,
): string {
  const base = origin.replace(/\/+$/, '');
  const entries = rows
    .map((row) => entryFor(key, row, base))
    .filter((entry): entry is Entry => entry !== null);
  if (entries.length === 0) return '';

  const items = entries
    .map((entry) =>
      [
        '          <article>',
        `            <h3><a href="${escapeHtml(entry.href)}">${escapeHtml(entry.title)}</a></h3>`,
        entry.body === '' ? '' : `            <p>${escapeHtml(entry.body)}</p>`,
        entry.meta === ''
          ? ''
          : `            <p>${entry.meta.startsWith('<time') || entry.meta.includes('<time') ? entry.meta : escapeHtml(entry.meta)}</p>`,
        '          </article>',
      ]
        .filter((line) => line !== '')
        .join('\n'),
    )
    .join('\n');

  const meta = META[key];
  return [
    `      <section aria-labelledby="directory-${key}">`,
    `        <h2 id="directory-${key}">${escapeHtml(meta.heading)}</h2>`,
    `        <p>${escapeHtml(meta.intro)}</p>`,
    items,
    '      </section>',
  ].join('\n');
}

/** The same listing as an ItemList, for results that render carousels. */
export function renderDirectoryFeedJsonLd(
  key: DirectoryFeedKey,
  rows: readonly Row[],
  origin: string,
): string {
  const base = origin.replace(/\/+$/, '');
  const items = rows
    .map((row) => entryFor(key, row, base))
    .filter((entry): entry is Entry => entry !== null);
  if (items.length === 0) return '';
  const graph = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: META[key].listName,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      url: item.href,
      name: item.title,
    })),
  };
  return `<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, '\\u003c')}</script>`;
}

/**
 * The REST read for the feeds that have no RPC of their own, spelled exactly
 * as the browser spells it: open gigs newest first, projects by the default
 * popularity sort, and tag counting over the newest published public posts.
 * Null for RPC-backed keys (the middleware calls `rpc()` for those).
 */
export function directoryFeedRestQuery(key: DirectoryFeedKey, limit: number): string | null {
  switch (key) {
    case 'freelance':
      return (
        'gigs?select=slug,title,description,budget_min,budget_max,currency,is_hourly,' +
        'duration_days,skills,proposals_count,published_at' +
        `&status=eq.open&order=published_at.desc.nullslast&limit=${String(limit)}`
      );
    case 'projects':
      return (
        'projects?select=slug,name,tagline,description,tech,license,stars_count,created_at' +
        `&order=stars_count.desc,created_at.desc&limit=${String(limit)}`
      );
    case 'tags':
      return (
        'posts?select=tags&status=eq.published&visibility=eq.public' +
        `&order=published_at.desc.nullslast&limit=${String(limit)}`
      );
    default:
      return null;
  }
}

/** The RPC the browser calls for the RPC-backed directories. */
export function directoryFeedRpc(
  key: DirectoryFeedKey,
  limit: number,
): { readonly name: string; readonly args: Readonly<Record<string, unknown>> } | null {
  switch (key) {
    case 'jobs':
      return { name: 'job_board', args: { p_limit: limit, p_work_mode: null, p_skill: null } };
    case 'learn':
      return { name: 'course_catalog', args: { p_limit: limit, p_level: null, p_tag: null } };
    case 'groups':
      return { name: 'group_directory', args: { p_limit: limit } };
    case 'events':
      return { name: 'event_calendar', args: { p_limit: limit } };
    default:
      return null;
  }
}

/**
 * Tag counts from raw post rows: the newest public posts vote, the edge
 * counts, and the busiest valid tag slugs win. Counts are positions in the
 * recent window, so the label says "posts" only about that window — the
 * renderer's meta line is honest about what was counted by the caller
 * passing the window through `row.count` unchanged.
 */
export function countTags(rows: readonly Row[], limit: number): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const tag of asStringArray(row.tags)) {
      const clean = tag.toLowerCase();
      if (!/^[a-z0-9-]+$/.test(clean)) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}
