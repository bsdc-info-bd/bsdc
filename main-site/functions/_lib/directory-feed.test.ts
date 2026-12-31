import { describe, expect, it } from 'vitest';
import {
  countTags,
  DIRECTORY_FEED_BY_PATH,
  directoryFeedRestQuery,
  directoryFeedRpc,
  renderDirectoryFeed,
  renderDirectoryFeedJsonLd,
} from './directory-feed';

const ORIGIN = 'https://www.bsdc.info.bd';

describe('directory feed rendering (server-side listings)', () => {
  it('renders a job with company, type, salary and skills, linked to its page', () => {
    const html = renderDirectoryFeed(
      'jobs',
      [
        {
          slug: 'senior-react-dev',
          title: 'Senior React Developer',
          company: 'Acme <script>alert(1)</script>',
          job_type: 'full_time',
          work_mode: 'remote',
          level: 'senior',
          city: 'Dhaka',
          salary_min: 120000,
          salary_max: 180000,
          salary_currency: 'BDT',
          salary_period: 'month',
          skills: ['React', 'TypeScript'],
          applications_count: 7,
        },
      ],
      ORIGIN,
    );
    expect(html).toContain(`href="${ORIGIN}/jobs/senior-react-dev"`);
    expect(html).toContain('Senior React Developer');
    expect(html).toContain('120,000–180,000 BDT/month');
    expect(html).toContain('React, TypeScript');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders open gigs, courses, groups (at /g/), events and projects', () => {
    const gigs = renderDirectoryFeed(
      'freelance',
      [
        {
          slug: 'landing-page',
          title: 'Landing page build',
          description: 'A fast marketing page.',
          budget_min: 5000,
          budget_max: 9000,
          currency: 'BDT',
          is_hourly: false,
          duration_days: 7,
          skills: ['Astro'],
          proposals_count: 3,
        },
      ],
      ORIGIN,
    );
    expect(gigs).toContain(`href="${ORIGIN}/freelance/landing-page"`);
    expect(gigs).toContain('5,000–9,000 BDT');

    const learn = renderDirectoryFeed(
      'learn',
      [
        {
          slug: 'react-basics',
          title: 'React Basics',
          summary: 'From zero to your first component.',
          level: 'beginner',
          lesson_count: 24,
          duration_minutes: 480,
          enrolled_count: 312,
        },
      ],
      ORIGIN,
    );
    expect(learn).toContain(`href="${ORIGIN}/learn/react-basics"`);
    expect(learn).toContain('24 lessons');

    const groups = renderDirectoryFeed(
      'groups',
      [
        {
          slug: 'dhaka-devs',
          name: 'Dhaka Devs',
          description: 'Hangout for Dhaka developers.',
          privacy: 'public',
          members_count: 1280,
          posts_count: 540,
        },
      ],
      ORIGIN,
    );
    expect(groups).toContain(`href="${ORIGIN}/g/dhaka-devs"`);

    const events = renderDirectoryFeed(
      'events',
      [
        {
          slug: 'meetup-42',
          title: 'Community Meetup 42',
          mode: 'in_person',
          venue: 'BASEcamp <b>Hall</b>',
          city: 'Sylhet',
          starts_at: '2026-12-31T10:00:00+06:00',
          going_count: 86,
        },
      ],
      ORIGIN,
    );
    expect(events).toContain(`href="${ORIGIN}/events/meetup-42"`);
    expect(events).toContain('<time datetime="2026-12-31T10:00:00+06:00">2026-12-31</time>');
    expect(events).not.toContain('<b>Hall</b>');

    const projects = renderDirectoryFeed(
      'projects',
      [
        {
          slug: 'bsdc-cli',
          name: 'BSDC CLI',
          tagline: 'Community tooling from the terminal.',
          tech: ['TypeScript', 'Node'],
          license: 'MIT',
          stars_count: 42,
        },
      ],
      ORIGIN,
    );
    expect(projects).toContain(`href="${ORIGIN}/projects/bsdc-cli"`);
    expect(projects).toContain('TypeScript, Node');
  });

  it('renders tags as links with counts and drops unsafe tag rows', () => {
    const html = renderDirectoryFeed(
      'tags',
      [
        { tag: 'react', count: 91 },
        { tag: 'Bad Tag!', count: 3 },
        { tag: 'typescript', count: 74 },
      ],
      ORIGIN,
    );
    expect(html).toContain(`href="${ORIGIN}/tag/react"`);
    expect(html).toContain('#react');
    expect(html).toContain('91 posts');
    expect(html).not.toContain('Bad Tag');
  });

  it('renders nothing for empty or unusable rows (shell stays as built)', () => {
    expect(renderDirectoryFeed('jobs', [], ORIGIN)).toBe('');
    expect(renderDirectoryFeed('jobs', [{ slug: '', title: '' }], ORIGIN)).toBe('');
    expect(renderDirectoryFeed('jobs', [{ slug: '../etc', title: 'x' }], ORIGIN)).toBe('');
    expect(renderDirectoryFeedJsonLd('jobs', [], ORIGIN)).toBe('');
  });

  it('emits an ItemList naming the same entries', () => {
    const ld = renderDirectoryFeedJsonLd(
      'learn',
      [{ slug: 'go-basics', title: 'Go Basics' }],
      ORIGIN,
    );
    expect(ld).toContain('"@type":"ItemList"');
    expect(ld).toContain(`${ORIGIN}/learn/go-basics`);
    expect(ld).toContain('Go Basics');
  });

  it('maps every directory landing path to its feed key', () => {
    expect(DIRECTORY_FEED_BY_PATH).toEqual({
      '/jobs': 'jobs',
      '/freelance': 'freelance',
      '/learn': 'learn',
      '/groups': 'groups',
      '/events': 'events',
      '/projects': 'projects',
      '/tags': 'tags',
    });
  });
});

describe('directory feed data sources (the browser’s own public reads)', () => {
  it('uses the public RPCs for jobs, courses, groups and events', () => {
    expect(directoryFeedRpc('jobs', 12)?.name).toBe('job_board');
    expect(directoryFeedRpc('learn', 12)?.name).toBe('course_catalog');
    expect(directoryFeedRpc('groups', 12)?.name).toBe('group_directory');
    expect(directoryFeedRpc('events', 12)?.name).toBe('event_calendar');
    expect(directoryFeedRpc('gigs' as never, 12)).toBeNull();
  });

  it('reads open gigs and starred projects over REST with the app’s filters', () => {
    const gigs = directoryFeedRestQuery('freelance', 12) ?? '';
    expect(gigs).toContain('gigs?select=');
    expect(gigs).toContain('status=eq.open');
    expect(gigs).toContain('order=published_at.desc.nullslast');
    const projects = directoryFeedRestQuery('projects', 12) ?? '';
    expect(projects).toContain('order=stars_count.desc,created_at.desc');
    const tags = directoryFeedRestQuery('tags', 200) ?? '';
    expect(tags).toContain('status=eq.published');
    expect(tags).toContain('visibility=eq.public');
  });

  it('counts recent post tags, busiest first, valid slugs only', () => {
    const counted = countTags(
      [
        { tags: ['React', 'typescript'] },
        { tags: ['react', 'Bad Tag!', 'css'] },
        { tags: ['react'] },
        { tags: 'not-an-array' },
        {},
      ],
      30,
    );
    expect(counted).toEqual([
      { tag: 'react', count: 3 },
      { tag: 'css', count: 1 },
      { tag: 'typescript', count: 1 },
    ]);
  });
});
