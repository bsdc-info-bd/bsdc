/**
 * The onboarding interview over HTTP — R45, `0201`.
 *
 *   GET  /onboarding/state         the checklist: every step, its done flag, the stage, a sentence
 *   GET  /onboarding/check         the same checklist as a refusal (what is still missing)
 *   PUT  /onboarding/profile       name, contact, payout route, cuisines
 *   PUT  /onboarding/device        the Android phone (iOS is refused by the platform)
 *   PUT  /onboarding/hours         the week a shop promises
 *   GET  /onboarding/pin           what a pin would mean on the map      (?lat=&lng=)
 *   PUT  /onboarding/pin           save the pin on the map
 *   PUT  /onboarding/agreement     accept the partner agreement by version
 *   POST /onboarding/flow/submit   the one act that closes the form
 *   POST /onboarding/store         an approved vendor's storefront row
 *   GET  /me/cash/gate             may this rider start a shift, and what to send where
 *
 * ### Five decisions
 *
 *   * **`PUT` everywhere a value is rewritten and `POST` only for the two acts.** The profile,
 *     the week, the pin, the device and the agreement are whole values a form saves repeatedly;
 *     the submit and the store creation happen once and are refused afterwards. That is what a
 *     method should tell a client.
 *   * **`GET /onboarding/pin` is a read and stays one.** The marker moves and the screen asks
 *     what is under it; a `POST` for that would be a write verb on a function with no `insert`.
 *     The coordinates are the caller's own pin, and the response is `no-store` so a shared cache
 *     never holds where somebody's kitchen is.
 *   * **`/onboarding/state` is `private, max-age=5`.** A screen re-read it after every save, and
 *     five seconds absorbs the double-tap. Everything else in this file is `no-store`.
 *   * **The cash gate is `/me/cash/gate`, not `/onboarding/...`.** It is not onboarding; it is
 *     the rule that stops a shift while money is outstanding, and it is read by the home screen
 *     of a rider who onboarded months ago.
 *   * **No route names a uid.** Every one of these is the caller's own record; an operator
 *     reading somebody else's file uses the admin routes, which are guarded separately.
 */
import { badRequest, json, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  acceptAgreement,
  cashGate,
  checkOnboarding,
  cuisineCatalogue,
  onboardingState,
  openStore,
  previewPin,
  saveDevice,
  saveHours,
  savePin,
  saveProfile,
  submitOnboarding,
} from '../services/onboarding-flow.js';
import { translate } from '@undal/shared-ops/onboarding';

const ProfileBody = z.object({
  kind: z.enum([
    'vendor_restaurant',
    'vendor_home_kitchen',
    'rider_motorbike',
    'rider_bicycle',
  ]),
  displayName: z.string().trim().max(120).default(''),
  legalName: z.string().trim().max(120).default(''),
  /** Normalised to `+8801XXXXXXXXX` by the database; this only stops a wall of digits. */
  phone: z.string().trim().max(24).default(''),
  email: z.string().trim().max(160).default(''),
  /** Leaf category slugs. The database refuses a parent — "Restaurants" is not a cuisine. */
  cuisines: z.array(z.string().trim().max(80)).max(8).default([]),
  payoutMethod: z.enum(['bkash', 'nagad', 'bank']).default('bkash'),
  payoutName: z.string().trim().max(100).default(''),
  payoutNumber: z.string().trim().max(40).default(''),
  payoutBank: z.string().trim().max(100).default(''),
  payoutRouting: z.string().trim().max(40).default(''),
});

const DeviceBody = z.object({
  platform: z.enum(['android', 'ios', 'web']),
  os: z.coerce.number().int().min(0).max(99),
  hasFrontCamera: z.boolean().default(false),
});

const HoursBody = z.object({
  kind: z.enum(['vendor_restaurant', 'vendor_home_kitchen']),
  days: z
    .array(
      z.object({
        weekday: z.coerce.number().int().min(0).max(6),
        opensAt: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'a time is HH:MM'),
        closesAt: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'a time is HH:MM'),
        closed: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(7),
});

const AgreementBody = z.object({
  version: z.string().trim().min(1).max(20),
});

const PinQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

const PinBody = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  address: z.string().trim().max(300).default(''),
});

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

/** A Postgres refusal, translated once at this boundary rather than in every handler. */
async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    translate(error);
  }
}

export function onboardingFlowRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    state: async (_context: RouteContext): Promise<Response> => {
      const view = await guard(() => onboardingState(db()));
      return json(view, { private: true, cacheSeconds: 5 });
    },

    check: async (_context: RouteContext): Promise<Response> => {
      const view = await guard(() => checkOnboarding(db()));
      return json(view);
    },

    saveProfile: async (context: RouteContext): Promise<Response> => {
      const parsed = ProfileBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'the profile is incomplete',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })));
      }
      return json(await guard(() => saveProfile(db(), parsed.data)));
    },

    saveDevice: async (context: RouteContext): Promise<Response> => {
      const parsed = DeviceBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'tell us which phone you are on');
      }
      return json(await guard(() => saveDevice(db(), parsed.data)));
    },

    saveHours: async (context: RouteContext): Promise<Response> => {
      const parsed = HoursBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'send the week as a list of days');
      }
      return json(await guard(() => saveHours(db(), parsed.data.kind, parsed.data.days)));
    },

    previewPin: async (context: RouteContext): Promise<Response> => {
      const parsed = PinQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) throw badRequest('a pin needs a lat and a lng');
      const view = await guard(() => previewPin(db(), parsed.data.lat, parsed.data.lng));
      // Where somebody's kitchen is, on a map — never a shared cache's business.
      return json(view);
    },

    savePin: async (context: RouteContext): Promise<Response> => {
      const parsed = PinBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('a pin needs a lat, a lng and an address');
      return json(
        await guard(() => savePin(db(), parsed.data.lat, parsed.data.lng, parsed.data.address)),
      );
    },

    acceptAgreement: async (context: RouteContext): Promise<Response> => {
      const parsed = AgreementBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('which version of the agreement?');
      return json(await guard(() => acceptAgreement(db(), parsed.data.version)));
    },

    submit: async (_context: RouteContext): Promise<Response> => {
      const result = await guard(() => submitOnboarding(db()));
      return json(result, { headers: { 'cache-control': 'no-store' } });
    },

    openStore: async (_context: RouteContext): Promise<Response> => {
      const result = await guard(() => openStore(db()));
      return json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    /**
     * The cuisine picker's list, searchable.
     *
     * A `GET` with the term in the query string, cached for a minute: the catalogue is a hundred
     * and ninety rows that change when a migration runs, not when a vendor types. The *search*
     * is the server's, so Bengali and English find the same row without the app holding an index.
     */
    cuisines: async (context: RouteContext): Promise<Response> => {
      const url = new URL(context.request.url);
      const term = (url.searchParams.get('q') ?? '').trim();
      if (term.length > 60) throw badRequest('that is not a search term');
      const view = await guard(() => cuisineCatalogue(db(), term));
      return json(view, { cacheSeconds: 60 });
    },

    /** The lock screen: whether cash outstanding stops the next shift, and where to send it. */
    cashGate: async (_context: RouteContext): Promise<Response> => {
      return json(await guard(() => cashGate(db())));
    },
  };
}
