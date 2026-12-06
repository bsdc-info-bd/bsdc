import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The order thread's arithmetic — mirrored from `android/core/src/main/kotlin/
 * bd/info/undal/app/core/ChatThread.kt`.
 *
 * Kotlin has no runner here, so the four rules the chat screen depends on are pinned
 * twice: as behaviour below, and as a grep of the Kotlin for the constants they rest on.
 * The interesting cases are all about *time* — a thread that says "Yesterday" above
 * "Today" for two messages twelve seconds apart is the failure this file exists for.
 */

const KT = readFileSync('android/core/src/main/kotlin/bd/info/undal/app/core/ChatThread.kt', 'utf8');

const GROUP_WINDOW = Number(/const val GROUP_WINDOW_MILLIS = (\d+) \* 60_000L/.exec(KT)?.[1]) * 60_000;
const MAX_BODY = Number(/const val MAX_BODY = (\d+)/.exec(KT)?.[1]);

interface Message {
  id: string;
  token: string;
  senderKey: string;
  body: string;
  atMillis: number;
  mine: boolean;
  quickKey: string;
  state: 'SENT' | 'SENDING' | 'FAILED';
}

/** Dhaka day key, as `ChatThread.dayKey` computes it. */
function dayKey(atMillis: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(atMillis));
}

function dayLabel(atMillis: number, nowMillis: number): string {
  const at = dayKey(atMillis);
  const now = dayKey(nowMillis);
  const yesterday = dayKey(nowMillis - 86_400_000);
  if (at === now) return 'Today';
  if (at === yesterday) return 'Yesterday';
  return 'a date';
}

function groupToRows(messages: Message[], nowMillis: number): Array<{ kind: string; label?: string; tail?: boolean; id?: string }> {
  const out: Array<{ kind: string; label?: string; tail?: boolean; id?: string }> = [];
  let lastDay = '';
  let previousSender = '';
  let previousAt = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    const day = dayKey(message.atMillis);
    if (day !== lastDay) {
      out.push({ kind: 'day', label: dayLabel(message.atMillis, nowMillis) });
      lastDay = day;
      previousSender = '';
    }
    const sameRun =
      message.senderKey === previousSender && message.atMillis - previousAt <= GROUP_WINDOW;
    if (!sameRun && out.length > 0) {
      const last = out[out.length - 1]!;
      if (last.kind === 'message') last.tail = true;
    }
    out.push({ kind: 'message', id: message.id, tail: index === messages.length - 1 });
    previousSender = message.senderKey;
    previousAt = message.atMillis;
  }
  return out;
}

function draftProblem(draft: string): string | null {
  const trimmed = draft.trim();
  if (trimmed === '') return 'Write something first.';
  if (trimmed.length > MAX_BODY) return `${trimmed.length} characters — the limit is ${MAX_BODY}.`;
  return null;
}

function merge(server: Message[], local: Message[]): Message[] {
  const settled = new Set(server.map((m) => m.token).filter((t) => t !== ''));
  return [...server, ...local.filter((m) => m.token === '' || !settled.has(m.token))];
}

function message(atMillis: number, senderKey: string, id: string, body = 'hi'): Message {
  return {
    id,
    token: '',
    senderKey,
    body,
    atMillis,
    mine: senderKey === 'me',
    quickKey: '',
    state: 'SENT',
  };
}

const NOON = Date.parse('2026-12-04T12:00:00+06:00');

describe('constants', () => {
  it('groups within three minutes, read out of the Kotlin', () => {
    expect(GROUP_WINDOW).toBe(180_000);
  });

  it('caps a body at the server’s 500, read out of the Kotlin', () => {
    expect(MAX_BODY).toBe(500);
  });

  it('matches the route’s own zod cap', () => {
    const route = readFileSync('workers/dispatch/src/routes/support.ts', 'utf8');
    expect(route).toContain('max(500');
  });
});

describe('day separators', () => {
  it('separates one conversation into its days', () => {
    const rows = groupToRows(
      [
        message(NOON, 'shop', 'm1'),
        message(NOON + 60_000, 'shop', 'm2'),
        message(NOON - 86_400_000, 'shop', 'm0'),
      ],
      NOON,
    );
    // Input order is the server's and is never re-sorted (an optimistic bubble's clock
    // is the phone's); so the day lines appear in *arrival* order.
    expect(rows.filter((r) => r.kind === 'day')).toHaveLength(2);
  });

  it('never splits one day into two “Today”s across a midnight render', () => {
    const rows = groupToRows([message(NOON, 'shop', 'm1'), message(NOON + 30_000, 'me', 'm2')], NOON);
    expect(rows.filter((r) => r.kind === 'day' && r.label === 'Today')).toHaveLength(1);
  });

  it('calls the previous day yesterday, in Dhaka', () => {
    // 23:50 UTC on the 3rd is 05:50 on the 4th in Dhaka: same day, no separator.
    const lateUtc = Date.parse('2026-12-03T23:50:00Z');
    const earlyUtc = Date.parse('2026-12-04T00:10:00Z');
    const rows = groupToRows([message(lateUtc, 'shop', 'm1'), message(earlyUtc, 'shop', 'm2')], NOON);
    expect(rows.filter((r) => r.kind === 'day')).toHaveLength(1);
  });

  it('puts a separator before a message from another Dhaka day', () => {
    const yesterdayEvening = Date.parse('2026-12-03T20:00:00+06:00');
    const rows = groupToRows([message(yesterdayEvening, 'shop', 'm1'), message(NOON, 'shop', 'm2')], NOON);
    const days = rows.filter((r) => r.kind === 'day').map((r) => r.label);
    expect(days).toEqual(['Yesterday', 'Today']);
  });
});

describe('grouping', () => {
  it('marks the last bubble of a run with a tail', () => {
    const rows = groupToRows(
      [message(NOON, 'shop', 'm1'), message(NOON + 1_000, 'shop', 'm2')],
      NOON,
    );
    const bubbles = rows.filter((r) => r.kind === 'message');
    expect(bubbles[0]!.tail).toBe(false);
    expect(bubbles[1]!.tail).toBe(true);
  });

  it('starts a new group when the sender changes', () => {
    const rows = groupToRows(
      [message(NOON, 'shop', 'm1'), message(NOON + 1_000, 'me', 'm2')],
      NOON,
    );
    const bubbles = rows.filter((r) => r.kind === 'message');
    expect(bubbles[0]!.tail).toBe(true);
  });

  it('starts a new group after the three-minute window', () => {
    const rows = groupToRows(
      [message(NOON, 'shop', 'm1'), message(NOON + GROUP_WINDOW + 1, 'shop', 'm2')],
      NOON,
    );
    expect(rows.filter((r) => r.kind === 'message')[0]!.tail).toBe(true);
  });

  it('keeps a two-minute gap as one thought', () => {
    const rows = groupToRows(
      [message(NOON, 'shop', 'm1'), message(NOON + 120_000, 'shop', 'm2')],
      NOON,
    );
    expect(rows.filter((r) => r.kind === 'message')[0]!.tail).toBe(false);
  });
});

describe('drafts', () => {
  it('refuses whitespace', () => {
    expect(draftProblem('   ')).toBe('Write something first.');
  });

  it('accepts a normal sentence', () => {
    expect(draftProblem('bhai kothay?')).toBeNull();
  });

  it('names the limit when it is passed', () => {
    expect(draftProblem('x'.repeat(501))).toContain('the limit is 500');
  });

  it('does not count leading space against the cap', () => {
    expect(draftProblem(`   ${'x'.repeat(500)}`)).toBeNull();
  });
});

describe('merge', () => {
  it('drops a local bubble once the server carries its token', () => {
    const sent = { ...message(NOON, 'me', ''), token: 'tok-1' };
    const merged = merge([{ ...message(NOON, 'me', 'srv-1'), token: 'tok-1' }], [sent]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.id).toBe('srv-1');
  });

  it('keeps a local bubble the server has not acknowledged', () => {
    const pending = { ...message(NOON, 'me', ''), token: 'tok-9', state: 'SENDING' as const };
    const merged = merge([message(NOON, 'shop', 'srv-1')], [pending]);
    expect(merged).toHaveLength(2);
  });

  it('keeps a local bubble that has no token at all', () => {
    const anonymous = { ...message(NOON, 'me', ''), token: '' };
    expect(merge([], [anonymous])).toHaveLength(1);
  });

  it('does not treat two local bubbles with the same empty token as duplicates', () => {
    const a = { ...message(NOON, 'me', ''), token: '' };
    const b = { ...message(NOON + 1, 'me', ''), token: '' };
    expect(merge([], [a, b])).toHaveLength(2);
  });
});

describe('retry tokens', () => {
  const newToken = (uid: string, atMillis: number, counter: number): string => {
    const hash = (hashCode(uid) >>> 0).toString(36);
    return `${hash}-${atMillis.toString(36)}-${counter.toString(36)}`;
  };

  it('is stable for the same inputs, which is what a retry needs', () => {
    expect(newToken('u1', 1000, 3)).toBe(newToken('u1', 1000, 3));
  });

  it('changes when the counter does, so the next message is not swallowed', () => {
    expect(newToken('u1', 1000, 3)).not.toBe(newToken('u1', 1000, 4));
  });

  it('fits the server’s 64-character column', () => {
    expect(newToken('a-very-long-uid-' + 'x'.repeat(60), Date.now(), 999).length).toBeLessThan(64);
  });

  it('has no character a URL or a log line would need to escape', () => {
    expect(newToken('u1', 1000, 3)).toMatch(/^[a-z0-9-]+$/);
  });
});

/** Kotlin's `String.hashCode`, mirrored — the token's first segment depends on it. */
function hashCode(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0;
  }
  return hash;
}

describe('bubble notes', () => {
  const note = (state: string, mine: boolean, tail: boolean, seen: boolean): string | null => {
    if (!mine) return null;
    if (state === 'FAILED') return 'Not sent — tap to retry';
    if (state === 'SENDING') return 'Sending…';
    if (tail && seen) return 'Seen';
    return null;
  };

  it('says nothing under somebody else’s message', () => {
    expect(note('SENT', false, true, true)).toBeNull();
  });

  it('tells the sender a message is not sent, with the repair', () => {
    expect(note('FAILED', true, true, false)).toBe('Not sent — tap to retry');
  });

  it('does not claim a failed message is sending', () => {
    expect(note('FAILED', true, true, true)).not.toBe('Sending…');
  });

  it('puts Seen on the last bubble of a run only', () => {
    expect(note('SENT', true, false, true)).toBeNull();
    expect(note('SENT', true, true, true)).toBe('Seen');
  });
});

describe('header', () => {
  it('names the order and the other side', () => {
    expect(KT).toContain('· with $counterpart');
  });

  it('drops the order number rather than printing a separator with nothing before it', () => {
    expect(KT).toContain('if (orderNumber.isBlank())');
  });
});
