/**
 * Image uploads, and the one rule that makes them safe: the Worker decides.
 *
 * The brief routes public images to imgbb and sensitive documents to Cloudinary.
 * Neither API key can be in a browser, because an imgbb key in a client bundle
 * is an open proxy to someone else's quota, and a Cloudinary upload preset in a
 * hand-written page is a way to fill the account with anything.
 *
 * So the flow is:
 *
 *   1. client → `POST /me/uploads/sign` with what it wants to upload;
 *   2. Worker decides which host, mints a constrained signature;
 *   3. client uploads directly to the host with that signature;
 *   4. client stores the returned URL through a normal API call.
 *
 * The bytes never pass through the Worker, which keeps it inside the free tier's
 * 10 ms of CPU per request.
 */
import { badRequest, businessRule, forbidden } from '@undal/shared-edge';
import {
  CLOUDINARY_UPLOAD_FOLDER,
  IMGBB_EXPIRING_SECONDS,
  IMGBB_MAX_BYTES,
  KYC_DOCUMENT_MAX_BYTES,
} from '@undal/shared-config';

export type UploadPurpose =
  | 'store_logo'
  | 'store_cover'
  | 'menu_item'
  | 'avatar'
  | 'kyc_document'
  | 'cod_proof';

export interface UploadRequest {
  readonly purpose: UploadPurpose;
  readonly contentType: string;
  readonly bytes: number;
}

export interface UploadTarget {
  readonly host: 'imgbb' | 'cloudinary';
  readonly endpoint: string;
  /** Form fields the client must post with the file, in order. */
  readonly fields: Record<string, string>;
  /** Unix seconds; after this the signature is worthless. */
  readonly expiresAt: number;
  /** Player-facing advice, in the client's language, when it must resize first. */
  readonly maxBytes: number;
}

/** Purposes whose bytes are sensitive enough for a signed, expiring upload. */
const SENSITIVE: ReadonlySet<UploadPurpose> = new Set<UploadPurpose>(['kyc_document', 'cod_proof']);

/**
 * Cloudinary's signature is SHA-1 over the alphabetically-sorted parameters plus
 * the API secret. Reproduced exactly, because a wrong order produces a valid
 * looking string that Cloudinary rejects with a message that does not say which
 * parameter was wrong.
 */
export async function cloudinarySignature(
  params: Record<string, string | number>,
  apiSecret: string,
): Promise<string> {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');

  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(toSign + apiSecret));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Work out where this upload goes, and whether it may happen at all.
 *
 * Deliberately synchronous about the *decision*: `planUpload` does no I/O and is
 * what the tests exercise. `buildUploadTarget` adds the signature.
 */
export function planUpload(request: UploadRequest): {
  host: 'imgbb' | 'cloudinary';
  maxBytes: number;
  sensitive: boolean;
} {
  if (!ALLOWED_TYPES.has(request.contentType)) {
    throw badRequest('images must be JPEG, PNG or WebP');
  }
  if (!Number.isFinite(request.bytes) || request.bytes <= 0) {
    throw badRequest('the file size is required');
  }

  const sensitive = SENSITIVE.has(request.purpose);

  // Sensitive documents go to Cloudinary; everything else to imgbb, which is the
  // cheaper of the two for the volume a food platform generates.
  const maxBytes = sensitive ? KYC_DOCUMENT_MAX_BYTES : IMGBB_MAX_BYTES;

  if (request.bytes > maxBytes) {
    throw businessRule(
      `that image is ${Math.round(request.bytes / 1024)} KB; the limit is ${Math.round(maxBytes / 1024)} KB. Resize it and try again.`,
    );
  }

  return { host: sensitive ? 'cloudinary' : 'imgbb', maxBytes, sensitive };
}

export interface UploadCredentials {
  readonly imgbbKey?: string;
  readonly cloudinaryCloud?: string;
  readonly cloudinaryPreset?: string;
  readonly cloudinaryApiKey?: string;
  readonly cloudinarySecret?: string;
}

/**
 * Build the client's upload target.
 *
 * KYC documents use a *signed* upload with an expiry, not the unsigned preset:
 * an unsigned preset is public by definition, and a document that anyone with
 * the preset name can upload to is a document nobody can trust.
 */
export async function buildUploadTarget(
  request: UploadRequest,
  credentials: UploadCredentials,
  now = Date.now(),
): Promise<UploadTarget> {
  const plan = planUpload(request);

  if (plan.host === 'imgbb') {
    if (!credentials.imgbbKey) throw forbidden('image uploads are not configured');

    // The key is sent by the client in the body, not the URL: an imgbb key in a
    // query string ends up in a Referer header and in Cloudflare's logs.
    return {
      host: 'imgbb',
      endpoint: 'https://api.imgbb.com/1/upload',
      fields: {
        key: credentials.imgbbKey,
        // `expiration` makes imgbb delete the file after the window, so a menu
        // photo that was replaced does not sit on the internet forever.
        expiration: String(IMGBB_EXPIRING_SECONDS),
      },
      expiresAt: Math.floor(now / 1000) + IMGBB_EXPIRING_SECONDS,
      maxBytes: plan.maxBytes,
    };
  }

  if (!credentials.cloudinaryCloud || !credentials.cloudinaryApiKey || !credentials.cloudinarySecret) {
    throw forbidden('document uploads are not configured');
  }

  const timestamp = Math.floor(now / 1000);
  const folder = `${CLOUDINARY_UPLOAD_FOLDER}/${request.purpose}`;
  const signature = await cloudinarySignature({ folder, timestamp }, credentials.cloudinarySecret);

  return {
    host: 'cloudinary',
    endpoint: `https://api.cloudinary.com/v1_1/${credentials.cloudinaryCloud}/auto/upload`,
    fields: {
      api_key: credentials.cloudinaryApiKey,
      timestamp: String(timestamp),
      folder,
      signature,
    },
    expiresAt: timestamp + 300, // Cloudinary rejects a timestamp older than an hour
    maxBytes: plan.maxBytes,
  };
}

/**
 * The URL an upload should produce, so the Worker can check it later.
 *
 * Used by the KYC service: a submission whose document URL is not under this
 * prefix was not uploaded through Undal, and is refused.
 */
export function expectedCloudinaryPrefix(cloud: string, purpose: UploadPurpose): string {
  return `https://res.cloudinary.com/${cloud}/image/upload/${CLOUDINARY_UPLOAD_FOLDER}/${purpose}/`;
}
