/**
 * Onboarding, the rest of the checklist — R45, `0201`.
 *
 * Split from `onboarding.ts` (which `0198`'s draft-and-submit half owns) for a mechanical
 * reason and a real one: the mechanical one is the 700-line budget, and the real one is that
 * these two halves have different audiences. `onboarding.ts` is the *submission* — a draft, a
 * requirement list, a decision. This file is the *interview*: fifteen screens for a shop and
 * twenty for a rider, each saving one small thing, and a single read that says where in the
 * interview somebody is.
 *
 * The import of `isKind` is not incidental: the kind a profile declares and the kind the
 * document requirements answer for are the same four, and a second list here is how a form
 * comes to offer an application the database has no requirements for.
 */
import { badRequest, conflict, type SupabaseClient } from '@undal/shared-edge';
import { isKind, type NextStep, type Requirements, type Submitted } from '@undal/shared-ops/onboarding';

/* ===========================================================================
 * R45 — the rest of the checklist (`0201`)
 *
 * `0198` could make a submission. This half of the service is everything a partner does
 * *before* there is a submission to make: the profile, the phone, the pin on the map, the week
 * they promise, the agreement, and the single act that closes the form.
 *
 * Four decisions, all of which were arguments:
 *
 *   1. **The server owns the step, not the app.** `onboardingState` is one read that answers
 *      "what is done and what is next". A twenty-screen flow that held its own index would open
 *      on screen eleven for somebody who reinstalled, and that is the bug this exists to make
 *      impossible.
 *   2. **Every save is its own call, and every call is small.** A form that posts once at the
 *      end loses everything when the battery dies; a form that posts a day's opening hours, a
 *      profile, a pin and a device in four calls resumes after a crash with four facts instead
 *      of none.
 *   3. **The refusals are the app's copy.** "a bank needs its name and a routing code",
 *      "Undal does not deliver here yet" — the sentence is raised in SQL, translated once here,
 *      and rendered untouched. The app has no second wording to drift.
 *   4. **A pin is checked against the map, not against a list.** `resolvePin` is a *preview*
 *      the screen calls while the person drags the marker, and it is the same function the
 *      save uses; a preview that could disagree with the save is a preview nobody trusts.
 * ======================================================================== */

/** One step of the checklist, as `onboarding_state` reports it. */
export interface ChecklistStep {
  readonly key: string;
  readonly label: string;
  readonly done: boolean;
}

/** Everything the app needs to draw any of the twenty screens, in one read. */
export interface OnboardingState {
  readonly kind: string | null;
  readonly isVendor: boolean;
  readonly steps: readonly ChecklistStep[];
  readonly stage: number;
  readonly stageLabel: string | null;
  readonly percent: number;
  readonly profile: {
    readonly displayName: string;
    readonly legalName: string;
    readonly phone: string;
    readonly email: string;
    readonly cuisines: readonly string[];
    readonly deviceOs: number;
    readonly payoutMethod: string;
    readonly payoutName: string;
    readonly payoutNumber: string;
    readonly payoutBank: string;
    readonly payoutRouting: string;
    readonly agreementVersion: string;
  } | null;
  readonly location: {
    readonly lat: number | string;
    readonly lng: number | string;
    readonly address: string;
    readonly zoneId: string | null;
  } | null;
  readonly hours: {
    readonly openDays: number;
    readonly hours: number | string;
    readonly shortestDayHours: number | string;
    readonly minDays: number;
    readonly minHoursPerDay: number | string;
    readonly meetsFloor: boolean;
    readonly line: string;
  };
  readonly requirements: Requirements | null;
  readonly draft: { kind: string; have: number; next: NextStep | null } | null;
  readonly application: {
    readonly id: string;
    readonly status: string;
    readonly vehicle: string;
    readonly area: string;
    readonly radiusKm: number | string;
    readonly hoursPerWeek: number | string;
    readonly reason: string;
  } | null;
  readonly submission: {
    readonly id: string;
    readonly kind: string;
    readonly status: string;
    readonly reason: string;
    readonly documents: number;
    readonly submittedAt: string;
  } | null;
  readonly agreementVersion: string;
  readonly minApi: number;
  readonly line: string;
}

/**
 * Where this account is in the flow.
 *
 * Never 404s: an account that has not started is a checklist with every step open, which is a
 * state and not a missing row. The app draws this and nothing else, which is why adding a step
 * is a migration rather than a release.
 */
export async function onboardingState(db: SupabaseClient): Promise<OnboardingState> {
  const row = await db.rpc<OnboardingState>('onboarding_state', {});
  if (!row) throw conflict('the form could not be read');
  return { ...row, steps: row.steps ?? [], percent: Number(row.percent) || 0 };
}

/** The checklist as a refusal: the first unfinished step, in the screen's own words. */
export async function checkOnboarding(
  db: SupabaseClient,
): Promise<{ ok: boolean; step: string | null; label: string | null; line: string }> {
  const row = await db.rpc<{ ok: boolean; step: string | null; label: string | null; line: string }>(
    'check_onboarding',
    {},
  );
  if (!row) throw conflict('the checklist could not be read');
  return row;
}

