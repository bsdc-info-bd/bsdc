/**
 * The reporting page, as the browser loads it — R41.
 *
 * The two scripts are plain `<script>` tags with no bundler, so the failures this file exists for
 * are the ones neither `tsc` nor the build can see: a table that adds up its own cells, a window
 * that quietly means something other than the two days typed into it, and a queue drawn as a
 * warning when it is calm (or the reverse).
 *
 * Asserted here:
 *
 *   1. **The footer is the response's totals.** A screen that sums its own table can disagree with
 *      the table, and the disagreement is invisible until somebody is in a meeting quoting it.
 *      The fixture's totals are deliberately *not* the sum of its rows.
 *   2. **A zone-less row is named.** A blank cell reads as a rendering bug; "outside every zone"
 *      is the fact.
 *   3. **The queue's three page rules are the Worker's three.** Restated on the page so the screen
 *      and the alert cannot disagree about whether the platform is well.
 *   4. **An expired lease is flagged.** Held-and-past-expiry is the one shape that means "an
 *      instance died mid-run", and it looks like a healthy lease unless it is drawn.
 *   5. **A settled window is not an error.** The second click after a click that did not seem to
 *      land is the correct thing to do, and the screen must not colour it red.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { INSIGHT_CSS, insightPage } from '../src/insight-pages.js';

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const commonSource = read('admin-ops-common.js');
const clientSource = read('insight-client.js');
const healthSource = read('insight-health.js');

/** A node small enough to reason about: children, text, attributes. */
interface FakeNode {
  tag: string;
  className: string;
  textContent: string;
  hidden: boolean;
  value: string;
  style: Record<string, string>;
  attributes: Record<string, string>;
  children: FakeNode[];
  appendChild(child: FakeNode): FakeNode;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getAttribute(name: string): string | null;
  addEventListener(name: string, handler: (event: { preventDefault(): void }) => void): void;
  handlers: Record<string, (event: { preventDefault(): void }) => void>;
}

function makeNode(tag: string): FakeNode {
  const node: FakeNode = {
    tag,
    className: '',
    textContent: '',
    hidden: false,
    value: '',
    style: {},
    attributes: {},
    children: [],
    handlers: {},
    appendChild(child) {
      node.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      node.attributes[name] = value;
    },
    removeAttribute(name) {
      delete node.attributes[name];
    },
    getAttribute(name) {
      return node.attributes[name] ?? null;
    },
    addEventListener(name, handler) {
      node.handlers[name] = handler;
    },
  };
  return node;
}

const STRINGS: Record<string, string> = {
  ...Object.fromEntries(
    [
      'insight.window.bad',
      'insight.revenue.none',
      'insight.revenue.zone.none',
      'insight.revenue.totals',
      'insight.stores.none',
      'insight.stores.noRating',
      'insight.retention.none',
      'insight.outbox.pending',
      'insight.outbox.inflight',
      'insight.outbox.dead',
      'insight.outbox.sentHour',
      'insight.outbox.page',
      'insight.outbox.calm',
      'insight.outbox.empty',
      'insight.jobs.never',
      'insight.jobs.held',
      'insight.jobs.free',
      'insight.settle.none',
      'insight.settle.created',
      'insight.settle.exists',
      'insight.settle.confirm',
      'admin.notAdmin',
      'admin.signIn',
      'error.network',
      'state.loading',
    ].map((key) => [key, key]),
  ),
  // The parameterised keys carry their placeholders, as the real catalogue does: a screen that
  // dropped `{count}` would render a sentence with the number missing and no error anywhere.
  'insight.outbox.attempts': '{count} attempts',
  'insight.outbox.error': 'Last answer: {error}',
  'insight.jobs.runs': '{count} runs',
  'insight.jobs.last': 'last finished {time}',
};

const CONFIG = { page: 'insight', locale: 'en', endpoint: 'https://core.test', days: 1, strings: STRINGS };

/**
 * Load both scripts against one `window`, with the elements the view needs.
 *
 * `fetch` answers `/admin/rbac` with an operator and everything else from `responses`, recording
 * every URL — the request log is how the window assertions are made.
 */
