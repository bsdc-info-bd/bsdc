/**
 * Deterministic BSDC document-code parser, check-digit verifier, QR payload
 * extractor, report receipt normaliser, and local Web Crypto SHA-256 PDF
 * verifier.
 *
 * Byte-for-byte parity with `corporate-kit/src/domain/trust.ts`,
 * `android-app/.../DocCodeChecksum.java`, `PdfSha256Verifier.java`, and
 * Postgres `bsdc.card_check_digit()`.
 */

export const DOC_KINDS = ['CT', 'NT', 'ID'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const DOC_PATTERN = /^BSDC-[A-Z]{2}-[0-9A-Z]{8}-[0-9]$/;
const SHAPE_FOR_TYPO_REPAIR = /^BSDC-[A-Z]{2}-.{8}-.$/;
const LEGACY_CERT_PATTERN = /^BSDC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Maximum local PDF size hashed in-browser (matches Android `VerifyRepository.MAX_PDF_BYTES`). */
export const MAX_VERIFY_PDF_BYTES = 25 * 1024 * 1024;

export type ParsedDocCode =
  | {
      readonly ok: true;
      readonly code: string;
      readonly kind: DocKind;
      readonly body: string;
      readonly ocrRepaired: boolean;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly reason: 'empty' | 'shape' | 'kind' | 'checksum';
      readonly ocrRepaired: boolean;
    };

/**
 * Alternating 1/3 weighted check digit modulo 10 over the 8-character body.
 * Digits count as 0..9; ASCII letters A..Z count as 10..35.
 */
export function cardCheckDigit(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body.charCodeAt(i);
    const upper = ch >= 97 && ch <= 122 ? ch - 32 : ch;
    const value = upper >= 48 && upper <= 57 ? upper - 48 : upper - 55;
    const weight = i % 2 === 0 ? 1 : 3;
    sum += value * weight;
  }
  return String(((sum % 10) + 10) % 10);
}

/**
 * Compact raw input: trims, upper-cases, removes whitespace, replaces Unicode
 * dashes (`U+2012..U+2015`) with ASCII `-`.
 */
function compactDocCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[\u2012\u2013\u2014\u2015]/g, '-');
}

/**
 * Normalises a document code and repairs common OCR misreadings inside the
 * 8-character body (`O -> 4`, `I -> 8`).
 */
export function normaliseDocCode(raw: string): string {
  const compact = compactDocCode(raw);
  if (!SHAPE_FOR_TYPO_REPAIR.test(compact)) {
    return compact;
  }
  const body = compact.slice(8, 16).replace(/O/g, '4').replace(/I/g, '8');
  return `BSDC-${compact.slice(5, 7)}-${body}-${compact.slice(17)}`;
}

/** Returns `true` when `O -> 4` or `I -> 8` repair altered the 8-char body. */
export function wasOcrRepaired(raw: string): boolean {
  const compact = compactDocCode(raw);
  if (!SHAPE_FOR_TYPO_REPAIR.test(compact)) return false;
  return normaliseDocCode(raw) !== compact;
}

/** Parses and validates a BSDC trust document code (`BSDC-(CT|NT|ID)-XXXXXXXX-D`). */
export function parseDocCode(raw: string): ParsedDocCode {
  const ocrRepaired = wasOcrRepaired(raw);
  const code = normaliseDocCode(raw);
  if (code.length === 0) {
    return { ok: false, code, reason: 'empty', ocrRepaired };
  }
  if (!DOC_PATTERN.test(code)) {
    return { ok: false, code, reason: 'shape', ocrRepaired };
  }
  const kind = code.slice(5, 7);
  if (kind !== 'CT' && kind !== 'NT' && kind !== 'ID') {
    return { ok: false, code, reason: 'kind', ocrRepaired };
  }
  const body = code.slice(8, 16);
  const expected = cardCheckDigit(body);
  if (expected !== code.slice(17)) {
    return { ok: false, code, reason: 'checksum', ocrRepaired };
  }
  return { ok: true, code, kind, body, ocrRepaired };
}

/** Formats a valid code into printed blocks: `BSDC-CT XXXXXXXX D`. */
export function formatDocCode(raw: string): string {
  const parsed = parseDocCode(raw);
  if (!parsed.ok) return raw.trim();
  return `BSDC-${parsed.kind} ${parsed.body} ${parsed.code.slice(17)}`;
}

/** Returns true for legacy 19-char course certificate codes (`BSDC-XXXX-XXXX-XXXX`). */
export function isLegacyCertificateCode(raw: string): boolean {
  return LEGACY_CERT_PATTERN.test(compactDocCode(raw));
}