/**
 * The non-document half, in one call.
 *
 * The payout route is *one* of three and each is validated differently — a wallet by
 * `normalise_phone`, a bank by its own name and routing code — and doing that in SQL means the
 * Friday payout list cannot contain a number bKash will refuse.
 */
export interface ProfileInput {
  readonly kind: string;
  readonly displayName?: string;
  readonly legalName?: string;
  readonly phone?: string;
  readonly email?: string;
  readonly cuisines?: readonly string[];
  readonly payoutMethod?: 'bkash' | 'nagad' | 'bank';
  readonly payoutName?: string;
  readonly payoutNumber?: string;
  readonly payoutBank?: string;
  readonly payoutRouting?: string;
}

export async function saveProfile(
  db: SupabaseClient,
  input: ProfileInput,
): Promise<{ kind: string; phone: string; payoutMethod: string; cuisines: number; line: string }> {
  if (!isKind(input.kind)) throw badRequest('that is not an application we accept');
  const row = await db.rpc<{
    kind: string;
    phone: string;
    payoutMethod: string;
    cuisines: number;
    line: string;
  }>('save_onboarding_profile', {
    p_kind: input.kind,
    p_display_name: (input.displayName ?? '').trim(),
    p_legal_name: (input.legalName ?? '').trim(),
    p_phone: (input.phone ?? '').trim(),
    p_email: (input.email ?? '').trim(),
    p_cuisines: [...(input.cuisines ?? [])],
    p_payout_method: input.payoutMethod ?? 'bkash',
    p_payout_name: (input.payoutName ?? '').trim(),
    p_payout_number: (input.payoutNumber ?? '').trim(),
    p_payout_bank: (input.payoutBank ?? '').trim(),
    p_payout_routing: (input.payoutRouting ?? '').trim(),
  });
  if (!row) throw conflict('the profile could not be saved');
  return row;
}

/** The phone. iOS is refused by the platform's own rule, not by a client's guess. */
export async function saveDevice(
  db: SupabaseClient,
  input: { platform: 'android' | 'ios' | 'web'; os: number; hasFrontCamera: boolean },
): Promise<{ platform: string; minApi: number; line: string }> {
  const row = await db.rpc<{ platform: string; minApi: number; line: string }>(
    'save_onboarding_device',
    { p_platform: input.platform, p_os: input.os, p_has_camera: input.hasFrontCamera },
  );
  if (!row) throw conflict('the phone could not be recorded');
  return row;
}

/** One week, as the form collects it. */
export interface DayHours {
  readonly weekday: number;
  readonly opensAt: string;
  readonly closesAt: string;
  readonly closed?: boolean;
}

export interface HoursSummary {
  readonly openDays: number;
  readonly hours: number;
  readonly shortestDayHours: number;
  readonly minDays: number;
  readonly minHoursPerDay: number;
  readonly meetsFloor: boolean;
  readonly line: string;
}

/**
 * Save the week.
 *
 * The refusal, when the week cannot hold the checklist's floor, is deliberately *not* raised:
 * a shop still filling in its hours saves a partial week and reads the summary that says what
 * is missing. The floor is enforced by `checkOnboarding` at submission, which is the only
 * moment it matters — refusing a half-filled Tuesday would make the eighth screen unusable.
 */
export async function saveHours(
  db: SupabaseClient,
  kind: string,
  days: readonly DayHours[],
): Promise<HoursSummary> {
  if (days.length === 0) throw badRequest('send at least one day');
  for (const day of days) {
    if (!Number.isInteger(day.weekday) || day.weekday < 0 || day.weekday > 6) {
      throw badRequest('a weekday is 0 (Sunday) to 6 (Saturday)');
    }
  }
  const row = await db.rpc<HoursSummary>('save_onboarding_hours', {
    p_kind: kind,
    p_days: days.map((day) => ({
      weekday: day.weekday,
      opensAt: day.opensAt,
      closesAt: day.closesAt,
      closed: day.closed === true,
    })),
  });
  if (!row) throw conflict('the week could not be saved');
  return row;
}

/** What a pin means: its zone, whether Undal delivers there, the nearest kitchen. */
export interface PinPreview {
  readonly lat: number;
  readonly lng: number;
  readonly zoneId: string | null;
  readonly zoneName: string | null;
  readonly delivers: boolean;
  readonly nearestStoreKm: number | null;
  readonly nearestStoreName: string | null;
  readonly line: string;
}

/**
 * Where a pin lands — the preview the map calls as the marker moves.
 *
 * A read, so it is a `GET` with the coordinates in the query string. That is also its one
 * privacy cost: a coordinate in a URL is a coordinate in a log. It is the applicant's *own*
 * pin, drawn on their own screen, and the alternative — a `POST` for a read — would break the
 * one rule the router table carries.
 */
