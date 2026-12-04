/**
 * Lightweight Supabase PostgREST + RPC + WORM Audit Client for Cloudflare Workers
 */
import type { UserRole } from '@undal/shared-types';

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
}

export class UndalSupabaseClient {
  constructor(private readonly cfg: SupabaseConfig) {}

  private headers(extra: Record<string, string> = {}): HeadersInit {
    return {
      apikey: this.cfg.serviceRoleKey,
      Authorization: `Bearer ${this.cfg.serviceRoleKey}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'undal',
      'Content-Profile': 'undal',
      ...extra
    };
  }

  async select<T>(table: string, query: string): Promise<T[]> {
    const res = await fetch(`${this.cfg.url}/rest/v1/${table}?${query}`, {
      headers: this.headers()
    });
    if (!res.ok) throw new Error(`Supabase select ${table} failed: ${res.status}`);
    return (await res.json()) as T[];
  }

  async insert<T>(table: string, payload: unknown): Promise<T[]> {
    const res = await fetch(`${this.cfg.url}/rest/v1/${table}`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'return=representation' }),
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Supabase insert ${table} failed: ${res.status}`);
    return (await res.json()) as T[];
  }

  async update<T>(table: string, query: string, payload: unknown): Promise<T[]> {
    const res = await fetch(`${this.cfg.url}/rest/v1/${table}?${query}`, {
      method: 'PATCH',
      headers: this.headers({ Prefer: 'return=representation' }),
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Supabase update ${table} failed: ${res.status}`);
    return (await res.json()) as T[];
  }

  async rpc<T>(fnName: string, args: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.cfg.url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(args)
    });
    if (!res.ok) throw new Error(`Supabase rpc ${fnName} failed: ${res.status}`);
    return (await res.json()) as T;
  }

  async writeWormAudit(entry: {
    admin_user_id: string;
    admin_role: UserRole;
    action: string;
    target_table: string;
    target_id: string;
    ip_address: string;
    before_json?: unknown;
    after_json?: unknown;
  }): Promise<void> {
    await this.insert('worm_audit_logs', entry);
  }
}
