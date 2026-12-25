import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWordsForGroup,
  filterLocalPushRows,
  isLocalImmediatePush,
  type FcmPendingRow,
  type LocalPushRow,
} from './_fcm';

const env = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
};

function row(uid: string, kind = 'comment', url = '/p/hello'): LocalPushRow {
  return { uid, kind, url };
}

afterEach(() => vi.unstubAllGlobals());

describe('Pages local push preference gate', () => {
  it.each(['hourly', 'daily', 'weekly', 'off'])(
    'holds an ordinary %s row instead of sending it individually',
    async (mode) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify([{ uid: 'u1', notification_digest_mode: mode }]), {
              status: 200,
            }),
        ),
      );
      const result = await filterLocalPushRows(env, [row('u1')]);
      expect(result.rows).toEqual([]);
      expect(result.held).toBe(1);
    },
  );

  it('keeps instant, messenger and urgent rows while holding a digest row', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              { uid: 'u1', notification_digest_mode: 'daily' },
              { uid: 'u2', notification_digest_mode: 'instant' },
              { uid: 'u3', notification_digest_mode: 'daily' },
              { uid: 'u4', notification_digest_mode: 'daily' },
            ]),
            { status: 200 },
          ),
      ),
    );
    const result = await filterLocalPushRows(env, [
      row('u1'),
      row('u2'),
      row('u3', 'message', '/messages/c-1'),
      row('u4', 'security', '/settings/security'),
    ]);
    expect(result.rows.map((item) => item.uid)).toEqual(['u2', 'u3', 'u4']);
    expect(result.held).toBe(1);
  });

  it('uses the Worker availability rule when preferences cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    const result = await filterLocalPushRows(env, [row('u1')]);
    expect(result.rows).toHaveLength(1);
    expect(result.held).toBe(0);
  });

  it('fails closed for legacy rows when their preference cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    const result = await filterLocalPushRows(env, [{ uid: 'legacy-u1' }], { failOpen: false });
    expect(result.rows).toEqual([]);
    expect(result.held).toBe(1);
  });

  it('classifies messenger URLs and urgent order alarms without a profile read', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(isLocalImmediatePush(row('u1', 'message', '/messages/c-1'))).toBe(true);
    expect(isLocalImmediatePush(row('u1', 'order', '/vendor/console?alarm=new'))).toBe(true);
    expect(isLocalImmediatePush(row('u1'))).toBe(false);
    const result = await filterLocalPushRows(env, [row('u1', 'message', '/messages/c-1')]);
    expect(result.rows).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['message', 'group_message', 'reaction_message', 'read_receipt'])(
    'uses the messenger Android channel for %s even with a legacy fallback URL',
    (kind) => {
      const pending: FcmPendingRow = {
        notification_id: 'n1',
        uid: 'u1',
        token: 'token',
        platform: 'android',
        language: 'en',
        kind,
        body: 'Hello',
        actor_name: 'Ada',
        actor_avatar: '',
        url: '/notifications',
        post_id: null,
        conversation_id: 'c1',
        created_at: new Date().toISOString(),
      };
      expect(buildWordsForGroup([pending]).channelId).toBe('bsdc_messenger');
    },
  );
});
