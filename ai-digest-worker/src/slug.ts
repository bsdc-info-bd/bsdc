/**
 * Slug hygiene for generated tips. The model proposes a slug; this module
 * makes it URL-safe and unique. The database enforces the same alphabet
 * (`^[a-z0-9][a-z0-9-]{2,79}$`) and applies its own collision suffixing as
 * the final arbiter (`ai_publish_tips`), so a slug adjusted here is a
 * courtesy, never a correctness requirement.
 */

const MAX_SLUG_LENGTH = 80;

export function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : 'ai-tip';
}

/** Validate/normalize a model-proposed slug to the database alphabet. */
export function sanitizeSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');
  return slug;
}

/**
 * Reserve `base` in `taken`, suffixing -2, -3, … on collision. Bounded so a
 * pathological duplicated title can never loop the cron.
 */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  const clean = sanitizeSlug(base) || slugifyTitle(base);
  if (!taken.has(clean)) return clean;
  for (let n = 2; n <= 999; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${clean.slice(0, MAX_SLUG_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return clean;
}