export async function previewPin(
  db: SupabaseClient,
  lat: number,
  lng: number,
): Promise<PinPreview> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw badRequest('that is not a point on the map');
  const row = await db.rpc<PinPreview>('resolve_pin', { p_lat: lat, p_lng: lng });
  if (!row) throw badRequest('that is not a point on the map');
  return row;
}

/** Save the pin, refusing one Undal cannot deliver to. */
export async function savePin(
  db: SupabaseClient,
  lat: number,
  lng: number,
  address: string,
): Promise<PinPreview & { saved: boolean; address: string }> {
  const row = await db.rpc<PinPreview & { saved: boolean; address: string }>(
    'set_onboarding_pin',
    { p_lat: lat, p_lng: lng, p_address: address.trim().slice(0, 300) },
  );
  if (!row) throw conflict('the pin could not be saved');
  return row;
}

/** Accept the partner agreement, by version. */
export async function acceptAgreement(
  db: SupabaseClient,
  version: string,
): Promise<{ version: string; accepted: boolean }> {
  const row = await db.rpc<{ version: string; accepted: boolean }>(
    'accept_onboarding_agreement',
    { p_version: version.trim() },
  );
  if (!row) throw conflict('the agreement could not be recorded');
  return row;
}

/**
 * The one act that closes the form.
 *
 * Refused with the first unfinished step, which is why the app never needs to guess whether it
 * may show the button as enabled: it asks, and the server answers in the same words the screen
 * already renders.
 */
export async function submitOnboarding(db: SupabaseClient): Promise<Submitted> {
  const row = await db.rpc<Submitted>('submit_onboarding', {});
  if (!row) throw conflict('the application could not be submitted');
  return row;
}

/** An approved vendor's store, created pending so a human still decides it goes live. */
export async function openStore(
  db: SupabaseClient,
): Promise<{ storeId: string; status: string; line: string }> {
  const row = await db.rpc<{ storeId: string; status: string; line: string }>(
    'open_store_from_onboarding',
    {},
  );
  if (!row) throw conflict('the store could not be created');
  return row;
}

/**
 * The cash gate, for the rider app.
 *
 * `0201`'s function is the rule; this is the thin call. It is separate from `cod-rider.ts` on
 * purpose: that service *files* declarations, this one decides whether the app may let somebody
 * start a shift, and the two have different audiences (a form and a lock screen).
 */
export interface CashGate {
  readonly blocked: boolean;
  readonly cashPoisha: number;
  readonly owedPoisha: number;
  readonly shortfallPoisha: number;
  readonly lockedShifts: number;
  readonly oldestDays: number;
  readonly depositNumber: string;
  readonly depositMethod: string;
  readonly cashOutChargeOnUsPoisha: number;
  readonly line: string;
}

export async function cashGate(db: SupabaseClient): Promise<CashGate> {
  const row = await db.rpc<CashGate>('cash_gate', {});
  if (!row) throw conflict('the cash screen could not be read');
  return row;
}

/* ===========================================================================
 * The cuisine catalogue (`0203`)
 *
 * A separate read from `onboardingState` because of *when* it is called: the picker opens once
 * and the search box re-queries as somebody types, while the state is re-read after every save.
 * Folding the two together would put a hundred-and-ninety-row aggregate on every keystroke's
 * sibling request.
 *
 * It is not a constant in the app for the reason every requirement is a function: a cuisine a
 * migration adds must appear in an app that shipped before it, and a cuisine a migration retires
 * must stop being offered without a release.
 * ======================================================================== */

/** One choice in the picker: a leaf, its section, and both names. */
export interface CuisineChoice {
  readonly slug: string;
  readonly label: string;
  readonly labelBn: string;
  readonly section: string;
  readonly sectionLabel: string;
  readonly sort: number;
}

export interface CuisineCatalogue {
  readonly count: number;
  readonly items: readonly CuisineChoice[];
  /** `false` when the brief's hundred is not met — a deployment fault, not a client's. */
  readonly complete: boolean;
  readonly line: string;
}

/**
 * The catalogue, with its own size in the answer.
 *
 * `complete` is computed rather than assumed: the brief says "over 100+", the picker says so on
 * its first screen, and a deployment whose seed did not run must say "the list is short" instead
 * of showing a vendor forty options and letting them conclude the platform is half-built.
 */
export async function cuisineCatalogue(
  db: SupabaseClient,
  search: string,
): Promise<CuisineCatalogue> {
  const term = search.trim().slice(0, 60);
  const [items, count] = await Promise.all([
    db.rpc<CuisineChoice[] | null>('cuisine_catalogue', { p_search: term }),
    db.rpc<number | null>('cuisine_count', {}),
  ]);
  const rows = items ?? [];
  const total = Number(count ?? 0);
  return {
    count: total,
    items: rows,
    complete: total >= 100,
    line:
      term.length > 0
        ? `${rows.length} ${rows.length === 1 ? 'cuisine matches' : 'cuisines match'} “${term}”.`
        : `${total} cuisines, in sections. Pick as many as you cook, up to eight.`,
  };
}