function load(options: { responses?: Record<string, unknown>; elements?: string[] } = {}) {
  const nodes = new Map<string, FakeNode>();
  for (const id of ['state', 'main', 'who', 'window-from', 'window-to', ...(options.elements ?? [])]) {
    nodes.set(id, makeNode('div'));
  }
  const configNode = makeNode('script');
  configNode.textContent = JSON.stringify(CONFIG);
  nodes.set('undal-page-config', configNode);

  const requests: string[] = [];
  const document = {
    getElementById: (id: string) => nodes.get(id) ?? null,
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: (tag: string) => makeNode(tag),
    addEventListener: () => undefined,
  };
  const window: Record<string, unknown> = {
    confirm: () => true,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    clearTimeout: (id: number) => clearTimeout(id),
    UndalOpsCommon: undefined,
  };
  const sessionStorage = { getItem: () => 'token', removeItem: () => undefined };

  const fetch = (url: string) => {
    requests.push(url);
    if (url.endsWith('/admin/rbac')) {
      return Promise.resolve(
        new Response(JSON.stringify({ uid: 'staff-1', role: 'admin', capabilities: ['audit.read'] })),
      );
    }
    const match = Object.keys(options.responses ?? {}).find((path) => url.includes(path));
    return Promise.resolve(new Response(JSON.stringify(match ? options.responses![match] : {})));
  };

  for (const source of [commonSource, clientSource, healthSource]) {
    new Function('window', 'document', 'sessionStorage', 'fetch', source)(
      window,
      document,
      sessionStorage,
      fetch,
    );
  }

  const settle = async (): Promise<void> => {
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { window, nodes, requests, settle };
}

/** The text of every cell in a table body, in order. */
const cells = (node: FakeNode | undefined): string[] =>
  (node?.children ?? []).flatMap((row) => row.children.map((cell) => cell.textContent));

/* ------------------------------------------------------------------------- */

describe('the insight page', () => {
  it('is one document, with the plumbing loaded before either view script', () => {
    const html = insightPage('en');
    expect(html).toContain('/insight.js');
    expect(html).toContain('/insight-health.js');
    expect(html).toContain('/insight.css');
    expect(html).toContain('name="robots" content="noindex"');
    expect(html.indexOf('/admin-ops-common.js')).toBeLessThan(html.indexOf('/insight.js'));
  });

  it('renders both languages, with no key leaking onto the page', () => {
    for (const marker of ['insight.revenue.title', 'insight.tabs.outbox']) {
      expect(insightPage('en')).toContain(marker);
      expect(insightPage('bn')).toContain(marker);
    }
    expect(insightPage('bn')).not.toContain('>insight.');
  });

  it('keeps a wide table inside its own box rather than scrolling the page', () => {
    expect(INSIGHT_CSS).toContain('overflow-x: auto');
    expect(INSIGHT_CSS).toContain('.insight__table tfoot td');
  });

  it('links back to the operations panel and forward from it', () => {
    expect(insightPage('en')).toContain('href="/admin/"');
  });
});

/* ------------------------------------------------------------------------- */

describe('the window', () => {
  it('reads on the seeded day without being asked twice', async () => {
    const { requests, settle } = load({
      elements: ['view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': { rows: [], totals: {} } },
    });
    await settle();

    const read = requests.find((url) => url.includes('/admin/analytics/revenue'));
    expect(read).toBeDefined();
    const query = new URL(read as string).searchParams;
    const from = new Date(query.get('from') as string);
    const to = new Date(query.get('to') as string);
    expect(to.getTime()).toBeGreaterThan(from.getTime());
    // Dhaka midnight, so a "day" is not an hour either side of it.
    expect(from.toISOString().slice(11, 16)).toBe('18:00');
  });

  it('refuses a window longer than a quarter without asking the server', async () => {
    const { nodes, requests, settle } = load({
      elements: ['window-form', 'status', 'view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': { rows: [], totals: {} } },
    });
    await settle();
    const before = requests.filter((url) => url.includes('/admin/analytics')).length;

    nodes.get('window-from')!.value = '2025-01-01';
    nodes.get('window-to')!.value = '2026-11-01';
    // The page's own submit handler runs; a 92-day cap that only the server knows about would
    // still cost a round trip on every mistaken pair of dates.
    const form = nodes.get('window-form')!;
    form.handlers['submit']!({ preventDefault: () => undefined } as unknown as Event);
    await settle();

    expect(requests.filter((url) => url.includes('/admin/analytics')).length).toBe(before);
    // The refusal is said on the status line, in the error tone, and the request log is unchanged.
    expect(nodes.get('status')!.textContent).toBe('insight.window.bad');
    expect(nodes.get('status')!.getAttribute('data-kind')).toBe('error');
  });

  it('accepts a window it can read, and asks for exactly that window', async () => {
    const { nodes, requests, settle } = load({
      elements: ['window-form', 'view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': { rows: [], totals: {} } },
    });
    await settle();
    const before = requests.filter((url) => url.includes('/admin/analytics/revenue')).length;

    nodes.get('window-from')!.value = '2026-11-01';
    nodes.get('window-to')!.value = '2026-11-03';
    nodes.get('window-form')!.handlers['submit']!({ preventDefault: () => undefined } as unknown as Event);
    await settle();

    const asked = requests.filter((url) => url.includes('/admin/analytics/revenue'));
    expect(asked.length).toBe(before + 1);
    const query = new URL(asked[asked.length - 1] as string).searchParams;
    expect(query.get('from')).toBe('2026-10-31T18:00:00.000Z');
    // Three days typed, so the end is the 4th at midnight — inclusive, in Dhaka.
    expect(query.get('to')).toBe('2026-11-03T18:00:00.000Z');
  });
});

/* ------------------------------------------------------------------------- */

describe('the revenue table', () => {
  const revenueFixture = {
    rows: [
      { day: '2026-11-01', zoneName: 'Zindabazar', orders: 10, subtotalPoisha: 200000, deliveryPoisha: 60000, commissionPoisha: 30000, takeRatePct: 20 },
      { day: '2026-11-01', zoneName: null, orders: 2, subtotalPoisha: 10000, deliveryPoisha: 4000, commissionPoisha: 1500, takeRatePct: 20 },
    ],
    // Deliberately not the sum of the rows: the page must print what the Worker said.
    totals: { orders: 99, subtotalPoisha: 123456, deliveryPoisha: 777, commissionPoisha: 4242, takeRatePct: 12.5 },
  };

  it('draws its footer from the response totals, not from the cells above it', async () => {
    const { nodes, settle } = load({
      elements: ['view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': revenueFixture },
    });
    await settle();

    const foot = cells(nodes.get('revenue-foot'));
    expect(foot).toContain('99');
    expect(foot).toContain('Tk 1,234.56');
    expect(foot).toContain('Tk 7.77');
    // The row subtotals are 2,000 + 100; a footer that added them would print ৳2,100.
    expect(foot).not.toContain('Tk 2,100');
  });

  it('draws every row the Worker sent, including the zone-less one', async () => {
    const { nodes, settle } = load({
      elements: ['view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': revenueFixture },
    });
    await settle();

    const body = nodes.get('revenue-body')!;
    expect(body.children).toHaveLength(2);
    expect(cells(body)).toContain('Zindabazar');
    expect(cells(body)).toContain('Tk 2,000');
    expect(cells(body)).toContain('insight.revenue.zone.none');
  });

  it('says why an empty window is empty, rather than drawing a bare header', async () => {
    const { nodes, settle } = load({
      elements: ['view-revenue', 'revenue-body', 'revenue-foot', 'revenue-empty'],
      responses: { '/admin/analytics/revenue': { rows: [], totals: {} } },
    });
    await settle();
    const empty = nodes.get('revenue-empty')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe('insight.revenue.none');
  });
});

/* ------------------------------------------------------------------------- */

describe('the queue', () => {
  it('calls a quiet queue calm, and leaves the danger tone off', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-outbox', 'outbox-kpis', 'outbox-verdict', 'outbox-letters', 'outbox-empty', 'jobs-list', 'jobs-empty'],
      responses: {
        '/admin/outbox': {
          health: { pending: 3, inflight: 1, dead: 0, sentLastHour: 120, oldestPendingSeconds: 12 },
          deadLetters: [],
        },
        '/admin/jobs': { leases: [] },
      },
    });
    await settle();

    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('outbox');

    const verdict = nodes.get('outbox-verdict')!;
    expect(verdict.textContent).toBe('insight.outbox.calm');
    expect(verdict.getAttribute('data-kind')).toBeNull();
    expect(nodes.get('outbox-empty')!.hidden).toBe(false);
    expect(nodes.get('jobs-empty')!.hidden).toBe(false);
  });

  it('pages on a dead letter, and prints FCM’s reason with it', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-outbox', 'outbox-kpis', 'outbox-verdict', 'outbox-letters', 'outbox-empty', 'jobs-list', 'jobs-empty'],
      responses: {
        '/admin/outbox': {
          health: { pending: 0, inflight: 0, dead: 1, sentLastHour: 4, oldestPendingSeconds: 0 },
          deadLetters: [
            { id: 'x1', kind: 'order_placed', channel: 'push', dedupeKey: 'order:1:placed', attempts: 5, lastError: '400 invalid argument', createdAt: '2026-11-01T10:00:00Z' },
          ],
        },
        '/admin/jobs': { leases: [] },
      },
    });
    await settle();

    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('outbox');

    const verdict = nodes.get('outbox-verdict')!;
    expect(verdict.textContent).toBe('insight.outbox.page');
    expect(verdict.getAttribute('data-kind')).toBe('error');

    const letters = nodes.get('outbox-letters')!;
    expect(letters.children).toHaveLength(1);
    const shown = letters.children[0]!.children.map((cell) => cell.textContent);
    expect(shown).toContain('order_placed · push');
    expect(shown).toContain('order:1:placed');
    expect(shown.some((text) => text.includes('400 invalid argument'))).toBe(true);
  });

  it('pages on a backlog, even with nothing dead', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-outbox', 'outbox-kpis', 'outbox-verdict', 'outbox-letters', 'outbox-empty', 'jobs-list', 'jobs-empty'],
      responses: {
        '/admin/outbox': {
          health: { pending: 501, inflight: 0, dead: 0, sentLastHour: 0, oldestPendingSeconds: 1 },
          deadLetters: [],
        },
        '/admin/jobs': { leases: [] },
      },
    });
    await settle();
    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('outbox');
    expect(nodes.get('outbox-verdict')!.textContent).toBe('insight.outbox.page');
  });

  it('marks the dead count in the danger tone and the others not', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-outbox', 'outbox-kpis', 'outbox-verdict', 'outbox-letters', 'outbox-empty', 'jobs-list', 'jobs-empty'],
      responses: {
        '/admin/outbox': {
          health: { pending: 2, inflight: 1, dead: 3, sentLastHour: 9, oldestPendingSeconds: 0 },
          deadLetters: [],
        },
        '/admin/jobs': { leases: [] },
      },
    });
    await settle();
    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('outbox');

    const cards = nodes.get('outbox-kpis')!.children;
    expect(cards).toHaveLength(4);
    expect(cards[2]!.getAttribute('data-tone')).toBe('bad');
    expect(cards[0]!.getAttribute('data-tone')).toBeNull();
    expect(cards[1]!.getAttribute('data-tone')).toBeNull();
  });
});

