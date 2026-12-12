/**
 * Identity routes: who am I, set me up, here is my address.
 *
 * The one subtlety is `POST /auth/session`. Every other `profile.` route calls
 * `requireAuth`, which demands an `undal_profiles` row and therefore cannot be
 * the endpoint that creates one. So this route verifies the token *without* the
 * profile requirement and creates the row itself — which is exactly what a new
 * Google sign-in needs, because Firebase has the account and Undal does not.
 */
import {
  badRequest,
  conflict,
  json,
  param,
  profileRequired,
  type RouteContext,
} from '@undal/shared-edge';
import { AddressInputSchema, ProfileUpdateSchema } from '@undal/shared-types';
import type { Deps } from '../deps.js';
import {
  addAddress,
  isInsideAnyZone,
  loadZones,
  listAddresses,
  makeDefault,
  removeAddress,
  serviceability,
} from '@undal/shared-ops/address';
import {
  ensureProfile,
  hasApprovedKyc,
  isPlausiblePhone,
  requireProfile,
  setRole,
  summarise,
  toProfile,
  updateProfile,
  type ProfileRow,
} from '@undal/shared-ops/profile';
import { z } from 'zod';

/** Map Firebase's provider string onto the four Undal records. */
export function normaliseProvider(raw: string | undefined): 'password' | 'google' | 'github' | 'yahoo' | null {
  if (!raw) return null;
  if (raw === 'password') return 'password';
  if (raw === 'google.com' || raw === 'google') return 'google';
  if (raw === 'github.com' || raw === 'github') return 'github';
  if (raw === 'yahoo.com' || raw === 'yahoo') return 'yahoo';
  // Firebase reports phone sign-in as `phone`. Undal has no SMS, so a `phone`
  // provider means the account was created with phone + password.
  if (raw === 'phone') return 'password';
  return null;
}

const SessionInput = z.object({
  /** Firebase's `firebase.sign_in_provider`, when the client sends it. */
  provider: z.string().max(40).optional(),
  displayName: z.string().trim().max(80).optional(),
  phone: z.string().max(20).optional(),
});

const CoordinatesQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

const RoleInput = z.object({
  role: z.enum(['customer', 'vendor', 'rider', 'admin']),
  // An admin promoting a vendor must say why; "because" is a valid answer but an
  // absent one is not, because the audit log is the only record of the decision.
  reason: z.string().trim().min(3).max(200),
});

async function profileView(deps: Deps, row: ProfileRow) {
  const addresses = await listAddresses(deps.service, row.uid);
  const kycApproved = await hasApprovedKyc(deps.service, row.uid, row.role);

  return {
    ...toProfile(row),
    email: row.email,
    phoneVerified: isPlausiblePhone(row.phone),
    onboarding: summarise(row, { addressCount: addresses.length, kycApproved }),
    addressCount: addresses.length,
    locationSource: row.location_source,
  };
}

