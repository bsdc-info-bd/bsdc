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

/**
 * A delivery PIN: four digits, uniformly distributed.
 *
 * Generated with rejection sampling rather than `bytes[0] % 10000`. A modulo over a
 * 0..255 byte biases the low digits badly, and a PIN whose distribution is skewed is a
 * PIN an attacker guesses faster than one in ten thousand. Drawing a 32-bit word and
 * rejecting anything above the largest multiple of 10,000 is two lines and exact.
 *
 * The digits are read aloud by a customer to a rider standing at a gate, which is why it
 * is four and not six: six survives a phone call and four survives a doorway with a bag
 * in one hand, and the order's own threshold decides when one is needed at all.
 */
export function mintDeliveryPin(): string {
  const buffer = new Uint32Array(1);
  // 4,294,967,295 / 10,000 = 429,496.7295, so 4,294,960,000 is the largest exact
  // multiple. Anything above it would over-represent the first 9,296 values.
  const ceiling = 4_294_960_000;
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0] ?? 0;
  } while (value >= ceiling);
  return String(value % 10_000).padStart(4, '0');
}