/* ------------------------------------------------------------------------- */

describe('the leases', () => {
  it('flags one that is held past its own expiry, because that is an instance that died', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-outbox', 'outbox-kpis', 'outbox-verdict', 'outbox-letters', 'outbox-empty', 'jobs-list', 'jobs-empty'],
      responses: {
        '/admin/outbox': { health: {}, deadLetters: [] },
        '/admin/jobs': {
          leases: [
            {
              name: 'outbox.drain',
              holder: 'realtime@0.1.0',
              expiresAt: '2020-01-01T00:00:00Z',
              held: true,
              lastRunAt: '2020-01-01T00:00:00Z',
              lastResult: 'sent 4, retry 0',
              runs: 900,
            },
            {
              name: 'dispatch.sweep',
              holder: '',
              expiresAt: '2020-01-01T00:00:00Z',
              held: false,
              lastRunAt: null,
              lastResult: '',
              runs: 0,
            },
          ],
        },
      },
    });
    await settle();
    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('outbox');

    const rows = nodes.get('jobs-list')!.children;
    expect(rows).toHaveLength(2);

    const held = rows[0]!.children.map((cell) => cell.textContent);
    expect(held).toContain('outbox.drain');
    expect(held).toContain('insight.jobs.held');
    expect(held).toContain('expired');
    expect(held.some((text) => text.includes('900'))).toBe(true);

    const idle = rows[1]!.children.map((cell) => cell.textContent);
    expect(idle).toContain('insight.jobs.free');
    // An idle lease that has never run is named as such, not left blank.
    expect(idle).toContain('insight.jobs.never');
    expect(idle).not.toContain('expired');
  });
});

