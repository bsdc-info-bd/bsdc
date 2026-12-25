/**
 * Classification shared by the messenger pipeline and the delivery engine.
 *
 * Keep this predicate in one module: the instant gate must know when a row is
 * messenger traffic, and the digest candidate query must know when to leave it
 * out. A second copy here would let the two workers disagree about `/messages`
 * URLs or message reaction kinds.
 */
export const MESSENGER_KINDS: ReadonlySet<string> = new Set([
  'message',
  'group_message',
  'call',
  'call_missed',
  'reaction_message',
  'read_receipt',
]);

/** Whether a pending row belongs to the immediate messenger pipeline. */
export function isMessengerRow(row: { kind: string; url?: string | null }): boolean {
  const kind = (typeof row.kind === 'string' ? row.kind : '').trim().toLowerCase();
  if (MESSENGER_KINDS.has(kind)) return true;
  return typeof row.url === 'string' && row.url.startsWith('/messages');
}

/** Splits pending rows into messenger rows and the rest. */
export function partitionMessengerRows<T extends { kind: string; url?: string | null }>(
  rows: readonly T[],
): { messenger: T[]; rest: T[] } {
  const messenger: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    if (isMessengerRow(row)) messenger.push(row);
    else rest.push(row);
  }
  return { messenger, rest };
}
