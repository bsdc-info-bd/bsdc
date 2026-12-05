/**
 * The kitchen's clock — R44, `0194`.
 *
 * Two things a vendor screen has never been able to do: say "this will take longer", and
 * see which of its live orders is already behind. Both are one database call; the value
 * this file adds is the arithmetic the database should not do and the sentences the screen
 * needs.
 *
 * ### Why the bump is not just an update
 *
 * `prep_minutes` is a **promise** the customer was shown. Changing it is not an edit, it is
 * a correction that someone is accountable for, so `bump` requires a reason, caps how often
 * it may happen, refuses after pickup, and asks the database to tell the customer when the
 * change is large enough to matter. The RPC does all of that; this wrapper decides what a
 * failed attempt means and how a successful one is described.
 *
 * ### Why `late` is measured from acceptance
 *
 * A customer is quoted "35 minutes" *after* the kitchen accepts, and the countdown in the app
 * starts then. Measuring lateness from placement quietly gives the kitchen the dispatch time
 * for free, and an order that is ten minutes late reads as on time. `store_late_orders` uses
 * the acceptance history row; this file only sorts what comes back.
 */
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';

/** The bounds 0194 enforces, restated so a screen can validate before a round trip. */
export const PREP_MINUTES_MIN = 1;
export const PREP_MINUTES_MAX = 200;
export const PREP_BUMP_LIMIT = 3;
/** At or above this, the customer is written to on the order's thread. */
export const PREP_NOTIFY_THRESHOLD = 10;
export const BUMP_REASON_MIN = 5;

export interface PrepChange {
  readonly fromMinutes: number;
  readonly minutes: number;
  readonly deltaMinutes: number;
  readonly customerNotified: boolean;
  readonly changesToday: number;
  readonly line: string;
}

/**
 * Ask the kitchen's clock to move.
 *
 * The validation here mirrors `bump_prep_time`'s refusals with the same sentences so the
 * screen can show them instantly, and the database keeps them for every other caller. Two
 * copies of a sentence is a smell; two copies of a *rule* where one is a fast path and the
 * other is the guard is the arrangement this codebase uses everywhere else.
 */
export async function bumpPrep(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly actorUid: string;
    readonly minutes: number;
    readonly reason: string;
  },
): Promise<PrepChange> {
  const minutes = Math.trunc(Number(input.minutes));
  if (!Number.isFinite(minutes) || minutes < PREP_MINUTES_MIN || minutes > PREP_MINUTES_MAX) {
    throw badRequest(`a promised time is between ${PREP_MINUTES_MIN} and ${PREP_MINUTES_MAX} minutes`);
  }
  const reason = String(input.reason ?? '').trim();
  if (reason.length < BUMP_REASON_MIN) {
    throw badRequest('explain the change in five characters or more');
  }
  if (reason.length > 300) {
    throw badRequest('keep the reason under 300 characters');
  }

  const raw = await db
    .rpc<{
      fromMinutes: number;
      minutes: number;
      deltaMinutes: number;
      customerNotified: boolean;
      changesToday: number;
      line: string;
    }>('bump_prep_time', {
      p_order_id: input.orderId,
      p_actor_uid: input.actorUid,
      p_minutes: minutes,
      p_reason: reason,
    })
    .catch((error) => translate(error));

  if (!raw) throw conflict('the promised time could not be changed');

  return {
    fromMinutes: Number(raw.fromMinutes ?? 0),
    minutes: Number(raw.minutes ?? minutes),
    deltaMinutes: Number(raw.deltaMinutes ?? 0),
    customerNotified: Boolean(raw.customerNotified),
    changesToday: Number(raw.changesToday ?? 1),
    line: String(raw.line ?? ''),
  };
}

export interface LateOrder {
  readonly orderId: string;
  readonly status: string;
  readonly prepMinutes: number;
  readonly minutesElapsed: number;
  /** Positive when the promise has already been broken by this many minutes. */
  readonly minutesLate: number;
  readonly bumps: number;
}

export interface KitchenClock {
  readonly late: number;
  readonly orders: readonly LateOrder[];
  /** The one sentence the header shows. */
  readonly line: string;
}

