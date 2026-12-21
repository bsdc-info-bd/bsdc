/**
 * The colour a tag chip wears.
 *
 * Feed tags are the one place the interface is allowed more than the green
 * and the blue — a tag cloud where every chip is the same colour is not a
 * cloud, it is a list with padding. Six hues, each a wash/ink pair declared
 * per theme in base.css (violet and teal were added for this; the other four
 * are the status pairs the interface already owns), and the hue is chosen by
 * hashing the slug, so `react` is violet on every card, in every language, on
 * every device, forever. No random colours: the same tag must not change
 * identity between renders, and the pairs must stay pairs a contrast audit
 * can measure.
 */
export const TAG_TONES = [
  'bg-success-soft text-success',
  'bg-blue-soft text-blue-text',
  'bg-warn-soft text-warn-text',
  'bg-danger-soft text-danger-text',
  'bg-tag-violet-bg text-tag-violet-ink',
  'bg-tag-teal-bg text-tag-teal-ink',
] as const;

/**
 * djb2 over the lowercased slug. A pure function of the string — stable
 * across SSR and hydration, which a `Math.random` chip colour would not be.
 */
export function tagTone(slug: string): string {
  const value = (slug ?? '').toLowerCase();
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }
  return TAG_TONES[hash % TAG_TONES.length] ?? TAG_TONES[0];
}
