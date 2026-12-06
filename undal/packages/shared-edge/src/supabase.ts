/**
 * A Supabase (PostgREST) client for Workers.
 *
 * `@supabase/supabase-js` is a fine library and the wrong one here: it carries
 * a realtime client and an auth client a Worker never uses, and every kilobyte
 * is paid for on a cold start. This is the subset Undal actually calls —
 * `select`, `insert`, `update`, `rpc` — over `fetch`, with two modes:
 *
 *   REST mode:   the caller's Firebase token is forwarded, so PostgREST runs as
 *                that user and RLS decides. This is the default for anything a
 *                person triggers.
 *   SERVICE mode: the service-role key, for work with no user behind it (the
 *                1/minute watchdog, invoice generation). It bypasses RLS, so it
 *                is only constructed in Workers that need it and only used in
 *                code paths that re-check authorisation themselves.
 */
import { HttpError } from './errors.js';

export interface SupabaseConfig {
  readonly url: string;
  /** Service-role key. Used only when `asService` is requested. */
  readonly serviceKey?: string;
  /** Anon key, as `apikey` for user-scoped calls. */
  readonly anonKey?: string;
}

export type SupabaseMode = 'user' | 'service';

export class SupabaseError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`supabase request failed (${status})`);
    this.name = 'SupabaseError';
    this.status = status;
    this.detail = detail;
  }
}

export interface SelectOptions {
  /** `?select=id,name` */
  readonly columns?: string;
  /** `?order=created_at.desc` */
  readonly order?: string;
  readonly limit?: number;
  readonly offset?: number;
  /** Free-form PostgREST filters, e.g. `{ status: 'eq.approved' }`. */
  readonly filter?: Record<string, string>;
  /** Return the count alongside the rows (`Prefer: count=exact`). */
  readonly count?: boolean;
}

export interface QueryResult<T> {
  readonly data: T;
  readonly count: number | null;
}

export class SupabaseClient {
  private readonly config: SupabaseConfig;
  private readonly mode: SupabaseMode;
  /** The caller's token, forwarded only in `user` mode. */
  private readonly bearer: string | null;
  /** PostgREST schema. `undal` — never `public`, which is BSDC's. */
  private readonly schema: string;

  constructor(
    config: SupabaseConfig,
    options: { mode: SupabaseMode; bearer?: string | null; schema?: string },
  ) {
    this.config = config;
    this.mode = options.mode;
    this.bearer = options.bearer ?? null;
    this.schema = options.schema ?? 'undal';

    if (this.mode === 'service' && !config.serviceKey) {
      throw new HttpError('INTERNAL', 'service mode requires SUPABASE_SERVICE_ROLE_KEY');
    }
    if (this.mode === 'user' && !this.bearer) {
      throw new HttpError('INTERNAL', 'user mode requires the caller token');
    }
  }

  private headers(prefer?: string): Record<string, string> {
    const key = this.mode === 'service' ? this.config.serviceKey : (this.config.anonKey ?? this.config.serviceKey);
    if (!key) throw new HttpError('INTERNAL', 'no Supabase key is configured');

    const authorization = this.mode === 'service' ? key : (this.bearer as string);

    return {
      apikey: key,
      Authorization: `Bearer ${authorization}`,
      'Content-Type': 'application/json',
      'Accept-Profile': this.schema,
      'Content-Profile': this.schema,
      ...(prefer ? { Prefer: prefer } : {}),
    };
  }

  private url(path: string, search?: string): string {
    const base = this.config.url.replace(/\/+$/, '');
    return `${base}/rest/v1/${path}${search ? `?${search}` : ''}`;
  }

  private async request<T>(url: string, init: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    const raw = await response.text();

    if (!response.ok) {
      // The detail is kept for the Worker's own log line; it is never put in a
      // client response, because PostgREST echoes the failing query.
      throw new SupabaseError(response.status, raw.slice(0, 500));
    }
    if (raw === '') return undefined as T;
    return JSON.parse(raw) as T;
  }

  /**
   * Select rows. `T` is the *row array* type: `select<CategoryRow[]>('undal_categories')`
   * returns `{ data: CategoryRow[] }`. Naming the array keeps callers explicit
   * about the shape PostgREST will hand back.
   */
  async select<T>(table: string, options: SelectOptions = {}): Promise<QueryResult<T>> {
    const search = new URLSearchParams();
    if (options.columns) search.set('select', options.columns);
    if (options.order) search.set('order', options.order);
    if (options.limit !== undefined) search.set('limit', String(options.limit));
    if (options.offset !== undefined) search.set('offset', String(options.offset));
    for (const [key, value] of Object.entries(options.filter ?? {})) {
      search.set(key, value);
    }

    const prefer = options.count ? 'count=exact' : undefined;
    const response = await fetch(this.url(table, search.toString()), {
      method: 'GET',
      headers: this.headers(prefer),
    });
    const raw = await response.text();
    if (!response.ok) throw new SupabaseError(response.status, raw.slice(0, 500));

    const countHeader = response.headers.get('content-range');
    const count = options.count && countHeader ? parseContentRangeCount(countHeader) : null;

    return { data: (raw ? JSON.parse(raw) : ([] as unknown)) as T, count };
  }

  async insert<T>(table: string, values: unknown): Promise<T> {
    return this.request<T>(this.url(table), {
      method: 'POST',
      headers: this.headers('return=representation'),
      body: JSON.stringify(values),
    });
  }

  async update<T>(table: string, values: unknown, filter: Record<string, string>): Promise<T> {
    const search = new URLSearchParams(filter).toString();
    return this.request<T>(this.url(table, search), {
      method: 'PATCH',
      headers: this.headers('return=representation'),
      body: JSON.stringify(values),
    });
  }

  async delete(table: string, filter: Record<string, string>): Promise<void> {
    const search = new URLSearchParams(filter).toString();
    await this.request<void>(this.url(table, search), {
      method: 'DELETE',
      headers: this.headers(),
    });
  }

  /** Call a Postgres function. `undal.transition_order` is the important one. */
  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.request<T>(this.url(`rpc/${fn}`), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(args),
    });
  }
}

/** `0-19/320` → 320. Returns null when the range is `*`. */
export function parseContentRangeCount(header: string): number | null {
  const match = /\/(\d+|\*)$/.exec(header.trim());
  if (!match || match[1] === '*') return null;
  return Number(match[1]);
}
