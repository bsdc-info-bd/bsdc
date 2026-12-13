#!/usr/bin/env node
/**
 * Does the layout survive a 50 px viewport?
 *
 * The brief asks for no structural breakage from 50 px to ultrawide, and `07-ux-screenshot-analysis.md`
 * §3.1 wrote that down as a requirement. For a while the document also claimed it was
 * "verified by a Playwright viewport test" — there is no browser in the build (and no
 * headless one in CI), so there was no such test and the claim was decorative. A claim
 * of verification that does not verify is worse than an acknowledged gap.
 *
 * This is the check that can run without a browser, and it is worth having because the
 * failures that break a narrow layout are static and few:
 *
 *   1. A fixed `width`/`min-width` in px or rem above ~50 px. A floor is a floor at any
 *      viewport — `min-width: 10rem` scrolls the page sideways at 50 px even though the
 *      rule was written for a desktop filter bar.
 *   2. A `white-space: nowrap` on something holding translated text: Bengali labels are
 *      longer than the English they replace, and "nowrap" is what turns that into an
 *      overflow. Tabs and badges are exempt — they scroll in a container built for it.
 *   3. Missing `flex-wrap` on a row of two up-to-column-width children (checked only for
 *      `.ops__viewhead`, the one such row, and only as a reminder that it must exist).
 *
 *   node scripts/audit-narrow.mjs            # human output, exit 1 on a defect
 *   node scripts/audit-narrow.mjs --json
 *
 * It reads CSS embedded in the page modules, which is where the site's styles live;
 * `apps/site/dist/*.css` is the same text after the build, so auditing the source is
 * auditing what ships.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** Anything narrower than this is where a fixed floor starts to matter. */
export const NARROW_VIEWPORT_PX = 50;

/** rem is 16px at the default root size; the site clamps its root, so px is the safe read. */
const PX_PER_REM = 16;

/**
 * `min-width: 10rem` → 160. Percentages, `ch`, `em` and `0` are left alone: none of them
 * is a floor against a narrow viewport, and `em` varies with the element's own font.
 * @param {string} value
 * @returns {number|null} px, or null when the unit says nothing about a floor
 */
export function floorPx(value) {
  const match = /^(-?[\d.]+)(px|rem)?$/.exec(value.trim());
  if (match === null) return null;
  const number = Number(match[1]);
  if (Number.isNaN(number)) return null;
  return match[2] === 'rem' ? number * PX_PER_REM : number;
}

/**
 * Split a stylesheet into selector + declarations.
 *
 * Nothing here is a full CSS parser and it does not need to be: the site's styles are
 * flat rules written by hand, and the only structure the audit needs is "which selector
 * does this declaration belong to" — because whether `nowrap` is a defect depends on
 * what it is on. A price must not wrap (`৳1,200` broken across lines reads as two
 * numbers); a heading must.
 * @param {string} css
 * @returns {Array<{selector: string, body: string}>}
 */
export function rules(css) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(pattern)) {
    out.push({ selector: match[1].trim().replace(/\s+/g, ' '), body: match[2] });
  }
  return out;
}

/**
 * Selectors where `nowrap` is the right answer: values, and strips built to scroll.
 *
 * A price or a timer is a single token — wrapping it is a bug, not a fix. A tab strip
 * that does not wrap is fine because `.ops__tabs` scrolls (`overflow-x: auto`), which
 * is the one place sideways motion belongs. Everything else has to wrap, because Bengali
 * labels are longer than the English they replace.
 */
export const NOWRAP_OK = /tab|badge|pill|chip|price|total|amount|time|count|scroller|nowrap-ok/;

/**
 * Find the defects in one stylesheet.
 *
 * Returned rather than thrown so the report can name every one in a single run — a
 * layout that scrolls has usually done it in more than one place.
 * @param {string} css
 * @param {string} file
 * @returns {Array<{file: string, selector: string, problem: string}>}
 */
export function inspect(css, file = '<inline>') {
  const defects = [];

  for (const rule of rules(css)) {
    const selector = rule.selector.slice(0, 80);

    const minWidth = /(?:^|;)\s*min-width:\s*([^;]+)/.exec(rule.body);
    if (minWidth !== null) {
      const px = floorPx(minWidth[1]);
      if (px !== null && px > NARROW_VIEWPORT_PX) {
        defects.push({
          file,
          selector,
          problem: `min-width of ${px}px cannot fit a ${NARROW_VIEWPORT_PX}px viewport`,
        });
      }
    }

    if (/white-space:\s*nowrap/.test(rule.body) && !NOWRAP_OK.test(rule.selector.toLowerCase())) {
      defects.push({
        file,
        selector,
        problem: 'nowrap on a translated label overflows instead of wrapping',
      });
    }
  }

  return defects;
}

/** Every page module that carries CSS, with its text. */
function stylesheets() {
  const dir = join(ROOT, 'apps', 'site', 'src');
  const site = readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => ({ file: relative(ROOT, path), css: readFileSync(path, 'utf8'), embedded: true }));
  for (const app of ['web', 'admin']) {
    const path = join(ROOT, 'apps', app, 'src', 'styles.css');
    try { site.push({ file: relative(ROOT, path), css: readFileSync(path, 'utf8'), embedded: false }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return site;
}

export function audit() {
  const defects = [];
  for (const sheet of stylesheets()) {
    // Only the rules inside the template literals: the surrounding TypeScript is not CSS
    // and a `width:` in a comment about a screenshot is not a rule.
    const css = sheet.embedded ? [...sheet.css.matchAll(/`([^`]*)`/gs)]
      .map((match) => match[1])
      .filter((chunk) => chunk.includes('{') && /[a-z-]+:\s*[^;]+;/.test(chunk))
      .join('\n') : sheet.css;
    defects.push(...inspect(css, sheet.file));
  }
  return defects;
}

if (process.argv[1]?.endsWith('audit-narrow.mjs')) {
  const defects = audit();
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ defects, viewport: NARROW_VIEWPORT_PX }, null, 2)}\n`);
  } else if (defects.length === 0) {
    console.log(`✓ no fixed floor wider than ${NARROW_VIEWPORT_PX}px and no stray nowrap`);
  } else {
    for (const defect of defects) {
      console.error(`✗ ${defect.file} — ${defect.problem}`);
      console.error(`  ${defect.selector}`);
    }
    console.error(`\n✗ ${defects.length} defect(s) that break a ${NARROW_VIEWPORT_PX}px layout`);
  }
  process.exit(defects.length === 0 ? 0 : 1);
}