export function identityRoutes(deps: Deps) {
  return {
    /* ------------------------------------------------------------------ */
    /* POST /auth/session — sign in, creating the profile on first sight.   */
    /* ------------------------------------------------------------------ */
    session: async (context: RouteContext) => {
      if (!context.auth) throw profileRequired('a verified token is required');

      const body = await readOptionalJson(context);
      const parsed = SessionInput.safeParse(body);
      if (!parsed.success) {
        throw badRequest(
          'invalid session payload',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      // The client may name the provider; the token is the tie-breaker, because
      // a client that lies about how it signed in only corrupts the support
      // signal, and the token cannot lie.
      const firebaseClaims = context.auth.claims['firebase'] as
        | { sign_in_provider?: string }
        | undefined;
      const tokenProvider = firebaseClaims?.sign_in_provider;
      const provider = normaliseProvider(tokenProvider) ?? normaliseProvider(parsed.data.provider);

      const tokenEmail =
        typeof context.auth.claims.email === 'string' ? context.auth.claims.email : undefined;
      const tokenName =
        typeof context.auth.claims.name === 'string' ? context.auth.claims.name : undefined;

      const { profile, created } = await ensureProfile(deps.service, {
        uid: context.auth.uid,
        ...(tokenEmail ? { email: tokenEmail } : {}),
        ...(parsed.data.displayName ?? tokenName
          ? { displayName: (parsed.data.displayName ?? tokenName) as string }
          : {}),
        ...(parsed.data.phone ? { phone: parsed.data.phone } : {}),
        ...(provider ? { provider } : {}),
      });

      return json(
        { profile: await profileView(deps, profile), created },
        { status: created ? 201 : 200 },
      );
    },

    /* ------------------------------------------------------------------ */
    /* GET /me                                                             */
    /* ------------------------------------------------------------------ */
    me: async (context: RouteContext) => {
      const uid = requireUid(context);
      const row = await requireProfile(deps.service, uid);
      return json(await profileView(deps, row));
    },

    /* ------------------------------------------------------------------ */
    /* PATCH /me — self-service edit; role is not in the schema.           */
    /* ------------------------------------------------------------------ */
    updateMe: async (context: RouteContext) => {
      const uid = requireUid(context);
      const parsed = ProfileUpdateSchema.safeParse(await context.request.json());
      if (!parsed.success) {
        throw badRequest(
          'invalid profile update',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const row = await updateProfile(deps.service, uid, parsed.data);
      return json(await profileView(deps, row));
    },

    /* ------------------------------------------------------------------ */
    /* GET /me/sign-in-methods                                             */
    /* ------------------------------------------------------------------ */
    signInMethods: async (context: RouteContext) => {
      const uid = requireUid(context);
      const { data } = await deps.service.select<
        Array<{ provider: string; identifier: string; first_seen_at: string; last_seen_at: string }>
      >('undal_sign_in_methods', {
        columns: 'provider,identifier,first_seen_at,last_seen_at',
        filter: { uid: `eq.${uid}` },
        order: 'first_seen_at.asc',
        limit: 10,
      });

      return json({
        data: data.map((row) => ({
          provider: row.provider,
          identifier: row.identifier,
          firstSeenAt: row.first_seen_at,
          lastSeenAt: row.last_seen_at,
        })),
      });
    },

    /* ------------------------------------------------------------------ */
    /* Addresses                                                           */
    /* ------------------------------------------------------------------ */
    listAddresses: async (context: RouteContext) => {
      const uid = requireUid(context);
      return json({ data: await listAddresses(deps.service, uid) });
    },

    addAddress: async (context: RouteContext) => {
      const uid = requireUid(context);
      const parsed = AddressInputSchema.safeParse(await context.request.json());
      if (!parsed.success) {
        throw badRequest(
          'invalid address',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      // An address outside every delivery zone is rejected at the point of
      // saving, not at checkout. Saving it would let the customer build an
      // entire order before learning Undal does not come here.
      const zones = await loadZones(deps.service);
      if (zones.length > 0) {
        const { serviceable, zoneName } = serviceability(
          { lat: parsed.data.lat, lng: parsed.data.lng },
          zones,
        );
        if (!serviceable) {
          throw conflict(
            'Undal does not deliver to this address yet. Try another location, or check back soon.',
          );
        }
        void zoneName;
      }

      const address = await addAddress(deps.service, uid, parsed.data);
      return json(address, { status: 201 });
    },

    removeAddress: async (context: RouteContext) => {
      const uid = requireUid(context);
      await removeAddress(deps.service, uid, param(context, 'id'));
      return json({ ok: true });
    },

    defaultAddress: async (context: RouteContext) => {
      const uid = requireUid(context);
      await makeDefault(deps.service, uid, param(context, 'id'));
      return json({ ok: true });
    },

    /* ------------------------------------------------------------------ */
    /* GET /serviceability?lat&lng — may we deliver here?                   */
    /* ------------------------------------------------------------------ */
    serviceability: async (context: RouteContext) => {
      const parsed = CoordinatesQuery.safeParse(Object.fromEntries(context.url.searchParams));
      if (!parsed.success) {
        throw badRequest(
          'lat and lng are required',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const zones = await loadZones(deps.service);
      const point = { lat: parsed.data.lat, lng: parsed.data.lng };

      return json({
        ...serviceability(point, zones),
        ...point,
        // A zone with no serviceable area at all is a configuration problem, and
        // the customer should get a plain "not yet" rather than a 500.
        zonesConfigured: zones.length,
        insideAnyZone: isInsideAnyZone(point, zones),
      });
    },

    /* ------------------------------------------------------------------ */
    /* POST /admin/users/:uid/role — admin only                            */
    /* ------------------------------------------------------------------ */
    setRole: async (context: RouteContext) => {
      const actor = context.auth;
      if (!actor) throw profileRequired('a verified token is required');

      const parsed = RoleInput.safeParse(await context.request.json());
      if (!parsed.success) {
        throw badRequest(
          'role and reason are required',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      // `requireRole` already refused a token with no profile; this narrows the
      // type for `setRole`, which needs a concrete role rather than `null`.
      if (actor.role === null) throw profileRequired('finish setting up your Undal profile first');

      const row = await setRole(deps.service, {
        targetUid: param(context, 'uid'),
        role: parsed.data.role,
        actorUid: actor.uid,
        actorRole: actor.role,
      });

      await deps.service.insert('undal_audit_log', {
        actor_uid: actor.uid,
        action: 'profile.role_change_reason',
        entity: 'undal_profiles',
        entity_id: row.uid,
        after: { reason: parsed.data.reason },
      });

      return json(await profileView(deps, row));
    },

    /* ------------------------------------------------------------------ */
    /* GET /admin/users — admin only, cursor-paged                         */
    /* ------------------------------------------------------------------ */
    listUsers: async (context: RouteContext) => {
      const role = context.url.searchParams.get('role');
      const limit = Math.min(Number(context.url.searchParams.get('limit') ?? 20), 100);

      const { data, count } = await deps.service.select<ProfileRow[]>('undal_profiles', {
        columns:
          'uid,role,onboarding_step,onboarding_complete,display_name,phone,email,avatar_url,' +
          'home_lat,home_lng,home_address,location_source,location_set_at,last_seen_at,created_at',
        ...(role ? { filter: { role: `eq.${role}` } } : {}),
        order: 'created_at.desc',
        limit,
        count: true,
      });

      return json({
        data: data.map((row) => ({
          uid: row.uid,
          role: row.role,
          displayName: row.display_name,
          email: row.email,
          onboardingStep: row.onboarding_step,
          onboardingComplete: row.onboarding_complete,
          lastSeenAt: row.last_seen_at,
          createdAt: row.created_at,
        })),
        total: count,
      });
    },
  };
}

/* --------------------------------- helpers -------------------------------- */

function requireUid(context: RouteContext): string {
  if (!context.auth) throw profileRequired('a verified token is required');
  return context.auth.uid;
}

/**
 * Read a JSON body that is allowed to be absent.
 *
 * `POST /auth/session` is called with no body by a client that has nothing to
 * add, and `request.json()` on an empty stream throws. Returning `{}` keeps the
 * schema in charge of what is valid.
 */
async function readOptionalJson(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}