/** Normalises a performance report receipt UUID, returning `''` when malformed. */
export function normaliseReportReceiptId(raw: string): string {
  const trimmed = raw.trim();
  if (UUID_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  // Also accept full verification URLs containing `?report=<uuid>` or `/report/<uuid>`
  const match = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(trimmed);
  return match ? match[0].toLowerCase() : '';
}

export type VerificationQueryTarget =
  | { readonly kind: 'doc'; readonly value: string }
  | { readonly kind: 'report'; readonly value: string }
  | { readonly kind: 'invalid' };

/**
 * Parse the query aliases emitted by the verification hosts. A link must name
 * exactly one non-empty target: duplicates, mixed aliases, and malformed report
 * IDs are invalid rather than an invitation to choose whichever value comes first.
 * `null` means that this is the ordinary, parameter-free verification hub.
 */
export function parseVerificationQuery(params: URLSearchParams): VerificationQueryTarget | null {
  const targets: Array<{ key: string; value: string }> = [];
  params.forEach((value, key) => {
    const normalizedKey = key.toLowerCase();
    if (
      normalizedKey === 'code' ||
      normalizedKey === 'c' ||
      normalizedKey === 'report' ||
      normalizedKey === 'id'
    ) {
      targets.push({ key: normalizedKey, value });
    }
  });
  if (targets.length === 0) return null;
  if (targets.length !== 1) return { kind: 'invalid' };

  const target = targets[0];
  if (!target || !target.value.trim()) return { kind: 'invalid' };
  if (target.key === 'report' || target.key === 'id') {
    const clean = target.value.trim();
    const report = normaliseReportReceiptId(clean);
    // Query values are a single UUID, not a whole QR URL with another target
    // hidden inside it. The broader QR extractor remains available elsewhere.
    if (!report || report !== clean.toLowerCase()) return { kind: 'invalid' };
    return { kind: 'report', value: report };
  }
  return { kind: 'doc', value: normaliseDocCode(target.value) };
}

/**
 * Extracts a BSDC document code, legacy course certificate code, or report UUID
 * from raw scanned QR text or a `bsdc.info.bd` / `vf.bsdc.info.bd` URL.
 */
export function extractVerificationTarget(
  raw: string,
): { readonly kind: 'doc' | 'legacy_cert' | 'report'; readonly value: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const docMatch = /BSDC-[A-Z]{2}-[0-9A-Z]{8}-[0-9]/i.exec(trimmed);
  if (docMatch) {
    return { kind: 'doc', value: normaliseDocCode(docMatch[0]) };
  }

  const certMatch = /BSDC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/i.exec(trimmed);
  if (certMatch) {
    return { kind: 'legacy_cert', value: compactDocCode(certMatch[0]) };
  }

  const reportId = normaliseReportReceiptId(trimmed);
  if (reportId) {
    return { kind: 'report', value: reportId };
  }

  return null;
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('READ_FAILED'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('READ_FAILED'));
    reader.readAsArrayBuffer(blob);
  });
}

async function digestSha256(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const view = new Uint8Array(buffer);
  try {
    return await crypto.subtle.digest('SHA-256', view);
  } catch (err) {
    // Under Node 20 + jsdom, FileReader yields cross-realm ArrayBuffer/Uint8Array
    // objects rejected by Node's native WebCrypto subtle.digest; re-wrap via host
    // Buffer when running in a Node environment without bundling any polyfill.
    const maybeBuffer = (globalThis as { Buffer?: { from(src: Uint8Array): BufferSource } }).Buffer;
    if (maybeBuffer !== undefined) {
      return await crypto.subtle.digest('SHA-256', maybeBuffer.from(view));
    }
    throw err;
  }
}

/**
 * Computes lowercase hex SHA-256 of a local `File` / `Blob` entirely inside
 * browser Web Crypto — zero bytes ever leave the device. Enforces the 25 MB
 * ceiling matching Android `VerifyRepository.MAX_PDF_BYTES`.
 */
export async function computeLocalPdfSha256(file: File | Blob): Promise<string> {
  if (file.size > MAX_VERIFY_PDF_BYTES) {
    throw new Error('PDF_TOO_LARGE');
  }
  const buffer = await readBlobAsArrayBuffer(file);
  const digest = await digestSha256(buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

/** Constant-length case-insensitive comparison between computed & expected SHA-256 hex. */
export function matchesSha256Hex(computedHex: string, expectedHex: string): boolean {
  const a = computedHex.trim().toLowerCase();
  const b = expectedHex.trim().toLowerCase();
  if (a.length !== 64 || b.length !== 64) return false;
  let diff = 0;
  for (let i = 0; i < 64; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Human label helper for BSDC document kind prefixes. */
export function docKindLabel(kind: string, bn: boolean): string {
  switch (kind.toUpperCase()) {
    case 'CT':
      return bn ? 'সনদপত্র (Certificate)' : 'Certificate';
    case 'NT':
      return bn ? 'অফিশিয়াল নোটিশ' : 'Official Notice';
    case 'ID':
      return bn ? 'স্টাফ আইডি কার্ড' : 'Staff ID Card';
    case 'RP':
      return bn ? 'পারফরম্যান্স রিপোর্ট' : 'Performance Report';
    default:
      return bn ? 'ডকুমেন্ট' : 'Document';
  }
}