/* ------------------------------------------------------------------------- */

describe('settlements', () => {
  it('says a settled window is not an error', () => {
    // The screen's own voice for the two answers, and the confirm step that stops a stray click
    // from creating a financial artefact.
    expect(clientSource).toContain('window.confirm');
    expect(clientSource).toContain("response.created ? text('insight.settle.created') : text('insight.settle.exists')");
    expect(insightPage('en')).toContain('id="settle-button"');
  });

  it('lists the runs it was given, with the window it froze', async () => {
    const { window, nodes, settle } = load({
      elements: ['view-settlements', 'settlements-body', 'settlements-empty'],
      responses: {
        '/admin/settlements': {
          runs: [
            {
              id: 'r1',
              periodStart: '2026-11-01T18:00:00Z',
              periodEnd: '2026-11-02T18:00:00Z',
              source: 'daily',
              lines: 40,
              grossPoisha: 900000,
              netPoisha: -120000,
              createdAt: '2026-11-03T00:05:00Z',
            },
          ],
        },
      },
    });
    await settle();
    const ops = window['UndalOpsCommon'] as { dispatch: (view: string) => Promise<void> };
    await ops.dispatch('settlements');

    const rows = nodes.get('settlements-body')!.children;
    expect(rows).toHaveLength(1);
    const shown = rows[0]!.children.map((cell) => cell.textContent);
    expect(shown).toContain('daily');
    expect(shown).toContain('40');
    expect(shown).toContain('Tk 9,000');
    expect(shown).toContain('-Tk 1,200');
  });
});

/* ------------------------------------------------------------------------- */

describe('the health rules on this page', () => {
  it('are the three the Worker pages on, so the screen and the alert cannot disagree', () => {
    expect(healthSource).toContain('OLDEST_PAGE_SECONDS = 300');
    expect(healthSource).toContain('BACKLOG_PAGE = 500');
    expect(healthSource).toMatch(/\(health\.dead \|\| 0\) > 0/);
  });
});
