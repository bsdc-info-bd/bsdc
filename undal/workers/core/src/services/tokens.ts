/**
 * The two cryptographic primitives the order flow needs — and nothing else.
 *
 * Both were in `checkout.ts` until R35 split that file, and both are used by more than one
 * module now (`order-place.ts` mints the token, `checkout.ts` verifies it). A file whose
 * name says what it holds beats a file that happens to hold them.
 */

/**
 * A pickup token: 20 bytes of CSPRNG, base32.
 *
 * The alphabet drops `i`, `l`, `o`, `0` and `1` because a human reads this string aloud
 * when a rider's camera fails, and the excluded characters are the ones people mistake for
 * each other. 20 bytes is 160 bits: guessing one is not a strategy.
 */
export function mintQrToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}

/**
 * Hex SHA-256.
 *
 * The database stores only this for a QR token. A dump of `undal_orders` therefore
 * contains no scannable pickup code — which matters because a dump is the thing that
 * escapes: a backup in a laptop bag, a support export in a screenshot.
 */
export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