interface RawLate {
  order_id: string;
  status: string;
  prep_minutes: number | string | null;
  minutes_elapsed: number | string | null;
  minutes_late: number | string | null;
  bumps: number | string | null;
}

/**
 * The clock, sorted worst-first.
 *
 * The database returns rows in placement order because that is the order a kitchen works in;
 * the *header* wants the worst breach at the top, so the sort happens here and the `orders`
 * array is returned worst-first on purpose. A kitchen with a clean board gets an empty array
 * and a line that says so — never an apology for a problem that does not exist.
 */
export async function kitchenClock(db: SupabaseClient, storeId: string): Promise<KitchenClock> {
  const { data } = await db.select<RawLate[]>('store_late_orders', {
    filter: { p_store: `eq.${storeId}`, p_limit: 'eq.30' },
    limit: 30,
  });

  const rows = (data ?? []).map<LateOrder>((row) => ({
    orderId: row.order_id,
    status: row.status,
    prepMinutes: Number(row.prep_minutes ?? 0),
    minutesElapsed: Number(row.minutes_elapsed ?? 0),
    minutesLate: Number(row.minutes_late ?? 0),
    bumps: Number(row.bumps ?? 0),
  }));

  const sorted = [...rows].sort((a, b) => b.minutesLate - a.minutesLate || a.minutesElapsed - b.minutesElapsed);
  const late = sorted.filter((row) => row.minutesLate > 0).length;

  return {
    late,
    orders: sorted,
    line:
      rows.length === 0
        ? 'Nothing is cooking right now.'
        : late === 0
          ? `All ${rows.length} live order${rows.length === 1 ? ' is' : 's are'} inside the promise.`
          : `${late} order${late === 1 ? ' is' : 's are'} past the promised time — tell the customer before they ask.`,
  };
}

export interface LateRow {
  readonly orderId: string;
  readonly status: string;
  readonly address: string;
  readonly note: string;
  readonly prepMinutes: number;
  readonly ageMinutes: number;
}

/** What a rider is carrying, in the order they will be dropped. */
export async function riderRoute(
  db: SupabaseClient,
  riderUid: string,
): Promise<{ count: number; orders: readonly LateRow[]; line: string }> {
  const raw = await db.rpc<{ count: number | string; orders: LateRow[] | null }>('rider_route', {
    p_rider_uid: riderUid,
  });

  const orders = raw?.orders ?? [];
  const count = Number(raw?.count ?? orders.length);
  return {
    count,
    orders,
    line:
      count === 0
        ? 'No bags right now.'
        : `${count} bag${count === 1 ? '' : 's'} — the oldest first.`,
  };
}

/** Set the customer's note to the rider. Refused once the bag is moving, by the database. */
export async function setRiderNote(
  db: SupabaseClient,
  input: { readonly orderId: string; readonly actorUid: string; readonly note: string },
): Promise<{ note: string; length: number }> {
  const note = String(input.note ?? '');
  if (note.length > 240) throw badRequest('a rider note is 240 characters at most');
  const raw = await db
    .rpc<{ note: string; length: number | string }>('set_rider_note', {
      p_order_id: input.orderId,
      p_actor_uid: input.actorUid,
      p_note: note,
    })
    .catch((error) => translate(error));
  return { note: String(raw?.note ?? note), length: Number(raw?.length ?? note.length) };
}

/**
 * Postgres error → the sentence a screen shows.
 *
 * The same table as `customer.ts`, plus one case it does not need: a `raise exception` with
 * no `errcode` arrives as a bare **400** whose message is the sentence itself. That is the
 * commonest refusal this file sees — the bump cap, the "already picked up" guard — so it is
 * translated by status rather than left to escape as a 500 that tells the kitchen nothing.
 */
function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const status = (error as { status?: unknown }).status;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message =
    /"message"\s*:\s*"((?:[^"\\]|\\.){3,300})"/.exec(haystack)?.[1] ??
    /"details"\s*:\s*"((?:[^"\\]|\\.){3,300})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such row');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception|23505|duplicate key/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  // A raise without an errcode: PostgREST answers 400 and the body is the sentence.
  if (status === 400 && message) throw conflict(message);
  throw error as Error;
}
